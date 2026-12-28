"""Stands in for the Supervisor: its API on port 80 and the ingress proxy on port 8099."""

import asyncio
from pathlib import Path
from typing import Any

import yaml
from aiohttp import ClientSession, WSMessage, WSMsgType, web

DEFAULT_OPTIONS = yaml.safe_load(Path("/config.yaml").read_text(encoding="utf-8"))["options"]
BROWSER_TEST_OPTIONS = DEFAULT_OPTIONS | {
    "claude_auto_update": False,
    "claude_extra_args": "--append-system-prompt 'be terse'",
    "ha_mcp_url": "http://ha-mcp.invalid/private",
    "notify_service": "notify.phone",
}
PACKAGE_TEST_OPTIONS = DEFAULT_OPTIONS | {"claude_auto_update": False, "enable_ha_mcp": False}
STARTUP_TEST_OPTIONS = {
    "startup-defaults": DEFAULT_OPTIONS,
    "startup-offline": DEFAULT_OPTIONS | {"enable_ha_mcp": False},
    "startup-packages": PACKAGE_TEST_OPTIONS
    | {
        "persistent_apk_packages": ["figlet", "samurai"],
        "persistent_pip_packages": ["semantic-version"],
    },
    "startup-bad-package": PACKAGE_TEST_OPTIONS | {"persistent_apk_packages": ["no-such-package"]},
}
INFO: dict[str, Any] = {
    "/core/info": {"version": "2026.12.3", "machine": "test"},
    "/host/info": {"operating_system": "Test OS"},
    "/addons": {"addons": [{"name": "Test app", "version": "1", "state": "started"}]},
}
service_calls: dict[str, list[dict[str, Any]]] = {}


def app_info(app: str) -> dict[str, Any]:
    options = STARTUP_TEST_OPTIONS.get(app, BROWSER_TEST_OPTIONS)
    return {
        "/addons/self/options/config": options,
        "/addons/self/info": {
            "version": "0.0.0-test",
            "options": options,
            "network": {"7681/tcp": None},
        },
    }


async def supervisor_api(request: web.Request) -> web.Response:
    path = request.path
    app = request.headers.get("Authorization", "").removeprefix("Bearer ")
    if path.startswith("/core/api/services/"):
        service = path.removeprefix("/core/api/services/")
        call = {"service": service, "data": await request.json()}
        service_calls.setdefault(app, []).append(call)
        return web.json_response([])
    if path == "/core/api/states":
        return web.json_response([{"entity_id": "light.kitchen"}, {"entity_id": "light.hall"}])
    return web.json_response({"result": "ok", "data": (INFO | app_info(app)).get(path, {})})


async def get_service_calls(request: web.Request) -> web.Response:
    return web.json_response(service_calls.get(request.match_info["app"], []))


async def forward_messages(source: Any, target: web.WebSocketResponse | Any) -> None:
    message: WSMessage
    async for message in source:
        if message.type is WSMsgType.TEXT:
            await target.send_str(message.data)
        elif message.type is WSMsgType.BINARY:
            await target.send_bytes(message.data)
    await target.close()


async def ingress(request: web.Request) -> web.StreamResponse:
    url = f"http://{request.match_info['app']}:7681/{request.match_info['path']}"
    if request.query_string:
        url += f"?{request.query_string}"
    async with ClientSession(auto_decompress=False) as session:
        if request.headers.get("Upgrade", "").lower() == "websocket":
            protocols = request.headers.get("Sec-WebSocket-Protocol", "").split(", ")
            browser = web.WebSocketResponse(protocols=protocols)
            await browser.prepare(request)
            async with session.ws_connect(url, protocols=protocols) as app:
                await asyncio.gather(forward_messages(browser, app), forward_messages(app, browser))
            return browser
        async with session.request(
            request.method, url, headers=request.headers, data=await request.read()
        ) as reply:
            hop_headers = {"Transfer-Encoding", "Connection", "Content-Length"}
            headers = {
                name: value for name, value in reply.headers.items() if name not in hop_headers
            }
            return web.Response(status=reply.status, headers=headers, body=await reply.read())


async def serve(app: web.Application, port: int) -> None:
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, port=port).start()


async def main() -> None:
    api = web.Application()
    api.router.add_route("*", "/{path:.*}", supervisor_api)
    proxy = web.Application(client_max_size=32 * 1024 * 1024)
    proxy.router.add_get("/service-calls/{app}", get_service_calls)
    proxy.router.add_route("*", "/api/hassio_ingress/{app}/{path:.*}", ingress)
    await serve(api, 80)
    await serve(proxy, 8099)
    await asyncio.Event().wait()


asyncio.run(main())

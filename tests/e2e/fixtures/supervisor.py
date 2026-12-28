"""Stands in for the Supervisor: its API on port 80 and the ingress proxy on port 8099."""

import asyncio
from typing import Any

from aiohttp import ClientSession, WSMessage, WSMsgType, web

OPTIONS = {
    "auto_launch_claude": True,
    "claude_auto_update": False,
    "claude_extra_args": "--append-system-prompt 'be terse'",
    "enable_ha_mcp": True,
    "ha_mcp_url": "http://ha-mcp.invalid/private",
    "ha_smart_context": True,
    "notify_service": "notify.phone",
}
INFO: dict[str, Any] = {
    "/core/info": {"version": "2026.12.3", "machine": "test"},
    "/host/info": {"operating_system": "Test OS"},
    "/addons": {"addons": [{"name": "Test app", "version": "1", "state": "started"}]},
    "/addons/self/options/config": OPTIONS,
    "/addons/self/info": {
        "version": "0.0.0-test",
        "options": OPTIONS,
        "network": {"7681/tcp": None},
    },
}
service_calls: dict[str, list[dict[str, Any]]] = {}


async def supervisor_api(request: web.Request) -> web.Response:
    path = request.path
    if path.startswith("/core/api/services/"):
        token = request.headers["Authorization"].removeprefix("Bearer ")
        service = path.removeprefix("/core/api/services/")
        call = {"service": service, "data": await request.json()}
        service_calls.setdefault(token, []).append(call)
        return web.json_response([])
    if path == "/core/api/states":
        return web.json_response([{"entity_id": "light.kitchen"}, {"entity_id": "light.hall"}])
    return web.json_response({"result": "ok", "data": INFO.get(path, {})})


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

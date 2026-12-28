"""Tab manager: keeps one tmux session per browser tab and tracks what Claude does in it."""

import asyncio
import contextlib
import json
import logging
import os
import re
import secrets
import time
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass, field
from enum import StrEnum
from pathlib import Path
from typing import Any, Protocol

from aiohttp import BodyPartReader, ClientError, ClientSession, ClientTimeout, web

LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = 7683
TAB_COMMAND = "/opt/scripts/tab-run.sh"
NOTIFY_URL = "http://supervisor/core/api/services/notify/"

TAB_ID_PATTERN = r"t[0-9a-f]{8}"
SESSION_ID_PATTERN = r"[0-9a-fA-F-]{36}"
NOTIFY_SERVICE_PATTERN = r"(?:notify\.)?([a-z0-9_]+)"
ALLOWED_KEYS = frozenset({"Escape", "Tab", "BTab", "Enter", "Up", "Down", "Left", "Right", "C-c"})

MAX_TABS = 12
MAX_NAME_LENGTH = 40
MAX_FILE_NAME_LENGTH = 80
MAX_UPLOAD_BYTES = 15 * 1024 * 1024
MULTIPART_OVERHEAD_BYTES = 64 * 1024
UPLOAD_CHUNK_BYTES = 64 * 1024
UPLOAD_LIFETIME_SECONDS = 7 * 24 * 3600
LONG_TASK_SECONDS = 60
PANEL_CLOSED_AFTER_SECONDS = 15
NOTIFY_TIMEOUT_SECONDS = 10

log = logging.getLogger("tabs")


class Kind(StrEnum):
    CLAUDE = "claude"
    RESUME = "resume"
    SHELL = "shell"

    @property
    def label(self) -> str:
        return "Shell" if self is Kind.SHELL else "Claude"


class Status(StrEnum):
    IDLE = "idle"
    WORKING = "working"
    WAITING = "waiting"
    DONE = "done"
    SLEEPING = "sleeping"


@dataclass
class Tab:
    id: str
    name: str
    kind: Kind
    cwd: str

    @classmethod
    def from_json(cls, data: dict[str, Any]) -> Tab:
        tab = cls(str(data["id"]), str(data["name"]), Kind(data["kind"]), str(data["cwd"]))
        if not re.fullmatch(TAB_ID_PATTERN, tab.id):
            message = f"invalid tab id: {tab.id!r}"
            raise ValueError(message)
        return tab


@dataclass
class Activity:
    status: Status = Status.IDLE
    task_started_at: float | None = None


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    default_folder: str
    default_kind: Kind

    @property
    def state_file(self) -> Path:
        return self.data_dir / "tabs.json"

    @property
    def sessions_dir(self) -> Path:
        return self.data_dir / "tabs"

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"


class Terminals(Protocol):
    async def running(self) -> set[str]: ...
    async def start(self, tab: Tab, folder: str) -> None: ...
    async def stop(self, tab_id: str) -> None: ...
    async def press_key(self, tab_id: str, key: str) -> None: ...
    async def type_text(self, tab_id: str, text: str) -> None: ...


Notifier = Callable[[str], Awaitable[None]]


class TmuxError(Exception):
    pass


class TmuxTerminals:
    async def _run(self, *args: str) -> str:
        process = await asyncio.create_subprocess_exec(
            "tmux", *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT
        )
        output, _ = await process.communicate()
        text = output.decode(errors="replace")
        if process.returncode:
            raise TmuxError(text.strip())
        return text

    async def running(self) -> set[str]:
        try:
            return set((await self._run("list-sessions", "-F", "#{session_name}")).split())
        except TmuxError:
            # tmux exits with an error when it has no sessions.
            return set()

    async def start(self, tab: Tab, folder: str) -> None:
        await self._run(
            *("new-session", "-d", "-s", tab.id, "-x", "200", "-y", "50", "-c", folder),
            *("-e", f"CTP_TAB={tab.id}", "-e", f"CTP_KIND={tab.kind}", TAB_COMMAND),
        )

    async def stop(self, tab_id: str) -> None:
        # The tab may have ended by itself already.
        with contextlib.suppress(TmuxError):
            await self._run("kill-session", "-t", f"={tab_id}")

    async def press_key(self, tab_id: str, key: str) -> None:
        await self._run("send-keys", "-t", f"={tab_id}:", key)

    async def type_text(self, tab_id: str, text: str) -> None:
        await self._run("send-keys", "-t", f"={tab_id}:", "-l", text)


class TabNotFoundError(Exception):
    pass


class TabLimitError(Exception):
    pass


@dataclass
class TabManager:
    settings: Settings
    terminals: Terminals
    notify: Notifier
    clock: Callable[[], float] = time.time
    boot_id: str = field(default_factory=lambda: secrets.token_hex(4))
    tabs: list[Tab] = field(default_factory=list)
    _activity: dict[str, Activity] = field(default_factory=dict)
    _panel_seen_at: float = 0.0
    _start_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    _notifications: set[asyncio.Task[None]] = field(default_factory=set)

    async def startup(self) -> None:
        self.settings.sessions_dir.mkdir(parents=True, exist_ok=True)
        self.settings.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.delete_old_uploads()
        self._load()
        if not self.tabs:
            self._add(self.settings.default_kind, self.settings.default_folder)
        # The other tabs start when opened, which saves memory.
        try:
            await self.wake(self.tabs[0].id)
        except TmuxError:
            log.exception("Could not start the first tab")

    def _load(self) -> None:
        state_file = self.settings.state_file
        try:
            self.tabs = [Tab.from_json(data) for data in json.loads(state_file.read_text())]
        except FileNotFoundError:
            return
        except ValueError, KeyError, TypeError:
            backup = state_file.with_suffix(".bad.json")
            state_file.replace(backup)
            log.warning("The saved tabs are unreadable; moved to %s", backup)

    def _save(self) -> None:
        state_file = self.settings.state_file
        temporary = state_file.with_suffix(".tmp")
        temporary.write_text(json.dumps([asdict(tab) for tab in self.tabs], indent=1))
        temporary.replace(state_file)

    def _add(self, kind: Kind, folder: str) -> Tab:
        used_names = {tab.name for tab in self.tabs}
        candidates = (f"{kind.label} {number}" for number in range(1, MAX_TABS + 2))
        name = next(name for name in candidates if name not in used_names)
        tab = Tab(f"t{secrets.token_hex(4)}", name, kind, folder)
        self.tabs.append(tab)
        self._save()
        return tab

    def find(self, tab_id: str) -> Tab:
        for tab in self.tabs:
            if tab.id == tab_id:
                return tab
        raise TabNotFoundError

    def _activity_of(self, tab_id: str) -> Activity:
        return self._activity.setdefault(tab_id, Activity())

    def _session_file(self, tab_id: str) -> Path:
        return self.settings.sessions_dir / f"{tab_id}.session"

    async def snapshot(self) -> dict[str, Any]:
        self._panel_seen_at = self.clock()
        running = await self.terminals.running()
        return {
            "boot_id": self.boot_id,
            "default_folder": self.settings.default_folder,
            "tabs": [
                asdict(tab)
                | {
                    "status": self._activity_of(tab.id).status
                    if tab.id in running
                    else Status.SLEEPING
                }
                for tab in self.tabs
            ],
        }

    async def create(self, kind: Kind, folder: str) -> Tab:
        if len(self.tabs) >= MAX_TABS:
            raise TabLimitError
        tab = self._add(kind, folder or self.settings.default_folder)
        try:
            await self.wake(tab.id)
        except TmuxError:
            await self.close(tab.id)
            raise
        return tab

    async def wake(self, tab_id: str) -> None:
        async with self._start_lock:
            tab = self.find(tab_id)
            if tab.id in await self.terminals.running():
                return
            folder = tab.cwd if Path(tab.cwd).is_dir() else self.settings.default_folder
            self._activity[tab.id] = Activity()
            await self.terminals.start(tab, folder)

    async def close(self, tab_id: str) -> None:
        self.tabs.remove(self.find(tab_id))
        self._save()
        self._activity.pop(tab_id, None)
        self._session_file(tab_id).unlink(missing_ok=True)
        await self.terminals.stop(tab_id)

    def rename(self, tab_id: str, name: str) -> None:
        self.find(tab_id).name = name[:MAX_NAME_LENGTH]
        self._save()

    def reorder(self, tab_ids: list[str]) -> None:
        positions = {tab_id: position for position, tab_id in enumerate(tab_ids)}
        self.tabs.sort(key=lambda tab: positions.get(tab.id, len(positions)))
        self._save()

    def delete_old_uploads(self) -> None:
        cutoff = self.clock() - UPLOAD_LIFETIME_SECONDS
        for file in self.settings.uploads_dir.iterdir():
            if file.is_file() and file.stat().st_mtime < cutoff:
                file.unlink(missing_ok=True)

    def upload_path(self, original_name: str) -> Path:
        safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", original_name).lstrip(".")
        prefix = f"{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(2)}"
        return self.settings.uploads_dir / f"{prefix}-{safe_name[-MAX_FILE_NAME_LENGTH:] or 'file'}"

    def program_exited(self, tab_id: str) -> None:
        self._activity[self.find(tab_id).id] = Activity()

    def handle_claude_event(self, tab_id: str, event: dict[str, Any]) -> None:
        tab = self.find(tab_id)
        self._remember_session(tab, event.get("session_id"))
        activity = self._activity_of(tab_id)
        match event.get("hook_event_name"):
            case "SessionStart":
                self._activity[tab_id] = Activity()
            case "UserPromptSubmit":
                self._activity[tab_id] = Activity(Status.WORKING, self.clock())
            case "PostToolUse":
                activity.status = Status.WORKING
            case "Notification" if event.get("notification_type") != "idle_prompt":
                activity.status = Status.WAITING
                self._notify_if_panel_closed(f"{tab.name} needs your input")
            case "Stop":
                started_at = activity.task_started_at
                self._activity[tab_id] = Activity(Status.DONE)
                if started_at is not None and self.clock() - started_at >= LONG_TASK_SECONDS:
                    self._notify_if_panel_closed(f"{tab.name} has finished")
            case _:
                pass

    def _remember_session(self, tab: Tab, session_id: object) -> None:
        if not isinstance(session_id, str) or not re.fullmatch(SESSION_ID_PATTERN, session_id):
            return
        self._session_file(tab.id).write_text(session_id)
        if tab.kind is Kind.RESUME:
            tab.kind = Kind.CLAUDE
            self._save()

    def _notify_if_panel_closed(self, message: str) -> None:
        if self.clock() - self._panel_seen_at < PANEL_CLOSED_AFTER_SECONDS:
            return
        task = asyncio.ensure_future(self.notify(message))
        # asyncio keeps only weak references to running tasks.
        self._notifications.add(task)
        task.add_done_callback(self._notifications.discard)


def phone_notifier(service: str, supervisor_token: str) -> Notifier:
    match = re.fullmatch(NOTIFY_SERVICE_PATTERN, service)
    if service and not match:
        log.warning("notify_service is not a valid notify action; notifications are off")

    async def notify(message: str) -> None:
        if not match or not supervisor_token:
            return
        try:
            async with (
                ClientSession(timeout=ClientTimeout(total=NOTIFY_TIMEOUT_SECONDS)) as session,
                session.post(
                    NOTIFY_URL + match[1],
                    headers={"Authorization": f"Bearer {supervisor_token}"},
                    json={"title": "Claude Terminal Plus", "message": message},
                ) as response,
            ):
                response.raise_for_status()
        except (ClientError, TimeoutError) as error:
            log.warning("The phone notification failed: %s", type(error).__name__)

    return notify


MANAGER = web.AppKey("manager", TabManager)
Handler = Callable[[web.Request], Awaitable[web.StreamResponse]]


@web.middleware
async def translate_errors(request: web.Request, handler: Handler) -> web.StreamResponse:
    try:
        return await handler(request)
    except TabNotFoundError:
        raise web.HTTPNotFound(text="No such tab") from None
    except TabLimitError:
        raise web.HTTPConflict(text=f"Limit of {MAX_TABS} tabs reached") from None
    except TmuxError as error:
        log.warning("tmux failed: %s", error)
        raise web.HTTPInternalServerError(text="The terminal did not respond") from None


@web.middleware
async def block_cross_site_writes(request: web.Request, handler: Handler) -> web.StreamResponse:
    # Other sites cannot send a custom header without this server's approval.
    is_write = request.path.startswith("/api/") and request.method != "GET"
    if is_write and request.headers.get("X-CTP") != "1":
        raise web.HTTPForbidden(text="Missing header")
    return await handler(request)


async def read_json(request: web.Request) -> dict[str, Any]:
    try:
        data = await request.json()
    except ValueError:
        data = None
    if not isinstance(data, dict):
        raise web.HTTPBadRequest(text="Expected a JSON object")
    return data


async def get_state(request: web.Request) -> web.Response:
    return web.json_response(await request.app[MANAGER].snapshot())


async def post_tab(request: web.Request) -> web.Response:
    data = await read_json(request)
    folder = data.get("cwd", "")
    try:
        kind = Kind(str(data.get("kind")))
    except ValueError:
        raise web.HTTPBadRequest(text="Unknown kind of tab") from None
    if not isinstance(folder, str) or "\0" in folder:
        raise web.HTTPBadRequest(text="Invalid folder")
    if folder and not (Path(folder).is_absolute() and Path(folder).is_dir()):
        raise web.HTTPBadRequest(text="That folder does not exist")
    return web.json_response(asdict(await request.app[MANAGER].create(kind, folder)))


async def patch_tab(request: web.Request) -> web.Response:
    name = (await read_json(request)).get("name")
    if not isinstance(name, str) or not name.strip():
        raise web.HTTPBadRequest(text="The name is empty")
    request.app[MANAGER].rename(request.match_info["id"], name.strip())
    return web.json_response({})


async def delete_tab(request: web.Request) -> web.Response:
    await request.app[MANAGER].close(request.match_info["id"])
    return web.json_response({})


async def put_order(request: web.Request) -> web.Response:
    tab_ids = (await read_json(request)).get("ids")
    if not isinstance(tab_ids, list) or not all(isinstance(tab_id, str) for tab_id in tab_ids):
        raise web.HTTPBadRequest(text="Invalid order")
    request.app[MANAGER].reorder(tab_ids)
    return web.json_response({})


async def post_key(request: web.Request) -> web.Response:
    manager = request.app[MANAGER]
    tab = manager.find(request.match_info["id"])
    key = (await read_json(request)).get("key")
    if not isinstance(key, str) or key not in ALLOWED_KEYS:
        raise web.HTTPBadRequest(text="Key not allowed")
    await manager.terminals.press_key(tab.id, key)
    return web.json_response({})


async def write_part(part: BodyPartReader, path: Path) -> None:
    size = 0
    with path.open("wb") as file:
        while chunk := await part.read_chunk(UPLOAD_CHUNK_BYTES):
            size += len(chunk)
            if size > MAX_UPLOAD_BYTES:
                raise web.HTTPRequestEntityTooLarge(MAX_UPLOAD_BYTES, size)
            file.write(chunk)


async def save_upload(part: BodyPartReader, path: Path) -> None:
    try:
        await write_part(part, path)
    except BaseException:
        path.unlink(missing_ok=True)
        raise


async def post_upload(request: web.Request) -> web.Response:
    manager = request.app[MANAGER]
    tab = manager.find(request.match_info["id"])
    if request.content_type != "multipart/form-data":
        raise web.HTTPBadRequest(text="No file")
    part = await (await request.multipart()).next()
    if not isinstance(part, BodyPartReader) or part.name != "file":
        raise web.HTTPBadRequest(text="No file")
    manager.delete_old_uploads()
    path = manager.upload_path(part.filename or "")
    await save_upload(part, path)
    await manager.terminals.type_text(tab.id, f"{path} ")
    return web.json_response({"path": str(path)})


async def internal_wake(request: web.Request) -> web.Response:
    await request.app[MANAGER].wake(request.match_info["id"])
    return web.Response()


async def internal_close(request: web.Request) -> web.Response:
    await request.app[MANAGER].close(request.match_info["id"])
    return web.Response()


async def internal_exited(request: web.Request) -> web.Response:
    request.app[MANAGER].program_exited(request.match_info["id"])
    return web.Response()


async def internal_event(request: web.Request) -> web.Response:
    event = await read_json(request)
    request.app[MANAGER].handle_claude_event(request.match_info["id"], event)
    return web.Response()


def create_app(manager: TabManager) -> web.Application:
    app = web.Application(
        middlewares=[block_cross_site_writes, translate_errors],
        client_max_size=MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES,
    )
    app[MANAGER] = manager
    tab_id = f"{{id:{TAB_ID_PATTERN}}}"
    app.add_routes(
        [
            web.get("/api/state", get_state),
            web.post("/api/tabs", post_tab),
            web.put("/api/order", put_order),
            web.patch(f"/api/tabs/{tab_id}", patch_tab),
            web.delete(f"/api/tabs/{tab_id}", delete_tab),
            web.post(f"/api/tabs/{tab_id}/key", post_key),
            web.post(f"/api/tabs/{tab_id}/upload", post_upload),
            # nginx does not forward /internal/, so only processes in this container reach it.
            web.post(f"/internal/wake/{tab_id}", internal_wake),
            web.post(f"/internal/close/{tab_id}", internal_close),
            web.post(f"/internal/exited/{tab_id}", internal_exited),
            web.post(f"/internal/event/{tab_id}", internal_event),
        ]
    )

    async def start_manager(_: web.Application) -> None:
        await manager.startup()

    app.on_startup.append(start_manager)
    return app


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="[tabs] %(levelname)s %(message)s")
    settings = Settings(
        data_dir=Path("/data"),
        default_folder=os.environ["CTP_DEFAULT_FOLDER"],
        default_kind=Kind(os.environ["CTP_DEFAULT_KIND"]),
    )
    notify = phone_notifier(
        os.environ.get("CTP_NOTIFY_SERVICE", ""), os.environ.get("SUPERVISOR_TOKEN", "")
    )
    manager = TabManager(settings, TmuxTerminals(), notify)
    web.run_app(create_app(manager), host=LISTEN_HOST, port=LISTEN_PORT, access_log=None)


if __name__ == "__main__":
    main()

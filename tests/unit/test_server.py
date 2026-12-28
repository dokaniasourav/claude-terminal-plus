import asyncio
import json
import os
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest
import server
from aiohttp import FormData, web
from aiohttp.test_utils import TestClient
from server import Kind, Settings, Status, Tab, TabManager, TmuxError

WRITE_HEADERS = {"X-CTP": "1"}
SESSION_ID = "0f0f0f0f-1111-2222-3333-444444444444"
Client = TestClient[web.Request, web.Application]
ClientFactory = Callable[[web.Application], Awaitable[Client]]


@dataclass
class FakeTerminals:
    sessions: set[str] = field(default_factory=set)
    folders: dict[str, str] = field(default_factory=dict)
    keys: list[tuple[str, str]] = field(default_factory=list)
    typed: list[tuple[str, str]] = field(default_factory=list)
    is_broken: bool = False

    async def running(self) -> set[str]:
        return set(self.sessions)

    async def start(self, tab: Tab, folder: str) -> None:
        await asyncio.sleep(0)
        if self.is_broken:
            raise TmuxError
        assert tab.id not in self.sessions, "started twice"
        self.sessions.add(tab.id)
        self.folders[tab.id] = folder

    async def stop(self, tab_id: str) -> None:
        self.sessions.discard(tab_id)

    async def press_key(self, tab_id: str, key: str) -> None:
        self.keys.append((tab_id, key))

    async def type_text(self, tab_id: str, text: str) -> None:
        self.typed.append((tab_id, text))


@dataclass
class Fixture:
    settings: Settings
    terminals: FakeTerminals = field(default_factory=FakeTerminals)
    messages: list[str] = field(default_factory=list)
    now: float = 1_000_000_000.0
    manager: TabManager = field(init=False)

    def __post_init__(self) -> None:
        self.manager = self.new_manager()

    def new_manager(self) -> TabManager:
        async def notify(message: str) -> None:
            self.messages.append(message)

        return TabManager(self.settings, self.terminals, notify, clock=lambda: self.now)

    @property
    def first_id(self) -> str:
        return self.manager.tabs[0].id

    async def status(self, tab_id: str) -> str:
        tabs = (await self.manager.snapshot())["tabs"]
        return str(next(tab["status"] for tab in tabs if tab["id"] == tab_id))

    async def event(self, name: str, **details: str) -> None:
        self.manager.handle_claude_event(self.first_id, {"hook_event_name": name, **details})
        await asyncio.sleep(0)


@pytest.fixture
def fixture(tmp_path: Path) -> Fixture:
    return Fixture(Settings(tmp_path / "data", str(tmp_path), Kind.CLAUDE))


@pytest.fixture
async def client(fixture: Fixture, aiohttp_client: ClientFactory) -> Client:
    return await aiohttp_client(server.create_app(fixture.manager))


async def test_first_start_opens_one_claude_tab(fixture: Fixture) -> None:
    await fixture.manager.startup()
    assert [(tab.name, tab.kind) for tab in fixture.manager.tabs] == [("Claude 1", Kind.CLAUDE)]
    assert fixture.terminals.sessions == {fixture.first_id}


async def test_restart_restores_tabs_and_starts_only_the_first(fixture: Fixture) -> None:
    await fixture.manager.startup()
    second = await fixture.manager.create(Kind.SHELL, "")
    before = list(fixture.manager.tabs)

    fixture.terminals.sessions.clear()
    fixture.manager = fixture.new_manager()
    await fixture.manager.startup()

    assert fixture.manager.tabs == before
    assert fixture.terminals.sessions == {fixture.first_id}
    assert await fixture.status(second.id) == Status.SLEEPING


@pytest.mark.parametrize(
    "content",
    [
        "not json",
        "[1]",
        '[{"id": "t00000000"}]',
        '[{"id":"../x","name":"","kind":"shell","cwd":""}]',
    ],
)
async def test_unreadable_state_is_kept_and_replaced(fixture: Fixture, content: str) -> None:
    fixture.settings.data_dir.mkdir()
    fixture.settings.state_file.write_text(content)
    await fixture.manager.startup()
    assert len(fixture.manager.tabs) == 1
    assert (fixture.settings.data_dir / "tabs.bad.json").read_text() == content


async def test_startup_survives_a_terminal_that_does_not_start(fixture: Fixture) -> None:
    fixture.terminals.is_broken = True
    await fixture.manager.startup()
    assert await fixture.status(fixture.first_id) == Status.SLEEPING


async def test_failed_new_tab_is_not_kept(fixture: Fixture) -> None:
    await fixture.manager.startup()
    fixture.terminals.is_broken = True
    with pytest.raises(TmuxError):
        await fixture.manager.create(Kind.SHELL, "")
    assert len(fixture.manager.tabs) == 1


async def test_simultaneous_opens_start_a_tab_once(fixture: Fixture) -> None:
    await fixture.manager.startup()
    fixture.terminals.sessions.clear()
    await asyncio.gather(*(fixture.manager.wake(fixture.first_id) for _ in range(5)))
    assert fixture.terminals.sessions == {fixture.first_id}


async def test_deleted_folder_falls_back_to_the_default(fixture: Fixture, tmp_path: Path) -> None:
    await fixture.manager.startup()
    folder = tmp_path / "project"
    folder.mkdir()
    tab = await fixture.manager.create(Kind.CLAUDE, str(folder))
    assert fixture.terminals.folders[tab.id] == str(folder)
    fixture.terminals.sessions.clear()
    folder.rmdir()
    await fixture.manager.wake(tab.id)
    assert fixture.terminals.folders[tab.id] == str(tmp_path)


async def test_status_follows_claude(fixture: Fixture) -> None:
    await fixture.manager.startup()
    for name, expected in [
        ("SessionStart", Status.IDLE),
        ("UserPromptSubmit", Status.WORKING),
        ("Notification", Status.WAITING),
        ("PostToolUse", Status.WORKING),
        ("Stop", Status.DONE),
        ("SomethingNew", Status.DONE),
    ]:
        await fixture.event(name)
        assert await fixture.status(fixture.first_id) == expected
    await fixture.event("Notification", notification_type="idle_prompt")
    assert await fixture.status(fixture.first_id) == Status.DONE
    fixture.manager.program_exited(fixture.first_id)
    assert await fixture.status(fixture.first_id) == Status.IDLE


async def test_notifies_only_while_the_panel_is_closed(fixture: Fixture) -> None:
    await fixture.manager.startup()
    await fixture.manager.snapshot()
    await fixture.event("Notification")
    assert fixture.messages == []
    fixture.now += server.PANEL_CLOSED_AFTER_SECONDS
    await fixture.event("Notification")
    assert fixture.messages == ["Claude 1 needs your input"]


@pytest.mark.parametrize(
    ("duration", "expected"),
    [(server.LONG_TASK_SECONDS - 1, []), (server.LONG_TASK_SECONDS, ["Claude 1 has finished"])],
)
async def test_notifies_when_a_long_task_finishes(
    fixture: Fixture, duration: int, expected: list[str]
) -> None:
    await fixture.manager.startup()
    await fixture.event("UserPromptSubmit")
    fixture.now += duration
    await fixture.event("PostToolUse")
    await fixture.event("Stop")
    assert fixture.messages == expected


async def test_remembers_the_session_of_a_resumed_tab(fixture: Fixture) -> None:
    await fixture.manager.startup()
    tab = await fixture.manager.create(Kind.RESUME, "")
    session_file = fixture.settings.sessions_dir / f"{tab.id}.session"
    fixture.manager.handle_claude_event(tab.id, {"session_id": "../../etc/passwd"})
    assert not session_file.exists()
    fixture.manager.handle_claude_event(tab.id, {"session_id": SESSION_ID})
    assert session_file.read_text() == SESSION_ID
    assert tab.kind is Kind.CLAUDE
    await fixture.manager.close(tab.id)
    assert not session_file.exists()


async def test_old_uploads_are_deleted(fixture: Fixture) -> None:
    uploads = fixture.settings.uploads_dir
    uploads.mkdir(parents=True)
    for name, age in [("old", server.UPLOAD_LIFETIME_SECONDS + 1), ("new", 60)]:
        (uploads / name).touch()
        os.utime(uploads / name, (fixture.now - age, fixture.now - age))
    await fixture.manager.startup()
    assert [file.name for file in uploads.iterdir()] == ["new"]


async def test_api_creates_renames_reorders_and_closes(client: Client, fixture: Fixture) -> None:
    first_id = fixture.first_id
    response = await client.post("/api/tabs", json={"kind": "shell"}, headers=WRITE_HEADERS)
    second_id = (await response.json())["id"]
    path = f"/api/tabs/{second_id}"
    assert (await client.patch(path, json={"name": " x" * 50}, headers=WRITE_HEADERS)).ok
    order = {"ids": [second_id, "unknown", first_id]}
    assert (await client.put("/api/order", json=order, headers=WRITE_HEADERS)).ok

    state = await (await client.get("/api/state")).json()
    assert [tab["id"] for tab in state["tabs"]] == [second_id, first_id]
    assert len(state["tabs"][0]["name"]) == server.MAX_NAME_LENGTH
    assert json.loads(fixture.settings.state_file.read_text())[0]["id"] == second_id

    assert (await client.delete(path, headers=WRITE_HEADERS)).ok
    assert (await client.delete(path, headers=WRITE_HEADERS)).status == 404
    assert fixture.terminals.sessions == {first_id}


async def test_api_limits_the_number_of_tabs(client: Client) -> None:
    statuses = [
        (await client.post("/api/tabs", json={"kind": "shell"}, headers=WRITE_HEADERS)).status
        for _ in range(server.MAX_TABS)
    ]
    assert statuses == [200] * (server.MAX_TABS - 1) + [409]


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "/api/tabs", []),
        ("POST", "/api/tabs", {"kind": "root"}),
        ("POST", "/api/tabs", {"kind": ["shell"]}),
        ("POST", "/api/tabs", {"kind": "shell", "cwd": 1}),
        ("POST", "/api/tabs", {"kind": "shell", "cwd": "/no/such/folder"}),
        ("POST", "/api/tabs", {"kind": "shell", "cwd": "."}),
        ("POST", "/api/tabs", {"kind": "shell", "cwd": "/\0"}),
        ("PATCH", "/api/tabs/{id}", {"name": "  "}),
        ("PATCH", "/api/tabs/{id}", {"name": None}),
        ("PUT", "/api/order", {"ids": "abc"}),
        ("PUT", "/api/order", {"ids": [[]]}),
        ("POST", "/api/tabs/{id}/key", {"key": "C-b"}),
        ("POST", "/api/tabs/{id}/key", {"key": []}),
        ("POST", "/api/tabs/{id}/upload", {}),
    ],
)
async def test_api_rejects_bad_input(
    client: Client, fixture: Fixture, method: str, path: str, body: Any
) -> None:
    url = path.replace("{id}", fixture.first_id)
    response = await client.request(method, url, json=body, headers=WRITE_HEADERS)
    assert response.status == 400
    assert len(fixture.manager.tabs) == 1


async def test_api_rejects_text_that_is_not_json(client: Client) -> None:
    response = await client.post("/api/tabs", data="{", headers=WRITE_HEADERS)
    assert response.status == 400


async def test_writes_need_the_header(client: Client, fixture: Fixture) -> None:
    assert (await client.delete(f"/api/tabs/{fixture.first_id}")).status == 403
    assert len(fixture.manager.tabs) == 1


async def test_tmux_failure_is_reported(client: Client, fixture: Fixture) -> None:
    fixture.terminals.is_broken = True
    response = await client.post("/api/tabs", json={"kind": "shell"}, headers=WRITE_HEADERS)
    assert (response.status, await response.text()) == (500, "The terminal did not respond")


async def test_key_reaches_the_terminal(client: Client, fixture: Fixture) -> None:
    path = f"/api/tabs/{fixture.first_id}/key"
    assert (await client.post(path, json={"key": "C-c"}, headers=WRITE_HEADERS)).ok
    assert fixture.terminals.keys == [(fixture.first_id, "C-c")]


def upload_form(name: str, content: bytes, field_name: str = "file") -> FormData:
    form = FormData(quote_fields=False)
    form.add_field(field_name, content, filename=name)
    return form


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("photo.png", "photo.png"),
        ("../../etc/passwd", "_.._etc_passwd"),
        ("a b;$(x).txt", "a_b_x_.txt"),
        ("...", "file"),
        ("x" * 200, "x" * server.MAX_FILE_NAME_LENGTH),
    ],
)
async def test_upload_is_saved_under_a_safe_name(
    client: Client, fixture: Fixture, name: str, expected: str
) -> None:
    path = f"/api/tabs/{fixture.first_id}/upload"
    response = await client.post(path, data=upload_form(name, b"content"), headers=WRITE_HEADERS)
    saved = Path((await response.json())["path"])
    assert saved.parent == fixture.settings.uploads_dir
    assert re.fullmatch(r"\d{8}-\d{6}-[0-9a-f]{4}-" + re.escape(expected), saved.name)
    assert saved.read_bytes() == b"content"
    assert fixture.terminals.typed == [(fixture.first_id, f"{saved} ")]


async def test_oversized_upload_leaves_no_file(
    client: Client, fixture: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(server, "MAX_UPLOAD_BYTES", 10)
    path = f"/api/tabs/{fixture.first_id}/upload"
    form = upload_form("exact", bytes(10))
    assert (await client.post(path, data=form, headers=WRITE_HEADERS)).ok
    form = upload_form("too-big", bytes(11))
    assert (await client.post(path, data=form, headers=WRITE_HEADERS)).status == 413
    assert len(list(fixture.settings.uploads_dir.iterdir())) == 1


async def test_upload_needs_the_file_field(client: Client, fixture: Fixture) -> None:
    form = upload_form("x", b"x", field_name="other")
    path = f"/api/tabs/{fixture.first_id}/upload"
    assert (await client.post(path, data=form, headers=WRITE_HEADERS)).status == 400


async def test_internal_routes(client: Client, fixture: Fixture) -> None:
    tab_id = fixture.first_id
    event = {"hook_event_name": "UserPromptSubmit"}
    assert (await client.post(f"/internal/event/{tab_id}", json=event)).ok
    assert await fixture.status(tab_id) == Status.WORKING
    assert (await client.post(f"/internal/exited/{tab_id}")).ok
    assert await fixture.status(tab_id) == Status.IDLE
    assert (await client.post(f"/internal/wake/{tab_id}")).ok
    assert (await client.post(f"/internal/close/{tab_id}")).ok
    assert (await client.post(f"/internal/wake/{tab_id}")).status == 404
    assert (await client.post("/internal/wake/t1;reboot")).status == 404


@pytest.mark.parametrize("service", ["phone", "notify.phone"])
async def test_phone_notification_request(
    aiohttp_client: ClientFactory, monkeypatch: pytest.MonkeyPatch, service: str
) -> None:
    received: list[tuple[str, str, Any]] = []

    async def receive(request: web.Request) -> web.Response:
        received.append(
            (request.path, request.headers["Authorization"], (await request.json())["message"])
        )
        return web.Response()

    app = web.Application()
    app.router.add_post("/{service}", receive)
    supervisor = await aiohttp_client(app)
    monkeypatch.setattr(server, "NOTIFY_URL", str(supervisor.make_url("/")))
    await server.phone_notifier(service, "secret")("hello")
    assert received == [("/phone", "Bearer secret", "hello")]


async def test_failed_phone_notification_is_only_logged(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(server, "NOTIFY_URL", "http://127.0.0.1:1/")
    await server.phone_notifier("phone", "secret")("hello")
    assert "notification failed" in caplog.text
    assert "secret" not in caplog.text


@pytest.mark.parametrize(("service", "token"), [("", "t"), ("../x", "t"), ("phone", "")])
async def test_no_notification_without_valid_settings(
    monkeypatch: pytest.MonkeyPatch, service: str, token: str
) -> None:
    monkeypatch.delattr(server, "ClientSession")
    await server.phone_notifier(service, token)("hello")

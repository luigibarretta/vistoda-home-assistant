"""Old motion recordings are removed only when asked, and nothing else ever is."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from release_flow_support import framework
from test_blink_auto_backup import ws_fixture


def recording(recording_id, days_old, trigger="motion", status="ready"):
    made = datetime.now(UTC) - timedelta(days=days_old)
    # The provider writes nanoseconds and a "Z".
    item = {
        "recording_id": recording_id,
        "status": status,
        "camera": "front",
        "requested_at": made.strftime("%Y-%m-%dT%H:%M:%S.177465266Z"),
    }
    return item | ({"trigger": trigger} if trigger else {})


def provider(*pages):
    async def get_json(path):
        page = int(path.split("page=")[1].split("&")[0])
        return {"recordings": pages[page - 1], "pagination": {"has_next": page < len(pages)}}

    return SimpleNamespace(get_json=AsyncMock(side_effect=get_json), delete=AsyncMock())


def deleted(client):
    return [call.args[0].rsplit("/", 1)[1] for call in client.delete.await_args_list]


def retention_fixture(monkeypatch, client, **options):
    env = framework(monkeypatch)
    module = env.load("blink_retention")
    env.hass.data = {"blink_live_bridge": {"runtime": SimpleNamespace(client=client)}}
    return env, module, SimpleNamespace(options=options, entry_id="e")


async def test_only_old_motion_recordings_are_removed_across_pages(monkeypatch):
    client = provider(
        [recording("new", 1), recording("old", 8), recording("manual", 30, trigger=None)],
        [
            recording("older", 40, status="failed"),
            recording("running", 9, status="recording"),
            recording("odd", 9) | {"requested_at": "yesterday"},
        ],
    )
    env, module, entry = retention_fixture(monkeypatch, client, blink_retention_days=7)
    assert await module.async_prune(env.hass, entry) == 2
    assert deleted(client) == ["old", "older"]


async def test_nothing_is_read_or_removed_unless_enabled(monkeypatch):
    client = provider([recording("old", 99)])
    for options in (
        {},
        {"blink_retention_days": 0},
        {"blink_retention_days": 2},
        {"blink_retention_days": 7, "blink_use_local_ha": False},
    ):
        env, module, entry = retention_fixture(monkeypatch, client, **options)
        assert await module.async_prune(env.hass, entry) == 0
    client.get_json.assert_not_awaited()
    client.delete.assert_not_awaited()


async def test_choosing_an_age_needs_an_administrator_and_applies_at_once(monkeypatch):
    env, module, entry, connection = ws_fixture(monkeypatch, admin=False)
    env.hass.config_entries.async_update_entry = Mock()
    message = {"id": 1, "entry_id": entry.entry_id, "days": 3}
    await module.ws_set_retention(env.hass, connection, message)
    assert connection.send_error.call_args.args[1] == "unauthorized"
    env.hass.config_entries.async_update_entry.assert_not_called()

    env, module, entry, connection = ws_fixture(monkeypatch)
    env.hass.config_entries.async_update_entry = Mock(
        side_effect=lambda target, options: setattr(target, "options", options)
    )
    client = provider([recording("old", 5), recording("new", 1)])
    env.hass.data = {"blink_live_bridge": {"runtime": SimpleNamespace(client=client)}}
    await module.ws_set_retention(env.hass, connection, message)
    assert connection.send_result.call_args.args[1] == {"retention_days": 3, "removed": 1}
    assert deleted(client) == ["old"] and entry.options["blink_retention_days"] == 3

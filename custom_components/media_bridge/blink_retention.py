"""Optional removal of old motion recordings from the Blink app's own archive.

Off unless an administrator picks an age. Only recordings started by motion are removed:
a recording made with REC was wanted by someone and stays until deleted by hand.
"""

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from .backup_storage import archive_features
from .const import DOMAIN
from .recording_backup import LOCK_KEY

CONF_RETENTION_DAYS = "blink_retention_days"
RETENTION_CHOICES = (0, 1, 3, 7, 14, 30)
PAGE_SIZE = 50
MAX_PAGES = 100
_LOGGER = logging.getLogger(__name__)


def retention_days(options) -> int:
    """The chosen age in days; 0 (also for anything unexpected) keeps everything."""
    days = options.get(CONF_RETENTION_DAYS, 0)
    return days if days in RETENTION_CHOICES else 0


def async_setup(hass, entry) -> None:
    """Check once after startup and then hourly; unload stops both."""
    from homeassistant.helpers.event import async_track_time_interval

    async def tick(_now=None):
        try:
            await async_prune(hass, entry)
        except Exception:  # The provider client raises its own error types.
            _LOGGER.warning("Old Blink recordings could not be removed; will retry")

    entry.async_on_unload(async_track_time_interval(hass, tick, timedelta(hours=1)))
    entry.async_create_background_task(hass, tick(), f"Vistoda retention {entry.entry_id}")


async def async_prune(hass, entry) -> int:
    """Delete motion recordings older than the chosen age; return how many."""
    days = retention_days(entry.options)
    runtime = hass.data.get("blink_live_bridge", {}).get("runtime")
    if not days or runtime is None or not archive_features(entry.options)["local_ha"]:
        return 0
    limit = datetime.now(UTC) - timedelta(days=days)
    # Shared with the backups, so a recording is never removed while being copied.
    lock = hass.data.setdefault(DOMAIN, {}).setdefault(LOCK_KEY, asyncio.Lock())
    async with lock, asyncio.timeout(300):
        # Collect first: deleting shifts the later recordings to earlier pages.
        expired = await _expired(runtime.client, limit)
        for recording_id in expired:
            await runtime.client.delete(f"/v1/recordings/{recording_id}")
    if expired:
        _LOGGER.info("Removed %s Blink motion recordings older than %s days", len(expired), days)
    return len(expired)


async def _expired(client, limit: datetime) -> list[str]:
    found: list[str] = []
    for page in range(1, MAX_PAGES + 1):
        batch = await client.get_json(f"/v1/recordings?page={page}&page_size={PAGE_SIZE}")
        recordings, pagination = batch.get("recordings"), batch.get("pagination")
        if not isinstance(recordings, list) or not isinstance(pagination, dict):
            raise ValueError("invalid local recording page")
        found += [item["recording_id"] for item in recordings if _is_expired(item, limit)]
        if not pagination.get("has_next", False):
            break
    return found


def _is_expired(item, limit: datetime) -> bool:
    """An unreadable entry is kept: when in doubt, nothing is deleted."""
    if not isinstance(item, dict) or item.get("trigger") != "motion":
        return False
    if item.get("status") not in {"ready", "failed"}:
        return False
    try:
        made = datetime.fromisoformat(str(item.get("requested_at")))
        return bool(str(item.get("recording_id", ""))) and made < limit
    except (TypeError, ValueError):
        return False

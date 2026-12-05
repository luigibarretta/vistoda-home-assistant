"""One small still per Blink HA-local recording, so the list shows what happened.

The still is decoded from the recording itself and kept in memory only: nothing new is
written to disk.
"""

import asyncio
from collections import OrderedDict

from aiohttp import web
from homeassistant.components.http import HomeAssistantView

from .blink_playback import SAFE_ID, read_recording
from .const import DOMAIN
from .ts_still import jpeg_from_ts

CACHE_SIZE = 200
CACHE_KEY = "blink_thumbnails"
LOCK_KEY = "blink_thumbnail_lock"


class BlinkRecordingThumbnail(HomeAssistantView):
    """The still of one recording in the Blink app's archive."""

    url = "/api/media_bridge/blink/recordings/{recording_id}/thumbnail.jpg"
    name = "api:media_bridge:blink-recording-thumbnail"
    requires_auth = True

    async def get(self, request: web.Request, recording_id: str) -> web.Response:
        hass = request.app["hass"]
        if not SAFE_ID.fullmatch(recording_id):
            raise web.HTTPNotFound
        store = hass.data.setdefault(DOMAIN, {})
        cache = store.setdefault(CACHE_KEY, OrderedDict())
        # One at a time: a page of rows must not decode in parallel on a small host.
        async with store.setdefault(LOCK_KEY, asyncio.Lock()):
            if recording_id not in cache:
                data = await read_recording(hass, recording_id)
                try:
                    cache[recording_id] = await hass.async_add_executor_job(jpeg_from_ts, data)
                except ValueError as error:
                    raise web.HTTPUnsupportedMediaType from error
                while len(cache) > CACHE_SIZE:
                    cache.popitem(last=False)
            image = cache[recording_id]
        return web.Response(
            body=image,
            content_type="image/jpeg",
            headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"},
        )

"""Each recording gets a small still decoded from its own video."""

import io

import pytest
from test_ts_remux import synthetic_ts

av = pytest.importorskip("av")

from custom_components.media_bridge import ts_still  # noqa: E402


def test_a_recording_gives_a_small_jpeg(tmp_path):
    jpeg = ts_still.jpeg_from_ts(synthetic_ts(tmp_path, frames=40).read_bytes())
    assert jpeg.startswith(b"\xff\xd8\xff")
    with av.open(io.BytesIO(jpeg), format="mjpeg") as image:
        frame = next(image.decode(video=0))
    assert (frame.width, frame.height) == (320, 240)


def test_a_recording_shorter_than_the_offset_still_gives_one(tmp_path):
    jpeg = ts_still.jpeg_from_ts(synthetic_ts(tmp_path, frames=5).read_bytes())
    assert jpeg.startswith(b"\xff\xd8\xff")


def test_unreadable_input_is_refused():
    with pytest.raises(ValueError):
        ts_still.jpeg_from_ts(b"G" * 188 * 4)

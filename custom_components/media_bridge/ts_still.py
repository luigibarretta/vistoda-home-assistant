"""A small JPEG of an MPEG-TS recording, decoded with PyAV (shipped with Home Assistant)."""

import io
from fractions import Fraction

WIDTH = 320
# The first pictures of a live view are often dark or still adjusting.
SECONDS_IN = 2.0


def jpeg_from_ts(data: bytes) -> bytes:
    """A JPEG of the picture about two seconds in, or of the last one before that.

    Raises ValueError when no picture of the recording can be decoded.
    """
    try:
        import av
    except ImportError as error:
        raise ValueError("PyAV is not available") from error
    try:
        with av.open(io.BytesIO(data), mode="r", format="mpegts") as incoming:
            if not incoming.streams.video:
                raise ValueError("recording has no video")
            frame = _pick(av, incoming, incoming.streams.video[0])
            return _encode(av, frame)
    except av.FFmpegError as error:
        raise ValueError("recording could not be decoded") from error


def _pick(av, incoming, stream):
    chosen = first = None
    for packet in incoming.demux(stream):
        if packet.is_corrupt:
            continue
        try:
            frames = packet.decode()
        except av.InvalidDataError:
            continue  # A damaged picture: take a later one.
        for frame in frames:
            chosen = frame
            if frame.time is None:
                continue
            first = frame.time if first is None else first
            if frame.time - first >= SECONDS_IN:
                return frame
    if chosen is None:
        raise ValueError("recording has no decodable picture")
    return chosen


def _encode(av, frame) -> bytes:
    height = max(2, round(frame.height * WIDTH / frame.width / 2) * 2)
    small = frame.reformat(width=WIDTH, height=height, format="yuvj420p")
    small.pts = None
    encoder = av.CodecContext.create("mjpeg", "w")
    encoder.width, encoder.height, encoder.pix_fmt = WIDTH, height, "yuvj420p"
    encoder.time_base = Fraction(1, 25)
    return b"".join(bytes(packet) for packet in encoder.encode(small) + encoder.encode(None))

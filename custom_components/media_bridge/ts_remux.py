"""Browser-playable MP4 from MPEG-TS recordings, copied packet by packet (no re-encoding).

Browsers cannot play raw MPEG-TS in a <video> tag. Home Assistant already ships PyAV for
its stream component, so the panel converts a recording to MP4 on demand. The index goes
first (`faststart`) so playback starts before the whole file is downloaded.

A recording of a live stream does not start where a player expects: its timestamps are the
live session's clock (it can start "at 18 s"), and it begins in the middle of a group of
pictures, so the video cannot be shown until the next key frame while the audio already runs.
The MP4 therefore starts at the first video key frame, for audio and video alike, from zero.

The stream can also arrive damaged (a piece of a picture lost on the way). Software decoders
hide it, but hardware decoders in browsers stop playing there. The damaged picture and the
ones built on it are left out, up to the next key frame: the image pauses for a moment.
A recording also stops in mid-stream, so its last picture may be cut short without any
mark: it is never copied.
"""

import io
import tempfile
from fractions import Fraction
from pathlib import Path

MP4_OPTIONS = {"movflags": "faststart"}
MAX_REMUX_BYTES = 192 * 1024 * 1024


def _first_key_frame(incoming, video) -> tuple[Fraction, Fraction] | None:
    """(shown at, decoded at) of the first video key frame, in seconds.

    With B-frames a picture is decoded before it is shown, so the clock starts at the decode time.
    """
    for packet in incoming.demux(video):
        if packet.pts is not None and packet.is_keyframe:
            shown = packet.pts * video.time_base
            return shown, (packet.dts if packet.dts is not None else packet.pts) * video.time_base
    return None


def _decodable(packet, state: dict) -> bool:
    """False before the first key frame, and from a damaged picture to the next key frame.

    FFmpeg may mark the picture just before the damaged one, so the one after a marked
    picture is never trusted either, even when it is a key frame.
    """
    suspect, state["suspect"] = state.get("suspect", False), packet.is_corrupt
    if packet.is_corrupt or suspect:
        state["key"] = False
        return False
    state["key"] = state["key"] or packet.is_keyframe
    return state["key"]


def _wanted(packet, cut: Fraction, state: dict) -> bool:
    """Whether a packet belongs in the MP4 (`state["key"]`: the video is decodable here)."""
    if packet.dts is None or packet.pts is None or packet.size == 0:
        return False
    stream = packet.stream
    if stream.type == "video" and not _decodable(packet, state):
        return False
    return packet.pts * stream.time_base >= cut


def _shift(packet, origin: Fraction) -> bool:
    """Make `origin` time zero; False for a packet that would end up before it."""
    offset = round(origin / packet.stream.time_base)
    packet.pts -= offset
    packet.dts -= offset
    return packet.dts >= 0


def _copy(incoming, wanted, out, mapping, cut: Fraction, origin: Fraction) -> None:
    """Mux the wanted packets, holding each picture back until the next one has arrived."""
    state = {"key": False}
    held = None
    for packet in incoming.demux(*wanted):
        if not _wanted(packet, cut, state) or not _shift(packet, origin):
            continue
        video = packet.stream.type == "video"
        packet.stream = mapping[packet.stream.index]
        if video:
            packet, held = held, packet
        if packet is not None:
            out.mux(packet)


def ts_to_mp4(source: bytes | Path) -> bytes:
    """Return an MP4 holding the first video and audio track of a TS recording.

    Raises ValueError when the input has no playable video or cannot be read.
    """
    try:
        import av
    except ImportError as error:  # See required_modules: Home Assistant installs it on demand.
        raise ValueError("PyAV is not installed") from error

    if isinstance(source, bytes):
        size = len(source)
        handle = io.BytesIO(source)
    else:
        size = source.stat().st_size
        handle = str(source)
    if size > MAX_REMUX_BYTES:
        raise ValueError("recording is too large to convert")
    try:
        with tempfile.TemporaryDirectory(prefix="vistoda-remux-") as scratch:
            target = Path(scratch) / "playback.mp4"
            with av.open(handle, mode="r", format="mpegts") as incoming:
                video = [s for s in incoming.streams if s.type == "video"][:1]
                audio = [s for s in incoming.streams if s.type == "audio"][:1]
                if not video:
                    raise ValueError("recording has no video")
                key = _first_key_frame(incoming, video[0])
                indices = [s.index for s in video + audio]  # Stream objects die with the container.
            if key is None:
                raise ValueError("recording has no key frame")
            cut, origin = key
            if isinstance(handle, io.BytesIO):
                handle.seek(0)
            with av.open(handle, mode="r", format="mpegts") as incoming:
                wanted = [incoming.streams[index] for index in indices]
                with av.open(str(target), mode="w", format="mp4", options=MP4_OPTIONS) as out:
                    mapping = {s.index: out.add_stream_from_template(s) for s in wanted}
                    _copy(incoming, wanted, out, mapping, cut, origin)
            return target.read_bytes()
    except av.FFmpegError as error:
        raise ValueError("recording could not be converted") from error

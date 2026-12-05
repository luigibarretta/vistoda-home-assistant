export function recordingCommand(config, action) {
  const namespace = config.provider === "blink" ? "blink_live_bridge" : "media_bridge/ezviz";
  const message = { type: `${namespace}/recordings/${action}` };
  if (config.provider === "blink" && ["create", "list"].includes(action)) {
    if (config.alias) message.alias = config.alias;
  }
  if (config.provider !== "blink") message.entry_id = config.entryId;
  return message;
}

export function recordingMediaPath(config, recordingId, playback = false) {
  if (config.provider === "blink") {
    // The archive keeps MPEG-TS, which browsers cannot play: playback asks for MP4.
    return playback ? `/api/media_bridge/blink/recordings/${recordingId}/playback.mp4`
      : `/api/blink_live_bridge/v1/recordings/${recordingId}/media`;
  }
  const base = `/api/media_bridge/ezviz/recordings/${config.entryId}/${recordingId}`;
  return playback ? `${base}/playback.mp4` : base;
}

export function cameraRecordings(items, alias) {
  return items
    .filter((item) => !alias || item.camera === alias)
    .sort((left, right) => right.requested_at.localeCompare(left.requested_at));
}

/** Recording origin from the optional manifest `trigger`; absent means manual. */
export function recordingTrigger(item) { return item?.trigger === "motion" ? "motion" : "manual"; }

/** When the media was recorded: the card interval for microSD, else capture start. */
export function recordedAt(item) {
  return item?.source === "sd" && Number.isInteger(item.sd_start)
    ? item.sd_start * 1000 : item?.started_at || item?.requested_at;
}

/** Ids of every deletable recording on every page, honoring the camera and list filters. */
export async function allRecordingIds(fetchPage, alias, visible = (items) => items) {
  const ids = new Set();
  for (let page = 1; ; page += 1) {
    const result = await fetchPage(page, 100);
    visible(cameraRecordings(result.recordings || [], alias))
      .filter((item) => !["pending", "recording"].includes(item.status))
      .forEach((item) => ids.add(item.recording_id));
    if (!result.pagination?.has_next) return [...ids];
  }
}

// Stills of Blink HA-local recordings. The view needs authentication, so each one is
// fetched with the HA session and shown through an object URL, once per recording.
export class RecordingThumbnails {
  constructor(urls = globalThis.URL) { this._urls = urls; this._cache = new Map(); }

  /** The <img> for a row; it stays hidden when there is no still. */
  image(hass, recordingId, label, play) {
    const node = document.createElement("img");
    node.className = "thumbnail"; node.alt = label; node.title = label; node.hidden = true;
    node.addEventListener("click", play);
    this.source(hass, recordingId).then((url) => {
      if (url) { node.src = url; node.hidden = false; }
    });
    return node;
  }

  source(hass, recordingId) {
    if (!this._cache.has(recordingId)) this._cache.set(recordingId, this._load(hass, recordingId));
    return this._cache.get(recordingId);
  }

  async _load(hass, recordingId) {
    try {
      const response = await hass.fetchWithAuth(
        `/api/media_bridge/blink/recordings/${encodeURIComponent(recordingId)}/thumbnail.jpg`);
      if (response.ok) return this._urls.createObjectURL(await response.blob());
      // A recording without a decodable picture never gets one: do not ask again.
      if (response.status === 415) return "";
    } catch (_error) { /* Offline or restarting: ask again at the next render. */ }
    this._cache.delete(recordingId);
    return "";
  }

  clear() {
    for (const pending of this._cache.values()) {
      pending.then((url) => { if (url) this._urls.revokeObjectURL(url); });
    }
    this._cache.clear();
  }
}

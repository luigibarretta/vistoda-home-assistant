import assert from "node:assert/strict";
import test from "node:test";
import { RecordingThumbnails } from "../custom_components/media_bridge/frontend/provider-recording-thumbnails.js";

const urls = () => { const revoked = []; return { revoked,
  createObjectURL: () => "blob:1", revokeObjectURL: (url) => revoked.push(url) }; };
const hass = (...statuses) => { const paths = []; return { paths, fetchWithAuth: async (path) => {
  paths.push(path); const status = statuses[Math.min(paths.length, statuses.length) - 1];
  return { ok: status === 200, status, blob: async () => ({}) };
} }; };

test("a still is fetched once with the HA session and released on clear", async () => {
  const api = urls(), session = hass(200), thumbnails = new RecordingThumbnails(api);
  assert.equal(await thumbnails.source(session, "abc"), "blob:1");
  assert.equal(await thumbnails.source(session, "abc"), "blob:1");
  assert.deepEqual(session.paths, ["/api/media_bridge/blink/recordings/abc/thumbnail.jpg"]);
  thumbnails.clear(); await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(api.revoked, ["blob:1"]);
});

test("a recording with no picture is not asked again; a failure is retried", async () => {
  const thumbnails = new RecordingThumbnails(urls()), none = hass(415), later = hass(404, 200);
  await thumbnails.source(none, "a"); await thumbnails.source(none, "a");
  assert.equal(none.paths.length, 1);
  assert.equal(await thumbnails.source(later, "b"), "");
  assert.equal(await thumbnails.source(later, "b"), "blob:1");
});

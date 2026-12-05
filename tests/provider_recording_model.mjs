import assert from "node:assert/strict";
import test from "node:test";

const model = await import(new URL(
  "../custom_components/media_bridge/frontend/provider-recording-model.js",
  import.meta.url,
));
const bulkLists = await import(new URL(
  "../custom_components/media_bridge/frontend/provider-recording-bulk-lists.js",
  import.meta.url,
));

test("Blink and EZVIZ recording commands expose no provider credentials", () => {
  const blink = { provider: "blink", alias: "balcone" };
  const ezviz = { provider: "ezviz", alias: "front-door", entryId: "entry-1" };
  assert.deepEqual(model.recordingCommand(blink, "list"), {
    type: "blink_live_bridge/recordings/list", alias: "balcone",
  });
  assert.deepEqual(model.recordingCommand(blink, "create"), {
    type: "blink_live_bridge/recordings/create", alias: "balcone",
  });
  assert.deepEqual(model.recordingCommand(ezviz, "delete"), {
    type: "media_bridge/ezviz/recordings/delete", entry_id: "entry-1",
  });
});

test("recording inventories stay camera-scoped and newest first", () => {
  const items = [
    { camera: "balcone", requested_at: "2026-01-01T10:00:00Z" },
    { camera: "cucina", requested_at: "2026-01-03T10:00:00Z" },
    { camera: "balcone", requested_at: "2026-01-02T10:00:00Z" },
  ];
  assert.deepEqual(
    model.cameraRecordings(items, "balcone").map((item) => item.requested_at),
    ["2026-01-02T10:00:00Z", "2026-01-01T10:00:00Z"],
  );
});

test("signed media paths stay on Home Assistant", () => {
  assert.equal(
    model.recordingMediaPath({ provider: "blink" }, "id"),
    "/api/blink_live_bridge/v1/recordings/id/media",
  );
  assert.equal(
    model.recordingMediaPath({ provider: "blink" }, "id", true),
    "/api/media_bridge/blink/recordings/id/playback.mp4",
  );
  assert.equal(
    model.recordingMediaPath({ provider: "ezviz", entryId: "entry" }, "id"),
    "/api/media_bridge/ezviz/recordings/entry/id",
  );
  assert.equal(
    model.recordingMediaPath({ provider: "ezviz", entryId: "entry" }, "id", true),
    "/api/media_bridge/ezviz/recordings/entry/id/playback.mp4",
  );
});

test("bulk list membership is scoped, deduplicated, and credential-free", () => {
  const message = bulkLists.bulkMembershipCommand(
    { provider: "ezviz", entryId: "entry-1", api_token: "never-send" },
    ["list-a", "list-b", "list-a"],
    ["local:a", "local:b", "local:a"],
  );
  assert.deepEqual(message, {
    type: "media_bridge/provider/recording_lists/add_memberships",
    provider: "ezviz",
    entry_id: "entry-1",
    list_ids: ["list-a", "list-b"],
    recording_ids: ["local:a", "local:b"],
  });
  assert.equal(JSON.stringify(message).includes("never-send"), false);
});

test("select all walks every page and skips running or filtered recordings", async () => {
  const clip = (recording_id, camera = "yard", status = "ready") =>
    ({ recording_id, camera, status, requested_at: recording_id });
  const pages = [
    { recordings: [clip("a"), clip("b", "porch"), clip("c", "yard", "recording")], pagination: { has_next: true } },
    { recordings: [clip("d"), clip("e")], pagination: { has_next: false } },
  ];
  const asked = [];
  const fetchPage = async (page, size) => { asked.push([page, size]); return pages[page - 1]; };
  assert.deepEqual((await model.allRecordingIds(fetchPage, "yard")).sort(), ["a", "d", "e"]);
  assert.deepEqual(asked, [[1, 100], [2, 100]]);
  const listed = (items) => items.filter((item) => item.recording_id === "d");
  assert.deepEqual(await model.allRecordingIds(fetchPage, "", listed), ["d"]);
});

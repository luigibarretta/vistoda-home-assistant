import { copy } from "./panel-copy.js";
import { recordedAt, recordingTrigger } from "./provider-recording-model.js";
const STATUS = {
  pending: "In attesa", recording: "Registrazione in corso", ready: "Pronta", failed: "Non riuscita",
};

function button(icon, label, action, busy, className = "") {
  const node = document.createElement("button"); node.className = `icon-action ${className}`.trim();
  node.setAttribute("aria-label", label); node.title = label; node.dataset.tooltip = label;
  node.innerHTML = `<ha-icon icon="${icon}"></ha-icon>`;
  node.disabled = busy; node.addEventListener("click", action); return node;
}

export function recordingItem(item, context) {
  const row = document.createElement("article"); row.className = "item";
  row.dataset.selectionKey = item.recording_id;
  row.setAttribute("aria-selected", String(Boolean(context.selected)));
  const selector = document.createElement("label"); selector.className = "select-item";
  const checkbox = document.createElement("input"); checkbox.type = "checkbox";
  checkbox.checked = Boolean(context.selected); checkbox.disabled = context.busy || ["pending", "recording"].includes(item.status);
  checkbox.setAttribute("aria-label", copy(context, "Seleziona registrazione {p0}", { p0: item.recording_id }));
  checkbox.addEventListener("change", () => context.select(checkbox.checked));
  selector.append(checkbox);
  const date = new Date(recordedAt(item)).toLocaleString(context.hass?.locale?.language || "en");
  const size = item.bytes ? `${(item.bytes / 1024 / 1024).toFixed(1)} MB` : "—";
  const duration = item.actual_duration_seconds || item.requested_duration_seconds;
  const detail = document.createElement("div"); const title = document.createElement("strong");
  const camera = context.cameraNames?.[item.camera] || (context.provider === "blink" ? item.camera : "");
  title.textContent = camera ? `${camera} · ${date}` : date;
  const meta = document.createElement("div"); meta.className = "meta";
  meta.textContent = `${STATUS[item.status] ? copy(context, STATUS[item.status]) : item.status} · ${Number(duration).toFixed(1)} s · ${size}`;
  if (item.source === "sd") {
    const badge = document.createElement("span"); badge.className = "trigger-badge";
    badge.innerHTML = `<ha-icon icon="mdi:micro-sd"></ha-icon>`;
    badge.append("microSD"); meta.prepend(badge);
  }
  if (recordingTrigger(item) === "motion") {
    const badge = document.createElement("span"); badge.className = "trigger-badge";
    badge.innerHTML = `<ha-icon icon="mdi:motion-sensor"></ha-icon>`;
    badge.append(copy(context, "Movimento")); meta.prepend(badge);
  }
  if (context.provider === "blink" && item.status === "ready" && context.thumbnail) {
    detail.append(context.thumbnail());
  }
  detail.append(title, meta);
  const tags = context.tags?.(); if (tags) detail.append(tags);
  const actions = document.createElement("div"); actions.className = "item-actions";
  if (item.status === "ready") {
    // Blink keeps MPEG-TS, which the server converts to MP4 for playback.
    if (context.provider === "ezviz" || context.provider === "blink") {
      actions.append(button("mdi:play", copy(context, "Riproduci"), context.play, context.busy));
    }
    actions.append(button("mdi:download", copy(context, "Scarica"), context.download, context.busy));
    if (context.backupEnabled !== false) {
      actions.append(button("mdi:cloud-upload", copy(context, "Backup NFS"), context.backup, context.busy));
    }
    actions.append(button("mdi:playlist-plus", copy(context, "Aggiungi alle liste"), context.lists, context.busy));
  }
  if (!["pending", "recording"].includes(item.status)) {
    actions.append(button("mdi:delete-outline", copy(context, "Elimina"), context.remove, context.busy, "danger"));
  }
  row.append(selector, detail, actions);
  if (context.picker) row.append(context.picker);
  return row;
}

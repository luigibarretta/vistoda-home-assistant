import { copy, localizeCopy } from "./panel-copy.js";
import { BASE_STYLES } from "./panel-styles.js";
import { PROVIDER_RECORDING_STYLES } from "./provider-recording-styles.js";
import { recordingItem } from "./provider-recording-item.js";
import { ProviderRecordingListManager } from "./provider-recording-list-manager.js";
import { PROVIDER_LIST_STYLES, PROVIDER_LIST_TEMPLATE } from "./provider-recording-list-template.js";
import { ProviderRecordingBulkLists, PROVIDER_BULK_LIST_STYLES,
  PROVIDER_BULK_LIST_TEMPLATE } from "./provider-recording-bulk-lists.js";
import { providerRecordingActions } from "./provider-recordings-actions.js";
import { providerRecordingsTemplate } from "./provider-recordings-template.js";
import { bindPageSize, renderPageSize } from "./archive-page-size.js";
import { MobileCardSelection } from "./mobile-card-selection.js";
import { RecordingThumbnails } from "./provider-recording-thumbnails.js";
import "./provider-recording-player.js";
import {
  cameraRecordings,
  recordingCommand,
} from "./provider-recording-model.js";

class VistodaProviderRecordings extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = null;
    this._items = [];
    this._pagination = { page: 1, page_size: 10, total_items: 0, total_pages: 1,
      has_previous: false, has_next: false };
    this._busy = false;
    this._selected = new Set();
    this._allCount = 0;
    this._storage = null;
    this._listManager = new ProviderRecordingListManager(this);
    this._bulkListManager = new ProviderRecordingBulkLists(this, this._listManager,
      () => [...this._selected].map((id) => `local:${id}`));
    this._timer = null;
    this._mounted = false;
    this._generation = 0;
    this._thumbnails = new RecordingThumbnails();
  }

  set hass(value) { this._hass = value; this._render(); }
  /** False while the user keeps the network backup switched off: no backup buttons. */
  set backupEnabled(value) {
    if (value === this._backupEnabled) return;
    this._backupEnabled = value; if (this._mounted) this._render();
  }
  get backupEnabled() { return this._backupEnabled; }

  connectedCallback() {
    if (!this._mounted) this._mount();
  }

  disconnectedCallback() { this._clearTimer(); }
  pausePlayback() { this.$?.("player")?.close(); }

  configure(hass, config) {
    this._hass = hass;
    const key = `${config?.provider}:${config?.entryId || ""}:${config?.alias || ""}`;
    if (key === this._key) { this._render(); return; }
    this._generation += 1;
    this._key = key;
    this._config = config ? { ...config } : null;
    this._busy = false;
    this._clearTimer();
    this._items = [];
    this._selected.clear();
    this._thumbnails.clear();
    this._selection?.setMode(false);
    this._storage = null;
    this._pagination.page = 1;
    this.$?.("player")?.close();
    this._bulkListManager.reset();
    if (!this._mounted) this._mount();
    this._render();
    this._listManager.configure(config);
    this.reload();
  }

  _mount() {
    this._mounted = true;
    this.shadowRoot.innerHTML = providerRecordingsTemplate(
      BASE_STYLES + PROVIDER_RECORDING_STYLES + PROVIDER_LIST_STYLES + PROVIDER_BULK_LIST_STYLES,
      PROVIDER_LIST_TEMPLATE, PROVIDER_BULK_LIST_TEMPLATE); localizeCopy(this.shadowRoot, this);
    this.$ = (id) => this.shadowRoot.getElementById(id);
    this.$("reload").addEventListener("click", () => this.reload());
    bindPageSize(this.shadowRoot, async (size) => {
      if (this._busy) return;
      this._pagination.page_size = size; this._selected.clear(); await this._go(1);
    });
    this.$("backup-all").addEventListener("click", () => this._backupAll());
    this.$("start").addEventListener("click", () => this._start());
    this.$("copy-archive-path").addEventListener("click", () => this._copyArchivePath());
    this.$("delete-selected").addEventListener("click", () => this._deleteSelected());
    this.$("select-all").addEventListener("click", () => this._toggleSelectAll());
    this.$("selection-mode").addEventListener("click", () =>
      this._selection.setMode(!this._selection.mode));
    this.$("previous").addEventListener("click", () => this._go(this._pagination.page - 1));
    this.$("next").addEventListener("click", () => this._go(this._pagination.page + 1));
    this._listManager.mount(this.shadowRoot);
    this._bulkListManager.mount(this.shadowRoot);
    this._selection = new MobileCardSelection(this.shadowRoot, ".item[data-selection-key]", {
      selected: (key) => this._selected.has(key),
      select: (key, selected) => this._select(key, selected), render: () => this._render(),
    });
    this._render();
  }

  async reload() {
    if (!this._config || !this._hass || this._busy) return;
    const context = this._requestContext();
    this._busy = true;
    this._render();
    try {
      const result = await this._fetch(this._pagination.page, this._pagination.page_size, context.config, context.hass);
      if (!this._isCurrent(context)) return;
      this._items = cameraRecordings(result.recordings || [], context.config.alias);
      this._pagination = result.pagination || this._pagination;
      this._storage = result.storage || null;
      this._setMessage("");
    } catch (_error) {
      if (this._isCurrent(context)) {
        this._setMessage(copy(this, "Archivio temporaneamente non disponibile."));
      }
    } finally {
      if (!this._isCurrent(context)) return;
      this._busy = false;
      this._render();
      this._schedule(this._items.some((item) => ["pending", "recording"].includes(item.status)));
    }
  }

  _fetch(page, pageSize, config = this._config, hass = this._hass) {
    return hass.callWS({ ...this._message("list", config), page, page_size: pageSize });
  }

  async _go(page) {
    if (page < 1 || this._busy) return;
    this._pagination.page = page; this.$("player").close(); await this.reload();
  }

  async startRecording(duration) {
    if (![15, 30, 60].includes(duration) || this._busy || !this._config) return "";
    this.$("duration").value = String(duration);
    this._setMessage("");
    await this._start();
    return this.$("message").textContent;
  }

  _message(action, config = this._config) { return recordingCommand(config, action); }

  _requestContext() {
    return { generation: this._generation, key: this._key,
      config: { ...this._config }, hass: this._hass };
  }

  _isCurrent(context) {
    return context.generation === this._generation && context.key === this._key;
  }

  _render() {
    if (!this._mounted) return;
    if (localizeCopy(this.shadowRoot, this)) this._listManager.update(this._listManager.lists);
    const blink = this._config?.provider === "blink";
    this.shadowRoot.querySelector(".capture").hidden = blink;
    this.$("destination-note").hidden = blink;
    this.$("recording-heading").textContent = copy(this, blink ? "Archivio locale HA" : "Registrazione live locale");
    this.$("recording-description").textContent = copy(this, blink
      ? "Avvia le registrazioni dal pulsante REC nella vista live."
      : "Cattura il flusso che stai visualizzando, senza creare eventi cloud.");
    this.$("start").disabled = this._busy || !this._config;
    this.$("reload").disabled = this._busy || !this._config;
    this.$("backup-all").disabled = this._busy || !this._config;
    this.$("backup-all").hidden = this.backupEnabled === false;
    const providerStorage = this.$("provider-storage");
    providerStorage.textContent = this._config?.provider === "blink"
      ? copy(this, "Chiavetta Blink") : copy(this, "MicroSD EZVIZ");
    this.$("destination-note").textContent = this._config?.provider === "blink"
      ? copy(this, "Blink non espone una scrittura diretta e selettiva sulla chiavetta USB: il salvataggio") + " " +
        copy(this, "provider resta disabilitato finché il protocollo non è verificabile.")
      : copy(this, "La registrazione standalone resta separata da SceneTrove e dalla microSD della camera.");
    const directory = this._storage?.directory;
    this.$("archive-path").hidden = !directory;
    this.$("archive-owner").textContent = this._config?.provider === "blink"
      ? copy(this, "Percorso interno add-on Vistoda Blink:")
      : copy(this, "Percorso interno add-on Vistoda EZVIZ:");
    this.$("archive-directory").textContent = directory || "";
    this.$("copy-archive-path").disabled = !directory;
    this.$("summary").textContent = copy(this, "Archivio locale ({p0})", { p0: this._pagination.total_items });
    this.$("page-label").textContent = copy(this, "Pagina {p0} di {p1}", { p0: this._pagination.page, p1: this._pagination.total_pages });
    this.$("previous").disabled = this._busy || !this._pagination.has_previous;
    renderPageSize(this.shadowRoot, this._pagination.page_size, this._busy,
      this._hass?.locale?.language);
    this.$("next").disabled = this._busy || !this._pagination.has_next;
    const visibleItems = this._listManager.filtered(this._items,
      (item) => `local:${item.recording_id}`);
    const nodes = visibleItems.map((item) => {
      const mediaId = `local:${item.recording_id}`;
      return recordingItem(item, {
      hass: this._hass, provider: this._config.provider, busy: this._busy,
      cameraNames: this.cameraNames,
      thumbnail: () => this._thumbnails.image(this._hass, item.recording_id,
        copy(this, "Riproduci"), () => this._play(item)),
      play: () => this._play(item), download: () => this._download(item),
      backup: () => this._backup(item), backupEnabled: this.backupEnabled !== false,
      remove: () => this._delete(item),
      selected: this._selected.has(item.recording_id),
      select: (selected) => this._select(item.recording_id, selected),
      lists: () => this._listManager.toggle(mediaId),
      tags: () => this._listManager.tags(mediaId),
      picker: this._listManager.openRecordingId === mediaId ? this._listManager.picker(mediaId) : null,
    }); });
    if (!nodes.length) {
      const empty = document.createElement("div");
      empty.className = "muted";
      empty.textContent = copy(this, "Nessuna registrazione locale per questa telecamera.");
      nodes.push(empty);
    }
    this.$("list").replaceChildren(...nodes);
    this.$("selected-count").textContent = copy(this, "{p0} registrazioni · {p1} selezionate", {
      p0: this._pagination.total_items, p1: this._selected.size,
    });
    this.$("selection-mode").disabled = this._busy || !this._pagination.total_items;
    this.$("selection-mode").setAttribute("aria-pressed", String(Boolean(this._selection?.mode)));
    this.$("delete-selected").disabled = this._busy || !this._selected.size;
    this.$("select-all").disabled = this._busy || !this._pagination.total_items;
    this.$("select-all").textContent = copy(this, this._isAllSelected() ? "Deseleziona tutte" : "Seleziona tutte");
    this.$("add-selected-to-lists").disabled = this._busy || !this._selected.size;
  }

  _select(key, selected) {
    selected ? this._selected.add(key) : this._selected.delete(key); this._render();
  }

  _bulkListsApplied() { this._selected.clear(); this._render(); }
  _listsChanged(resetPage) {
    if (resetPage) { this._pagination.page = 1; this._selected.clear(); }
    this._render();
  }
  _setMessage(value) { if (this.$) this.$("message").textContent = value; }
  _clearTimer() { if (this._timer) globalThis.clearTimeout(this._timer); this._timer = null; }
  _schedule(active) {
    this._clearTimer();
    if (active && this.isConnected) this._timer = globalThis.setTimeout(() => this.reload(), 2000);
  }
}
Object.assign(VistodaProviderRecordings.prototype, providerRecordingActions);
if (!customElements.get("vistoda-provider-recordings")) {
  customElements.define("vistoda-provider-recordings", VistodaProviderRecordings);
}

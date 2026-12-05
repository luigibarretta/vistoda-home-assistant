import { copy } from "./panel-copy.js";
import { newRequestId } from "./request-id.js";
import { backupRecording, readyRecordings } from "./provider-recording-backup.js";
import { allRecordingIds, recordingMediaPath } from "./provider-recording-model.js";

export const providerRecordingActions = {
  async _start() {
    if (!this._config || this._busy) return;
    const context = this._requestContext();
    const duration = Number(this.$("duration").value);
    if (!globalThis.confirm(copy(this, "Registrare {p0} secondi del live in archivio locale?", { p0: duration }))) return;
    this._busy = true; this._setMessage(copy(this, "Avvio registrazione…")); this._render();
    try {
      await context.hass.callWS({ ...this._message("create", context.config), duration_seconds: duration,
        request_id: newRequestId() });
      if (!this._isCurrent(context)) return;
      this._setMessage(copy(this, "Registrazione di {p0} secondi avviata.", { p0: duration }));
    } catch (_error) {
      if (this._isCurrent(context)) {
        this._setMessage(copy(this, "Registrazione non avviata: verifica live, disponibilità e quota."));
      }
    } finally {
      if (this._isCurrent(context)) { this._busy = false; await this.reload(); }
    }
  },

  async _delete(item) {
    if (!globalThis.confirm(copy(this, "Eliminare definitivamente questa registrazione locale?"))) return;
    const context = this._requestContext();
    this._busy = true; this._render();
    const mediaId = `local:${item.recording_id}`;
    try {
      await context.hass.callWS({ ...this._message("delete", context.config), recording_id: item.recording_id });
      if (!this._isCurrent(context)) return;
      this._selected.delete(item.recording_id);
      await this._listManager.forget(mediaId, context);
      if (!this._isCurrent(context)) return;
      this._setMessage(copy(this, "Registrazione eliminata."));
    } catch (_error) {
      if (this._isCurrent(context)) {
        this._setMessage(copy(this, "La registrazione non può essere eliminata mentre è attiva."));
      }
    } finally {
      if (this._isCurrent(context)) { this._busy = false; await this.reload(); }
    }
  },

  /** True while the selection is the one "select all" made. */
  _isAllSelected() { return this._selected.size > 0 && this._selected.size === this._allCount; },

  async _toggleSelectAll() {
    if (this._busy || !this._config) return;
    if (this._isAllSelected()) { this._selected.clear(); this._render(); return; }
    const context = this._requestContext();
    this._busy = true; this._render();
    try {
      const ids = await allRecordingIds(
        (page, size) => this._fetch(page, size, context.config, context.hass), context.config.alias,
        (items) => this._listManager.filtered(items, (item) => `local:${item.recording_id}`));
      if (!this._isCurrent(context)) return;
      this._selected.clear(); ids.forEach((id) => this._selected.add(id));
      this._allCount = ids.length;
      this._selection?.setMode(ids.length > 0);
      this._setMessage("");
    } catch (_error) {
      if (this._isCurrent(context)) this._setMessage(copy(this, "Archivio temporaneamente non disponibile."));
    } finally {
      if (this._isCurrent(context)) { this._busy = false; this._render(); }
    }
  },

  async _deleteSelected() {
    // The selection spans pages; a recording still running on this one is left alone.
    const active = new Set(this._items.filter((item) => ["pending", "recording"].includes(item.status))
      .map((item) => item.recording_id));
    const ids = [...this._selected].filter((id) => !active.has(id));
    if (!ids.length) return;
    if (!globalThis.confirm(copy(this, "Eliminare definitivamente {p0} registrazioni locali selezionate?", { p0: ids.length }))) return;
    const context = this._requestContext();
    this._busy = true; this._render(); let deleted = 0;
    try {
      for (const id of ids) {
        await context.hass.callWS({ ...this._message("delete", context.config), recording_id: id });
        if (!this._isCurrent(context)) return;
        this._selected.delete(id);
        await this._listManager.forget(`local:${id}`, context);
        if (!this._isCurrent(context)) return;
        deleted += 1;
      }
      this._setMessage(copy(this, "{p0} registrazioni eliminate.", { p0: deleted }));
    } catch (_error) {
      if (this._isCurrent(context)) {
        this._setMessage(copy(this, "Eliminazione interrotta: {p0}/{p1}.", { p0: deleted, p1: ids.length }));
      }
    } finally {
      // The page shown may no longer exist: start again from the first one.
      if (this._isCurrent(context)) { this._busy = false; this._pagination.page = 1; await this.reload(); }
    }
  },

  async _backup(item) {
    if (!globalThis.confirm(copy(this, "Copiare e verificare questa registrazione sul backup NFS?"))) return;
    const context = this._requestContext();
    this._busy = true; this._render();
    try {
      const result = await backupRecording(context.hass, context.config, item);
      if (!this._isCurrent(context)) return;
      this._setMessage(result.status === "existing" ? copy(this, "Backup già verificato: {p0}", { p0: result.relative_path })
        : copy(this, "Backup NFS completato: {p0}", { p0: result.relative_path }));
    } catch (_error) {
      if (this._isCurrent(context)) {
        this._setMessage(copy(this, "Backup non riuscito: mount, spazio o checksum non validi."));
      }
    } finally {
      if (this._isCurrent(context)) { this._busy = false; this._render(); }
    }
  },

  async _backupAll() {
    if (!this._config || this._busy) return;
    const context = this._requestContext();
    let ready;
    try {
      ready = await readyRecordings((page, size) => this._fetch(page, size, context.config, context.hass), context.config.alias);
    } catch (_error) {
      if (this._isCurrent(context)) this._setMessage(copy(this, "Archivio non leggibile per il backup."));
      return;
    }
    if (!this._isCurrent(context)) return;
    if (!ready.length) { this._setMessage(copy(this, "Nessuna registrazione pronta da copiare.")); return; }
    if (!globalThis.confirm(copy(this, "Copiare e verificare {p0} registrazioni sul backup NFS?", { p0: ready.length }))) return;
    this._busy = true; this._render(); let completed = 0;
    try {
      for (const item of ready) {
        await backupRecording(context.hass, context.config, item); completed += 1;
        if (!this._isCurrent(context)) return;
        this._setMessage(copy(this, "Backup NFS: {p0}/{p1} verificati…", { p0: completed, p1: ready.length }));
      }
      this._setMessage(copy(this, "Backup NFS completato: {p0} registrazioni verificate.", { p0: completed }));
    } catch (_error) {
      if (this._isCurrent(context)) {
        this._setMessage(copy(this, "Backup interrotto: {p0}/{p1} verificati.", { p0: completed, p1: ready.length }));
      }
    } finally {
      if (this._isCurrent(context)) { this._busy = false; this._render(); }
    }
  },

  async _download(item) {
    if (!this._config) return;
    const context = this._requestContext();
    try {
      const path = recordingMediaPath(context.config, item.recording_id);
      const signed = await context.hass.callWS({ type: "auth/sign_path", path, expires: 300 });
      if (!this._isCurrent(context)) return;
      const link = document.createElement("a"); link.href = context.hass.hassUrl(signed.path);
      link.download = `${context.config.provider}-${item.camera}-${item.recording_id}.${
        context.config.provider === "blink" ? "ts" : "mpeg"}`; link.click();
    } catch (_error) {
      if (this._isCurrent(context)) this._setMessage(copy(this, "Download non disponibile."));
    }
  },

  async _play(item) {
    if (!this._config) return;
    const context = this._requestContext();
    try {
      await this.$("player").open(context.hass, context.config, item);
    } catch (_error) {
      if (this._isCurrent(context)) this._setMessage(copy(this, "Riproduzione non disponibile."));
    }
  },

  async _copyArchivePath() {
    const path = this._storage?.directory; if (!path) return;
    try { await globalThis.navigator.clipboard.writeText(path); this._setMessage(copy(this, "Percorso copiato.")); }
    catch (_error) { this._setMessage(copy(this, "Percorso archivio: {p0}", { p0: path })); }
  },
};

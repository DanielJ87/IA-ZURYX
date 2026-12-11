import { apiUrl } from "./api-config.js";

export class ZurixEvolution {
  constructor({ onProposal, onEvent } = {}) {
    this.onProposal = onProposal || (() => {});
    this.onEvent = onEvent || (() => {});
    this.activeProposal = null;
  }

  emitEvent(kind, text, payload = null) {
    const ev = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind, text, payload, time: new Date().toISOString()
    };
    this.onEvent(ev);
    return ev;
  }

  async requestDiagnosis({ targetFile, issue, context = "", modelTier = "pro" }) {
    this.emitEvent("diagnose", `Analizando '${targetFile}'...`);
    const res = await fetch(apiUrl("api/repair/diagnose"), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetFile, issue, context, modelTier })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      this.emitEvent("error", data.error || "Falló el diagnóstico");
      throw new Error(data.error || `Error HTTP ${res.status} al diagnosticar.`);
    }
    this.activeProposal = data;
    this.emitEvent("permission", data.permissionPrompt || "Se requiere autorización.", data.diff);
    this.onProposal(data);
    return data;
  }

  async setPermission({ granted, patchId = null }) {
    const id = patchId || this.activeProposal?.patchId;
    if (!id) throw new Error("No hay propuesta pendiente.");
    const res = await fetch(apiUrl("api/repair/permission"), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patchId: id, granted: Boolean(granted) })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error HTTP ${res.status} al resolver el permiso.`);
    this.activeProposal = null;
    this.emitEvent(granted ? "applied" : "denied", data.message || "Permiso procesado.", data);
    return data;
  }

  async restore({ targetFile, backupFile }) {
    const res = await fetch(apiUrl("api/repair/restore"), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetFile, backupFile })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error HTTP ${res.status} al restaurar.`);
    this.emitEvent("restored", data.message || "Restauración completada.", data);
    return data;
  }
}

// Alias compatible con la interfaz heredada del proyecto original.
export class ZuriV5Evolution extends ZurixEvolution {}

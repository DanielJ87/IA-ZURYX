/*
 * ZURIX IA 12.0.0 — URL del backend.
 * Vacío = mismo dominio donde está alojada la web.
 * Para Android/Capacitor: reemplaza por tu URL HTTPS pública.
 */
export const API_BASE = "";

export function apiUrl(path) {
  const cleanPath = String(path || "").replace(/^\\/+/, "");
  const base = String(API_BASE || window.location.origin).replace(/\\/+$/, "");
  return `${base}/${cleanPath}`;
                           }

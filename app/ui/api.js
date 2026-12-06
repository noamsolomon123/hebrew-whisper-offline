// Server calls. Every request carries X-HW (appbase.request_ok blocks other pages without it).
// A 404 from a v2 endpoint marks the feature "not available" instead of throwing errors around.
const NA = new Set();
export class ApiError extends Error {
  constructor(status, msg) { super(msg || "HTTP " + status); this.status = status; }
}
export function hwFetch(url, opts = {}) {
  return fetch(url, { cache: "no-store", ...opts, headers: { ...(opts.headers || {}), "X-HW": "1" } });
}
async function parse(r, path) {
  if (r.status === 404) NA.add(feature(path));
  let d = null;
  try { d = await r.json(); } catch (e) { /* not json */ }
  if (!r.ok) throw new ApiError(r.status, d && d.error);
  return d || {};
}
const feature = path => path.split("?")[0];
export const missing = path => NA.has(feature(path));
export const api = {
  async get(path) { return parse(await hwFetch(path), path); },
  async post(path, body) {
    const opts = { method: "POST" };
    if (body !== undefined) {
      if (body instanceof Blob || typeof body === "string") opts.body = body;
      else { opts.body = JSON.stringify(body); opts.headers = { "Content-Type": "application/json" }; }
    }
    const r = await hwFetch(path, opts);
    if (r.ok) NA.delete(feature(path));
    return parse(r, path);
  },
};
// 404 = feature not built / not reachable; anything else is a real error worth showing.
export const isNA = e => e instanceof ApiError && e.status === 404;

/* ---- files: native dialogs in the shell, plain browser fallbacks ---- */
export const shell = window.hwShell || null;

export async function saveUrl(url, name) {
  // blob: URLs live only in this page: the shell cannot fetch them, so they go through a normal
  // download (the shell shows its save dialog for those too).
  if (shell && shell.saveFile && !String(url).startsWith("blob:")) {
    try { return !!(await shell.saveFile(name, new URL(url, location.href).href)); } catch (e) { return false; }
  }
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  return true;
}
export async function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const ok = await saveUrl(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return ok;
}
// Text -> TXT/Word via the server's /api/save (it builds the docx), then saved to disk.
export async function saveText(text, name, fmt) {
  const r = await hwFetch("/api/save?fmt=" + fmt + "&name=" + encodeURIComponent(name), {
    method: "POST", body: new Blob([text], { type: "text/plain;charset=utf-8" }) });
  if (!r.ok) throw new ApiError(r.status);
  return saveBlob(await r.blob(), name.replace(/\.[^.]+$/, "") + "." + fmt);
}

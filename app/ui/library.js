// Library panel: the open project's recordings (queue, progress, ETA), saved meetings, global search.
import { $, esc, fmtTime, fmtWhen, stem, toast, ic, menu, debounce, promptBox } from "./util.js";
import { api, isNA, hwFetch, shell } from "./api.js";
import { S, on, emit, selectJob } from "./store.js";
import { openProject, deleteProject, paintProject } from "./project.js";

const lb = $("#libBody");
const L = { hist: [], q: "", hits: null, searchNA: false, last: "" };
function set(html) { if (html !== L.last) { L.last = html; lb.innerHTML = html; } }   // keeps focus/hover between polls

function etaText(j) { return j.eta != null ? "נותרו כ-" + fmtTime(j.eta) : "מחשב זמן…"; }
function stateText(j) {
  if (j.uploading) return "מעלה… " + Math.round(j.pct) + "%";
  if (j.state === "queued") return S.model.model === "loading" ? "ממתין למודל" : j.ahead ? `בתור · ${j.ahead} לפני` : "בתור · הבא";
  if (j.state === "running" && j.phase === "speakers") return "מזהה דוברים…";
  if (j.state === "running") return "מתמלל " + Math.round(j.progress || 0) + "% · " + etaText(j);
  if (j.state === "done") return fmtTime(j.duration) + " · " + fmtWhen(j.created) + (j.speakers > 1 ? " · " + j.speakers + " דוברים" : "");
  if (j.state === "error") return '<span class="e">התמלול נכשל</span>';
  return "";
}
function jobItem(j) {
  const pct = j.uploading ? j.pct : j.state === "done" ? 100 : (j.progress || 0);
  const busy = j.uploading || j.state === "running" || j.ai_state === "running";
  const bar = j.state === "done" ? "" : `<div class="bar"><i style="width:${pct}%"></i></div>`;
  return `<div class="item${j.id === S.sel ? " sel" : ""}" data-id="${j.id}" tabindex="0" role="option" aria-selected="${j.id === S.sel}">
    <div class="n"><b title="${esc(j.name)}">${esc(stem(j.name))}</b>${j.ai_state === "done" ? '<span class="badge">סיכום</span>' : ""}</div>
    <div class="s">${stateText(j)}</div>${bar}
    ${busy ? "" : `<button class="tb icon x" data-rm="${j.id}" title="הסרה מהפרויקט" aria-label="הסרה מהפרויקט">${ic("x")}</button>`}</div>`;
}
function histItem(p) {
  return `<div class="item${p.id === S.project.id ? " sel" : ""}" data-p="${p.id}" tabindex="0" role="button">
    <div class="n"><b>${esc(p.name)}</b>${p.ai ? '<span class="badge">סיכום</span>' : ""}</div>
    <div class="s">${fmtWhen(p.saved)} · ${p.count === 1 ? "הקלטה אחת" : p.count + " הקלטות"} · ${fmtTime(p.duration)}</div>
    <button class="tb icon x" data-del="${p.id}" title="מחיקה מהספרייה" aria-label="מחיקה">${ic("trash")}</button></div>`;
}
function mark(snip, q) {
  const s = esc(snip);
  if (/<b>|\[\[/.test(snip)) return esc(snip).replace(/&lt;b&gt;/g, "<b>").replace(/&lt;\/b&gt;/g, "</b>").replace(/\[\[/g, "<b>").replace(/\]\]/g, "</b>");
  const terms = q.split(/\s+/).filter(t => t.length > 1).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return terms.length ? s.replace(new RegExp("(" + terms.join("|") + ")", "gi"), "<b>$1</b>") : s;
}
export function renderLib() {
  if (L.q) {
    if (L.hits == null) { set(`<div class="sect">מחפש…</div>`); return; }
    const note = L.searchNA ? `<div class="empty-s">חיפוש בכל הפגישות עוד לא זמין בגרסה הזאת של המנוע. מוצגות תוצאות מהפרויקט הפתוח בלבד.</div>` : "";
    set(`<div class="sect">${L.hits.length === 1 ? "תוצאה אחת" : L.hits.length ? L.hits.length + " תוצאות" : "תוצאות"}</div>${note}` + (L.hits.length ? L.hits.map((h, k) =>
      `<div class="item hit" data-hit="${k}" tabindex="0" role="button"><div class="n"><b>${esc(h.project || stem(h.name))}</b><span class="badge" dir="ltr">${fmtTime(h.start)}</span></div>
       <div class="s">${esc(h.project ? stem(h.name) : "")}${h.spk_name ? (h.project ? " · " : "") + esc(h.spk_name) : ""}</div><div class="snip">${mark(h.snippet || "", L.q)}</div></div>`).join("")
      : `<div class="empty-s">לא נמצא "${esc(L.q)}". אפשר לנסות מילה אחרת או חלק ממנה.</div>`));
    return;
  }
  const all = [...Object.values(S.uploads), ...S.jobs.slice().reverse()];
  let html = `<div class="sect">בפרויקט הפתוח${all.length ? " · " + all.length : ""}</div>`;
  html += all.length ? `<div role="listbox" aria-label="הקלטות בפרויקט">${all.map(jobItem).join("")}</div>`
    : `<div class="empty-s">אין עדיין הקלטות. גררו קובץ לחלון, לחצו "ייבוא" או "הקלטה".</div>`;
  const others = L.hist;
  html += `<div class="sect">פגישות שמורות${others.length ? " · " + others.length : ""}</div>`;
  html += others.length ? others.map(histItem).join("") : `<div class="empty-s">פרויקט שנשמר (Ctrl+S) מופיע כאן, וגם בחיפוש.</div>`;
  set(html);
}
export async function loadHistory() {
  try { L.hist = (await api.get("/api/history")).projects || []; } catch (e) { /* keep */ }
  if (!L.q) renderLib();
}

/* ---- global search ---- */
const runSearch = debounce(async () => {
  const q = L.q; if (!q) return;
  try {
    const d = await api.get("/api/search?q=" + encodeURIComponent(q));
    if (q !== L.q) return;
    L.hits = d.hits || []; L.searchNA = false;
  } catch (e) {
    if (q !== L.q) return;
    L.searchNA = isNA(e); L.hits = isNA(e) ? localSearch(q) : [];
    if (!isNA(e)) toast("החיפוש נכשל: " + e.message, true);
  }
  renderLib();
}, 220);
function localSearch(q) {   // fallback: only the open project's recordings
  const out = [], ql = q.toLowerCase();
  for (const j of S.jobs) {
    const t = j.text || "", k = t.toLowerCase().indexOf(ql);
    if (k >= 0) out.push({ pid: S.project.id, project: "", job: j.id, name: j.name, start: 0, snippet: t.slice(Math.max(0, k - 40), k + 80) });
  }
  return out;
}
$("#gq").addEventListener("input", e => { L.q = e.target.value.trim(); L.hits = null; renderLib(); if (L.q) runSearch(); });
$("#gq").addEventListener("keydown", e => {
  if (e.key === "Escape") { e.target.value = ""; L.q = ""; renderLib(); e.target.blur(); }
  if (e.key === "Enter") lb.querySelector(".hit")?.click();
  if (e.key === "ArrowDown") { e.preventDefault(); lb.querySelector(".item")?.focus(); }
  e.stopPropagation();
});
export const focusSearch = () => { const g = $("#gq"); g.focus(); g.select(); };

/* ---- clicks ---- */
lb.addEventListener("click", e => {
  const rm = e.target.closest("[data-rm]");
  if (rm) { e.stopPropagation(); return removeJob(rm.dataset.rm); }
  const del = e.target.closest("[data-del]");
  if (del) { e.stopPropagation(); const p = L.hist.find(x => x.id === del.dataset.del); return p && deleteProject(p, loadHistory); }
  const hit = e.target.closest("[data-hit]");
  if (hit) { const h = L.hits[+hit.dataset.hit]; return openProject(h.pid || S.project.id, h.job, h.start); }
  const it = e.target.closest("[data-id]");
  if (it && !it.dataset.id.startsWith("u")) return selectJob(it.dataset.id);
  const p = e.target.closest("[data-p]");
  if (p) openProject(p.dataset.p, null);
});
lb.addEventListener("keydown", e => {
  const it = e.target.closest(".item"); if (!it) return;
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); it.click(); }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault(); e.stopPropagation();
    const xs = [...lb.querySelectorAll(".item")], n = xs[xs.indexOf(it) + (e.key === "ArrowDown" ? 1 : -1)];
    n && n.focus();
  }
  if (e.key === "F2" && it.dataset.id) { e.preventDefault(); e.stopPropagation(); selectJob(it.dataset.id); renameJob(); }
});
lb.addEventListener("contextmenu", e => {
  const it = e.target.closest("[data-id]"); if (!it || it.dataset.id.startsWith("u")) return;
  e.preventDefault(); const id = it.dataset.id, j = S.jobs.find(x => x.id === id);
  selectJob(id);
  menu(e.clientX, e.clientY, [{ label: "שינוי שם", icon: "edit", fn: renameJob },
    ...(j && j.state === "error" && j.has_audio ? [{ label: "לנסות שוב", icon: "update", fn: () => retryJob(id) }] : []),
    { sep: true }, { label: "הסרה מהפרויקט", icon: "x", fn: () => removeJob(id) }]);
});
lb.addEventListener("dblclick", e => { const it = e.target.closest("[data-id]"); if (it && !it.dataset.id.startsWith("u")) renameJob(); });

export async function removeJob(id) {
  try { await api.post("/api/remove?id=" + id); } catch (e) { /* poll shows the truth */ }
  if (S.sel === id) { S.sel = null; S.job = null; emit("select"); emit("job", true); }
  emit("poll");
}
export async function retryJob(id) {
  try { await api.post("/api/retry?id=" + id); } catch (e) { toast("אין את הקובץ המקורי. הוסיפו אותו שוב.", true); }
  S.jobKey = ""; emit("poll");
}
export async function renameJob() {
  const j = S.jobs.find(x => x.id === S.sel); if (!j) return;
  const v = await promptBox("שינוי שם ההקלטה", stem(j.name));
  if (!v || v === stem(j.name)) return;
  try { await api.post("/api/rename?id=" + j.id + "&name=" + encodeURIComponent(v)); emit("poll"); }
  catch (e) { toast("שינוי השם נכשל", true); }
}

/* ---- adding files: shell dialog -> import-path; browser -> upload ---- */
export function upload(file, keep) {
  const tmp = "u" + Math.random().toString(36).slice(2);
  S.uploads[tmp] = { id: tmp, name: file.name, size: file.size, pct: 0, uploading: true };
  renderLib();
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "/api/upload?name=" + encodeURIComponent(file.name) + (keep ? "&keep=1" : ""));
  xhr.setRequestHeader("X-HW", "1");
  xhr.upload.onprogress = e => { if (e.lengthComputable && S.uploads[tmp]) { S.uploads[tmp].pct = 100 * e.loaded / e.total; renderLib(); } };
  xhr.onload = () => {
    delete S.uploads[tmp];
    let d = {}; try { d = JSON.parse(xhr.responseText); } catch (e) { /* below */ }
    if (d.id) { emit("poll"); setTimeout(() => selectJob(d.id), 300); } else toast(d.error || "ההוספה נכשלה", true);
    renderLib();
  };
  xhr.onerror = () => { delete S.uploads[tmp]; toast("ההוספה נכשלה", true); renderLib(); };
  xhr.send(file);
}
export function addFiles(list) { for (const f of list) if (f.size > 0) upload(f); }
export async function importFiles() {
  if (shell && shell.openFiles) {
    let paths = [];
    try { paths = (await shell.openFiles()) || []; } catch (e) { return toast("פתיחת הקבצים נכשלה", true); }
    let last = null;
    for (const p of paths) {
      try { last = (await api.post("/api/import-path", { path: p })).id || last; }
      catch (e) { toast((e.message && e.status !== 404 ? e.message : "הייבוא נכשל") + ": " + p.split(/[\\/]/).pop(), true); }
    }
    emit("poll"); if (last) setTimeout(() => selectJob(last), 300);
    return;
  }
  $("#pick").click();
}
$("#btnImport").onclick = importFiles;
$("#pick").onchange = e => { addFiles(e.target.files); e.target.value = ""; };
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
document.addEventListener("dragenter", e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $("#dropZone").classList.add("on"); });
document.addEventListener("dragover", e => { if (hasFiles(e)) e.preventDefault(); });
document.addEventListener("dragleave", e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $("#dropZone").classList.remove("on"); } });
document.addEventListener("drop", e => { e.preventDefault(); dragDepth = 0; $("#dropZone").classList.remove("on"); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
$("#btnExportAll").onclick = async () => {
  const r = await hwFetch("/api/project/export");
  if (!r.ok) return toast("אין עדיין תמלול לייצוא");
  const { saveBlob } = await import("./api.js");
  await saveBlob(await r.blob(), (S.project.name || "פרויקט") + ".docx");
};
$("#btnFolder").onclick = () => hwFetch("/api/open-folder");
let lastProj = "";
on("status", () => {
  const k = S.project.id + "|" + S.project.name + "|" + S.project.dirty;
  if (k !== lastProj) { lastProj = k; loadHistory(); }   // saved / opened elsewhere (Ctrl+S, autosave restore)
  renderLib(); paintProject();
});
on("select", renderLib);
on("saved", loadHistory);

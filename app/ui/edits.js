// Non-destructive cuts (audio + text together): cut the selection, keep only the selection, undo/redo, export.
import { $, toast, fmtTime, stem, menu } from "./util.js";
import { api, isNA, saveUrl } from "./api.js";
import { S, on, emit, mergeCuts, cuts, duration, keptLength } from "./store.js";

const H = { undo: [], redo: [], job: null };
on("job", switched => { if (switched || !S.job || H.job !== S.job.id) { H.undo = []; H.redo = []; H.job = S.job && S.job.id; } paint(); });
on("range", paint);

export const hasRange = () => S.inPt != null && S.outPt != null && S.outPt - S.inPt > 0.05;
export function setRange(a, z) {
  if (a == null || z == null) { S.inPt = S.outPt = null; }
  else { S.inPt = Math.max(0, Math.min(a, z)); S.outPt = Math.min(duration() || 1e9, Math.max(a, z)); }
  emit("range");
}

async function apply(next, label, fromHistory) {
  const j = S.job; if (!j || j.state !== "done") return false;
  const prev = cuts();
  next = mergeCuts(next);
  j.cuts = next; emit("cuts");
  try {
    const d = await api.post("/api/cuts", { job: j.id, cuts: next });
    if (S.job === j && d.cuts) { j.cuts = mergeCuts(d.cuts); emit("cuts"); }
  } catch (e) {
    j.cuts = prev; emit("cuts");
    toast(isNA(e) ? "חיתוך עוד לא זמין בגרסה הזאת של המנוע" : "החיתוך לא נשמר: " + e.message, true);
    return false;
  }
  if (!fromHistory) { H.undo.push(prev); H.redo = []; }
  if (label) toast(label);
  paint();
  return true;
}
export async function cutRange() {
  if (!hasRange()) return toast("קודם מסמנים קטע: גרירה על ציר הזמן, I/O, או סימון טקסט");
  const a = S.inPt, z = S.outPt;
  if (await apply([...cuts(), [a, z]], "נחתך " + fmtTime(z - a))) { setRange(null); emit("seek", a); }
}
export async function keepOnly() {
  if (!hasRange()) return toast("קודם מסמנים את הקטע שרוצים להשאיר");
  const d = duration(), a = S.inPt, z = S.outPt, out = [];
  if (a > 0.01) out.push([0, a]);
  if (z < d - 0.01) out.push([z, d]);
  if (await apply([...cuts(), ...out], "נשאר רק הקטע הנבחר")) emit("seek", a);
}
export const addCuts = (ranges, label) => apply([...cuts(), ...ranges], label);   // undoable
export async function uncut(c) { await apply(cuts().filter(x => !(x[0] === c[0] && x[1] === c[1])), "החיתוך בוטל"); }
export async function undo() {
  if (!H.undo.length) return;
  const cur = cuts(), prev = H.undo.pop();
  if (await apply(prev, "בוטל", true)) H.redo.push(cur); else H.undo.push(prev);
  paint();
}
export async function redo() {
  if (!H.redo.length) return;
  const cur = cuts(), next = H.redo.pop();
  if (await apply(next, "חזר", true)) H.undo.push(cur); else H.redo.push(next);
  paint();
}

export async function exportAudio(fmt, clean) {
  const j = S.job; if (!j || j.state !== "done") return;
  $("#tMsg").textContent = "מייצא שמע…";
  try {
    const d = await api.post("/api/export-audio", { job: j.id, fmt, clean: !!clean });
    $("#tMsg").textContent = "";
    const f = d.fmt || fmt;   // no mp3 encoder -> the server wrote wav
    const name = stem(j.name) + (clean ? " - נקי" : cuts().length ? " - ערוך" : "") + "." + f;
    await saveUrl("/api/export-audio-file?job=" + encodeURIComponent(j.id) + "&fmt=" + f + (clean ? "&clean=1" : ""), name);
    toast(d.path ? "נשמר גם בתיקיית התוצאות" : "השמע יוצא");
  } catch (e) {
    $("#tMsg").textContent = "";
    toast(isNA(e) ? "ייצוא שמע עוד לא זמין בגרסה הזאת של המנוע" : "הייצוא נכשל: " + e.message, true);
  }
}
$("#tExport").onclick = e => {
  const r = e.currentTarget.getBoundingClientRect();
  menu(r.right, r.top - 170, [{ head: "ייצוא השמע בלי החלקים החתוכים" },
    { label: "WAV (איכות מלאה)", icon: "download", fn: () => exportAudio("wav") },
    { label: "MP3 (קובץ קטן)", icon: "download", fn: () => exportAudio("mp3") },
    { sep: true }, { head: "עם ניקוי רעשים (מזגן, מאוורר, רחש)" },
    { label: "WAV נקי", icon: "download", fn: () => exportAudio("wav", true) },
    { label: "MP3 נקי", icon: "download", fn: () => exportAudio("mp3", true) }]);
};

function paint() {
  const done = !!(S.job && S.job.state === "done"), r = hasRange();
  $("#tCut").disabled = !done || !r; $("#tKeep").disabled = !done || !r;
  $("#tUndo").disabled = !H.undo.length; $("#tRedo").disabled = !H.redo.length;
  $("#tIn").disabled = $("#tOut").disabled = !done;
  $("#tExport").disabled = !done || !S.job.has_audio;
  setText($("#tSel"), r ? fmtTime(S.inPt, true) + " – " + fmtTime(S.outPt, true) + "  (" + fmtTime(S.outPt - S.inPt, true) + ")" : "", false);
  const n = cuts().length;
  setText($("#tCutsInfo"), n ? `${n === 1 ? "חיתוך אחד" : n + " חיתוכים"} · נשאר ${fmtTime(keptLength())}` : "", true);
}
// bottom-bar readouts: fade in when they appear; the cuts readout also ticks on every change
function setText(el, t, always) {
  const was = el.textContent;
  if (was === t) return;
  el.textContent = t;
  if (!t || (was && !always) || document.documentElement.classList.contains("no-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: was ? 180 : 240, easing: "cubic-bezier(.2,.8,.2,1)" });
}
on("cuts", paint);
$("#tCut").onclick = cutRange;
$("#tKeep").onclick = keepOnly;
$("#tUndo").onclick = undo;
$("#tRedo").onclick = redo;
paint();

// Find / replace in the transcript (Ctrl+F / Ctrl+H). Matches are painted with the CSS Highlight API
// (no DOM changes), replace goes through /api/fix per segment (not learned).
import { $, toast } from "./util.js";
import { api, isNA } from "./api.js";
import { S, on, emit, loadJob } from "./store.js";
import { T, segText, render } from "./transcript.js";
import { flashRect } from "./motion-content.js";

const F = { hits: [], i: -1, q: "" };   // hits: [{seg, off}]
const hasHL = typeof Highlight !== "undefined" && CSS.highlights;
const bar = $("#find"), fq = $("#fq"), fr = $("#fr");

export function openFind(replace) {
  if (!S.job || !(S.job.segments || []).length) return;
  emit("view", "tx");
  bar.hidden = false;
  const editable = S.job.state === "done";
  for (const id of ["#fr", "#fRep", "#fRepAll"]) $(id).hidden = !editable;
  const s = String(getSelection()).trim();
  if (s && s.length < 60 && !s.includes("\n")) fq.value = s;
  (replace && editable && fq.value ? fr : fq).focus();
  fq.select(); refind(true);
}
export function closeFind() {
  if (bar.hidden) return;
  bar.hidden = true; F.hits = []; F.i = -1; paint();
}
export const findOpen = () => !bar.hidden;

function refind(jump) {
  const q = bar.hidden ? "" : fq.value.trim();
  F.q = q; F.hits = [];
  if (q && S.job) {
    const ql = q.toLowerCase();
    for (let s = 0; s < T.segWords.length && F.hits.length < 3000; s++) {
      const t = segText(s).toLowerCase();
      for (let p = t.indexOf(ql); p >= 0; p = t.indexOf(ql, p + ql.length)) F.hits.push({ seg: s, off: p });
    }
  }
  if (F.i >= F.hits.length || F.i < 0) F.i = F.hits.length ? 0 : -1;
  paint(); if (jump) show();
}
function rangeOf(h) {   // text offset inside a segment -> DOM Range across its word spans
  const el = T.segEls[h.seg]; if (!el) return null;
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let pos = 0, n, r = document.createRange(), start = h.off, end = h.off + F.q.length, gotStart = false;
  // the rendered text is the words joined by single spaces, same as segText()
  while ((n = tw.nextNode())) {
    const len = n.data.length;
    if (!gotStart && start <= pos + len) { r.setStart(n, Math.max(0, start - pos)); gotStart = true; }
    if (gotStart && end <= pos + len) { r.setEnd(n, Math.max(0, end - pos)); return r; }
    pos += len;
  }
  return null;
}
function paint() {
  const c = $("#fCount");
  c.textContent = !F.q ? "" : F.hits.length ? (F.i + 1) + " מתוך " + F.hits.length + (F.hits.length >= 3000 ? "+" : "") : "לא נמצא";
  c.className = "fcount" + (F.q && !F.hits.length ? " nf" : "");
  if (!hasHL) return;
  CSS.highlights.delete("find"); CSS.highlights.delete("findcur");
  if (!F.hits.length) return;
  const all = new Highlight();
  F.hits.forEach((h, k) => { if (k !== F.i) { const r = rangeOf(h); r && all.add(r); } });
  CSS.highlights.set("find", all);
  const r = rangeOf(F.hits[F.i]); if (r) CSS.highlights.set("findcur", new Highlight(r));
}
function show() {
  const h = F.hits[F.i]; if (!h) return;
  const el = T.segEls[h.seg]; if (!el) return;
  T.userScroll = Date.now();
  el.scrollIntoView({ block: "center" });
  const r = rangeOf(h);   // soft flash on the current hit (the highlight itself cannot animate)
  if (r) flashRect($("#txBody"), r.getBoundingClientRect(), "hit", [{ opacity: 0, transform: "scale(1.35)" }, { opacity: 1, transform: "scale(1)", offset: .35 }, { opacity: 0 }], { duration: 520 });
}
function step(d) { if (!F.hits.length) return; F.i = (F.i + d + F.hits.length) % F.hits.length; paint(); show(); }

async function replaceIn(segs, all) {
  const q = F.q, rep = fr.value, j = S.job;
  let n = 0;
  for (const s of segs) {
    const t = segText(s), ql = q.toLowerCase();
    let out = t;
    if (all) { let k = 0, res = "", lt = t.toLowerCase(); for (let p = lt.indexOf(ql); p >= 0; p = lt.indexOf(ql, k)) { res += t.slice(k, p) + rep; k = p + q.length; n++; } out = res + t.slice(k); }
    else { const h = F.hits[F.i]; out = t.slice(0, h.off) + rep + t.slice(h.off + q.length); n++; }
    try { await api.post("/api/fix", { job: j.id, seg: s, text: out.replace(/\s+/g, " ").trim(), learn: false }); j.segments[s][2] = out; }
    catch (e) { toast(isNA(e) ? "החלפה עוד לא זמינה בגרסה הזאת של המנוע" : "ההחלפה נכשלה: " + e.message, true); return 0; }
  }
  T.key = ""; render(true); refind(false); loadJob(true);
  return n;
}
fq.oninput = () => { F.i = 0; refind(true); };
fq.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === "Escape") { e.preventDefault(); closeFind(); } e.stopPropagation(); };
fr.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); $("#fRep").click(); } if (e.key === "Escape") { e.preventDefault(); closeFind(); } e.stopPropagation(); };
$("#fNext").onclick = () => step(1);
$("#fPrev").onclick = () => step(-1);
$("#fClose").onclick = closeFind;
$("#btnFind").onclick = () => openFind(false);
$("#fRep").onclick = async () => { const h = F.hits[F.i]; if (h) await replaceIn([h.seg], false); };
$("#fRepAll").onclick = async () => {
  if (!F.hits.length) return;
  const n = await replaceIn([...new Set(F.hits.map(h => h.seg))], true);
  if (n) toast(n === 1 ? "הוחלף מופע אחד" : "הוחלפו " + n + " מופעים");
};
on("rendered", () => { if (!bar.hidden) refind(false); });
on("job", sw => { if (sw) closeFind(); });

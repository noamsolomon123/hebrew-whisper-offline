// "מילון" tab: names/terms the engine should expect (hotwords) + learned word fixes (editable).
import { $, esc, ic, toast } from "./util.js";
import { api, isNA } from "./api.js";
import { on } from "./store.js";
import { leave } from "./motion-content.js";

const pane = $("#sideVocab");
const D = { terms: [], fixes: [], na: false, err: "", loaded: false, saving: null, seen: null };   // seen: rows already on screen (new ones animate in)
const fixKey = f => f.from + "\u0001" + f.to;

export async function loadVocab() {
  try { const d = await api.get("/api/vocab"); D.terms = d.terms || []; D.fixes = d.fixes || []; D.na = false; D.err = ""; }
  catch (e) { D.na = isNA(e); D.err = isNA(e) ? "" : e.message; }
  D.loaded = true; render();
}
function render() {
  if (D.na) { pane.innerHTML = `<div class="na"><b>לא זמין</b>המילון עוד לא קיים בגרסה הזאת של המנוע.</div>`; return; }
  if (!D.loaded) { pane.innerHTML = `<div class="na">טוען…</div>`; return; }
  const old = D.seen, isNew = k => old && !old.has(k);
  D.seen = new Set([...D.terms.map(t => "t:" + t), ...D.fixes.map(f => "f:" + fixKey(f))]);
  pane.innerHTML = `${D.err ? `<div class="box hint" style="color:var(--err)">המילון לא נטען: ${esc(D.err)}</div>` : ""}
    <div class="box"><h4>${ic("book")}שמות ומונחים</h4>
      <div class="tagl">${D.terms.map((t, i) => `<span class="tag${isNew("t:" + t) ? " in" : ""}">${esc(t)}<button data-tdel="${i}" title="הסרה" aria-label="הסרת ${esc(t)}">${ic("x")}</button></span>`).join("") || '<span class="hint" style="margin:0">עוד אין מונחים.</span>'}</div>
      <div class="row" style="margin-top:8px"><input type="text" id="termIn" placeholder="שם, מקום או מונח מקצועי"><button class="tb solid" id="termAdd">${ic("plus")}<span>הוספה</span></button></div>
      <div class="hint">המנוע מצפה למילים האלה ומאיית אותן נכון. מתאים לשמות אנשים, שמות פרויקטים וראשי תיבות. משפיע על תמלולים חדשים.</div></div>
    <div class="box"><h4>${ic("check")}תיקונים שנלמדו</h4>
      ${D.fixes.length ? D.fixes.map((f, i) => `<div class="row${isNew("f:" + fixKey(f)) ? " in" : ""}" data-fix="${i}"><input type="text" data-k="from" value="${esc(f.from)}" aria-label="מה נכתב">
        <span class="sc">←</span><input type="text" data-k="to" value="${esc(f.to)}" aria-label="מה נכון">
        <span class="sc" title="כמה פעמים תוקן">${f.count || 1}×</span>
        <button class="tb icon" data-fdel="${i}" title="מחיקה" aria-label="מחיקה">${ic("trash")}</button></div>`).join("")
      : '<div class="hint" style="margin:0">עוד אין. מסמנים מילה שגויה בתמלול ובוחרים "תקן ולמד".</div>'}
      <div class="hint">כל תיקון כאן מוחל אוטומטית בסוף כל תמלול חדש.</div></div>`;
}
async function save(msg) {
  try { await api.post("/api/vocab", { terms: D.terms, fixes: D.fixes }); if (msg) toast(msg); }
  catch (e) { toast(isNA(e) ? "המילון לא זמין" : "השמירה נכשלה: " + e.message, true); loadVocab(); }
}
function addTerm() {
  const inp = $("#termIn"), v = inp.value.trim();
  if (!v) return;
  for (const t of v.split(/[,،\n]+/).map(x => x.trim()).filter(Boolean)) if (!D.terms.includes(t)) D.terms.push(t);
  render(); save("נוסף למילון"); $("#termIn").focus();
}
pane.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.id === "termAdd") return addTerm();
  if (b.dataset.tdel != null) { const t = D.terms[+b.dataset.tdel]; return leave(b.closest(".tag"), () => { D.terms = D.terms.filter(x => x !== t); render(); save(); }); }
  if (b.dataset.fdel != null) {
    const f = D.fixes[+b.dataset.fdel];
    return leave(b.closest(".row"), () => { D.fixes = D.fixes.filter(x => x !== f); render(); save("התיקון נמחק"); },
      [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-14px)" }]);
  }
});
pane.addEventListener("keydown", e => { if (e.target.id === "termIn" && e.key === "Enter") { e.preventDefault(); addTerm(); } e.stopPropagation(); });
pane.addEventListener("change", e => {
  const row = e.target.closest("[data-fix]"); if (!row) return;
  const f = D.fixes[+row.dataset.fix]; f[e.target.dataset.k] = e.target.value.trim();
  if (!f.from || !f.to) return;
  save("נשמר");
});
on("vocab-changed", loadVocab);

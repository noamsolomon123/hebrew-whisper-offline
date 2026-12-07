// "דוברים" tab: who speaks in this meeting (rename / assign a known voice) + the voice library.
import { $, esc, ic, fmtTime, fmtWhen, toast, ask, promptBox } from "./util.js";
import { api, isNA, shell } from "./api.js";
import { S, on, emit, spkColor, spkName, spkDot, avatar, loadJob } from "./store.js";
import { speakerMenu } from "./transcript.js";
import { enrollRange } from "./textsel.js";
import { hasRange } from "./edits.js";
import { morph } from "./motion-library.js";

const pane = $("#sideSpeakers");
const V = { na: false, err: "" };
// rename feedback: a row whose name changed since the last render flashes once
const names = new Map();
function flash(key, name) {
  const k = key[0] === "s" ? (S.job && S.job.id) + key : key, was = names.get(k), now = performance.now();
  if (!was || was.name !== name) names.set(k, { name, t: was ? now : -1e9 });
  return now - names.get(k).t < 1400 ? " m-renamed" : "";
}

export async function loadVoices() {
  try { S.voices = (await api.get("/api/voices")).voices || []; V.na = false; V.err = ""; }
  catch (e) { V.na = isNA(e); V.err = isNA(e) ? "" : e.message; if (V.na) S.voices = null; }
  render();
}
function render() {
  const j = S.job;
  let h = `<div class="box${V.busy ? " m-busy" : ""}" data-k="bx-meet"><h4>${ic("users")}בפגישה הזאת</h4>`;
  if (!j || j.state !== "done") h += `<div class="hint">${j ? "הדוברים יופיעו בסוף התמלול." : "בחרו פגישה."}</div>`;
  else if (!j.spk) h += `<div class="hint">לא זוהו דוברים נפרדים בהקלטה הזאת.</div>`;
  else {
    const talk = {};
    j.segments.forEach((s, i) => { const k = j.spk[i]; talk[k] = (talk[k] || 0) + (s[1] - s[0]); });
    const ks = Object.keys(talk).map(Number).filter(k => k >= 0).sort((a, b) => talk[b] - talk[a]);
    h += ks.map((k, idx) => {
      const info = (j.speakers || {})[String(k)] || {};
      const score = info.voice && info.score != null ? `<span class="sc" title="ההתאמה לקול השמור">זוהה ${Math.round(info.score * 100)}%</span>` : "";
      return `<div class="row${flash("s" + k, spkName(k))}" data-k="s${k}" style="--i:${idx}">${spkDot(k)}<span class="nm">${esc(spkName(k))}</span>${score}
        <span class="sc" dir="ltr">${fmtTime(talk[k])}</span>
        <button class="tb icon" data-spk="${k}" title="שינוי שם / שיוך קול" aria-label="שינוי שם">${ic("edit")}</button></div>`;
    }).join("");
    h += `<div class="hint">לחיצה על שם בתמלול עושה אותו דבר. שם שנשמר עם "ללמוד" מזוהה אוטומטית בפגישות הבאות.</div>`;
  }
  if (j && j.state === "done" && j.has_audio !== false) {
    const n = j.num_spk || 0;
    h += `<div class="row redo"><span>משתתפים:</span><select id="numSpk" aria-label="כמה השתתפו">
        <option value="0"${n ? "" : " selected"}>אוטומטי</option>${Array.from({ length: 20 }, (_, i) => i + 1).map(k => `<option value="${k}"${n === k ? " selected" : ""}>${k}</option>`).join("")}</select>
      <button class="tb solid" id="redoSpk" ${V.busy ? "disabled" : ""} title="הפרדה מחדש של הדוברים (בלי תמלול מחדש), לפי מספר המשתתפים והאנשים השמורים">${V.busy ? '<span class="spin sm"></span>' : ic("update")}<span>${V.busy ? "מפריד…" : "הפרדה מחדש"}</span></button></div>
      <div class="hint">דובר אחד פוצל לשניים, או ששניים התאחדו? בוחרים כמה השתתפו ולוחצים "הפרדה מחדש".</div>`;
  }
  h += `</div><div class="box" data-k="bx-voices"><h4>${ic("user")}ספריית קולות</h4>`;
  if (V.na) h += `<div class="na" style="padding:8px 0"><b>לא זמין</b>ספריית הקולות עוד לא קיימת בגרסה הזאת של המנוע.</div>`;
  else if (V.err) h += `<div class="hint" style="color:var(--err)">הספרייה לא נטענה: ${esc(V.err)}</div>`;
  else if (S.voices == null) h += `<div class="hint">טוען…</div>`;
  else {
    h += S.voices.length ? S.voices.map(v => `<div class="row${flash("v" + v.id, v.name)}" data-k="v${esc(v.id)}">${avatar(v.id, v.name, "av sm")}<button class="nm linkish" data-person="${esc(v.id)}" title="דף האדם: כל הפגישות, תמונה, קול">${esc(v.name)}</button>
        <span class="sc">${v.samples === 1 ? "דוגמה אחת" : (v.samples || 0) + " דוגמאות"}${v.updated ? " · " + fmtWhen(v.updated) : ""}</span>
        <button class="tb icon" data-vren="${esc(v.id)}" title="שינוי שם" aria-label="שינוי שם">${ic("edit")}</button>
        <button class="tb icon" data-vdel="${esc(v.id)}" title="מחיקה" aria-label="מחיקה">${ic("trash")}</button></div>`).join("")
      : `<div class="hint">עוד אין קולות שמורים.</div>`;
    h += `<div class="row" style="margin-top:6px"><button class="tb solid" id="vEnroll" ${j && j.state === "done" && hasRange() ? "" : "disabled"} title="מסמנים קטע שבו מדבר רק אדם אחד (גרירה על ציר הזמן או סימון טקסט)">${ic("plus")}<span>מהקטע המסומן</span></button>
      ${shell && shell.openFiles ? `<button class="tb solid" id="vFile">${ic("upload")}<span>מקובץ דוגמה</span></button>` : ""}</div>
      <div class="hint">הזיהוי משווה "טביעת קול" של כל דובר לדוגמאות השמורות. כל תיוג ותיקון מוסיף דוגמאות, וכך הזיהוי משתפר עם הזמן. זה לא אימון של מודל, רק ספרייה שגדלה.</div>`;
  }
  morph(pane, h + "</div>", { fx: V.lastJob === (j && j.id) });
  V.lastJob = j && j.id;
}
pane.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.person) return emit("person", b.dataset.person);
  if (b.dataset.spk != null) { const r = b.getBoundingClientRect(); return speakerMenu(+b.dataset.spk, r.right, r.bottom + 4); }
  if (b.id === "vEnroll") return enrollRange(S.inPt, S.outPt);
  if (b.id === "redoSpk") return redo();
  if (b.id === "vFile") {
    const paths = (await shell.openFiles().catch(() => null)) || [];
    if (!paths.length) return;
    const name = await promptBox("דוגמת קול מקובץ", "", "של מי הקול בקובץ?");
    if (!name) return;
    try { await api.post("/api/voices/enroll", { name, path: paths[0] }); toast(`הקול של "${name}" נשמר`); loadVoices(); }
    catch (err) { toast("השמירה נכשלה: " + err.message, true); }
    return;
  }
  const v = (S.voices || []).find(x => x.id === (b.dataset.vren || b.dataset.vdel));
  if (b.dataset.vren && v) {
    const name = await promptBox("שינוי שם הקול", v.name);
    if (!name || name === v.name) return;
    try { await api.post("/api/voices/rename", { id: v.id, name }); loadVoices(); } catch (err) { toast("שינוי השם נכשל", true); }
  }
  if (b.dataset.vdel && v) ask(`למחוק את הקול "${v.name}"?`, "הדוברים בפגישות שכבר נשמרו לא ישתנו. בפגישות הבאות הקול הזה לא יזוהה.", [
    { label: "מחיקה", cls: "solid danger", fn: async () => { try { await api.post("/api/voices/delete", { id: v.id }); loadVoices(); } catch (err) { toast("המחיקה נכשלה", true); } } },
    { label: "ביטול" }]);
});
async function redo() {
  const j = S.job; if (!j || V.busy) return;
  const num = +$("#numSpk").value;
  const hand = Object.values(j.speakers || {}).filter(e => e.name && !e.voice).map(e => e.name);
  const go = async () => {
    V.busy = true; render();
    try {
      const d = await api.post("/api/speakers/redo", { job: j.id, num });
      const k = new Set((d.spk || []).filter(x => x >= 0)).size || 1;
      toast(`הדוברים הופרדו מחדש: ${k === 1 ? "דובר אחד" : k + " דוברים"}`);
    } catch (e) { toast(isNA(e) ? "הפרדה מחדש עוד לא זמינה בגרסה הזאת של המנוע" : "ההפרדה נכשלה: " + e.message, true); }
    V.busy = false; await loadJob(true); render(); emit("speakers");
  };
  if (!hand.length) return go();
  ask("להפריד מחדש?", `השמות ${hand.join(", ")} לא שמורים באנשים, ולכן יימחקו. אנשים שמורים יזוהו שוב לבד.`, [
    { label: "הפרדה מחדש", cls: "solid", fn: go }, { label: "ביטול" }]);
}
on("job", render);
on("speakers", render);
on("people", render);
on("range", () => { const b = $("#vEnroll"); if (b) b.disabled = !(S.job && S.job.state === "done" && hasRange()); });
on("voices-changed", loadVoices);

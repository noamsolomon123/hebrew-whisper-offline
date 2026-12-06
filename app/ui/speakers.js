// "דוברים" tab: who speaks in this meeting (rename / assign a known voice) + the voice library.
import { $, esc, ic, fmtTime, fmtWhen, toast, ask, promptBox } from "./util.js";
import { api, isNA, shell } from "./api.js";
import { S, on, emit, spkColor, spkName, spkDot, avatar } from "./store.js";
import { speakerMenu } from "./transcript.js";
import { enrollRange } from "./textsel.js";
import { hasRange } from "./edits.js";

const pane = $("#sideSpeakers");
const V = { na: false, err: "" };

export async function loadVoices() {
  try { S.voices = (await api.get("/api/voices")).voices || []; V.na = false; V.err = ""; }
  catch (e) { V.na = isNA(e); V.err = isNA(e) ? "" : e.message; if (V.na) S.voices = null; }
  render();
}
function render() {
  const j = S.job;
  let h = `<div class="box"><h4>${ic("users")}בפגישה הזאת</h4>`;
  if (!j || j.state !== "done") h += `<div class="hint">${j ? "הדוברים יופיעו בסוף התמלול." : "בחרו פגישה."}</div>`;
  else if (!j.spk) h += `<div class="hint">לא זוהו דוברים נפרדים בהקלטה הזאת.</div>`;
  else {
    const talk = {};
    j.segments.forEach((s, i) => { const k = j.spk[i]; talk[k] = (talk[k] || 0) + (s[1] - s[0]); });
    const ks = Object.keys(talk).map(Number).filter(k => k >= 0).sort((a, b) => talk[b] - talk[a]);
    h += ks.map(k => {
      const info = (j.speakers || {})[String(k)] || {};
      const score = info.voice && info.score != null ? `<span class="sc" title="ההתאמה לקול השמור">זוהה ${Math.round(info.score * 100)}%</span>` : "";
      return `<div class="row">${spkDot(k)}<span class="nm">${esc(spkName(k))}</span>${score}
        <span class="sc" dir="ltr">${fmtTime(talk[k])}</span>
        <button class="tb icon" data-spk="${k}" title="שינוי שם / שיוך קול" aria-label="שינוי שם">${ic("edit")}</button></div>`;
    }).join("");
    h += `<div class="hint">לחיצה על שם בתמלול עושה אותו דבר. שם שנשמר עם "ללמוד" מזוהה אוטומטית בפגישות הבאות.</div>`;
  }
  h += `</div><div class="box"><h4>${ic("user")}ספריית קולות</h4>`;
  if (V.na) h += `<div class="na" style="padding:8px 0"><b>לא זמין</b>ספריית הקולות עוד לא קיימת בגרסה הזאת של המנוע.</div>`;
  else if (V.err) h += `<div class="hint" style="color:var(--err)">הספרייה לא נטענה: ${esc(V.err)}</div>`;
  else if (S.voices == null) h += `<div class="hint">טוען…</div>`;
  else {
    h += S.voices.length ? S.voices.map(v => `<div class="row">${avatar(v.id, v.name, "av sm")}<button class="nm linkish" data-person="${esc(v.id)}" title="דף האדם: כל הפגישות, תמונה, קול">${esc(v.name)}</button>
        <span class="sc">${v.samples === 1 ? "דוגמה אחת" : (v.samples || 0) + " דוגמאות"}${v.updated ? " · " + fmtWhen(v.updated) : ""}</span>
        <button class="tb icon" data-vren="${esc(v.id)}" title="שינוי שם" aria-label="שינוי שם">${ic("edit")}</button>
        <button class="tb icon" data-vdel="${esc(v.id)}" title="מחיקה" aria-label="מחיקה">${ic("trash")}</button></div>`).join("")
      : `<div class="hint">עוד אין קולות שמורים.</div>`;
    h += `<div class="row" style="margin-top:6px"><button class="tb solid" id="vEnroll" ${j && j.state === "done" && hasRange() ? "" : "disabled"} title="מסמנים קטע שבו מדבר רק אדם אחד (גרירה על ציר הזמן או סימון טקסט)">${ic("plus")}<span>מהקטע המסומן</span></button>
      ${shell && shell.openFiles ? `<button class="tb solid" id="vFile">${ic("upload")}<span>מקובץ דוגמה</span></button>` : ""}</div>
      <div class="hint">הזיהוי משווה "טביעת קול" של כל דובר לדוגמאות השמורות. כל תיוג ותיקון מוסיף דוגמאות, וכך הזיהוי משתפר עם הזמן. זה לא אימון של מודל, רק ספרייה שגדלה.</div>`;
  }
  pane.innerHTML = h + "</div>";
}
pane.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.person) return emit("person", b.dataset.person);
  if (b.dataset.spk != null) { const r = b.getBoundingClientRect(); return speakerMenu(+b.dataset.spk, r.right, r.bottom + 4); }
  if (b.id === "vEnroll") return enrollRange(S.inPt, S.outPt);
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
on("job", render);
on("speakers", render);
on("people", render);
on("range", () => { const b = $("#vEnroll"); if (b) b.disabled = !(S.job && S.job.state === "done" && hasRange()); });
on("voices-changed", loadVoices);

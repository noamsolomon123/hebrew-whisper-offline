// Software updates (kits in the updates folder, see updates.py) + settings dialog.
import { $, esc, toast, ask, dialog, ic } from "./util.js";
import { api, hwFetch } from "./api.js";
import { S } from "./store.js";
import { anyBusy } from "./project.js";
import { openAiEngine } from "./aiengine.js";
import { motionOn, setMotion } from "./motion.js";

const U = { seen: null, lastSeen: false, updating: null, dlg: null, outDir: "" };

export function onStatus(d) {
  U.outDir = d.out_dir || U.outDir;
  if (U.updating) {   // the installer closed and restarted the app: reload into the new version
    if (d.version && d.version !== U.updating.from) location.reload();
    return true;
  }
  const up = S.update; if (!up) return false;
  const a = up.available, b = $("#btnUpd");
  b.classList.toggle("has", !!a);
  b.querySelector("span").textContent = a ? "עדכון " + a.version : "עדכונים";
  if (a && U.seen !== a.version) { U.seen = a.version; toast("גרסה " + a.version + " מוכנה להתקנה · עדכונים"); }
  if (up.last && !U.lastSeen) {
    U.lastSeen = true;
    const l = up.last;
    if (l.ok && l.result === "ok") toast("עודכן לגרסה " + l.to);
    else if (l.ok && l.result === "restored") toast("הוחזרה גרסה " + l.to);
    else if (!l.ok) ask("העדכון לא הותקן", (l.error || "") + " · שום דבר לא השתנה.", [{ label: "סגירה" }]);
  }
  if (U.dlg && U.dlg.isConnected) paint();
  return false;
}
function paint(msg, err) {
  const up = S.update, d = U.dlg; if (!up || !d) return;
  d.querySelector("#updVer").textContent = up.version;
  const dir = d.querySelector("#updDir");
  if (document.activeElement !== dir && !dir.dataset.touched) dir.value = up.folder || "";
  const m = d.querySelector("#updMsg"), a = up.available;
  m.style.color = err || up.error ? "var(--err)" : "";
  m.textContent = msg || up.error || (!up.folder ? "עוד לא נבחרה תיקיית עדכונים." : a ? "" : "אין עדכון חדש בתיקייה. הגרסה המותקנת היא האחרונה.");
  d.querySelector("#updNew").hidden = !a;
  if (a) { d.querySelector("#updNewV").textContent = a.version; d.querySelector("#updNotes").innerHTML = (a.notes || []).map(n => `<li>${esc(n)}</li>`).join(""); }
}
export async function openUpdates() {
  U.dlg = dialog({ title: "עדכוני תוכנה", body: `
    <div>גרסה מותקנת: <b id="updVer">—</b></div>
    <label for="updDir">תיקיית העדכונים (בוחרים פעם אחת; לשם מחלצים כל ערכת עדכון)</label>
    <div class="row"><input type="text" id="updDir" dir="ltr" placeholder="\\\\PC\\HebrewWhisper-Updates או D:\\Updates"><button class="tb solid" id="updSave">שמירה וחיפוש</button></div>
    <div id="updMsg" class="muted"></div>
    <div id="updNew" hidden><div>גרסה <b id="updNewV"></b> מוכנה להתקנה</div><ul id="updNotes"></ul>
      <button class="tb primary" id="updGo">${ic("update")}<span>עדכון והפעלה מחדש</span></button>
      <div class="hint">העבודה הפתוחה נשמרת וחוזרת אחרי העדכון. אם משהו לא בסדר: RESTORE-HEBREW-WHISPER.bat שבערכה מחזיר את הגרסה הקודמת.</div></div>` });
  const d = U.dlg;
  d.querySelector("#updDir").oninput = e => { e.target.dataset.touched = "1"; };
  d.querySelector("#updDir").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); d.querySelector("#updSave").click(); } };
  d.querySelector("#updSave").onclick = async () => {
    paint("מחפש…");
    const r = await hwFetch("/api/update/folder", { method: "POST", body: d.querySelector("#updDir").value.trim() });
    const x = await r.json().catch(() => ({}));
    if (!r.ok) return paint(x.error || "שגיאה", true);
    S.update = x; delete d.querySelector("#updDir").dataset.touched; paint();
  };
  d.querySelector("#updGo").onclick = apply;
  paint("מחפש…");
  try { S.update = await api.post("/api/update/check"); } catch (e) { /* show what we have */ }
  paint();
}
async function apply() {
  if (anyBusy()) return toast("אפשר לעדכן כשאין תמלול או AI באמצע");
  const from = S.update.version;
  const r = await hwFetch("/api/update/apply", { method: "POST" });
  if (!r.ok) {
    const x = await r.json().catch(() => ({}));
    return paint(r.status === 409 ? "יש עבודה באמצע. אפשר לעדכן כשהיא תסתיים." : (x.error || "העדכון לא הופעל"), true);
  }
  $("#modal").classList.remove("on");
  U.updating = { from, t0: Date.now() };
  $("#updating").style.display = "flex";
  setInterval(() => {
    if (Date.now() - U.updating.t0 > 240000)
      $("#updatingT").textContent = "זה לוקח יותר מהרגיל. אם החלון לא חוזר, פתחו שוב את התוכנה. פרטים: _updates\\update-log.txt";
  }, 2000);
}
export const isUpdating = () => !!U.updating;
$("#btnUpd").onclick = openUpdates;

$("#btnSettings").onclick = () => dialog({ title: "הגדרות", body: `
  <div>גרסה <b>${esc(S.version)}</b>${window.hwShell ? " · אפליקציה" : " · דפדפן"}</div>
  <div class="muted">מנוע: ${S.model.model === "ready" ? (S.model.device === "cuda" ? "מוכן, כרטיס גרפי" : "מוכן, מעבד (איטי)") : S.model.model === "loading" ? "המודל נטען…" : "שגיאה"}</div>
  <label>תיקיית התוצאות</label><div class="row"><input type="text" readonly dir="ltr" value="${esc(U.outDir)}"><button class="tb solid" id="setFolder">${ic("folder")}<span>פתיחה</span></button></div>
  <label>מנוע AI (סיכום וצ'אט)</label><div class="row"><button class="tb solid" id="setAi">${ic("spark")}<span>בחירת מנוע / שרת בעבודה</span></button></div>
  <label>תמלול</label><label class="check"><input type="checkbox" id="setDenoise" disabled> ניקוי רעשים לפני תמלול</label>
  <div class="hint">להקלטות עם מזגן, מאוורר, רחש או זמזום. חל על תמלולים חדשים. הקובץ המקורי לא משתנה.</div>
  <label>פריסה</label><div class="row"><button class="tb solid" id="setLayout">איפוס גודל הפאנלים</button></div>
  <label>תצוגה</label><label class="check"><input type="checkbox" id="setMotion"${motionOn() ? " checked" : ""}> אנימציות</label>
  <div class="hint">תנועה רכה במעברים, בחלונות ובתפריטים. כשכבוי, הכל מתחלף מיד.</div>`,
  buttons: [{ label: "סגירה" }],
  onOpen: d => {
    d.querySelector("#setAi").onclick = openAiEngine;
    const dn = d.querySelector("#setDenoise");
    api.get("/api/settings").then(s => { dn.checked = !!s.denoise; dn.disabled = false; }).catch(() => {});
    dn.onchange = () => api.post("/api/settings", { denoise: dn.checked })
      .then(() => toast(dn.checked ? "ניקוי רעשים יופעל בתמלולים הבאים" : "ניקוי רעשים כבוי"), e => toast("לא נשמר: " + e.message, true));
    d.querySelector("#setMotion").onchange = e => setMotion(e.target.checked);
    d.querySelector("#setFolder").onclick = () => hwFetch("/api/open-folder");
    d.querySelector("#setLayout").onclick = () => { for (const k of ["lib", "side", "tl"]) localStorage.removeItem("hw.size." + k); location.reload(); };
  } });

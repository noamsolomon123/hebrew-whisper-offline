// Project = the open window's recordings. Save to history, new, open, delete; never lose unsaved work.
import { $, toast, ask, dialog, esc, stem } from "./util.js";
import { api, hwFetch } from "./api.js";
import { S, emit, selectJob } from "./store.js";

export const anyBusy = () => S.jobs.some(j => j.state === "queued" || j.state === "running" || j.ai_state === "queued" || j.ai_state === "running") || Object.keys(S.uploads).length > 0;
export const unsaved = () => S.project.dirty && S.jobs.length > 0;
let pollNow = () => {};
export const setPoller = fn => { pollNow = fn; };

export function paintProject() {
  const p = S.project;
  $("#projName").textContent = p.name || "פרויקט חדש";
  $("#projName").title = (p.name || "פרויקט חדש") + " · לחיצה לשמירה בשם";
  const st = $("#projState");
  st.classList.toggle("dirty", unsaved());
  st.textContent = !S.jobs.length && !p.id ? "" : unsaved() ? (p.id ? "שינויים שלא נשמרו" : "לא נשמר") : "נשמר";
  $("#btnSave").disabled = !S.jobs.length;
  $("#btnSave").classList.toggle("primary", unsaved());
  $("#btnExportAll").disabled = !S.jobs.some(j => j.state === "done");
}

export function saveAs(then) {
  const ai = S.jobs.find(j => j.ai && j.ai.title);
  const guess = S.project.name || (ai ? ai.ai.title : S.jobs[0] ? stem(S.jobs[0].name) : "");
  dialog({ title: "שמירת הפרויקט", body: `<label for="saveName">שם הפרויקט</label><input type="text" id="saveName" value="${esc(guess)}" placeholder="למשל: ישיבת צוות 15.10">`,
    buttons: [{ label: "שמירה", cls: "primary", fn: async d => { if (await saveProject(d.querySelector("#saveName").value.trim())) { toast("נשמר"); then && then(); } } },
      { label: "ביטול" }] });
}
export async function saveProject(name) {
  emit("before-save");
  let r = null;
  try { r = await hwFetch("/api/project/save" + (name ? "?name=" + encodeURIComponent(name) : ""), { method: "POST" }); } catch (e) { /* below */ }
  await pollNow();
  emit("saved");
  if (r && r.ok) return true;
  let msg = "לא הצלחנו לשמור את הפרויקט.";
  try { msg = (await r.json()).error || msg; } catch (e) { /* keep */ }
  ask("השמירה נכשלה", msg + " העבודה לא נמחקה ונשמרת זמנית גם בגיבוי אוטומטי.", [{ label: "הבנתי" }]);
  return false;
}
export async function save() {
  if (!S.jobs.length) return;
  if (!S.project.id) return saveAs();
  if (await saveProject()) toast("נשמר");
}
// Runs action after making sure nothing unsaved is lost.
export function guard(action) {
  if (anyBusy()) return toast("יש עבודה שרצה עכשיו. אפשר להחליף פרויקט כשהיא תסתיים.");
  if (!unsaved()) return action();
  ask("לשמור את הפרויקט הנוכחי?", "יש בו עבודה שלא נשמרה.", [
    { label: "שמירה", cls: "primary", fn: async () => { if (!S.project.id) return saveAs(action); if (await saveProject()) action(); } },
    { label: "בלי לשמור", cls: "solid danger", fn: action },
    { label: "ביטול" }]);
}
export async function switchTo(path, then) {
  try { await api.post(path); }
  catch (e) { return toast(e.status === 409 ? "יש עבודה שרצה עכשיו. חכו לסיום." : "הפתיחה נכשלה", true); }
  S.sel = null; S.job = null; S.jobKey = "";
  emit("select"); emit("job", true);
  await pollNow();
  then && then();
}
export const newProject = () => guard(() => switchTo("/api/project/new"));
// Opens a saved project (or stays, when it is the open one) and jumps to job/time.
export function openProject(pid, job, at) {
  const go = () => { if (job) selectJob(job, at); };
  if (!pid || (pid === S.project.id && S.jobs.some(j => j.id === job))) return go();
  guard(() => switchTo("/api/project/open?id=" + encodeURIComponent(pid), go));
}
export function deleteProject(p, after) {
  ask(`למחוק את "${p.name}"?`, "הפרויקט יימחק מהספרייה. קבצי ה-TXT וה-Word שבתיקיית התוצאות נשארים.", [
    { label: "מחיקה", cls: "solid danger", fn: async () => { await api.post("/api/project/delete?id=" + encodeURIComponent(p.id)).catch(() => {}); after && after(); pollNow(); } },
    { label: "ביטול" }]);
}
$("#btnSave").onclick = save;
$("#btnNew").onclick = newProject;
$("#projName").onclick = () => S.jobs.length ? saveAs() : null;
window.addEventListener("beforeunload", e => { if (unsaved() && !window.hwShell) { e.preventDefault(); e.returnValue = ""; } });

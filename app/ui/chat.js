// AI panel: chat about this meeting or all meetings (streamed: /api/chat + /api/chat/poll), quick prompts,
// saved prompts editor, clickable times and sources, copy / save TXT / Word per answer.
import { $, esc, ic, toast, dialog, copyText, fmtTime, stem } from "./util.js";
import { api, isNA, saveText } from "./api.js";
import { S, on, emit } from "./store.js";
import { openProject } from "./project.js";
import { smooth } from "./motion-content.js";

const pane = $("#sideChat");
const C = { scope: localStorage.getItem("hw.chatScope") || "job", all: [], pending: null, prompts: null, promptsNA: false, chatNA: false, jobFor: null, local: [],
  shown: { key: "", n: 0 }, justDone: null };   // shown: messages already on screen (only new ones slide in)

pane.innerHTML = `
  <div class="scope"><div class="seg-ctl" role="radiogroup" aria-label="על מה שואלים">
    <button data-scope="job" role="radio">פגישה זו</button><button data-scope="all" role="radio">כל הפגישות</button></div>
    <span class="grow"></span><button class="tb icon" id="chatClear" title="ניקוי השיחה" aria-label="ניקוי השיחה">${ic("trash")}</button></div>
  <div class="msgs scroll" id="msgs"></div>
  <div class="chips" id="pchips"></div>
  <div class="composer"><textarea id="chatIn" placeholder="שאלה או בקשה, למשל: מה הוחלט לגבי התקציב?" aria-label="הודעה ל-AI"></textarea>
    <button class="tb primary icon" id="chatSend" title="שליחה (Enter)" aria-label="שליחה">${ic("send")}</button></div>`;
const msgs = $("#msgs"), input = $("#chatIn");

const thread = () => C.scope === "all" ? C.all : (S.job && S.job.id === C.jobFor ? C.local : []);
function syncFromJob() {
  if (!S.job) { C.jobFor = null; C.local = []; return; }
  if (C.jobFor !== S.job.id || !C.pending) { C.jobFor = S.job.id; C.local = (S.job.chat || []).map(m => ({ ...m })); }
}
function fmtMsg(t, allScope) {
  let h = esc(t);
  h = h.replace(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/g, (m, x) => {
    const sec = x.split(":").map(Number).reduce((a, v) => a * 60 + v, 0);
    return allScope ? m : `<button class="time" data-t="${sec}" title="ניגון מנקודה זו">[${x}]</button>`;
  });
  return h.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
}
export function renderChat() {
  for (const b of pane.querySelectorAll("[data-scope]")) { b.classList.toggle("on", b.dataset.scope === C.scope); b.setAttribute("aria-checked", b.dataset.scope === C.scope); }
  const all = C.scope === "all";
  const ready = all || (S.job && S.job.state === "done");
  input.disabled = !ready || !!C.pending; $("#chatSend").disabled = !ready || !!C.pending;
  input.placeholder = all ? "שאלה על כל הפגישות, למשל: מה הוחלט על X?" : "שאלה או בקשה על הפגישה, למשל: מה הוחלט לגבי התקציב?";
  $("#chatClear").disabled = !thread().length || !!C.pending;
  if (C.chatNA) {
    msgs.innerHTML = `<div class="na"><b>צ'אט AI לא זמין</b>הגרסה הזאת של המנוע עוד לא תומכת בשיחה. הסיכום המסודר זמין בלשונית "סיכום מסודר".</div>`;
  } else if (!ready) {
    msgs.innerHTML = `<div class="na"><b>${S.job ? "הצ'אט ייפתח בסוף התמלול" : "בחרו פגישה"}</b>${S.job ? "" : 'או עברו ל"כל הפגישות" כדי לשאול על כולן.'}</div>`;
  } else if (!thread().length) {
    C.shown = { key: C.scope + ":" + (all ? "" : C.jobFor), n: 0 };
    msgs.innerHTML = `<div class="na"><b>${all ? "שאלה על כל הפגישות" : "שאלה על הפגישה"}</b>${all ? "התשובה מפנה לפגישה ולזמן המדויק." : "התשובה מבוססת רק על התמלול, בלי החלקים החתוכים. אפשר גם לבחור הנחיה מוכנה למטה."}</div>`;
  } else {
    const th = thread(), key = C.scope + ":" + (all ? "" : C.jobFor), from = C.shown.key === key ? C.shown.n : th.length;
    const grew = th.length > from;
    C.shown = { key, n: th.length };
    msgs.innerHTML = th.map((m, k) => {
      const srcs = (m.sources || []).map((s, i) => `<button class="src" data-src="${k}:${i}" style="--i:${i}" title="פתיחת הפגישה בנקודה הזאת">${esc(stem(s.name || "פגישה"))} · ${fmtTime(s.start)}</button>`).join("");
      const body = m.role === "assistant" && !m.text && !m.error ? '<div class="think" role="status"><i></i><i></i><i></i><span>חושב…</span></div>' : fmtMsg(m.text || "", all);
      const acts = m.role === "assistant" && m.text && !m.pending ? `<div class="acts">
          <button class="tb icon" data-copy="${k}" title="העתקה" aria-label="העתקה">${ic("copy")}</button>
          <button class="tb" data-save="${k}:txt" title="שמירה כ-TXT">${ic("txt")}<span>TXT</span></button>
          <button class="tb" data-save="${k}:docx" title="שמירה כ-Word">${ic("word")}<span>Word</span></button></div>` : "";
      const cls = (k >= from ? " in" : "") + (m === C.justDone ? " landed" : "");
      return `<div class="msg ${m.role}${m.error ? " err" : ""}${cls}" style="--i:${Math.max(0, k - from)}">${body}${m.error ? `<div>${esc(m.error)}</div>` : ""}${srcs ? `<div class="srcs">${srcs}</div>` : ""}${acts}</div>`;
    }).join("");
    C.justDone = null;
    if (grew) msgs.scrollTo({ top: msgs.scrollHeight, behavior: smooth() }); else msgs.scrollTop = msgs.scrollHeight;
  }
  renderChips();
}
function renderChips() {
  const box = $("#pchips");
  if (C.chatNA || C.promptsNA || !C.prompts) { box.innerHTML = ""; return; }
  const ready = !C.pending && (C.scope === "all" || (S.job && S.job.state === "done"));
  box.innerHTML = C.prompts.map((p, i) => `<button class="pchip" data-pr="${i}" title="${esc(p.text)}"${ready ? "" : " disabled"}>${esc(p.title)}</button>`).join("") +
    `<button class="pchip mng" id="pManage" title="עריכת ההנחיות השמורות">עריכה…</button>`;
}
export async function loadPrompts() {
  try { C.prompts = (await api.get("/api/prompts")).prompts || []; C.promptsNA = false; }
  catch (e) { C.promptsNA = isNA(e); }
  renderChips();
}

export async function send(text) {
  text = String(text || "").trim();
  if (!text || C.pending) return;
  const all = C.scope === "all";
  if (!all && !(S.job && S.job.state === "done")) return;
  const th = all ? C.all : (syncFromJob(), C.local);
  th.push({ role: "user", text, ts: Date.now() / 1000 });
  const ans = { role: "assistant", text: "", pending: true };
  th.push(ans);
  C.pending = ans; input.value = ""; renderChat();
  try {
    const d = await api.post("/api/chat", { jobs: all ? "all" : [S.job.id], text });
    C.chatNA = false;
    await follow(d.chat_id, ans);
  } catch (e) {
    if (isNA(e)) { C.chatNA = true; th.splice(-2, 2); }
    else ans.error = "ה-AI לא ענה: " + (e.message || "שגיאה");
  }
  ans.pending = false; C.pending = null; C.justDone = ans; renderChat();
}
async function follow(id, ans) {
  let fails = 0;
  for (;;) {
    await new Promise(r => setTimeout(r, 350));
    let d;
    try { d = await api.get("/api/chat/poll?id=" + encodeURIComponent(id)); fails = 0; }
    catch (e) { if (++fails > 8) { ans.error = "החיבור למנוע נקטע"; return; } continue; }
    const grew = d.text !== ans.text;
    ans.text = d.text || ""; ans.sources = d.sources || [];
    if (d.error) ans.error = d.error;
    if (d.done || d.error) return;
    if (grew) paintStreaming(ans);
  }
}
function paintStreaming(ans) {   // cheap update of the growing answer only
  const el = msgs.lastElementChild;
  if (!el || !el.classList.contains("assistant")) return renderChat();
  const first = !el.classList.contains("streaming");
  el.classList.add("streaming");
  el.innerHTML = fmtMsg(ans.text, C.scope === "all") + '<span class="caret" aria-hidden="true"></span>';
  if (msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 160) msgs.scrollTo({ top: msgs.scrollHeight, behavior: first ? "auto" : smooth() });
}

/* ---- prompts editor ---- */
function managePrompts() {
  const rows = (C.prompts || []).map(p => ({ ...p }));
  const row = (p, i) => `<div class="box" data-row="${i}" style="padding:8px 0">
      <div class="row"><input type="text" data-k="title" value="${esc(p.title)}" placeholder="שם קצר"><button class="tb icon" data-del="${i}" title="מחיקה" aria-label="מחיקה">${ic("trash")}</button></div>
      <textarea data-k="text" rows="3" style="width:100%">${esc(p.text)}</textarea></div>`;
  const dlg = dialog({ title: "הנחיות שמורות", wide: true,
    body: `<div class="muted">הנחיה = בקשה מוכנה ל-AI. לחיצה על הנחיה שולחת אותה על הפגישה הפתוחה.</div><div id="prRows"></div><button class="tb solid" id="prAdd">${ic("plus")}<span>הנחיה חדשה</span></button>`,
    buttons: [{ label: "שמירה", cls: "primary", fn: async d => {
      collect(d);
      const clean = rows.filter(r => r.title.trim() && r.text.trim()).map((r, i) => ({ id: r.id || "p" + Date.now().toString(36) + i, title: r.title.trim(), text: r.text.trim() }));
      try { await api.post("/api/prompts", { prompts: clean }); C.prompts = clean; renderChips(); toast("ההנחיות נשמרו"); }
      catch (e) { toast("השמירה נכשלה: " + e.message, true); return false; }
    } }, { label: "ביטול" }] });
  const paint = () => { dlg.querySelector("#prRows").innerHTML = rows.map(row).join(""); };
  const collect = d => d.querySelectorAll("[data-row]").forEach(el => { const r = rows[+el.dataset.row]; r.title = el.querySelector('[data-k="title"]').value; r.text = el.querySelector('[data-k="text"]').value; });
  dlg.querySelector("#prAdd").onclick = () => { collect(dlg); rows.push({ title: "", text: "" }); paint(); dlg.querySelector("[data-row]:last-child input").focus(); };
  dlg.addEventListener("click", e => { const b = e.target.closest("[data-del]"); if (b) { collect(dlg); rows.splice(+b.dataset.del, 1); paint(); } });
  paint();
}

/* ---- events ---- */
pane.addEventListener("click", async e => {
  const sc = e.target.closest("[data-scope]");
  if (sc && !C.pending) { C.scope = sc.dataset.scope; localStorage.setItem("hw.chatScope", C.scope); return renderChat(); }
  const pr = e.target.closest("[data-pr]");
  if (pr) return send(C.prompts[+pr.dataset.pr].text);
  if (e.target.closest("#pManage")) return managePrompts();
  const t = e.target.closest(".time");
  if (t) return emit("seek", +t.dataset.t, true);
  const src = e.target.closest("[data-src]");
  if (src) { const [k, i] = src.dataset.src.split(":").map(Number); const s = thread()[k].sources[i]; return openProject(s.pid || S.project.id, s.job, s.start); }
  const cp = e.target.closest("[data-copy]");
  if (cp) return copyText(thread()[+cp.dataset.copy].text);
  const sv = e.target.closest("[data-save]");
  if (sv) {
    const [k, fmt] = sv.dataset.save.split(":");
    const name = (C.scope === "all" ? "כל הפגישות" : stem(S.job.name)) + " - AI";
    try { await saveText(thread()[+k].text, name, fmt); } catch (err) { toast("השמירה נכשלה", true); }
  }
});
$("#chatClear").onclick = async () => {
  if (C.scope === "all") { C.all = []; return renderChat(); }
  try { await api.post("/api/chat/clear", { job: S.job.id }); C.local = []; if (S.job) S.job.chat = []; renderChat(); }
  catch (e) { toast(isNA(e) ? "לא זמין בגרסה הזאת של המנוע" : "הניקוי נכשל", true); }
};
$("#chatSend").onclick = () => send(input.value);
input.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input.value); }
  e.stopPropagation();
});
on("job", () => { syncFromJob(); renderChat(); });
export const focusChat = () => input.focus();
renderChat();

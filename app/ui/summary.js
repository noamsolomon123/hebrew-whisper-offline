// The structured AI summary (tasks, decisions, timeline...): the "סיכום" view of the center panel.
import { $, esc, ic, toast, copyText, stem } from "./util.js";
import { api, hwFetch, saveBlob } from "./api.js";
import { S, on, emit, cuts, selJob } from "./store.js";
import { exportText } from "./transcript.js";

const pane = $("#txSummary");
let seenSt = { id: null, wait: false };   // wait: AI was working; the next result shown "lands" (staggered cards)
const done = {};   // "jobid:i" -> bool (ticked here before the server echoes it)
const parseT = s => { const p = String(s || "").trim().split(":").map(Number); return p.length < 2 || p.some(isNaN) ? null : p.reduce((a, v) => a * 60 + v, 0); };
const timeBtn = t => t ? (parseT(t) != null ? `<button class="time" data-t="${parseT(t)}" title="ניגון מנקודה זו">${esc(t)}</button>` : `<span class="time">${esc(t)}</span>`) : "";

export function renderSummary() {
  const j = S.job, pj = selJob();
  if (!j || j.state !== "done") { pane.innerHTML = `<div class="na"><b>${j ? "הסיכום זמין בסוף התמלול" : "בחרו פגישה"}</b></div>`; return; }
  let st = (pj && pj.ai_state) || j.ai_state;
  const r = j.ai, busy = x => x === "running" || x === "queued";
  if (st === "done" && busy(j.ai_state)) st = j.ai_state;   // the new result is not loaded yet: keep waiting, don't flash the old one
  const fresh = seenSt.id !== j.id, wait = !fresh && seenSt.wait;
  const landing = !!r && wait && !busy(st) && st !== "error";
  seenSt = { id: j.id, wait: busy(st) || (wait && !r && st !== "error") };
  const head = `<div class="scope"><button class="tb ${r ? "solid" : "primary"}" id="sumRun" ${st === "running" || st === "queued" || S.model.model === "loading" ? "disabled" : ""}>${ic("spark")}<span>${r ? "סידור מחדש" : "סידור עם AI"}</span></button>
    <span class="grow"></span>${r ? `<button class="tb icon" id="sumCopy" title="העתקה" aria-label="העתקה">${ic("copy")}</button>
    <button class="tb" id="sumTxt">${ic("txt")}<span>TXT</span></button><button class="tb" id="sumDocx">${ic("word")}<span>Word</span></button>` : ""}</div>`;
  const ctx = `<details class="ctxbox"${j.context || !r ? " open" : ""}><summary>רקע להקלטה${j.context ? "" : " <span class=\"meta\">(לא חובה)</span>"}</summary>
    <textarea id="sumCtx" rows="3" placeholder="על מה ההקלטה, מי השתתף, שמות ומונחים. ה-AI ישתמש בזה כדי לסכם מדויק יותר">${esc(j.context || "")}</textarea>
    <div class="hint">נשמר אוטומטית. כדי שישפיע על סיכום קיים: סידור מחדש.</div></details>`;
  if (st === "queued" || st === "running") {
    const msg = esc((pj && pj.ai_msg) || (st === "queued" ? "ממתין בתור…" : "מסדר…")), w = pane.querySelector(".aiwait");
    if (w && w.dataset.job === j.id) { w.querySelector(".aiw-msg").innerHTML = msg; return; }   // keep the shimmer running, only the line changes
    const line = (w, h) => `<i class="sk" style="width:${w}%${h ? ";height:" + h + "px" : ""}"></i>`;
    const skCard = (i, ws) => `<div class="sk-card" style="--i:${i}">${line(28, 12)}${ws.map(x => line(x)).join("")}</div>`;
    return void (pane.innerHTML = head + ctx + `<div class="aiwait" data-job="${esc(j.id)}" aria-busy="true">
      <div class="aiw-head"><i class="aiw-ic">${ic("spark")}</i><b class="aiw-msg">${msg}</b></div>
      <div class="aiw-sub">gemma4 קורא את התמלול ומסדר אותו. בהקלטה ארוכה זה לוקח כמה דקות. אפשר להמשיך לעבוד.</div>
      <div class="sk-sum">${line(36, 18)}${line(22, 10)}<div class="sk-block">${line(92)}${line(84)}${line(58)}</div></div>
      <div class="sk-grid">${skCard(0, [88, 72, 80])}${skCard(1, [76, 64])}${skCard(2, [82, 90, 60])}${skCard(3, [70, 78])}</div></div>`);
  }
  if (st === "error")
    return void (pane.innerHTML = head + ctx + `<div class="na"><b style="color:var(--err)">ה-AI לא הצליח</b>${esc((pj && pj.ai_error) || j.ai_error || "")}</div>`);
  if (!r) return void (pane.innerHTML = head + ctx + `<div class="na"><b>עוד לא סודר</b>משימות, החלטות, נקודות עיקריות וציר זמן, מתוך התמלול (בלי החלקים החתוכים).</div>`);
  let ci = 0;
  const card = (title, n, body) => body ? `<div class="card" style="--i:${ci++}"><h3>${title}${n ? `<span class="n">${n}</span>` : ""}</h3>${body}</div>` : "";
  const list = xs => xs && xs.length ? `<ul>${xs.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
  const tasks = (r.tasks || []).length ? `<ul>${r.tasks.map((t, i) => {
    const k = j.id + ":" + i, d = k in done ? done[k] : (j.done_tasks || []).includes(i);
    const chips = [t.priority === "גבוהה" && `<span class="hot">דחוף</span>`, t.owner && `<span>${esc(t.owner)}</span>`, t.due && `<span>עד ${esc(t.due)}</span>`, timeBtn(t.time)].filter(Boolean).join(" · ");
    return `<li class="task${d ? " doneT" : ""}"><input type="checkbox" data-task="${i}"${d ? " checked" : ""} aria-label="בוצע"><div><div class="tt"><span class="ttx">${esc(t.task)}</span></div>${chips ? `<div class="tchips">${chips}</div>` : ""}</div></li>`;
  }).join("")}</ul>` : "";
  const tl = (r.timeline || []).length ? `<ul>${r.timeline.map(t => `<li>${t.time ? timeBtn(t.time) + " · " : ""}${esc(t.event)}</li>`).join("")}</ul>` : "";
  const topics = (r.topics || []).map(t => `<div><b>${esc(t.title)}</b> ${timeBtn(t.time)}${list(t.points)}</div>`).join("");
  pane.innerHTML = head + `<div class="sum scroll${landing ? " land" : fresh ? " soft" : ""}" style="flex:1">${ctx}${r.kind ? `<div class="kind">${esc(r.kind)}</div>` : ""}<h2>${esc(r.title || stem(j.name))}</h2>
    <div class="by">סודר ע"י ${esc(r.model || "AI")} · כדאי לבדוק מול התמלול</div>
    ${r.summary ? `<div class="summary">${esc(r.summary)}</div>` : ""}
    <div class="sumgrid">${card("משימות", (r.tasks || []).length, tasks)}${card("החלטות", (r.decisions || []).length, list(r.decisions))}
    ${card("נקודות עיקריות", (r.key_points || []).length, list(r.key_points))}${card("ציר זמן", (r.timeline || []).length, tl)}
    ${card("נושאים", (r.topics || []).length, topics)}${card("שאלות פתוחות", (r.open_questions || []).length, list(r.open_questions))}</div></div>`;
}
async function run() {
  const j = S.job; if (!j) return;
  const ce = $("#sumCtx"); await (ce ? saveCtx(ce) : ctxSaving);   // the summary must see the latest background
  const body = cuts().length ? exportText(true) : "";
  try { await api.post("/api/ai?id=" + j.id, new Blob([body], { type: "text/plain;charset=utf-8" })); }
  catch (e) { return toast("ה-AI לא הופעל: " + e.message, true); }
  emit("poll");
}
async function file(fmt, copy) {
  const j = S.job; if (!j) return;
  const r = await hwFetch("/api/ai-file?fmt=" + fmt + "&id=" + j.id);
  if (!r.ok) return toast("השמירה נכשלה", true);
  if (copy) return copyText((await r.text()).replace(/^﻿/, ""));
  saveBlob(await r.blob(), stem(j.name) + " - סיכום AI." + fmt);
}
pane.addEventListener("click", e => {
  const id = e.target.closest("button")?.id;
  if (id === "sumRun") return run();
  if (id === "sumCopy") return file("txt", true);
  if (id === "sumTxt") return file("txt");
  if (id === "sumDocx") return file("docx");
  const t = e.target.closest(".time[data-t]");
  if (t) emit("seek", +t.dataset.t, true);
});
let ctxSaving = Promise.resolve();
function saveCtx(el) {
  const j = S.job, text = el.value.trim();
  if (!j || text === (j.context || "")) return ctxSaving;
  j.context = text;
  return (ctxSaving = api.post("/api/context", { job: j.id, text }).then(() => toast("הרקע נשמר"),
    e => toast("הרקע לא נשמר: " + e.message, true)));
}
pane.addEventListener("focusout", e => { if (e.target.id === "sumCtx") saveCtx(e.target); });
pane.addEventListener("keydown", e => { if (e.target.id === "sumCtx") e.stopPropagation(); });   // typing is not a shortcut
pane.addEventListener("change", e => {
  const i = e.target.dataset.task; if (i == null || !S.job) return;
  const k = S.job.id + ":" + i; done[k] = e.target.checked;
  e.target.closest(".task").classList.toggle("doneT", e.target.checked);
  api.post(`/api/task?id=${S.job.id}&k=${i}&v=${e.target.checked ? 1 : 0}`).catch(() => {});
});
let lastKey = "";
function maybe() {
  const pj = selJob(), j = S.job;
  const k = [j && j.id, j && j.state, pj && pj.ai_state, pj && pj.ai_msg, j && !!j.ai, S.model.model].join("|");
  if (k !== lastKey) { lastKey = k; renderSummary(); }
}
on("job", () => { lastKey = ""; maybe(); });
on("status", maybe);

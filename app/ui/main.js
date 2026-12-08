// Boot: dev mock (only with ?mock=1), panels, then the 1 s status poll that drives everything.
if (new URLSearchParams(location.search).has("mock")) await import("./dev-mock.js");

const motion = await import("./motion.js");   // first: applies the "אנימציות" setting before anything paints
const { $, paintIcons, toast } = await import("./util.js");
const { api } = await import("./api.js");
const { S, on, emit, loadJob, selJob, selectJob } = await import("./store.js");
await import("./layout.js");
await import("./player.js");
await import("./edits.js");
await import("./timeline.js");
await import("./transcript.js");
await import("./textsel.js");
await import("./find.js");
await import("./fillers.js");
const project = await import("./project.js");
const lib = await import("./library.js");
const { startRec } = await import("./recorder.js");
const chat = await import("./chat.js");
await import("./summary.js");
const speakers = await import("./speakers.js");
await import("./people.js");
const vocab = await import("./vocab.js");
const updates = await import("./updates.js");
await import("./keys.js");
const { exportText, jobStem } = await import("./transcript.js");
const { copyText } = await import("./util.js");
const { saveText } = await import("./api.js");

paintIcons();
let fails = 0, restoredShown = false, polling = false;

function paintEngine() {
  const el = $("#engine"), dot = el.querySelector(".dot"), t = el.querySelector(".t"), m = S.model;
  dot.className = "dot";
  const run = S.jobs.find(j => j.state === "running"), queued = S.jobs.filter(j => j.state === "queued").length;
  if (m.model === "loading") { dot.classList.add("busy"); t.textContent = "המודל נטען…"; el.title = "מודל התמלול נטען ברקע. אפשר כבר להוסיף קבצים."; }
  else if (m.model === "error") { dot.classList.add("err"); t.textContent = "המודל לא נטען"; el.title = m.error || ""; }
  else { dot.classList.add("ok"); t.textContent = m.device === "cuda" ? "מוכן · כרטיס גרפי" : "מוכן · מעבד"; el.title = ""; }
  if (run) { dot.className = "dot busy"; t.textContent = (run.phase === "speakers" ? "מזהה דוברים" : "מתמלל " + Math.round(run.progress || 0) + "%") + (queued ? " · עוד " + queued + " בתור" : ""); }
  else if (S.jobs.some(j => j.ai_state === "running")) { dot.className = "dot busy"; t.textContent = "AI עובד…"; }
}

async function poll() {
  if (polling) return; polling = true;
  try {
    const d = await api.get("/api/status");
    fails = 0; $("#gone").style.display = "none";
    S.model = d.model; S.jobs = d.jobs; S.project = d.project; S.version = d.version; S.update = d.update;
    if (updates.onStatus(d)) return;
    if (S.project.restored && !restoredShown) { restoredShown = true; toast("שוחזרה עבודה שלא נשמרה מהפעם הקודמת"); }
    if (S.sel && !selJob()) { S.sel = null; S.job = null; emit("job", true); }
    if (!S.sel && S.jobs.length) {
      const pick = S.jobs.find(j => j.state === "running") || S.jobs[S.jobs.length - 1];
      selectJob(pick.id);
    }
    paintEngine();
    emit("status");
    const j = selJob();
    if (j) await loadJob(j.state === "running" && Date.now() - (poll.lastLive || 0) > 2500 ? (poll.lastLive = Date.now(), false) : false);
  } catch (e) {
    if (++fails > 3 && !updates.isUpdating()) $("#gone").style.display = "flex";
  } finally { polling = false; }
}
project.setPoller(poll);
on("poll", poll);
on("action", a => {
  if (a === "import") lib.importFiles();
  else if (a === "rec") startRec();
  else if (a === "retry") lib.retryJob(S.sel);
  else if (a === "remove") lib.removeJob(S.sel);
});
$("#txTitle").onclick = () => S.sel && lib.renameJob();
$("#btnCopy").onclick = () => copyText(exportText());
$("#btnTxt").onclick = () => saveText(exportText(), jobStem(), "txt").catch(() => toast("השמירה נכשלה", true));
$("#btnDocx").onclick = () => saveText(exportText(), jobStem(), "docx").catch(() => toast("השמירה נכשלה", true));
on("job", () => {
  const j = S.job, pj = selJob();
  $("#txTitle").textContent = pj ? pj.name.replace(/\.[^.]+$/, "") : "—";
  $("#txTitle").title = pj ? pj.name + " · לחיצה לשינוי שם (F2)" : "";
  $("#txMeta").textContent = j && j.state === "done" ? [j.duration && "אורך " + fmt(j.duration), j.seconds && "תומלל ב-" + fmt(j.seconds), j.spk && new Set(j.spk.filter(k => k >= 0)).size > 1 && new Set(j.spk.filter(k => k >= 0)).size + " דוברים"].filter(Boolean).join(" · ") : "";
});
const fmt = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };

poll().finally(() => requestAnimationFrame(motion.enter)); setInterval(poll, 1000);
lib.loadHistory();
chat.loadPrompts();
speakers.loadVoices();
vocab.loadVocab();

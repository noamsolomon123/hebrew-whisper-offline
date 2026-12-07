// DEV ONLY - loaded by main.js only when the page URL has ?mock=1. Fakes the v2 endpoints that other
// agents build in parallel (voices, vocab, fix, peaks, cuts, export-audio, import-path, chat, prompts,
// search) with realistic Hebrew data, and adds a fake 1-hour meeting "mock1h" for performance tests.
// Real endpoints (status, job, upload, history, ...) still go to the real server and get patched.
// ?mock=1&na=1 makes every v2 endpoint answer 404 (tests the "not available" states); &nolong = no fake
// meeting; &loading = model still loading; &empty = no recordings; &live = a fake recording transcribed
// live (new sentences arrive, then it finishes). "סידור עם AI" on a fake meeting runs a fake AI pass.
const real = window.fetch.bind(window);
const Q = new URLSearchParams(location.search);
const NA = Q.has("na");
const LONG_ID = "mock1h";
console.info("[dev-mock] active" + (NA ? " (v2 endpoints = 404)" : ""));

/* ---- deterministic random ---- */
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = xs => xs[Math.floor(rnd() * xs.length)];

const WORDS = ("אז בעצם אנחנו צריכים לסגור את התקציב של הרבעון הבא לפני סוף החודש ואני חושב שכדאי לדבר גם על הלוחות זמנים " +
  "של הפרויקט החדש כי יש לנו בעיה עם הספק בצפון והם לא עומדים בזמנים בכלל אני מציע שנקבע פגישה עם המנהל שלהם ביום שלישי " +
  "ונבקש תוכנית עבודה מסודרת עם אבני דרך ברורות בנוסף צריך לעדכן את הצוות על השינויים במערכת ולוודא שכולם עברו הדרכה " +
  "מבחינת כוח אדם חסרים לנו שני מהנדסים ואני לא בטוח שנספיק לגייס עד הסוף של הרבעון אממ אה כאילו").split(" ");
const sentence = n => Array.from({ length: n }, () => pick(WORDS)).join(" ");

function makeLong() {
  const segs = [], spk = [], words = [];
  let t = 1.2, k = 0;
  while (t < 3600 - 6) {
    if (rnd() < 0.35) k = Math.floor(rnd() * (+Q.get("spk") || 4));   // ?spk=14: many speakers
    const n = 5 + Math.floor(rnd() * 14), d = n * (0.28 + rnd() * 0.12);
    const text = sentence(n), toks = text.split(" ");
    let wt = t;
    for (const w of toks) { const wd = d / n; words.push([+wt.toFixed(2), +(wt + wd * 0.9).toFixed(2), " " + w, rnd() < 0.04 ? +(0.15 + rnd() * 0.3).toFixed(2) : +(0.8 + rnd() * 0.2).toFixed(2)]); wt += wd; }
    segs.push([+t.toFixed(2), +(t + d).toFixed(2), text]); spk.push(k);
    t += d + 0.2 + rnd() * 1.5;
  }
  return { id: LONG_ID, name: "ישיבת הנהלה שבועית (שעה, דמו).wav", size: 115200000, state: "done", progress: 100, error: null,
    duration: 3600, seconds: 412, device: "cuda", out: "C:\\dev\\hw2-out-ui\\ישיבת הנהלה", ai_state: "done", ai: { kind: "ישיבת עבודה", title: "ישיבת הנהלה - תקציב וגיוס", model: "gemma4:26b",
      summary: "הוחלט לסגור את תקציב הרבעון עד סוף החודש ולגייס שני מהנדסים. נקבעה פגישה עם הספק בצפון.",
      tasks: [{ task: "תוכנית עבודה מעודכנת עם אבני דרך", owner: "דנה כהן", due: "יום חמישי", priority: "גבוהה", time: "12:40" },
        { task: "גיוס שני מהנדסים", owner: "יוסי לוי", due: "הישיבה הבאה", time: "31:05" }],
      decisions: ["תקציב הרבעון ייסגר עד סוף החודש", "פגישה עם מנהל הספק בצפון ביום שלישי"],
      key_points: ["עיכוב של שבועיים בפרויקט הצפון", "חסרים שני מהנדסים בצוות"],
      timeline: [{ time: "0:30", event: "פתיחה וסקירת סטטוס" }, { time: "12:40", event: "דיון בתקציב" }, { time: "31:05", event: "גיוס" }],
      open_questions: ["האם להאריך את החוזה עם הספק?"] }, edited: null,
    done_tasks: [], phase: null, created: Date.now() / 1000 - 3600 * 5, has_audio: true, speakers: +Q.get("spk") || 4,
    text: segs.slice(0, 40).map(s => s[2]).join(" "),
    _detail: { segments: segs, spk, words, speakers: { "0": { name: "דנה כהן", voice: "v1", score: 0.86 }, "1": { name: "יוסי לוי", voice: "v2", score: 0.74 } }, cuts: [[600, 660], [1800, 1830]], chat: [] } };
}
const LONG = Q.has("nolong") ? null : makeLong();

/* ---- &live: a fake recording transcribed right now (a new sentence about every 0.9 s, then done) ---- */
const LIVE_ID = "mocklive";
function makeLive() {
  const all = [];
  let t = 0.8, k = 0;
  for (let i = 0; i < 34; i++) {
    if (rnd() < 0.4) k = Math.floor(rnd() * 3);
    const n = 6 + Math.floor(rnd() * 10), d = n * 0.33, text = sentence(n), words = [];
    let wt = t; for (const w of text.split(" ")) { words.push([+wt.toFixed(2), +(wt + 0.3).toFixed(2), " " + w, rnd() < 0.06 ? 0.3 : 0.9]); wt += d / n; }
    all.push({ seg: [+t.toFixed(2), +(t + d).toFixed(2), text], k, words });
    t += d + 0.4 + rnd();
  }
  return { all, t0: Date.now(), pub: { id: LIVE_ID, name: "שיחה חיה (דמו).wav", size: 4e6, state: "running", progress: 0, error: null, duration: +t.toFixed(1), seconds: null,
    device: "cuda", out: "", ai_state: null, ai: null, edited: null, done_tasks: [], phase: null, created: Date.now() / 1000, has_audio: true, speakers: 3, text: "", eta: null } };
}
const LIVE = Q.has("live") ? makeLive() : null;
function liveNow() {   // advance the fake transcription to "now"
  const L = LIVE, el = Date.now() - L.t0, n = Math.max(0, Math.min(L.all.length, Math.floor((el - 1500) / 900)));
  const p = L.pub, segs = L.all.slice(0, n);
  if (n >= L.all.length) Object.assign(p, { state: "done", progress: 100, seconds: 31, eta: null });
  else Object.assign(p, { progress: Math.round(100 * n / L.all.length), eta: Math.round((L.all.length - n) * 0.9) });
  p.text = segs.map(s => s.seg[2]).join(" ");
  return { segments: segs.map(s => s.seg), spk: segs.map(s => s.k), words: segs.flatMap(s => s.words),
    speakers: { "0": { name: "רונית", voice: null, score: null } }, cuts: [], chat: [], context: "" };
}

/* ---- AI summary run on a fake meeting: queued -> running (two messages) -> done ---- */
const mockPub = id => (LONG && id === LONG_ID ? LONG : LIVE && id === LIVE_ID ? LIVE.pub : null);
const LONG_AI = LONG && LONG.ai;
const AI_RESULT = id => JSON.parse(JSON.stringify(id === LONG_ID ? LONG_AI : {
  kind: "שיחת עבודה", title: "שיחה חיה - סיכום", model: "gemma4:26b", summary: "סוכם לוח הזמנים של הפרויקט והוחלט לקבוע פגישה עם הספק.",
  tasks: [{ task: "לקבוע פגישה עם מנהל הספק", owner: "רונית", due: "יום שלישי", priority: "גבוהה", time: "0:12" }, { task: "לעדכן את הצוות על השינויים", owner: "דובר 2", time: "0:40" }],
  decisions: ["לבקש תוכנית עבודה עם אבני דרך"], key_points: ["הספק בצפון לא עומד בזמנים"], timeline: [{ time: "0:01", event: "פתיחה" }], open_questions: ["מי מגייס את המהנדסים?"] }));
function runAI(id) {
  const p = mockPub(id), res = AI_RESULT(id);
  Object.assign(p, { ai_state: "queued", ai_msg: "ממתין בתור…", ai: null, ai_error: null });
  setTimeout(() => Object.assign(p, { ai_state: "running", ai_msg: "קורא את התמלול…" }), 900);
  setTimeout(() => Object.assign(p, { ai_msg: "מסדר משימות והחלטות…" }), 3200);
  setTimeout(() => Object.assign(p, { ai_state: "done", ai_msg: "", ai: res, done_tasks: [] }), 6200);
}

/* ---- mock store ---- */
const M = {
  jobs: {},   // id -> {segments?, speakers?, cuts?, chat?}
  voices: [{ id: "v1", name: "דנה כהן", samples: 6, updated: Date.now() / 1000 - 86400 }, { id: "v2", name: "יוסי לוי", samples: 3, updated: Date.now() / 1000 - 3 * 86400 }, { id: "v3", name: "מיכל אברהם", samples: 1, updated: Date.now() / 1000 - 9 * 86400 }],
  vocab: { terms: ["אורט", "ספק הצפון", "ר\"מ", "תקציב רבעוני"], fixes: [{ from: "אורד", to: "אורט", count: 3 }, { from: "ספר", to: "ספק", count: 1 }] },
  prompts: [
    { id: "email", title: "מייל סיכום רשמי", text: "כתוב מייל סיכום רשמי לכל המשתתפים: נושא, פתיחה, סיכום קצר, החלטות, משימות עם אחראים ותאריכים, וסיום." },
    { id: "short", title: "סיכום קצר", text: "סכם את הפגישה בחמש שורות." },
    { id: "tasks", title: "החלטות ומשימות", text: "רשום את כל ההחלטות ואת כל המשימות, עם מי אחראי ועד מתי." },
    { id: "open", title: "נקודות פתוחות", text: "אילו נושאים נשארו פתוחים או בלי החלטה?" }],
  chats: {}, nextChat: 1,
};
const st = id => (M.jobs[id] = M.jobs[id] || {});
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });
const body = opts => { try { return JSON.parse(opts && opts.body || "{}"); } catch (e) { return {}; } };
const wait = ms => new Promise(r => setTimeout(r, ms));
let realJobs = {};   // id -> last real /api/job detail (for search + chat)

const V2 = ["/api/voices", "/api/voices/enroll", "/api/voices/rename", "/api/voices/delete", "/api/speaker", "/api/vocab", "/api/fix",
  "/api/peaks", "/api/cuts", "/api/export-audio", "/api/export-audio-file", "/api/import-path", "/api/chat", "/api/chat/poll",
  "/api/chat/clear", "/api/prompts", "/api/search", "/api/context", "/api/fillers"];

function peaksFor(d, n) {
  const dur = d.duration || 1, out = Array.from({ length: n }, () => [0, 0]), segs = d.segments || [];
  for (const [a, z] of segs) {
    const i0 = Math.floor(a / dur * n), i1 = Math.min(n - 1, Math.ceil(z / dur * n));
    for (let i = i0; i <= i1; i++) { const v = 0.15 + rnd() * 0.75 * Math.abs(Math.sin(i * 0.7)); out[i] = [-v * (0.8 + rnd() * 0.2), v]; }
  }
  for (const p of out) if (!p[1]) { const v = rnd() * 0.03; p[0] = -v; p[1] = v; }
  return out;
}
function answerFor(text, d, all) {
  const segs = (d && d.segments) || [], s1 = segs[Math.min(3, segs.length - 1)], s2 = segs[Math.floor(segs.length / 2)];
  const t = s => s ? "[" + Math.floor(s[0] / 60) + ":" + String(Math.floor(s[0] % 60)).padStart(2, "0") + "]" : "";
  if (/מייל/.test(text)) return `נושא: סיכום ישיבת הנהלה - החלטות ומשימות\n\nשלום לכולם,\n\nתודה על ההשתתפות בישיבה היום. להלן סיכום קצר:\n\n**החלטות**\n1. התקציב של הרבעון הבא ייסגר עד סוף החודש ${t(s1)}.\n2. תיקבע פגישה עם מנהל הספק בצפון ביום שלישי ${t(s2)}.\n\n**משימות**\n- דנה כהן: תוכנית עבודה מעודכנת עם אבני דרך, עד יום חמישי.\n- יוסי לוי: גיוס שני מהנדסים, סטטוס בישיבה הבאה.\n\nבברכה,\nדנה`;
  if (all) return `בשתי פגישות הוחלט לסגור את התקציב עד סוף החודש. בישיבת ההנהלה השבועית הוסבר שהספק בצפון לא עומד בזמנים, ולכן נקבעה פגישה עם המנהל שלהם.`;
  return `לפי התמלול, הוחלט לסגור את התקציב של הרבעון הבא לפני סוף החודש ${t(s1)}. בנוסף עלתה בעיה עם הספק בצפון, והוצע לקבוע פגישה עם המנהל שלהם ביום שלישי ${t(s2)}.\n\nלא נאמר בפגישה מי אחראי על הגיוס.`;
}

async function handle(path, q, opts) {
  const method = (opts && opts.method) || "GET", b = body(opts);
  await wait(60 + rnd() * 120);
  switch (path) {
    case "/api/voices": return json({ voices: M.voices });
    case "/api/voices/enroll": { let v = M.voices.find(x => x.name === b.name); if (v) v.samples++; else M.voices.push(v = { id: "v" + Date.now(), name: b.name, samples: 1, updated: Date.now() / 1000 }); return json({ voice: v }); }
    case "/api/voices/rename": { const v = M.voices.find(x => x.id === b.id); if (v) v.name = b.name; return json({ ok: true }); }
    case "/api/voices/delete": M.voices = M.voices.filter(x => x.id !== b.id); return json({ ok: true });
    case "/api/speaker": {
      const s = st(b.job), base = s.speakers || (b.job === LONG_ID ? LONG._detail.speakers : (realJobs[b.job] || {}).speakers) || {};
      s.speakers = { ...base, [String(b.spk)]: { name: b.name, voice: b.learn ? "v-" + b.name : null, score: b.learn ? 1 : null } };
      if (b.learn && !M.voices.some(v => v.name === b.name)) M.voices.push({ id: "v" + Date.now(), name: b.name, samples: 1, updated: Date.now() / 1000 });
      return json({ speakers: s.speakers });
    }
    case "/api/vocab": if (method === "POST") { M.vocab = { terms: b.terms || [], fixes: b.fixes || [] }; return json({ ok: true }); } return json(M.vocab);
    case "/api/fix": {
      const s = st(b.job); s.fixes = s.fixes || {}; s.fixes[b.seg] = b.text;
      if (b.learn) M.vocab.fixes.push({ from: "(מהתמלול)", to: b.text.split(" ").slice(0, 2).join(" "), count: 1 });
      return json({ ok: true });
    }
    case "/api/peaks": {
      const id = q.get("id"), n = +q.get("n") || 2000, d = id === LONG_ID ? { duration: 3600, ...LONG._detail } : LIVE && id === LIVE_ID ? { duration: LIVE.pub.duration, ...liveNow() } : realJobs[id];
      if (!d) return json({ error: "not found" }, 404);
      return json({ duration: d.duration, peaks: peaksFor(d, n) });
    }
    case "/api/cuts": st(b.job).cuts = b.cuts; return json({ cuts: b.cuts });
    case "/api/fillers": {   // the fake meeting only: same rule as the server (text + word times together)
      if (b.job !== LONG_ID) return json({ error: "dev mock: fillers on the fake meeting only" }, 400);
      const bare = t => String(t).replace(/[^\p{L}\p{N}_]/gu, ""), drop = new Set(b.words.map(bare)), D = LONG._detail;
      let n = 0;
      D.segments = D.segments.map(sg => { const toks = sg[2].split(" "), keep = toks.filter(t => !drop.has(bare(t))); n += toks.length - keep.length; return [sg[0], sg[1], keep.join(" ")]; });
      D.words = D.words.filter(w => !drop.has(bare(w[2])));
      return json({ removed: n, segments: D.segments });
    }
    case "/api/context": st(b.job).context = String(b.text || "").trim(); return json({ context: st(b.job).context });
    case "/api/export-audio": await wait(600); return json({ path: "C:\\dev\\hw2-out-ui\\export (ערוך).wav" });
    case "/api/import-path": return json({ error: "dev mock: import-path needs the shell" }, 400);
    case "/api/prompts": if (method === "POST") { M.prompts = b.prompts; return json({ ok: true }); } return json({ prompts: M.prompts });
    case "/api/chat": {
      const id = "c" + M.nextChat++, all = b.jobs === "all", jid = all ? null : b.jobs[0];
      const d = jid === LONG_ID ? LONG._detail : realJobs[jid] || LONG._detail;
      M.chats[id] = { full: answerFor(b.text, d, all), shown: 0, t0: Date.now(), all, jid, q: b.text,
        sources: all ? [{ pid: null, job: LONG_ID, name: LONG.name, start: 640 }, { pid: null, job: Object.keys(realJobs)[0] || LONG_ID, name: "sample-he.mp3", start: 1 }] : [] };
      return json({ chat_id: id });
    }
    case "/api/chat/poll": {
      const c = M.chats[q.get("id")]; if (!c) return json({ error: "not found" }, 404);
      const el = Date.now() - c.t0, n = el < 900 ? 0 : Math.min(c.full.length, Math.floor((el - 900) / 12));
      const done = n >= c.full.length;
      if (done && !c.saved && c.jid) { c.saved = true; const s = st(c.jid); s.chat = [...(s.chat || []), { role: "user", text: c.q, ts: c.t0 / 1000 }, { role: "assistant", text: c.full, ts: Date.now() / 1000 }]; }
      return json({ text: c.full.slice(0, n), done, error: null, sources: done ? c.sources : [] });
    }
    case "/api/chat/clear": st(b.job).chat = []; return json({ ok: true });
    case "/api/search": {
      const qq = (q.get("q") || "").trim(), hits = [];
      const scan = (d, job, name) => (d.segments || []).forEach((s, i) => {
        if (hits.length < 60 && s[2].includes(qq)) hits.push({ pid: null, project: "", job, name, start: s[0], spk_name: d.spk ? ((d.speakers || {})[d.spk[i]] || {}).name || "דובר " + (d.spk[i] + 1) : "", snippet: s[2] });
      });
      if (LONG) scan(LONG._detail, LONG_ID, LONG.name);
      for (const [id, d] of Object.entries(realJobs)) scan(d, id, d.name);
      return json({ hits });
    }
  }
  return json({ error: "not found" }, 404);
}
function patchJob(d) {
  const s = M.jobs[d.id] || {};
  if (s.fixes && d.segments) for (const [i, t] of Object.entries(s.fixes)) if (d.segments[i]) d.segments[i][2] = t;
  if (s.fixes && d.segments && d.words) for (const i of Object.keys(s.fixes)) {   // like vocab.retime_words: a fixed segment loses its confidence marks
    const sg = d.segments[i]; if (!sg) continue;
    d.words = d.words.map(w => { const m = (w[0] + w[1]) / 2; return m >= sg[0] - 0.05 && m <= sg[1] + 0.05 ? w.slice(0, 3) : w; });
  }
  for (const k of ["speakers", "cuts", "chat", "context"]) if (s[k] != null) d[k] = s[k];
  return d;
}
window.fetch = async (url, opts) => {
  const u = new URL(url, location.href), path = u.pathname;
  if (V2.includes(path)) return NA ? json({ error: "not found" }, 404) : handle(path, u.searchParams, opts);
  if (LONG && path === "/api/job" && u.searchParams.get("id") === LONG_ID) {
    await wait(80);
    const { _detail, ...pub } = LONG;
    return json(patchJob({ ...pub, ...JSON.parse(JSON.stringify(_detail)) }));
  }
  if (LONG && path === "/api/remove" && u.searchParams.get("id") === LONG_ID) { LONG.state = "removed"; return json({ ok: true }); }
  const mid = u.searchParams.get("id");
  if (path === "/api/ai" && mockPub(mid)) { runAI(mid); return json({ ok: true }); }
  if (path === "/api/task" && mockPub(mid)) { await wait(40); return json({ ok: true }); }
  if (LIVE && path === "/api/job" && mid === LIVE_ID) { await wait(60); const det = liveNow(); return json(patchJob({ ...LIVE.pub, ...det })); }
  const r = await real(url, opts);
  if (path === "/api/status" && r.ok) {
    const d = await r.json();
    if (LONG && LONG.state !== "removed") { const { _detail, ...pub } = LONG; d.jobs = [pub, ...d.jobs]; }
    if (LIVE) { liveNow(); d.jobs = [...d.jobs, { ...LIVE.pub }]; }
    if (Q.has("loading")) d.model = { model: "loading", device: null, error: null };   // engine-not-ready screens
    if (Q.has("empty")) { d.jobs = []; d.project = { id: null, name: "", dirty: false, restored: false }; }
    return json(d);
  }
  if (path === "/api/job" && r.ok) { const d = await r.json(); realJobs[d.id] = d; return json(patchJob(d)); }
  return r;
};

/* ---- audio for the fake meetings: 4 kHz 8-bit WAV with speech-like bursts per segment ---- */
if (LONG || LIVE) {
  const urls = {};
  window.__hwAudioUrl = id => {
    const D = id === LONG_ID && LONG ? { dur: 3600, ...LONG._detail } : id === LIVE_ID && LIVE ? { dur: Math.ceil(LIVE.pub.duration), segments: LIVE.all.map(s => s.seg), spk: LIVE.all.map(s => s.k) } : null;
    if (!D) return null;
    if (urls[id]) return urls[id];
    const rate = 4000, n = rate * D.dur, buf = new Uint8Array(44 + n), dv = new DataView(buf.buffer);
    const w = (o, s) => [...s].forEach((c, i) => buf[o + i] = c.charCodeAt(0));
    w(0, "RIFF"); dv.setUint32(4, 36 + n, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, rate, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); w(36, "data"); dv.setUint32(40, n, true);
    buf.fill(128, 44);
    const segs = D.segments, spk = D.spk;
    segs.forEach(([a, z], i) => {
      const f = 140 + spk[i] * 45, i0 = Math.floor(a * rate), i1 = Math.min(n, Math.floor(z * rate));
      for (let k = i0; k < i1; k++) {
        const tt = (k - i0) / rate, env = Math.abs(Math.sin(tt * 9)) * 0.5;
        buf[44 + k] = 128 + Math.round(60 * env * Math.sin(2 * Math.PI * f * k / rate));
      }
    });
    return (urls[id] = URL.createObjectURL(new Blob([buf], { type: "audio/wav" })));
  };
}

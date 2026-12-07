// Center panel: the transcript as paragraphs per speaker. Words are clickable (seek), the current word
// is highlighted while playing (job.words; segment highlight when there are no word times), segments are
// edited inline (double-click / Enter) and cut segments are greyed (or hidden).
import { $, $$, esc, fmtTime, stem, toast, ic, menu, closeMenu, dialog, ask } from "./util.js";
import { api, isNA } from "./api.js";
import { S, on, emit, spkColor, spkName, spkDot, cutShare, selJob, loadJob } from "./store.js";
import { now, playing, ready } from "./player.js";
import { glider, play, flashRect, smooth } from "./motion-content.js";

const body = $("#txBody");
export const T = { words: [], wEls: [], segEls: [], segWords: [], cur: -1, curSeg: -1, userScroll: 0, key: "", editing: -1, lowCur: -1, editHadLow: false,
  seen: { id: null, n: 0 }, flashSpk: null };   // seen: segments already shown (live: only new ones flow in)
const glide = glider(body);

/* ---- words per segment: real word times when they match the text, else spread over the segment ---- */
function wordsFor(j) {
  const segs = j.segments || [], W = j.words || [], out = [];
  let p = 0;
  for (let i = 0; i < segs.length; i++) {
    const [a, z, text] = segs[i];
    const toks = String(text || "").trim().split(/\s+/).filter(Boolean);
    while (p < W.length && W[p][0] < a - 0.25) p++;
    const mine = [];
    while (p < W.length && W[p][0] < z + 0.05) { mine.push(W[p]); p++; }
    const real = mine.length === toks.length && mine.length > 0;
    if (real) out.push({ real: true, w: mine.map((m, k) => [m[0], m[1], toks[k], m[3]]) });   // m[3]: confidence 0-1
    else {   // even spread by length: good enough to click, too rough to highlight word by word
      const total = toks.reduce((n, t) => n + t.length + 1, 0) || 1;
      let t = a;
      out.push({ real: false, w: toks.map(tok => { const d = (z - a) * (tok.length + 1) / total, r = [t, t + d, tok]; t += d; return r; }) });
    }
  }
  return out;
}

/* ---- render ---- */
/* ---- uncertain words: the model's own confidence per word; N / Shift+N walk them, Enter fixes ---- */
const LOW = 0.5;
const isLow = el => el.classList.contains("lowc") && !el.closest(".seg.cut");
function paintLow() {
  const n = T.wEls.filter(isLow).length, b = $("#btnLow");
  b.hidden = !n;
  $("#lowN").textContent = n === 1 ? "מילה אחת לא בטוחה" : n + " מילים לא בטוחות";
}
export function jumpLow(dir = 1) {
  const ks = []; T.wEls.forEach((el, k) => { if (isLow(el)) ks.push(k); });
  if (!ks.length) return toast("אין מילים לא בטוחות");
  const base = T.lowCur >= 0 ? T.lowCur : T.cur >= 0 ? T.cur : dir > 0 ? -1 : Infinity;
  const k = dir > 0 ? (ks.find(x => x > base) ?? ks[0]) : ([...ks].reverse().find(x => x < base) ?? ks[ks.length - 1]);
  T.wEls[T.lowCur]?.classList.remove("curlow");
  T.lowCur = k; T.wEls[k].classList.add("curlow");
  const r = T.wEls[k].getBoundingClientRect(), b = body.getBoundingClientRect();
  if (r.top < b.top + 30 || r.bottom > b.bottom - 60) body.scrollTo({ top: body.scrollTop + r.top - b.top - b.height * .35, behavior: smooth() });
  flashRect(body, r, "ring", [{ opacity: 0, transform: "scale(1.9)" }, { opacity: 1, transform: "scale(1)", offset: .45 }, { opacity: 0, transform: "scale(1.05)" }], { duration: 650 });
  T.userScroll = Date.now();   // keep the word in view while the audio plays up to it
  emit("seek", Math.max(0, T.words[k][0] - 1), true);   // play from a second before the word
  $("#lowN").textContent = `${ks.indexOf(k) + 1} / ${ks.length} לא בטוחות`;
}
$("#btnLow").onclick = e => jumpLow(e.shiftKey ? -1 : 1);

export function segText(i) { return T.segWords[i] ? T.segWords[i].w.map(w => w[2]).join(" ") : ""; }
export function render(force) {
  const j = S.job, pj = selJob();
  const key = j ? [j.id, j.state, (j.segments || []).length, j.segments && j.segments.length ? j.segments[j.segments.length - 1][2] : "", JSON.stringify(j.speakers || {}), (j.words || []).length].join("|") : "none:" + S.model.model + ":" + (pj ? [pj.id, pj.state, pj.phase, Math.round(pj.progress || 0), pj.eta | 0, pj.ahead, pj.uploading && Math.round(pj.pct)].join(":") : "");
  if (!force && key === T.key) return;
  T.key = key; T.cur = T.curSeg = -1; T.editing = -1;
  $("#txTools").hidden = !(j && (j.segments || []).length);
  if (!j || !(j.segments || []).length) { T.segWords = []; T.wEls = []; T.segEls = []; T.words = []; $("#btnLow").hidden = true; return emptyState(pj); }
  T.segWords = wordsFor(j);
  const segs = j.segments, spk = j.spk, multi = spk && new Set(spk).size > 1;
  let html = j.edited ? `<div class="legacy">${ic("txt")}<span>להקלטה הזאת יש גם נוסח שתוקן ידנית בגרסה הקודמת של התוכנה.</span><button class="tb" data-legacy>הצגה</button></div>` : "";
  let n = 0, enter = 0;
  const fresh = T.seen.id === j.id ? T.seen.n : segs.length;   // first sight of a job: nothing flows in
  for (let i = 0; i < segs.length;) {
    const k = spk ? spk[i] : -1;
    let e = i; while (e + 1 < segs.length && (spk ? spk[e + 1] : -1) === k && segs[e + 1][0] - segs[e][1] < 30 && segs[e + 1][0] - segs[i][0] < 90) e++;
    html += `<div class="para${i >= fresh ? " enter" : ""}" data-p="${n++}"${i >= fresh ? ` style="--i:${enter}"` : ""}><div class="who">` +
      (multi || (j.speakers && j.speakers[String(k)]) ? `<button class="spk" data-spk="${k}" title="שינוי שם / שיוך קול">${spkDot(k, j)}<span>${esc(spkName(k, j))}</span></button>` : "") +
      `<button class="stamp" data-t="${segs[i][0]}" title="ניגון מכאן">${fmtTime(segs[i][0])}</button></div><div class="txt">`;
    for (let s = i; s <= e; s++) {
      const sw = T.segWords[s];
      const nu = s >= fresh ? ` enter" style="--i:${enter++}` : "";
      html += `<span class="seg${sw.real ? "" : " rough"}${nu}" data-i="${s}">` + sw.w.map(w => `<span class="w${w[3] != null && w[3] < LOW ? " lowc" : ""}">${esc(w[2])}</span>`).join(" ") + "</span> ";
    }
    html += (e === segs.length - 1 && j.state === "running" ? '<span class="live-cursor"></span>' : "") + "</div></div>";
    i = e + 1;
  }
  const keepScroll = body.scrollTop, atBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 40;
  body.innerHTML = html;
  glide.reset();
  T.seen = { id: j.id, n: segs.length };
  if (T.flashSpk != null) flashSpeaker(T.flashSpk);
  T.segEls = $$(".seg", body);
  T.wEls = []; T.words = [];
  T.segEls.forEach((el, s) => { const ws = el.querySelectorAll(".w"); T.segWords[s].w.forEach((w, k) => { T.words.push([w[0], w[1], s, T.segWords[s].real]); T.wEls.push(ws[k]); }); });
  markCuts();
  T.lowCur = -1; paintLow();
  body.scrollTop = keepScroll;
  if (j.state === "running" && atBottom) body.scrollTo({ top: body.scrollHeight, behavior: enter ? smooth() : "auto" });
  emit("rendered");
}
function emptyState(pj) {
  const m = S.model.model;
  const loading = m === "loading" ? `<div class="engine"><span class="dot busy"></span>מודל התמלול נטען ברקע. אפשר כבר להוסיף קבצים, הם יחכו בתור.</div>` : "";
  if (m === "error" && !pj) return state(`<b class="err-t">מודל התמלול לא נטען</b><div>${esc(S.model.error || "")}</div><div>כדאי לסגור את התוכנה ולפתוח מחדש. אם זה חוזר, להריץ את SELFTEST.bat.</div>`);
  if (!pj) return state(`<i class="big-ic" data-ic="wave">${icSvg("wave")}</i><b>גררו לכאן הקלטה כדי להתחיל</b>
    <div>שמע או וידאו, כמה קבצים יחד, או הקלטה מהמיקרופון. הכל נשאר במחשב הזה.</div>${loading}
    <div class="act"><button class="tb primary" data-act="import">${ic("upload")}<span>ייבוא קבצים</span></button><button class="tb solid" data-act="rec">${ic("rec")}<span>הקלטה</span></button></div>
    <div class="keys">${[["רווח", "ניגון / עצירה"], ["J K L", "אחורה · עצירה · קדימה"], ["I / O", "סימון קטע"], ["Delete", "חיתוך הקטע"], ["Ctrl+F", "חיפוש"], ["Ctrl+S", "שמירה"]].map(([k, v]) => `<span><kbd>${k}</kbd></span><span>${v}</span>`).join("")}</div>`);
  if (pj.uploading) return state(`<div class="spin"></div><b>מעלה… ${Math.round(pj.pct)}%</b>`);
  if (pj.state === "error") {
    const bad = /פגום|פורמט/.test(pj.error || "");
    return state(`<b class="err-t">התמלול נכשל</b><div>${esc(pj.error || "")}</div><div>${bad ? "אפשר להמיר את הקובץ ל-MP3 או WAV ולהוסיף שוב." : "אפשר לנסות שוב."}</div>
      <div class="act">${pj.has_audio && !bad ? `<button class="tb primary" data-act="retry">לנסות שוב</button>` : ""}<button class="tb solid" data-act="remove">הסרה מהרשימה</button></div>`);
  }
  if (pj.state === "queued") return state(`<i class="big-ic" data-ic="clock">${icSvg("clock")}</i><b>ממתין בתור</b><div>${pj.ahead ? (pj.ahead === 1 ? "קובץ אחד" : pj.ahead + " קבצים") + " לפני הקובץ הזה. " : ""}${m === "loading" ? "התמלול יתחיל כשהמודל יסיים להיטען." : "התמלול יתחיל אוטומטית."}</div>${loading}`);
  if (pj.state === "running") return state(`<div class="spin"></div><b>${pj.phase === "speakers" ? "מזהה דוברים…" : "מתמלל… " + Math.round(pj.progress || 0) + "%"}</b><div>${pj.eta != null ? "נותרו כ-" + fmtTime(pj.eta) + ". " : ""}הטקסט יופיע כאן תוך כדי.</div><div class="prog"><i style="width:${pj.progress || 0}%"></i></div>`);
  return state(`<div class="spin"></div>`);
}
import { icon as icSvg } from "./util.js";
function state(html) { body.innerHTML = `<div class="state">${html}</div>`; glide.reset(); }

/* ---- renamed speaker: its visible name chips cross-fade to the new name ---- */
function flashSpeaker(k) {
  T.flashSpk = null;
  const b = body.getBoundingClientRect();
  for (const el of body.querySelectorAll(`.spk[data-spk="${k}"]`)) {
    const r = el.getBoundingClientRect();
    if (r.bottom > b.top && r.top < b.bottom) el.classList.add("renamed");
  }
}

/* ---- cut segments ---- */
export function markCuts() {
  const j = S.job; if (!j || !T.segEls.length) return;
  T.segEls.forEach((el, i) => el.classList.toggle("cut", cutShare(j.segments[i][0], j.segments[i][1]) > 0.5));
  for (const p of $$(".para", body)) p.classList.toggle("allcut", !p.querySelector(".seg:not(.cut)"));
}
on("cuts", markCuts);
function paintHide() {
  body.classList.toggle("hidecuts", S.hideCuts);
  const b = $("#btnHideCuts");
  b.setAttribute("aria-pressed", S.hideCuts); b.title = S.hideCuts ? "הצגת החלקים החתוכים" : "הסתרת החלקים החתוכים";
  b.innerHTML = ic(S.hideCuts ? "eyeoff" : "eye");
}
$("#btnHideCuts").onclick = () => { S.hideCuts = !S.hideCuts; localStorage.setItem("hw.hideCuts", S.hideCuts ? "1" : "0"); paintHide(); };
paintHide();

/* ---- live highlight ---- */
function wordAt(t) {
  let lo = 0, hi = T.words.length - 1, best = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (T.words[m][0] <= t + 0.03) { best = m; lo = m + 1; } else hi = m - 1; }
  return best;
}
on("time", (t, jumped) => {
  if (!T.words.length || !S.job || S.job.state !== "done") return;
  const show = ready() && (playing() || t > 0);
  let w = show ? wordAt(t) : -1;
  const seg = w >= 0 && t <= S.job.segments[T.words[w][2]][1] + 0.6 ? T.words[w][2] : -1;
  if (seg < 0) w = -1;
  const useWord = w >= 0 && T.words[w][3];
  if (seg !== T.curSeg) {
    T.segEls[T.curSeg]?.classList.remove("now");
    T.curSeg = seg;
  }
  T.segEls[seg]?.classList.toggle("now", seg >= 0 && !useWord);
  const wi = useWord ? w : -1;
  if (wi !== T.cur) { T.wEls[T.cur]?.classList.remove("now"); T.cur = wi; T.wEls[wi]?.classList.add("now"); }
  if (T.editing < 0) glide.to(T.wEls[wi], jumped); else glide.hide();
  const el = T.wEls[wi] || T.segEls[seg];
  if (el && (playing() || jumped) && Date.now() - T.userScroll > 4000) {
    const r = el.getBoundingClientRect(), b = body.getBoundingClientRect();
    if (r.top < b.top + 30 || r.bottom > b.bottom - 60) body.scrollTo({ top: body.scrollTop + r.top - b.top - b.height * .3, behavior: jumped ? "auto" : "smooth" });
  }
});
for (const ev of ["wheel", "mousedown", "keydown", "touchstart"]) body.addEventListener(ev, () => { T.userScroll = Date.now(); }, { passive: true });

/* ---- clicks: word -> seek, stamp -> play from there, name -> speaker menu ---- */
body.addEventListener("click", e => {
  const act = e.target.closest("[data-act]");
  if (act) return emit("action", act.dataset.act);
  if (e.target.closest("[data-legacy]")) return showLegacy();
  const sp = e.target.closest(".spk");
  if (sp) { const r = sp.getBoundingClientRect(); return speakerMenu(+sp.dataset.spk, r.right, r.bottom + 4); }
  const st = e.target.closest(".stamp");
  if (st) return emit("seek", +st.dataset.t, true);
  if (T.editing >= 0) return;
  const w = e.target.closest(".w");
  if (w && String(getSelection()).length === 0) {
    const k = T.wEls.indexOf(w);
    if (k >= 0) { T.userScroll = 0; emit("seek", T.words[k][0]); }
  }
});
body.addEventListener("dblclick", e => {
  const s = e.target.closest(".seg");
  if (s && S.job && S.job.state === "done") { getSelection().removeAllRanges(); startEdit(+s.dataset.i); }
});

/* ---- inline edit of one segment ---- */
export function startEdit(i) {
  if (T.editing >= 0) commitEdit();
  const el = T.segEls[i]; if (!el) return;
  T.editing = i; T.editHadLow = !!el.querySelector(".lowc");
  el.classList.add("editing"); glide.hide();
  el.textContent = segText(i);
  el.contentEditable = "plaintext-only";
  el.focus();
  const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  el.onkeydown = ev => {
    if (ev.key === "Enter") { ev.preventDefault(); commitEdit(); }
    else if (ev.key === "Escape") { ev.preventDefault(); cancelEdit(); }
    ev.stopPropagation();
  };
  el.onblur = () => setTimeout(() => { if (T.editing === i) commitEdit(); }, 0);
}
function cancelEdit() { const i = T.editing; if (i < 0) return; T.editing = -1; T.key = ""; render(true); play(T.segEls[i], [{ opacity: .45 }, { opacity: 1 }], { duration: 220 }); }
async function commitEdit() {
  const i = T.editing; if (i < 0) return;
  const el = T.segEls[i], text = el.textContent.replace(/\s+/g, " ").trim();
  T.editing = -1; el.contentEditable = "false"; el.classList.remove("editing");
  if (!text) return render(true);
  const same = text === segText(i);
  if (same && !T.editHadLow) return render(true);
  // unchanged text with uncertain words = "checked, it was right"; then on to the next uncertain word
  const ok = await fixSegment(i, text, false, same);
  if (ok && T.editHadLow) setTimeout(() => jumpLow(1), 0);
}
export async function fixSegment(i, text, learn, checked) {
  const j = S.job, old = j.segments[i][2], oldWords = j.words;
  const [a, z] = j.segments[i];
  j.segments[i][2] = text;
  if (j.words) j.words = j.words.map(w => { const m = (w[0] + w[1]) / 2; return m >= a - 0.05 && m <= z + 0.05 ? w.slice(0, 3) : w; });   // fixed = checked (server does the same)
  T.key = ""; render(true);
  T.segEls[i]?.classList.add("fixed", "saved");
  try {
    await api.post("/api/fix", { job: j.id, seg: i, text, learn: !!learn });
    toast(learn ? "תוקן. התיקון יוחל אוטומטית גם בתמלולים הבאים" : checked ? "סומן כנבדק" : "נשמר");
    emit("vocab-changed");
    loadJob(true);
    return true;
  } catch (e) {
    j.segments[i][2] = old; j.words = oldWords; T.key = ""; render(true);
    toast(isNA(e) ? "תיקון טקסט עוד לא זמין בגרסה הזאת של המנוע" : "התיקון לא נשמר: " + e.message, true);
    return false;
  }
}

/* ---- speaker: rename / "this is <voice>" (+ learn the voice) ---- */
export function speakerMenu(k, x, y) {
  const j = S.job; if (!j) return;
  const cur = spkName(k), voices = S.voices || [];
  const items = [{ head: "דובר: " + cur },
    { html: `<input type="text" id="spkIn" value="${esc(cur)}" aria-label="שם הדובר"><button class="tb primary" id="spkOk">שמירה</button>`,
      bind: el => {
        const go = () => { const v = el.querySelector("#spkIn").value.trim(); closeMenu(); if (v) setSpeaker(k, v, $("#spkLearn")?.checked ?? true); };
        el.querySelector("#spkOk").onclick = go;
        el.querySelector("#spkIn").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); go(); } if (e.key === "Escape") closeMenu(); e.stopPropagation(); };
      } },
    { html: `<label class="check" style="padding:0 4px"><input type="checkbox" id="spkLearn" checked> ללמוד את הקול לפגישות הבאות</label>` }];
  if (voices.length) {
    items.push({ sep: true }, { head: "זה הקול של…" });
    for (const v of voices.slice(0, 12)) items.push({ label: v.name, icon: "user", fn: () => setSpeaker(k, v.name, true) });
  }
  items.push({ sep: true }, { label: "ניגון הקטע הראשון של הדובר", icon: "play", fn: () => { const i = (j.spk || []).indexOf(k); if (i >= 0) emit("seek", j.segments[i][0], true); } });
  menu(x, y, items);
}
export async function setSpeaker(k, name, learn) {
  const j = S.job; if (!j) return;
  const before = j.speakers;
  j.speakers = { ...(j.speakers || {}), [String(k)]: { ...((j.speakers || {})[String(k)] || {}), name } };
  T.flashSpk = k; T.key = ""; render(true); emit("speakers");
  try {
    const d = await api.post("/api/speaker", { job: j.id, spk: k, name, learn: !!learn });
    if (d.speakers && S.job === j) { j.speakers = d.speakers; T.key = ""; render(true); emit("speakers"); }
    toast(learn ? `"${name}" נשמר. הקול יזוהה גם בפגישות הבאות` : "השם עודכן");
    emit("voices-changed");
  } catch (e) {
    j.speakers = before; T.key = ""; render(true); emit("speakers");
    toast(isNA(e) ? "שמות דוברים עוד לא זמינים בגרסה הזאת של המנוע" : "השם לא נשמר: " + e.message, true);
  }
}

/* ---- text out: cut segments are left out ---- */
export function exportText(withTimes) {
  const j = S.job; if (!j) return "";
  const segs = j.segments || [], spk = j.spk, multi = spk && new Set(spk).size > 1, out = [];
  let last = null, buf = [];
  const flush = () => { if (buf.length) out.push((multi ? spkName(last) + ": " : "") + buf.join(" ")); buf = []; };
  segs.forEach((s, i) => {
    if (cutShare(s[0], s[1]) > 0.5) return;
    const k = spk ? spk[i] : -1;
    if (k !== last) { flush(); last = k; if (withTimes) buf.push("[" + fmtTime(s[0]) + "]"); }
    buf.push(String(s[2]).trim());
  });
  flush();
  return out.join("\n\n");
}
function showLegacy() {
  dialog({ title: "הנוסח שתוקן בגרסה הקודמת", wide: true, body: `<textarea readonly style="height:50vh">${esc(S.job.edited)}</textarea>`,
    buttons: [{ label: "העתקה", fn: () => { navigator.clipboard.writeText(S.job.edited); toast("הועתק"); return false; } }, { label: "סגירה" }] });
}
export const jobStem = () => stem(S.job ? S.job.name : "תמלול");
on("job", () => render());
on("status", () => { if (!S.job || !(S.job.segments || []).length) render(); });

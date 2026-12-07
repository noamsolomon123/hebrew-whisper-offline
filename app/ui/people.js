// "אנשים": every saved voice is a person, like faces in Google Photos. Library tab = grid of
// people; a person page (center) = photo, voice strength, every meeting they spoke in.
import { $, esc, ic, fmtTime, fmtWhen, stem, toast, ask, promptBox } from "./util.js";
import { api, isNA, shell } from "./api.js";
import { S, on, emit, avatar } from "./store.js";
import { openProject } from "./project.js";
import { T, render as renderTx } from "./transcript.js";
import { morph, stagger } from "./motion-library.js";

const lib = $("#lib"), grid = $("#peopleBody"), page = $("#personPage"), pick = $("#photoPick");
const P = { list: null, na: false, cur: null, data: null };
S.photos = {};
const COLORS = ["#4f7fb8", "#b8804f", "#4f9a6a", "#8f5fae", "#b0545c", "#4f9aa3", "#a3854f", "#6a74c2"];
const colorOf = id => COLORS[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const face = (p, cls) => avatar(p.id, p.name, cls, colorOf(p.id));

export async function loadPeople() {
  try { P.list = (await api.get("/api/people")).people || []; P.na = false; }
  catch (e) { P.na = isNA(e); if (!P.list) P.list = []; }
  const ph = {};
  for (const p of P.list) if (p.photo) ph[p.id] = p.photo;
  const changed = JSON.stringify(ph) !== JSON.stringify(S.photos);
  S.photos = ph;
  renderGrid();
  if (changed) { T.key = ""; renderTx(true); emit("people"); }
}

/* ---- library: grid ---- */
function renderGrid() {
  if (P.na) return void (grid.innerHTML = `<div class="empty-s">אנשים עוד לא זמינים בגרסה הזאת של המנוע.</div>`);
  if (!P.list) return void (grid.innerHTML = `<div class="sect">טוען…</div>`);
  const had = !!grid.querySelector(".pgrid");   // first paint of the cards: stagger in; later: only changed cards move
  morph(grid, `<div class="sect">${P.list.length ? P.list.length + " אנשים" : "אנשים"}</div>` + (P.list.length
    ? `<div class="pgrid">${P.list.map(p => `<button class="pcard${p.id === P.cur ? " sel" : ""}" data-pid="${esc(p.id)}" title="${esc(p.name)}">
        ${face(p, "av")}<b>${esc(p.name)}</b><span>${p.meetings === 1 ? "פגישה אחת" : p.meetings + " פגישות"}</span></button>`).join("")}</div>`
    : `<div class="empty-s">עוד אין אנשים. בפגישה, לוחצים על שם דובר (למשל "דובר 1") וכותבים את השם שלו. מאותו רגע הוא מופיע כאן, והקול שלו מזוהה בכל פגישה חדשה.</div>`), { fx: had, kind: "card" });
  if (!had && grid.offsetParent) stagger(grid.querySelectorAll(".pcard"));
}
function setMode(m) {
  const was = lib.classList.contains("peoplemode");
  lib.classList.toggle("peoplemode", m === "people");
  if (m === "people" && !was) stagger(grid.querySelectorAll(".pcard"));
  for (const b of $("#libSw").children) { b.classList.toggle("on", b.dataset.lib === m); b.setAttribute("aria-selected", b.dataset.lib === m); }
  localStorage.setItem("hw.lib", m);
  if (m === "people") loadPeople();
}
$("#libSw").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setMode(b.dataset.lib); });
$("#gq").addEventListener("input", () => { if (lib.classList.contains("peoplemode")) setMode("meet"); });   // search shows meetings
grid.addEventListener("click", e => { const c = e.target.closest("[data-pid]"); if (c) openPerson(c.dataset.pid); });
setMode(localStorage.getItem("hw.lib") === "people" ? "people" : "meet");

/* ---- center: person page ---- */
export async function openPerson(id) {
  P.cur = id; P.data = null; renderGrid();
  emit("view", "person");
  page.innerHTML = `<div class="state"><div class="spin"></div></div>`;
  try { P.data = await api.get("/api/people/one?id=" + encodeURIComponent(id)); }
  catch (e) { page.innerHTML = `<div class="na"><b>האדם לא נמצא</b>${esc(e.message)}</div>`; return; }
  renderPerson();
}
function strength(n) {
  // shortcut: thresholds are a feel, not measured accuracy; tune on real meetings
  return n >= 300 ? ["חזקה", 1] : n >= 120 ? ["טובה", .66] : n >= 40 ? ["בינונית", .4] : ["חלשה: כדאי לתייג אותו בעוד פגישות", .15];
}
function renderPerson() {
  const { person: p, meetings: ms } = P.data, [sl, sv] = strength(p.samples);
  page.innerHTML = `<div class="phead">
      <button class="ph-photo" id="pPhoto" title="${p.photo ? "החלפת תמונה" : "הוספת תמונה"}">${face(p, "av xl")}<span class="cam">${ic("upload")}</span></button>
      <div><h1${P.flashName ? ' class="m-renamed"' : ""}>${esc(p.name)}</h1>
        <div class="pstats"><span>${ms.length === 1 ? "פגישה אחת" : ms.length + " פגישות"}</span><span>זמן דיבור ${fmtTime(p.talk)}</span>${p.last ? `<span>נשמע לאחרונה ${fmtWhen(p.last)}</span>` : ""}</div>
        <div class="vstr" title="${p.samples} דוגמאות קול שמורות. כל פגישה שבה הוא מתויג או מזוהה בוודאות מוסיפה עוד.">טביעת קול: <span class="meter"><i style="width:${sv * 100}%"></i></span>${esc(sl)} · ${p.samples} דוגמאות</div>
        <div class="pacts">
          <button class="tb solid" id="pRen">${ic("edit")}<span>שינוי שם</span></button>
          ${p.photo ? `<button class="tb" id="pNoPhoto">${ic("x")}<span>הסרת תמונה</span></button>` : ""}
          ${shell && shell.openFiles ? `<button class="tb" id="pSample">${ic("rec")}<span>דוגמת קול מקובץ</span></button>` : ""}
          <button class="tb" id="pDel">${ic("trash")}<span>מחיקה</span></button>
        </div></div></div>
    <div class="sect">הפגישות של ${esc(p.name)}</div>
    ${ms.length ? `<div class="mlist">${ms.map((m, i) => `<button class="mrow" data-m="${i}" title="פתיחת הפגישה בנקודה שבה ${esc(p.name)} מדבר">
        <b>${esc(m.project && m.project !== stem(m.name) ? m.project + " · " + stem(m.name) : stem(m.name) || m.project)}</b>
        <span class="m">${m.when ? fmtWhen(m.when) + " · " : ""}מדבר ${fmtTime(m.talk)}</span>
        <span class="q">"${esc(m.quote)}"</span></button>`).join("")}</div>`
      : `<div class="empty-s">עוד לא נמצא בפגישות שמורות. פגישה נכנסת לכאן אחרי שמירה (Ctrl+S).</div>`}
    <div class="hint" style="margin-top:14px">שני אנשים שהם בעצם אותו אדם? משנים לאחד מהם את השם לשם של השני, והם מתאחדים (כולל הקול).</div>`;
}
page.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b || !P.data) return;
  const p = P.data.person;
  if (b.dataset.m != null) { const m = P.data.meetings[+b.dataset.m]; emit("view", "tx"); return openProject(m.pid, m.job, m.start); }
  if (b.id === "pPhoto") return pick.click();
  if (b.id === "pNoPhoto") { await api.post(`/api/people/photo?id=${p.id}&remove=1`).catch(() => {}); await loadPeople(); return openPerson(p.id); }
  if (b.id === "pRen") {
    const name = await promptBox("שינוי שם", p.name); if (!name || name === p.name) return;
    try {
      const d = await api.post("/api/voices/rename", { id: p.id, name });
      emit("voices-changed"); await loadPeople(); P.flashName = true; await openPerson(d.voice.id); P.flashName = false; return;
    } catch (err) { return toast("שינוי השם נכשל: " + err.message, true); }
  }
  if (b.id === "pSample") {
    const paths = (await shell.openFiles().catch(() => null)) || []; if (!paths.length) return;
    try { await api.post("/api/voices/enroll", { name: p.name, path: paths[0] }); toast("הדוגמה נוספה לקול של " + p.name); emit("voices-changed"); return openPerson(p.id); }
    catch (err) { return toast("ההוספה נכשלה: " + err.message, true); }
  }
  if (b.id === "pDel") ask(`למחוק את "${p.name}"?`, "הקול והתמונה יימחקו. בפגישות שכבר נשמרו השם יישאר, אבל בפגישות הבאות הוא לא יזוהה.", [
    { label: "מחיקה", cls: "solid danger", fn: async () => {
      try { await api.post("/api/voices/delete", { id: p.id }); } catch (err) { return toast("המחיקה נכשלה", true); }
      P.cur = null; emit("voices-changed"); await loadPeople(); emit("view", localStorage.getItem("hw.view") === "tx" ? "tx" : "sum"); } },
    { label: "ביטול" }]);
});

/* photo: center-cropped to a 256 px square JPEG in the page, so the server stores one small format */
pick.addEventListener("change", async () => {
  const f = pick.files[0]; pick.value = ""; if (!f || !P.data) return;
  try {
    const img = await createImageBitmap(f), s = Math.min(img.width, img.height), c = document.createElement("canvas");
    c.width = c.height = 256;
    c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
    const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.88));
    await api.post("/api/people/photo?id=" + encodeURIComponent(P.data.person.id), blob);
    await loadPeople(); openPerson(P.data.person.id);
  } catch (e) { toast("התמונה לא נשמרה: " + (e.message || "קובץ לא נתמך"), true); }
});

on("person", openPerson);
on("voices-changed", loadPeople);
on("job", () => { if (S.job && S.job.speakers && Object.keys(S.job.speakers).length) loadPeople(); });
loadPeople();

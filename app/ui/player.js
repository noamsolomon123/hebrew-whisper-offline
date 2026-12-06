// The job's audio: transport (Space, J/K/L, arrows), playback skips cut parts, emits "time" every frame.
import { $, fmtTime, setIcon } from "./util.js";
import { S, on, emit, cutAt, duration } from "./store.js";

const au = $("#au");
const RATES = [1, 1.25, 1.5, 2, 0.75];
export const P = { id: null, base: 1, failed: false, raf: 0 };
export const audioUrl = id => (window.__hwAudioUrl && window.__hwAudioUrl(id)) || "/api/audio?id=" + encodeURIComponent(id);
export const now = () => au.currentTime || 0;
export const playing = () => !au.paused;
export const ready = () => !!P.id && !P.failed;

function attach() {
  const j = S.job;
  const has = !!(j && j.has_audio && j.state !== "error");
  if (!has) {
    if (P.id) { au.pause(); au.removeAttribute("src"); au.load(); P.id = null; }
    paint(); return;
  }
  if (P.id !== j.id) {
    P.id = j.id; P.failed = false;
    au.src = audioUrl(j.id); au.playbackRate = P.base;
    $("#tMsg").textContent = "";
    paint();
  }
}
on("job", attach);

function frame() {
  const c = !au.paused && cutAt(au.currentTime + 0.02);
  if (c) au.currentTime = Math.min(c[1] + 0.001, au.duration || c[1]);   // play the edit, not the cut
  emit("time", au.currentTime);
  paintTime();
  P.raf = au.paused ? 0 : requestAnimationFrame(frame);
}
function kick() { if (!P.raf) P.raf = requestAnimationFrame(frame); }

export function toggle() {
  if (!ready()) return;
  if (au.paused) play(); else au.pause();
}
export function play() {
  if (!ready()) return;
  if (S.outPt != null && S.inPt != null && au.currentTime >= S.outPt - 0.05 && au.currentTime < S.outPt + 0.3) au.currentTime = S.inPt;
  au.playbackRate = P.base;
  au.play().catch(() => {});
}
export function pause() { au.pause(); au.playbackRate = P.base; }
export function seek(t, andPlay) {
  if (!ready()) return;
  const d = isFinite(au.duration) ? au.duration : duration();
  au.currentTime = Math.max(0, Math.min(d || t, t));
  emit("time", au.currentTime, true); paintTime();
  if (andPlay) play();
}
export function nudge(dt) { if (ready()) seek(au.currentTime + dt); }
export function faster() {   // L: play; again = faster (Premiere style)
  if (!ready()) return;
  if (au.paused) return play();
  au.playbackRate = au.playbackRate < 1.5 ? 1.5 : 2;
  paintTime();
}
export function cycleRate() { P.base = RATES[(RATES.indexOf(P.base) + 1) % RATES.length]; au.playbackRate = P.base; paintTime(); }

function paintTime() {
  const d = isFinite(au.duration) ? au.duration : duration();
  $("#tTime").textContent = fmtTime(au.currentTime, true) + " / " + fmtTime(d);
  $("#tRate").textContent = (Math.round(au.playbackRate * 100) / 100) + "×";
}
function paint() {
  const b = $("#tPlay");
  setIcon(b, au.paused ? "play" : "pause");
  b.setAttribute("aria-label", au.paused ? "ניגון" : "עצירה");
  b.disabled = !ready();
  paintTime();
}
for (const ev of ["play", "pause", "ratechange", "loadedmetadata", "seeked"]) au.addEventListener(ev, () => { paint(); if (ev === "play") kick(); emit("time", au.currentTime); });
au.addEventListener("error", () => {
  if (!P.id) return;
  P.failed = true; paint();
  $("#tMsg").textContent = "אי אפשר לנגן את הפורמט הזה כאן. הטקסט לא נפגע.";
});
$("#tPlay").onclick = toggle;
$("#tRate").onclick = cycleRate;
on("seek", (t, p) => seek(t, p));
paint();

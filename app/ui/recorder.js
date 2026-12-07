// Microphone -> webm/opus -> same upload path as a dropped file (kept in Output\הקלטות by the server).
import { $, fmtTime, toast, ask } from "./util.js";
import { upload } from "./library.js";

export const rec = { mr: null, chunks: [], stream: null, t0: 0, acc: 0, timer: null, ctx: null, raf: 0 };
function ui(on) { $("#btnRec").disabled = on; $("#recLive").hidden = !on; $("#recLive").classList.remove("paused"); $("#recPause").textContent = "השהיה"; }
const elapsed = () => rec.acc + (rec.mr && rec.mr.state === "recording" ? Date.now() - rec.t0 : 0);
function stopAll() {
  clearInterval(rec.timer); cancelAnimationFrame(rec.raf);
  if (rec.stream) rec.stream.getTracks().forEach(t => t.stop());
  if (rec.ctx) rec.ctx.close();
  rec.mr = rec.stream = rec.ctx = null; ui(false);
}
export async function startRec() {
  if (rec.mr) return;
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    return ask("אין גישה למיקרופון", e.name === "NotFoundError" ? "לא נמצא מיקרופון מחובר למחשב." : "צריך לאשר גישה למיקרופון.", [{ label: "הבנתי", cls: "primary" }]);
  }
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find(t => MediaRecorder.isTypeSupported(t)) || "";
  rec.mr = new MediaRecorder(rec.stream, type ? { mimeType: type, audioBitsPerSecond: 64000 } : undefined);
  rec.chunks = []; rec.acc = 0; rec.t0 = Date.now();
  rec.mr.ondataavailable = e => { if (e.data.size) rec.chunks.push(e.data); };
  rec.mr.start(1000);
  ui(true);
  rec.timer = setInterval(() => { $("#recTime").textContent = fmtTime(elapsed() / 1000); }, 250);
  rec.ctx = new AudioContext();
  const an = rec.ctx.createAnalyser(); an.fftSize = 512;
  rec.ctx.createMediaStreamSource(rec.stream).connect(an);
  const buf = new Uint8Array(an.fftSize), lv = $("#recLevel");
  let cur = 0, hold = 0, holdAt = 0;
  // calm meter: fast attack, slow release, a thin peak-hold line; clip-path only (no layout)
  const tick = ts => {
    an.getByteTimeDomainData(buf);
    let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    const target = rec.mr && rec.mr.state === "paused" ? 0 : Math.min(1, peak / 128 * 1.6);
    cur += (target - cur) * (target > cur ? .55 : .09);
    if (cur >= hold || ts - holdAt > 900) { hold = Math.max(cur, hold - .012); if (cur >= hold) holdAt = ts || 0; }
    lv.style.setProperty("--lv", cur.toFixed(3)); lv.style.setProperty("--hold", hold.toFixed(3));
    rec.raf = requestAnimationFrame(tick);
  };
  tick();
}
$("#btnRec").onclick = startRec;
$("#recPause").onclick = () => {
  if (!rec.mr) return;
  if (rec.mr.state === "recording") { rec.mr.pause(); rec.acc += Date.now() - rec.t0; $("#recPause").textContent = "המשך"; $("#recLive").classList.add("paused"); }
  else { rec.mr.resume(); rec.t0 = Date.now(); $("#recPause").textContent = "השהיה"; $("#recLive").classList.remove("paused"); }
};
$("#recCancel").onclick = () => {
  if (!rec.mr) return;
  ask("לבטל את ההקלטה?", "ההקלטה תימחק ולא תתומלל.", [
    { label: "מחיקה", cls: "solid danger", fn: () => { rec.mr.onstop = null; rec.mr.stop(); stopAll(); } },
    { label: "המשך הקלטה" }]);
};
$("#recStop").onclick = () => {
  if (!rec.mr) return;
  const mr = rec.mr;
  mr.onstop = () => {
    const blob = new Blob(rec.chunks, { type: mr.mimeType || "audio/webm" });
    stopAll();
    const d = new Date(), p = n => String(n).padStart(2, "0");
    const ext = (mr.mimeType || "").includes("ogg") ? "ogg" : "webm";
    if (blob.size < 2000) return toast("ההקלטה ריקה");
    upload(new File([blob], `הקלטה ${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}-${p(d.getMinutes())}.${ext}`, { type: blob.type }), true);
  };
  mr.stop();
};
window.addEventListener("beforeunload", e => { if (rec.mr) { e.preventDefault(); e.returnValue = ""; } });

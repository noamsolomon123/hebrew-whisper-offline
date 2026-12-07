// Timeline: waveform (GET /api/peaks) coloured by speaker, speaker lanes, cuts, selection, I/O, playhead.
// Time runs left to right like every editor. Static layer is cached; each frame only adds the playhead.
import { $, fmtTime } from "./util.js";
import { api, isNA } from "./api.js";
import { S, on, emit, spkColor, spkName, cuts, duration, cutAt } from "./store.js";
import { now, playing, seek } from "./player.js";
import { setRange, hasRange, uncut } from "./edits.js";

const cv = $("#tlCanvas"), wrap = $("#tlWrap"), ctx = cv.getContext("2d");
const V = { t0: 0, span: 0, w: 0, h: 0, dpr: 1, peaks: null, peaksFor: null, peaksNA: false, layer: null, dirty: true, follow: true };
const RULER = 18, LANE = 6;

const dur = () => duration() || 0;
const x2t = x => V.t0 + x / V.w * V.span;
const t2x = t => (t - V.t0) / V.span * V.w;
function clampView() {
  const d = dur();
  V.span = Math.max(Math.min(d || 1, 2), Math.min(V.span || d || 1, d || 1));
  V.t0 = Math.max(0, Math.min(V.t0, Math.max(0, d - V.span)));
}
export function fit() { V.t0 = 0; V.span = dur() || 1; dirty(); }
export function zoom(f, at) {
  const d = dur(); if (!d) return;
  at = at ?? (playing() || (now() >= V.t0 && now() <= V.t0 + V.span) ? now() : V.t0 + V.span / 2);
  const rel = (at - V.t0) / V.span;
  V.span = Math.max(2, Math.min(d, V.span * f));
  V.t0 = at - rel * V.span; clampView(); dirty();
}
function dirty() { V.dirty = true; draw(); }

function resize() {
  const r = wrap.getBoundingClientRect();
  V.dpr = devicePixelRatio || 1; V.w = Math.max(1, r.width); V.h = Math.max(1, r.height);
  cv.width = Math.round(V.w * V.dpr); cv.height = Math.round(V.h * V.dpr);
  V.layer = null; dirty();
}
new ResizeObserver(resize).observe(wrap);

async function loadPeaks() {
  const j = S.job;
  if (!j || j.state !== "done" || !j.has_audio) { V.peaks = null; V.peaksFor = null; return; }
  if (V.peaksFor === j.id) return;
  V.peaksFor = j.id; V.peaks = null; V.peaksNA = false;
  const n = Math.round(Math.max(2000, Math.min(40000, (j.duration || 60) * 20)));
  try {
    const d = await api.get(`/api/peaks?id=${encodeURIComponent(j.id)}&n=${n}`);
    if (S.job && S.job.id === j.id) { V.peaks = d.peaks || []; if (d.duration && !j.duration) j.duration = d.duration; dirty(); }
  } catch (e) { V.peaksNA = isNA(e); V.peaksFor = isNA(e) ? j.id : null; dirty(); }
}
on("job", switched => {
  const d = dur();
  // new job, or the duration became known/grew while the whole recording was in view (live transcription): fit
  if (switched || (d !== V.lastDur && V.span >= (V.lastDur || 0) - 0.05)) { V.t0 = 0; V.span = d; }
  if (switched) V.peaksFor = null;
  V.lastDur = d; clampView(); loadPeaks(); dirty();
});
on("cuts", dirty);
on("speakers", dirty);

function spkLanes() {
  const j = S.job; if (!j || !j.spk) return [];
  return [...new Set(j.spk)].filter(k => k >= 0).sort((a, b) => a - b);
}
function drawStatic() {
  const W = Math.round(V.w * V.dpr), Hh = Math.round(V.h * V.dpr);
  if (!V.layer || V.layer.width !== W || V.layer.height !== Hh) { V.layer = new OffscreenCanvas(W, Hh); }
  const g = V.layer.getContext("2d");
  g.setTransform(V.dpr, 0, 0, V.dpr, 0, 0);
  g.fillStyle = "#1a1a1c"; g.fillRect(0, 0, V.w, V.h);
  const j = S.job, d = dur();
  if (!j || !d) return;
  const lanes = spkLanes(), laneH = lanes.length > 1 ? Math.max(2, Math.min(LANE, Math.floor(64 / lanes.length) - 2)) : 0;   // many speakers: thinner lanes, same total height
  const top = RULER + 4, bottom = V.h - 6 - lanes.length * (laneH + 2), mid = (top + bottom) / 2, amp = (bottom - top) / 2;
  // ruler
  g.fillStyle = "#202023"; g.fillRect(0, 0, V.w, RULER);
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const step = steps.find(s => s / V.span * V.w >= 70) || 3600;
  g.font = "10px Consolas, monospace"; g.textBaseline = "middle";
  for (let t = Math.floor(V.t0 / step) * step; t <= V.t0 + V.span; t += step) {
    const x = Math.round(t2x(t)) + .5;
    g.fillStyle = "#3a3a40"; g.fillRect(x, 0, 1, RULER);
    g.fillStyle = "#2a2a2e"; g.fillRect(x, RULER, 1, V.h - RULER);
    g.fillStyle = "#8c8c93"; g.fillText(fmtTime(t, step < 1), x + 4, RULER / 2);
  }
  // waveform, each column in the colour of whoever speaks there
  const segs = j.segments || [], spk = j.spk;
  let si = 0;
  const colorAt = t => {
    if (!spk) return "#4f9be8";
    while (si < segs.length - 1 && segs[si][1] < t) si++;
    while (si > 0 && segs[si][0] > t) si--;
    const s = segs[si];
    return s && t >= s[0] - 0.3 && t <= s[1] + 0.3 ? spkColor(spk[si]) : "#5a5a62";
  };
  g.fillStyle = "#2c2c31"; g.fillRect(0, mid, V.w, 1);
  if (V.peaks && V.peaks.length) {
    const n = V.peaks.length, per = d / n;
    for (let x = 0; x < V.w; x++) {
      const a = x2t(x), z = x2t(x + 1);
      let i0 = Math.floor(a / per), i1 = Math.max(i0 + 1, Math.ceil(z / per));
      if (i0 >= n) break;
      let lo = 0, hi = 0;
      for (let i = Math.max(0, i0); i < Math.min(n, i1); i++) { const p = V.peaks[i]; if (p[0] < lo) lo = p[0]; if (p[1] > hi) hi = p[1]; }
      const t = (a + z) / 2;
      g.fillStyle = cutAt(t) ? "#4a3434" : colorAt(t);
      g.globalAlpha = cutAt(t) ? 1 : .85;
      const y0 = mid - hi * amp, y1 = mid - lo * amp;
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
    g.globalAlpha = 1;
  } else {
    // no waveform: segment blocks still show where speech is
    for (let i = 0; i < segs.length; i++) {
      const [a, z] = segs[i]; if (z < V.t0 || a > V.t0 + V.span) continue;
      g.fillStyle = spk ? spkColor(spk[i]) : "#4f9be8"; g.globalAlpha = .35;
      g.fillRect(t2x(a), mid - amp * .5, Math.max(1, t2x(z) - t2x(a) - 1), amp);
    }
    g.globalAlpha = 1;
  }
  // speaker lanes
  if (lanes.length > 1) {
    lanes.forEach((k, r) => {
      const y = bottom + 4 + r * (laneH + 2);
      g.fillStyle = "#232327"; g.fillRect(0, y, V.w, laneH);
      g.fillStyle = spkColor(k);
      for (let i = 0; i < segs.length; i++) {
        if (spk[i] !== k) continue;
        const [a, z] = segs[i]; if (z < V.t0 || a > V.t0 + V.span) continue;
        g.fillRect(t2x(a), y, Math.max(1, t2x(z) - t2x(a)), laneH);
      }
    });
  }
  // cuts: dark band + red edges
  for (const [a, z] of cuts()) {
    if (z < V.t0 || a > V.t0 + V.span) continue;
    const x0 = t2x(a), x1 = t2x(z);
    g.fillStyle = "rgba(10,10,12,.55)"; g.fillRect(x0, RULER, x1 - x0, V.h - RULER);
    g.fillStyle = "rgba(194,80,80,.9)"; g.fillRect(x0, RULER, 1.5, V.h - RULER); g.fillRect(x1 - 1.5, RULER, 1.5, V.h - RULER);
    g.fillStyle = "rgba(194,80,80,.35)"; g.fillRect(x0, RULER, x1 - x0, 3);
  }
  V.dirty = false;
}
export function draw() {
  if (!V.w) return;
  if (V.dirty || !V.layer) drawStatic();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(V.layer, 0, 0);
  ctx.setTransform(V.dpr, 0, 0, V.dpr, 0, 0);
  const j = S.job;
  $("#tlEmpty").textContent = !j ? "בחרו הקלטה מהספרייה" : j.state !== "done" ? (j.state === "error" ? "" : "ציר הזמן יופיע בסוף התמלול")
    : V.peaksNA && !V.peaks ? "צורת הגל לא זמינה בגרסה הזאת של המנוע" : "";
  if (!j || !dur()) return;
  if (hasRange()) {
    const x0 = t2x(S.inPt), x1 = t2x(S.outPt);
    ctx.fillStyle = "rgba(58,142,230,.20)"; ctx.fillRect(x0, RULER, x1 - x0, V.h - RULER);
    ctx.fillStyle = "rgba(58,142,230,.8)"; ctx.fillRect(x0, 0, x1 - x0, 3);
  }
  for (const [t, isIn] of [[S.inPt, true], [S.outPt, false]]) {
    if (t == null) continue;
    const x = Math.round(t2x(t)) + .5;
    ctx.strokeStyle = "#7fb8f5"; ctx.lineWidth = 1.5; ctx.beginPath();
    ctx.moveTo(x + (isIn ? 6 : -6), 2); ctx.lineTo(x, 2); ctx.lineTo(x, RULER); ctx.stroke();
  }
  const px = Math.round(t2x(now())) + .5;
  ctx.fillStyle = "#3a8ee6"; ctx.fillRect(px - .5, 0, 1.5, V.h);
  ctx.beginPath(); ctx.moveTo(px - 5, 0); ctx.lineTo(px + 5, 0); ctx.lineTo(px, 7); ctx.fill();
}
on("time", (t, jumped) => {
  if (V.span && (playing() || jumped) && (t < V.t0 || t > V.t0 + V.span)) {   // page along with the playhead
    V.t0 = jumped ? t - V.span * .3 : t - V.span * .05; clampView(); V.dirty = true;
  }
  draw();
});
on("range", draw);

/* ---- mouse: click = seek, drag = select, Shift+click = extend, dbl-click = segment, wheel = scroll/zoom ---- */
let drag = null;
cv.addEventListener("mousedown", e => {
  if (e.button !== 0 || !S.job || !dur()) return;
  const t = x2t(e.offsetX);
  drag = { x: e.offsetX, t, moved: false, shift: e.shiftKey };
  if (e.shiftKey && S.inPt != null) { setRange(Math.min(S.inPt, t), Math.max(S.outPt ?? t, t)); drag.moved = true; drag.t = S.inPt; }
});
window.addEventListener("mousemove", e => {
  if (!drag) return;
  const r = cv.getBoundingClientRect(), x = Math.max(0, Math.min(V.w, e.clientX - r.left));
  if (Math.abs(x - drag.x) > 3) drag.moved = true;
  if (drag.moved && !drag.shift) setRange(drag.t, x2t(x));
});
window.addEventListener("mouseup", e => {
  if (!drag) return;
  const d = drag; drag = null;
  if (!d.moved) { setRange(null); seek(d.t); }
});
cv.addEventListener("dblclick", e => {
  const j = S.job; if (!j || !j.segments) return;
  const t = x2t(e.offsetX), c = cutAt(t);
  if (c) return uncut(c);
  const s = j.segments.find(s => s[0] <= t && s[1] >= t);
  if (s) setRange(s[0], s[1]);
});
cv.addEventListener("wheel", e => {
  if (!S.job || !dur()) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) zoom(e.deltaY > 0 ? 1.25 : 0.8, x2t(e.offsetX));
  else { V.t0 += (e.deltaY || e.deltaX) / V.w * V.span * .6; clampView(); dirty(); }
}, { passive: false });
cv.addEventListener("mousemove", e => {
  if (!S.job || drag) return;
  const t = x2t(e.offsetX), c = cutAt(t), j = S.job;
  const i = (j.segments || []).findIndex(s => s[0] <= t && s[1] >= t);
  cv.title = fmtTime(t, true) + (c ? " · חתוך (לחיצה כפולה מבטלת)" : i >= 0 && j.spk ? " · " + spkName(j.spk[i]) : "");
});
$("#tZoomIn").onclick = () => zoom(0.6);
$("#tZoomOut").onclick = () => zoom(1 / 0.6);
$("#tFit").onclick = fit;

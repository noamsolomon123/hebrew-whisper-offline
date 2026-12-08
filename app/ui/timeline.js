// Timeline: waveform (GET /api/peaks) coloured by speaker, speaker lanes, cuts, selection, I/O, playhead.
// Time runs left to right like every editor. Static layer is cached; each frame only adds the overlays.
// Motion: one rAF loop (tick) runs only while something moves (view glide, reveal, cut curtains,
// crossfades, hover, marks). Idle = no frames. While playing, the player's own rAF drives the redraw.
import { $, fmtTime } from "./util.js";
import { api, isNA } from "./api.js";
import { S, on, spkColor, spkName, cuts, duration, cutAt } from "./store.js";
import { now, smoothNow, playing, seek } from "./player.js";
import { setRange, hasRange, uncut } from "./edits.js";

const cv = $("#tlCanvas"), wrap = $("#tlWrap"), ctx = cv.getContext("2d");
const V = { t0: 0, span: 0, w: 0, h: 0, dpr: 1, peaks: null, peaksFor: null, peaksNA: false, peaksPending: false, layer: null, dirty: true };
const RULER = 18, LANE = 6;

/* ---- motion state ---- */
const reduced = () => document.documentElement.classList.contains("no-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches;
const A = {
  raf: 0, last: 0,
  tgt: null,                      // view target {t0, span, tau}
  rev: 1, revStart: 0,            // waveform reveal 0..1
  fade: null,                     // {img, t0, span, start, dur, clips: [{a, z, close}] | null}
  band: null, laneH: null,        // animated lane band height + lane height (px)
  hovC: null, hovA: 0, hovLast: null,
  selA: 0, selLast: null,         // range overlay alpha + last range (for fade out)
  mk: { in: { t: null, start: 0 }, out: { t: null, start: 0 } },
  prevCuts: [], spkPrev: [],
};
const REVEAL_MS = 500, CUT_MS = 300, FADE_MS = 280, MARK_MS = 180;
const easeOut = p => 1 - Math.pow(1 - p, 3);
const easeInOut = p => p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
const clamp01 = p => p < 0 ? 0 : p > 1 ? 1 : p;

const dur = () => duration() || 0;
const x2t = x => V.t0 + x / V.w * V.span;
const t2x = t => (t - V.t0) / V.span * V.w;
function clampV(v) {
  const d = dur();
  v.span = Math.max(Math.min(d || 1, 2), Math.min(v.span || d || 1, d || 1));
  v.t0 = Math.max(0, Math.min(v.t0, Math.max(0, d - v.span)));
  return v;
}
const clampView = () => clampV(V);
const viewNow = () => A.tgt || V;   // where the view is heading (new requests build on it)

// Glide the view to (t0, span). tau = time constant of the exponential chase (ms).
function goView(t0, span, tau = 70, snap) {
  const g = clampV({ t0, span });
  if (snap || reduced() || !V.w) { V.t0 = g.t0; V.span = g.span; A.tgt = null; dirty(); return; }
  g.tau = tau; A.tgt = g; kick();
}
export function fit() { goView(0, dur() || 1, 75); }
export function zoom(f, at) {
  const d = dur(); if (!d) return;
  const b = viewNow(), t = now();
  at = at ?? (playing() || (t >= b.t0 && t <= b.t0 + b.span) ? t : b.t0 + b.span / 2);
  const rel = (at - b.t0) / b.span, span = Math.max(2, Math.min(d, b.span * f));
  goView(at - rel * span, span, 75);
}
function dirty() { V.dirty = true; draw(); }

function resize() {
  const r = wrap.getBoundingClientRect();
  V.dpr = devicePixelRatio || 1; V.w = Math.max(1, r.width); V.h = Math.max(1, r.height);
  cv.width = Math.round(V.w * V.dpr); cv.height = Math.round(V.h * V.dpr);
  V.layer = null; A.fade = null; dirty();
}
new ResizeObserver(resize).observe(wrap);

async function loadPeaks() {
  const j = S.job;
  if (!j || j.state !== "done" || !j.has_audio) { V.peaks = null; V.peaksFor = null; V.peaksPending = false; return; }
  if (V.peaksFor === j.id) return;
  V.peaksFor = j.id; V.peaks = null; V.peaksNA = false; V.peaksPending = true;
  const n = Math.round(Math.max(2000, Math.min(40000, (j.duration || 60) * 20)));
  try {
    const d = await api.get(`/api/peaks?id=${encodeURIComponent(j.id)}&n=${n}`);
    if (S.job && S.job.id === j.id) {
      V.peaks = d.peaks || []; V.peaksPending = false; if (d.duration && !j.duration) j.duration = d.duration;
      if (!reduced()) { A.rev = 0; A.revStart = performance.now(); A.fade = null; kick(); }   // peaks draw in left to right
      dirty();
    }
  } catch (e) { V.peaksPending = false; V.peaksNA = isNA(e); V.peaksFor = isNA(e) ? j.id : null; dirty(); }
}
// speakers re-split: a label we already drew changed (live polls only append, so they never crossfade)
const spkChanged = (j, prev) => { const s = (j && j.spk) || []; return s.length < prev.length || prev.some((k, i) => s[i] !== k) || (j && j.state === "done" && s.length !== prev.length && prev.length > 0); };
on("job", switched => {
  const d = dur(), j = S.job;
  // new job, or the duration became known/grew while the whole recording was in view (live transcription): fit
  if (switched || (d !== V.lastDur && V.span >= (V.lastDur || 0) - 0.05)) { A.tgt = null; V.t0 = 0; V.span = d; }
  if (switched) { V.peaksFor = null; A.fade = null; A.band = null; A.laneH = null; A.hovC = null; A.hovA = 0; A.selA = 0; A.selLast = null; }
  else if (spkChanged(j, A.spkPrev)) snapshot(FADE_MS + 80);   // re-split speakers: colours crossfade
  A.spkPrev = (j && j.spk) ? j.spk.slice() : []; A.prevCuts = cuts().map(c => [c[0], c[1]]);
  V.lastDur = d; clampView(); loadPeaks(); dirty();
});
on("cuts", () => {
  const next = cuts(), prev = A.prevCuts;
  const add = subtract(next, prev), del = subtract(prev, next);
  A.prevCuts = next.map(c => [c[0], c[1]]);
  if (A.hovC && !next.includes(A.hovC)) { A.hovC = null; A.hovA = 0; }
  if (add.length || del.length) snapshot(CUT_MS, [...add.map(([a, z]) => ({ a, z, close: true })), ...del.map(([a, z]) => ({ a, z, close: false }))]);
  dirty();
});
on("speakers", () => { snapshot(FADE_MS); dirty(); });

// parts of the intervals xs not covered by ys (both sorted, merged)
function subtract(xs, ys) {
  const out = [];
  for (const [a0, z] of xs) {
    let a = a0;
    for (const [b, e] of ys) {
      if (e <= a) continue;
      if (b >= z) break;
      if (b > a) out.push([a, b]);
      a = Math.max(a, e);
      if (a >= z) break;
    }
    if (z - a > 0.01) out.push([a, z]);
  }
  return out;
}
// Keep a copy of the current static layer; draw() fades / curtains it away over the fresh one.
function snapshot(ms, clips) {
  if (reduced() || !V.layer || !V.w) return;
  if (V.dirty) drawStatic();
  if (A.fade && !clips && !A.fade.clips && A.fade.t0 === V.t0 && A.fade.span === V.span) return;   // a crossfade is already running
  const img = new OffscreenCanvas(V.layer.width, V.layer.height);
  img.getContext("2d").drawImage(V.layer, 0, 0);
  A.fade = { img, t0: V.t0, span: V.span, start: performance.now(), dur: ms, clips: clips || null };
  kick();
}

function spkLanes() {
  const j = S.job; if (!j || !j.spk) return [];
  return [...new Set(j.spk)].filter(k => k >= 0).sort((a, b) => a - b);
}
function laneTarget(n) {   // many speakers: thinner lanes, same total height
  const laneH = n > 1 ? Math.max(2, Math.min(LANE, Math.floor(64 / n) - 2)) : 0;
  return { laneH, band: n > 1 ? n * (laneH + 2) : 0 };
}
function drawStatic() {
  const W = Math.round(V.w * V.dpr), Hh = Math.round(V.h * V.dpr);
  if (!V.layer || V.layer.width !== W || V.layer.height !== Hh) { V.layer = new OffscreenCanvas(W, Hh); }
  const g = V.layer.getContext("2d");
  g.setTransform(V.dpr, 0, 0, V.dpr, 0, 0);
  g.fillStyle = "#1a1a1c"; g.fillRect(0, 0, V.w, V.h);
  V.dirty = false;
  const j = S.job, d = dur();
  if (!j || !d) return;
  const lanes = spkLanes(), LT = laneTarget(lanes.length);
  if (A.band == null || reduced()) { A.band = LT.band; A.laneH = LT.laneH; }
  else if (Math.abs(A.band - LT.band) > .2 || Math.abs(A.laneH - LT.laneH) > .05) kick();   // tick eases them
  const laneH = A.laneH, band = A.band;
  const top = RULER + 4, bottom = V.h - 6 - band, mid = (top + bottom) / 2, amp = (bottom - top) / 2;
  // reveal front (px): columns behind it are full, the soft edge grows from the centre line
  const rv = A.rev < 1 ? easeOut(A.rev) : 1, soft = V.w * .22, front = rv * (V.w + soft);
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
    const n = V.peaks.length, per = d / n, cs = cuts();
    for (let x = 0; x < V.w; x++) {
      let k = 1;
      if (rv < 1) { k = clamp01((front - x) / soft); if (k <= 0) break; k = easeOut(k); }
      const a = x2t(x), z = x2t(x + 1);
      let i0 = Math.floor(a / per), i1 = Math.max(i0 + 1, Math.ceil(z / per));
      if (i0 >= n) break;
      let lo = 0, hi = 0;
      for (let i = Math.max(0, i0); i < Math.min(n, i1); i++) { const p = V.peaks[i]; if (p[0] < lo) lo = p[0]; if (p[1] > hi) hi = p[1]; }
      const t = (a + z) / 2, c = cutAt(t, cs);
      g.fillStyle = c ? "#4a3434" : colorAt(t);
      g.globalAlpha = (c ? 1 : .85) * (k < 1 ? .35 + .65 * k : 1);
      const y0 = mid - hi * amp * k, y1 = mid - lo * amp * k;
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
    g.globalAlpha = 1;
  } else if (!V.peaksPending) {
    // no waveform: segment blocks still show where speech is
    for (let i = 0; i < segs.length; i++) {
      const [a, z] = segs[i]; if (z < V.t0 || a > V.t0 + V.span) continue;
      g.fillStyle = spk ? spkColor(spk[i]) : "#4f9be8"; g.globalAlpha = .35;
      g.fillRect(t2x(a), mid - amp * .5, Math.max(1, t2x(z) - t2x(a) - 1), amp);
    }
    g.globalAlpha = 1;
  }
  // speaker lanes (follow the reveal front too)
  if (lanes.length > 1 && laneH > .3) {
    g.save();
    if (rv < 1) { g.beginPath(); g.rect(0, bottom, Math.max(0, front - soft * .5), V.h - bottom); g.clip(); }
    lanes.forEach((k, r) => {
      const y = bottom + 4 + r * (laneH + 2);
      if (y > V.h) return;
      g.fillStyle = "#232327"; g.fillRect(0, y, V.w, laneH);
      g.fillStyle = spkColor(k);
      for (let i = 0; i < segs.length; i++) {
        if (spk[i] !== k) continue;
        const [a, z] = segs[i]; if (z < V.t0 || a > V.t0 + V.span) continue;
        g.fillRect(t2x(a), y, Math.max(1, t2x(z) - t2x(a)), laneH);
      }
    });
    g.restore();
  }
  // cuts: dark band + red edges
  for (const [a, z] of cuts()) {
    if (z < V.t0 || a > V.t0 + V.span) continue;
    const x0 = t2x(a), x1 = t2x(z);
    g.fillStyle = "rgba(10,10,12,.55)"; g.fillRect(x0, RULER, x1 - x0, V.h - RULER);
    g.fillStyle = "rgba(194,80,80,.9)"; g.fillRect(x0, RULER, 1.5, V.h - RULER); g.fillRect(x1 - 1.5, RULER, 1.5, V.h - RULER);
    g.fillStyle = "rgba(194,80,80,.35)"; g.fillRect(x0, RULER, x1 - x0, 3);
  }
}

// old layer on top of the new one: plain crossfade, or curtains over cut ranges
function drawFade(ts) {
  const f = A.fade;
  if (f.t0 !== V.t0 || f.span !== V.span) { A.fade = null; return; }   // view moved: the copy no longer lines up
  const p = clamp01((ts - f.start) / f.dur);
  if (p >= 1) { A.fade = null; return; }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!f.clips) {
    ctx.globalAlpha = 1 - easeOut(p); ctx.drawImage(f.img, 0, 0); ctx.globalAlpha = 1;
    ctx.setTransform(V.dpr, 0, 0, V.dpr, 0, 0);
    return;
  }
  const e = easeInOut(p), D = V.dpr, edges = [];
  ctx.save(); ctx.beginPath();
  for (const c of f.clips) {
    if (c.z < V.t0 || c.a > V.t0 + V.span) continue;
    const x0 = t2x(c.a), x1 = t2x(c.z), half = (x1 - x0) / 2;
    if (c.close) {   // cut added: two dark curtains close in from the edges, old audio stays in the shrinking gap
      const l = x0 + half * e, r = x1 - half * e;
      if (r - l > .2) { ctx.rect(l * D, RULER * D, (r - l) * D, (V.h - RULER) * D); edges.push(l, r); }
    } else {         // cut removed: the dark band opens from the middle outwards
      const w = half * (1 - e);
      if (w > .2) { ctx.rect(x0 * D, RULER * D, w * D, (V.h - RULER) * D); ctx.rect((x1 - w) * D, RULER * D, w * D, (V.h - RULER) * D); edges.push(x0 + w, x1 - w); }
    }
  }
  ctx.clip(); ctx.drawImage(f.img, 0, 0); ctx.restore();
  ctx.setTransform(D, 0, 0, D, 0, 0);
  ctx.fillStyle = `rgba(230,110,110,${.95 * (1 - p * .5)})`;   // the moving curtain edge
  for (const x of edges) ctx.fillRect(x - 1, RULER, 2, V.h - RULER);
}

export function draw() {
  if (!V.w) return;
  if (V.dirty || !V.layer) drawStatic();
  const ts = performance.now();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(V.layer, 0, 0);
  ctx.setTransform(V.dpr, 0, 0, V.dpr, 0, 0);
  if (A.fade) drawFade(ts);
  const j = S.job;
  const msg = !j ? "בחרו הקלטה מהספרייה" : j.state !== "done" ? (j.state === "error" ? "" : "ציר הזמן יופיע בסוף התמלול")
    : V.peaksNA && !V.peaks ? "צורת הגל לא זמינה בגרסה הזאת של המנוע" : "";
  const em = $("#tlEmpty");
  if (em.textContent !== msg) em.textContent = msg;
  if (!j || !dur()) return;
  // hovered cut: brighter edges + faint red wash
  if (A.hovA > .01 && A.hovLast) {
    const [a, z] = A.hovLast;
    if (!(z < V.t0 || a > V.t0 + V.span)) {
      const x0 = t2x(a), x1 = t2x(z), h = A.hovA;
      ctx.fillStyle = `rgba(214,96,96,${.10 * h})`; ctx.fillRect(x0, RULER, x1 - x0, V.h - RULER);
      ctx.fillStyle = `rgba(240,120,120,${h})`; ctx.fillRect(x0 - .5, RULER, 2.5, V.h - RULER); ctx.fillRect(x1 - 2, RULER, 2.5, V.h - RULER);
      ctx.fillRect(x0, RULER, x1 - x0, 3);
    }
  }
  // selection: fades in/out
  const r = hasRange();
  if (r) A.selLast = [S.inPt, S.outPt];
  if (!reduced() && (r ? A.selA < 1 : A.selA > 0)) kick(); else A.selA = r ? 1 : 0;
  if (A.selA > .01 && A.selLast) {
    const x0 = t2x(A.selLast[0]), x1 = t2x(A.selLast[1]), a = easeOut(A.selA);
    ctx.fillStyle = `rgba(58,142,230,${.20 * a})`; ctx.fillRect(x0, RULER, x1 - x0, V.h - RULER);
    ctx.fillStyle = `rgba(58,142,230,${.8 * a})`; ctx.fillRect(x0, 0, x1 - x0, 3);
  }
  // in / out marks: drop in from the top when set
  for (const [t, isIn] of [[S.inPt, true], [S.outPt, false]]) {
    const m = A.mk[isIn ? "in" : "out"];
    if (t !== m.t) { m.t = t; m.start = drag || reduced() ? 0 : ts; if (m.start) kick(); }
    if (t == null) continue;
    const p = m.start ? easeOut(clamp01((ts - m.start) / MARK_MS)) : 1;
    const x = Math.round(t2x(t)) + .5, len = 2 + (RULER - 2) * p;
    ctx.globalAlpha = .3 + .7 * p;
    ctx.strokeStyle = "#7fb8f5"; ctx.lineWidth = 1.5; ctx.beginPath();
    ctx.moveTo(x + (isIn ? 6 : -6) * p, 2); ctx.lineTo(x, 2); ctx.lineTo(x, len); ctx.stroke();
    if (p < 1) { ctx.fillStyle = `rgba(127,184,245,${.25 * (1 - p)})`; ctx.fillRect(x - 3, 0, 6, V.h); }
    ctx.globalAlpha = 1;
  }
  // playhead: extrapolated between audio clock updates, so it glides at the display rate
  const px = Math.round(t2x(playing() ? smoothNow() : now()) * V.dpr) / V.dpr;
  ctx.fillStyle = "rgba(58,142,230,.22)"; ctx.fillRect(px - 2, RULER, 4.5, V.h - RULER);
  ctx.fillStyle = "#3a8ee6"; ctx.fillRect(px - .5, 0, 1.5, V.h);
  ctx.beginPath(); ctx.moveTo(px - 5, 0); ctx.lineTo(px + 5.5, 0); ctx.lineTo(px + .25, 7); ctx.fill();
}

/* ---- the one animation loop ---- */
function kick() { if (!A.raf) { A.last = performance.now(); A.raf = requestAnimationFrame(tick); } }
function tick(ts) {
  const dt = Math.min(50, Math.max(1, ts - A.last)); A.last = ts;
  // view glide: zoom about the fixed point of the two views, pans in time units
  const g = A.tgt;
  if (g) {
    const k = 1 - Math.exp(-dt / g.tau), s0 = V.span, t0 = V.t0;
    const ns = Math.exp(Math.log(s0) + (Math.log(g.span) - Math.log(s0)) * k);
    if (Math.abs(s0 - g.span) / s0 > 1e-4) {
      const p = (g.t0 * s0 - t0 * g.span) / (s0 - g.span);   // the time that stays put on screen
      V.t0 = p - (p - t0) / s0 * ns;
    } else V.t0 = t0 + (g.t0 - t0) * k;
    V.span = ns;
    const px = V.w / g.span;
    if (Math.abs(V.t0 - g.t0) * px < .25 && Math.abs(V.span - g.span) * px < .25) { V.t0 = g.t0; V.span = g.span; A.tgt = null; }
    V.dirty = true;
  }
  if (A.rev < 1) { A.rev = clamp01((ts - A.revStart) / REVEAL_MS); V.dirty = true; }
  // lane band eases to its new height
  const LT = laneTarget(spkLanes().length);
  if (A.band != null && (A.band !== LT.band || A.laneH !== LT.laneH)) {
    const k = 1 - Math.exp(-dt / 60);
    A.band += (LT.band - A.band) * k; A.laneH += (LT.laneH - A.laneH) * k;
    if (Math.abs(A.band - LT.band) < .2 && Math.abs(A.laneH - LT.laneH) < .05) { A.band = LT.band; A.laneH = LT.laneH; }
    V.dirty = true;
  }
  // hover + selection fades (linear, ~120 ms)
  A.hovA = A.hovC ? Math.min(1, A.hovA + dt / 120) : Math.max(0, A.hovA - dt / 140);
  const r = hasRange();
  A.selA = r ? Math.min(1, A.selA + dt / 120) : Math.max(0, A.selA - dt / 160);
  draw();
  const busy = A.tgt || A.rev < 1 || A.fade || (A.band != null && (A.band !== LT.band || A.laneH !== LT.laneH))
    || (A.hovC ? A.hovA < 1 : A.hovA > 0) || (r ? A.selA < 1 : A.selA > 0)
    || ["in", "out"].some(n => A.mk[n].start && ts - A.mk[n].start < MARK_MS + 20);
  A.raf = busy ? requestAnimationFrame(tick) : 0;
}

on("time", (t, jumped) => {
  const b = viewNow();
  if (b.span && (playing() || jumped) && (t < b.t0 || t > b.t0 + b.span)) {   // page along with the playhead (eased)
    const far = Math.abs(t - (b.t0 + b.span / 2)) > b.span * 3;
    goView(jumped ? t - b.span * .3 : t - b.span * .05, b.span, 80, far);
  }
  if (!A.raf) draw();   // the loop draws this frame anyway
});
on("range", () => { if (!A.raf) draw(); });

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
// wheel: targets accumulate, the view chases them quickly (direct feel, no stepping)
cv.addEventListener("wheel", e => {
  if (!S.job || !dur()) return;
  e.preventDefault();
  const b = viewNow();
  if (e.ctrlKey || e.metaKey) {
    const at = b.t0 + e.offsetX / V.w * b.span, f = Math.pow(1.25, Math.max(-3, Math.min(3, e.deltaY / 100)));
    const span = Math.max(2, Math.min(dur(), b.span * f));
    goView(at - (at - b.t0) / b.span * span, span, 45);
  } else goView(b.t0 + (e.deltaY || e.deltaX) / V.w * b.span * .6, b.span, 45);
}, { passive: false });
function hover(c) {
  if (c === A.hovC) return;
  A.hovC = c; if (c) A.hovLast = c;
  if (reduced()) { A.hovA = c ? 1 : 0; draw(); } else kick();
}
cv.addEventListener("mousemove", e => {
  if (!S.job || drag) return;
  const t = x2t(e.offsetX), c = cutAt(t), j = S.job;
  hover(c);
  const i = (j.segments || []).findIndex(s => s[0] <= t && s[1] >= t);
  cv.title = fmtTime(t, true) + (c ? " · חתוך (לחיצה כפולה מבטלת)" : i >= 0 && j.spk ? " · " + spkName(j.spk[i]) : "");
});
cv.addEventListener("mouseleave", () => hover(null));
$("#tZoomIn").onclick = () => zoom(0.6);
$("#tZoomOut").onclick = () => zoom(1 / 0.6);
$("#tFit").onclick = fit;

// test hook: lets scripted checks see whether the loop is idle
window.__tlMotion = () => ({ raf: !!A.raf, tgt: !!A.tgt, rev: A.rev, fade: !!A.fade, t0: V.t0, span: V.span, band: A.band });
window.__tlBench = n => { const t = performance.now(); for (let i = 0; i < n; i++) { V.dirty = true; draw(); } return (performance.now() - t) / n; };

// App state + a tiny event bus. Panels listen; nothing renders another panel directly.
import { api } from "./api.js";

export const S = {
  model: { model: "loading" }, jobs: [], project: { id: null, name: "", dirty: false }, version: "", update: null,
  sel: null,            // selected job id
  job: null,            // /api/job detail of the selected job (segments, spk, words, speakers, cuts, chat)
  jobKey: "",           // what the detail was loaded for (state + text length) - reload when it changes
  uploads: {},          // temp id -> {id, name, size, pct, uploading}
  hideCuts: localStorage.getItem("hw.hideCuts") === "1",
  inPt: null, outPt: null,   // selection on the timeline (seconds)
  voices: null,         // [{id, name, samples, updated}] or null = not loaded / not available
};
const L = {};
export const on = (ev, fn) => (L[ev] = L[ev] || []).push(fn);
export function emit(ev, ...a) { for (const fn of L[ev] || []) { try { fn(...a); } catch (e) { console.error(ev, e); } } }

export const PALETTE = ["#6f93b8", "#b39a6e", "#7fa58a", "#9a8ab3", "#b38187", "#76a2a6", "#a8917c", "#8d95c2"];   // muted: the timeline is read for hours
export const spkColor = k => k == null || k < 0 ? "#6b6b73" : k < PALETTE.length ? PALETTE[k] : `hsl(${Math.round(k * 137.5) % 360} 22% 60%)`;   // 9th speaker on: own muted hue
export function spkName(k, job = S.job) {
  if (k == null) return "";
  if (k < 0) return k === -2 ? "כמה דוברים" : "";   // -2: people talking at once
  const s = job && job.speakers && job.speakers[String(k)];
  return (s && s.name) || "דובר " + (k + 1);
}
/* ---- people photos (voice id -> photo version), filled by people.js ---- */
export const photoOf = vid => vid && S.photos && S.photos[vid] ? `/api/people/photo?id=${encodeURIComponent(vid)}&v=${S.photos[vid]}` : "";
const initials = n => String(n || "?").trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("");
export function avatar(vid, name, cls = "av", color) {
  const src = photoOf(vid), e = s => String(s).replace(/[&<>"]/g, c => "&#" + c.charCodeAt(0) + ";");
  return src ? `<img class="${cls}" src="${src}" alt="">`
    : `<span class="${cls} ini" style="background:${color || "#3a3a40"}">${e(initials(name))}</span>`;
}
/** speaker k of a job: its photo if the voice has one, else the color chip */
export function spkDot(k, job = S.job) {
  if (k === -2) return `<i class="chip several" style="background:${spkColor(k)}"></i>`;
  const s = job && job.speakers && job.speakers[String(k)];
  return s && photoOf(s.voice) ? avatar(s.voice, s.name, "av sm") : `<i class="chip" style="background:${spkColor(k)}"></i>`;
}
export const selJob = () => S.jobs.find(j => j.id === S.sel) || null;
export const duration = () => (S.job && S.job.duration) || (S.job && S.job.segments && S.job.segments.length ? S.job.segments[S.job.segments.length - 1][1] : 0);

/* ---- cuts: sorted, merged [[s, e], ...] ---- */
export function mergeCuts(xs) {
  const a = xs.filter(c => c && c[1] - c[0] > 0.01).map(c => [Math.max(0, c[0]), c[1]]).sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const c of a) {
    const last = out[out.length - 1];
    if (last && c[0] <= last[1] + 0.01) last[1] = Math.max(last[1], c[1]); else out.push([c[0], c[1]]);
  }
  return out;
}
export const cuts = () => (S.job && S.job.cuts) || [];
export function cutAt(t, cs = cuts()) {   // the cut that contains t, or null
  let lo = 0, hi = cs.length - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (cs[m][1] <= t) lo = m + 1; else if (cs[m][0] > t) hi = m - 1; else return cs[m]; }
  return null;
}
export function cutShare(a, z, cs = cuts()) {   // how much of [a, z] is cut (0..1)
  if (z <= a || !cs.length) return 0;
  let n = 0;
  for (const [s, e] of cs) { if (e <= a) continue; if (s >= z) break; n += Math.min(e, z) - Math.max(s, a); }
  return n / (z - a);
}
export const keptLength = () => Math.max(0, duration() - cuts().reduce((n, c) => n + c[1] - c[0], 0));

/* ---- loading the selected job ---- */
let loading = null;
export async function loadJob(force) {
  const j = selJob();
  if (!j) { if (S.job) { S.job = null; S.jobKey = ""; emit("job"); } return; }
  const key = [j.id, j.state, (j.text || "").length, j.speakers, j.ai_state, j.name, j.edited ? 1 : 0].join("|");
  if (!force && key === S.jobKey && S.job && S.job.id === j.id) return;
  if (loading === key && !force) return;
  loading = key;
  try {
    const d = await api.get("/api/job?id=" + encodeURIComponent(j.id));
    if (S.sel !== j.id) return;
    const switched = !S.job || S.job.id !== d.id;
    d.cuts = mergeCuts(d.cuts || []);
    S.job = d; S.jobKey = key;
    emit("job", switched);
  } catch (e) { /* the next poll retries */ }
  finally { if (loading === key) loading = null; }
}
export function selectJob(id, at) {
  if (at != null) emit("view", "tx");
  if (id === S.sel && S.job) { if (at != null) emit("seek", at); return; }
  S.sel = id; S.job = null; S.jobKey = ""; S.inPt = S.outPt = null;
  emit("select");
  emit("job", true);
  loadJob(true).then(() => { if (at != null) setTimeout(() => emit("seek", at), 150); });
}

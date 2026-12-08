// Motion for the library side: keyed DOM patching (enter / leave / reorder without re-creating rows),
// the gliding selection indicator, job progress (eased bar, phase steps, one-time "done" moment),
// the drop overlay and the empty / engine-loading illustrations. CSS: motion-library.css.
import { esc, fmtTime } from "./util.js";

/* ---- timing: read the shared tokens so .no-motion / reduced motion apply here too ---- */
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const motionOff = () => document.documentElement.classList.contains("no-motion");
export function ms(name, fallback) {
  if (motionOff()) return 0;
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  const t = isNaN(v) ? fallback : v;
  return reduce.matches ? Math.min(t, 80) : t;
}
const moves = () => !reduce.matches && !motionOff();   // reduced motion: fades only, no movement
const EASE = "cubic-bezier(.2,.8,.2,1)";

/* ---- keyed morph: patch el's children to match html, keeping existing nodes ---- */
const keyOf = n => n.nodeType === 1 ? (n.getAttribute("data-id") || n.getAttribute("data-p") || n.getAttribute("data-pid") ||
  n.getAttribute("data-k") || (n.getAttribute("data-hit") != null ? "h" + n.getAttribute("data-hit") : null)) : null;
const skip = n => n.nodeType === 1 && (n.classList.contains("m-leaving") || n.hasAttribute("data-persist"));
const sig = n => n.nodeType === 1 ? n.tagName + "." + (n.getAttribute("class") || "") : "#" + n.nodeType;

function patchNode(a, b, st) {
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
  for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  if (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && a === document.activeElement)) return;
  patchChildren(a, b, st);
}
function patchChildren(a, b, st) {
  const old = [...a.childNodes].filter(n => !skip(n)), keyed = new Map(), loose = [];
  for (const n of old) { const k = keyOf(n); if (k) keyed.set(k, n); else loose.push(n); }
  const used = new Set(), result = [];
  for (const nb of [...b.childNodes]) {
    const k = keyOf(nb);
    let m = k ? keyed.get(k) : loose.find(n => !used.has(n) && sig(n) === sig(nb));
    if (m && (m.nodeType !== nb.nodeType || (m.nodeType === 1 && m.tagName !== nb.tagName))) m = null;
    if (m && !used.has(m)) { used.add(m); patchNode(m, nb, st); result.push(m); }
    else { const c = document.importNode(nb, true); result.push(c); if (k) st.enters.push(c); }
  }
  for (const n of old) if (!used.has(n)) { if (keyOf(n) && st.fx) st.leaves.push(n); else n.remove(); }
  // place in order; move only nodes that are out of place (moving a focused node would drop focus)
  let prev = null;
  for (const n of result) {
    let want = prev ? prev.nextSibling : a.firstChild;
    while (want && skip(want)) want = want.nextSibling;
    if (want !== n) a.insertBefore(n, want);
    prev = n;
  }
}
/**
 * Patches el to html. opt.fx animates rows added (data-id / data-p / data-pid / data-k), removed and moved.
 * opt.kind: "row" (height collapse, default) or "card" (scale/fade, for grids). Returns {enters, leaves}.
 */
export function morph(el, html, opt = {}) {
  const tpl = document.createElement("template"); tpl.innerHTML = html;
  const fx = !!opt.fx && el.childNodes.length > 0 && ms("--t-slow", 320) > 0;
  const st = { fx, enters: [], leaves: [] };
  const before = fx ? tops(el) : null;
  patchChildren(el, tpl.content, st);
  if (!fx) return st;
  const card = opt.kind === "card";
  st.leaves.forEach(n => leave(n, card));
  st.enters.filter(n => n.isConnected).forEach((n, i) => enter(n, card, card ? Math.min(i, 10) * 28 : 0));
  if (!st.enters.length && !st.leaves.length && moves()) {   // pure reorder: FLIP
    for (const [n, y0] of before) {
      if (!n.isConnected) continue;
      const dy = y0 - n.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) n.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: ms("--t-slow", 320), easing: EASE });
    }
  }
  return st;
}
function tops(el) {
  const m = new Map();
  el.querySelectorAll("[data-id],[data-p],[data-pid],[data-k]").forEach(n => { if (!skip(n)) m.set(n, n.getBoundingClientRect().top); });
  return m;
}
export function enter(n, card, delay = 0) {
  const d = ms("--t-slow", 320);
  if (!d) return;
  if (card) {
    n.animate([{ opacity: 0, transform: moves() ? "translateY(8px) scale(.94)" : "none" }, { opacity: 1, transform: "none" }],
      { duration: d + 80, delay, easing: EASE, fill: "backwards" });
    return;
  }
  const h = n.offsetHeight; n.style.overflow = "hidden";
  const a = n.animate([{ height: moves() ? "0px" : h + "px", opacity: 0, transform: moves() ? "translateX(18px)" : "none" },
    { height: h + "px", opacity: 1, transform: "none" }], { duration: d + 80, delay, easing: EASE, fill: "backwards" });
  a.finished.then(() => { n.style.overflow = ""; n.dispatchEvent(new Event("m-settled", { bubbles: true })); }, () => {});
}
function leave(n, card) {
  n.classList.add("m-leaving");
  n.setAttribute("aria-hidden", "true"); n.inert = true;   // gone for clicks and keys at once
  const d = ms("--t-slow", 320);
  const frames = card ? [{ opacity: 1, transform: "none" }, { opacity: 0, transform: moves() ? "scale(.9)" : "none" }]
    : [{ height: n.offsetHeight + "px", opacity: 1 }, { height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", transform: moves() ? "translateX(-14px)" : "none" }];
  if (!card) n.style.overflow = "hidden";
  const a = n.animate(frames, { duration: d, easing: "cubic-bezier(.65,0,.35,1)", fill: "forwards" });
  const done = () => { const p = n.parentNode; n.remove(); p && p.dispatchEvent(new Event("m-settled", { bubbles: true })); };
  a.finished.then(done, done);
}
/** stagger-in for lists that are fully re-rendered on purpose (people grid first paint, person page) */
export function stagger(nodes, card = true, step = 30) {
  if (!ms("--t-slow", 320)) return;
  [...nodes].slice(0, 14).forEach((n, i) => enter(n, card, i * step));
}

/* ---- the moving selection highlight in a scroll list ---- */
export function selIndicator(box, pickSel) {
  const ind = document.createElement("div");
  ind.className = "m-selind"; ind.setAttribute("data-persist", ""); ind.setAttribute("aria-hidden", "true");
  box.prepend(ind); box.classList.add("m-glide");
  let shown = false;
  const place = () => {
    if (!ind.isConnected) box.prepend(ind);
    const it = pickSel();
    if (!it || !it.offsetParent) { ind.style.opacity = "0"; shown = false; return; }
    const br = box.getBoundingClientRect(), r = it.getBoundingClientRect();
    const y = r.top - br.top + box.scrollTop;
    if (!shown) ind.classList.add("m-snap");
    ind.style.transform = `translateY(${y}px)`; ind.style.height = r.height + "px"; ind.style.opacity = "1";
    if (!shown) { ind.offsetWidth; ind.classList.remove("m-snap"); shown = true; }   // first placement: no glide from 0
  };
  box.addEventListener("m-settled", place);
  new ResizeObserver(place).observe(box);
  return place;
}

/* ---- job progress: phases ---- */
const CHECK = `<svg viewBox="0 0 16 16" aria-hidden="true"><path pathLength="1" d="M3.5 8.4 6.6 11.3 12.5 4.9"/></svg>`;
/** [steps, current index, line] for a status-poll job (or upload) */
export function phases(pj, model) {
  const loading = model && model.model === "loading";
  const ai = pj.ai_state === "queued" || pj.ai_state === "running" || (pj.ai_state === "done" && justDone(pj.id));
  const steps = [pj.uploading ? "העלאה" : loading ? "טעינת מודל" : "הכנה", "תמלול", "דוברים"];
  if (ai) steps.push("סיכום AI");
  let cur;
  if (pj.uploading || pj.state === "queued") cur = 0;
  else if (pj.state === "running") cur = pj.phase === "speakers" ? 2 : 1;
  else if (pj.state === "done" && ai && pj.ai_state !== "done") cur = 3;
  else cur = steps.length;   // all done
  return { steps, cur };
}
export function stepsHtml(pj, model, big) {
  const { steps, cur } = phases(pj, model);
  return `<div class="m-steps${big ? " big" : ""}" data-k="steps">` + steps.map((s, i) =>
    (i ? `<i class="m-ln${i <= cur ? " on" : ""}" data-k="ln${i}"></i>` : "") +
    `<span class="m-st ${i < cur ? "done" : i === cur ? "on" : "wait"}" data-k="st${i}"><i class="m-sd">${CHECK}</i><span>${s}</span></span>`).join("") + "</div>";
}
export function pctOf(pj) {
  if (pj.uploading) return pj.pct || 0;
  if (pj.state === "running" && pj.phase !== "speakers") return pj.progress || 0;
  if (pj.state === "queued") return 0;
  return 100;
}
/** eased bar: transform scaleX (RTL fills from the right); sheen while active */
export function barHtml(pct, active, cls = "") {
  const p = Math.max(0, Math.min(1, pct / 100));
  return `<div class="m-bar ${cls}${active ? " run" : ""}" data-k="bar"><i style="transform:scaleX(${p.toFixed(4)})"></i></div>`;
}
const etaText = pj => pj.eta != null ? "נותרו כ-" + fmtTime(pj.eta) : "מחשב זמן…";
export function progressLine(pj, model) {
  if (pj.uploading) return "מעלה… " + Math.round(pj.pct) + "%";
  if (pj.state === "queued") return model && model.model === "loading" ? "ממתין לטעינת המודל" : pj.ahead ? `בתור · ${pj.ahead} לפני` : "בתור · מתחיל עוד רגע";
  if (pj.state === "running" && pj.phase === "speakers") return "מזהה מי מדבר מתי…";
  if (pj.state === "running") return `מתמלל <b dir="ltr">${Math.round(pj.progress || 0)}%</b> · ${etaText(pj)}`;
  if (pj.ai_state === "queued" || pj.ai_state === "running") return esc(pj.ai_msg || "AI מסדר את הסיכום…");
  return "";
}
/** the big card in the center while the transcript is still empty */
export function progressCard(pj, model) {
  const busy = pj.uploading || pj.state === "running" || pj.state === "queued";
  return `<div class="m-pcard" data-k="pcard"><div class="m-pname" data-k="pn">${esc((pj.name || "").replace(/\.[^.]+$/, ""))}</div>
    ${stepsHtml(pj, model, true)}${barHtml(pctOf(pj), busy, "big")}
    <div class="m-pline" data-k="pl">${progressLine(pj, model)}</div>
    <div class="m-phint" data-k="ph">${pj.state === "running" && pj.phase !== "speakers" ? "הטקסט יופיע כאן תוך כדי." : pj.state === "queued" ? "אפשר להמשיך לעבוד. התמלול יתחיל לבד." : ""}</div></div>`;
}

/** live-updates a card already on screen (the transcript only re-renders when its text changes) */
export function updateCard(cardEl, pj, model) {
  const t = document.createElement("template"); t.innerHTML = progressCard(pj, model);
  morph(cardEl, t.content.firstElementChild.innerHTML);
}

/* ---- "done" moment: one time, when a job finishes while the app is open ---- */
const lastState = new Map(), doneAt = new Map();
let doneTimer = 0;
/** call with every status poll's jobs; returns true when something just finished */
export function trackDone(jobs, rerender) {
  let fresh = false;
  for (const j of jobs) {
    const was = lastState.get(j.id), now = j.state + "|" + (j.ai_state || "");
    if (was && was !== now) {
      const [ws, wa] = was.split("|");
      if ((ws === "running" || ws === "queued") && j.state === "done") { doneAt.set(j.id, performance.now()); fresh = true; }
      else if ((wa === "running" || wa === "queued") && j.ai_state === "done") { doneAt.set(j.id, performance.now()); fresh = true; }
    }
    lastState.set(j.id, now);
  }
  if (fresh) { clearTimeout(doneTimer); doneTimer = setTimeout(rerender, 2700); }
  return fresh;
}
export const justDone = id => doneAt.has(id) && performance.now() - doneAt.get(id) < 2600;
export const DONE_MARK = `<i class="m-donemark" aria-hidden="true">${CHECK}</i>`;

/* ---- illustrations (SVG, no images) ---- */
const BARS = [6, 14, 24, 16, 30, 20, 10, 22, 12, 6];
export function art(kind) {   // kind: "empty" | "loading"
  const bars = BARS.map((h, i) => `<rect class="wb" x="${112 + i * 7}" y="${40 - h / 2}" width="3.2" height="${h}" rx="1.6" style="--i:${i}"/>`).join("");
  const lines = [[0, 86], [1, 64], [2, 76]].map(([i, w]) => `<rect class="tl" x="${96 - w}" y="${22 + i * 14}" width="${w}" height="4" rx="2" style="--i:${i}"/>`).join("");
  return `<svg class="m-art ${kind}" viewBox="0 0 190 80" aria-hidden="true">${bars}
    <g class="flow"><circle cx="104" cy="40" r="1.6"/><circle cx="100" cy="40" r="1.6" style="--i:1"/><circle cx="96" cy="40" r="1.6" style="--i:2"/></g>
    <g class="lines">${lines}</g></svg>`;
}

/* ---- drop overlay: drawn dashed border + lifted icon ---- */
export function enhanceDropZone(dz) {
  const card = dz.firstElementChild; if (!card || card.querySelector(".m-dzb")) return;
  card.classList.add("m-dzcard");
  card.insertAdjacentHTML("afterbegin", `<svg class="m-dzb" aria-hidden="true"><defs><mask id="mDzMask"><rect class="draw" x="1.5" y="1.5" rx="12" pathLength="100"/></mask></defs>
    <rect class="dash" x="1.5" y="1.5" rx="12" mask="url(#mDzMask)"/></svg>`);
}
export function dropAccepted(dz) {
  dz.classList.add("m-got");
  setTimeout(() => dz.classList.remove("m-got"), ms("--t-scene", 480) + 40);
}

// Motion foundation (2.2): the "אנימציות" setting, the start-up entrance, sliding tab indicators,
// and a View Transitions helper. Pure CSS does the rest (motion.css + motion-foundation.css).
const root = document.documentElement;
const KEY = "hw.motion";

export const motionOn = () => localStorage.getItem(KEY) !== "off";
export function setMotion(on) {
  localStorage.setItem(KEY, on ? "on" : "off");
  root.classList.toggle("no-motion", !on);
}
root.classList.toggle("no-motion", !motionOn());
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
export const animating = () => motionOn() && !reduced.matches;

/* ---- app start: panels settle in once, staggered (CSS), never blocking input ---- */
let entered = false;
export function enter() {
  if (entered) return; entered = true;
  initIndicators();
  // the CSS hold already ran out (slow first load): just show, no late entrance
  if (performance.now() < 1100 && animating()) {
    root.classList.add("mo-enter");
    setTimeout(() => root.classList.remove("mo-enter"), 700);   // drop the transforms once done
  }
  root.classList.add("mo-ready");
}
setTimeout(enter, 1500);   // safety net if the first status poll never returns

/* ---- sliding active indicator for segmented controls and tab strips ---- */
const IND = new WeakMap();
export function initIndicators(scope = document) {
  for (const box of scope.querySelectorAll(".seg-ctl, .ph.tabs")) addIndicator(box);
}
export function addIndicator(box) {
  if (IND.has(box)) return;
  const ind = document.createElement("span");
  ind.className = "mo-ind"; ind.setAttribute("aria-hidden", "true");
  box.prepend(ind); box.classList.add("mo-has-ind");
  const place = () => {
    const on = box.querySelector(":scope > .on, :scope > button[aria-selected=true]");
    if (!on || !on.offsetWidth) { ind.style.opacity = "0"; return; }
    ind.style.opacity = "";
    ind.style.width = on.offsetWidth + "px";
    ind.style.transform = `translateX(${on.offsetLeft}px)`;
  };
  place();
  requestAnimationFrame(() => requestAnimationFrame(() => ind.classList.add("ready")));   // no slide on first paint
  new MutationObserver(place).observe(box, { subtree: true, attributes: true, attributeFilter: ["class"] });
  new ResizeObserver(place).observe(box);
  IND.set(box, place);
}

/* ---- View Transitions: kind names the CSS scope ("tx", "side", "panels"), dir = "fwd" | "back" (RTL) ---- */
let vtSeq = 0, vtCur = null, vtKind = "";
export function vt(fn, kind, dir = "fwd") {
  if (!document.startViewTransition || !animating() || document.hidden) return void fn();
  if (vtCur) vtCur.skipTransition();
  const n = ++vtSeq, cls = "vt-" + kind;
  root.classList.add("vt-on", cls); root.dataset.vtDir = dir; vtKind = kind;
  const t = vtCur = document.startViewTransition(fn);
  t.finished.finally(() => {
    if (n === vtSeq || kind !== vtKind) root.classList.remove(cls);
    if (n === vtSeq) { root.classList.remove("vt-on"); delete root.dataset.vtDir; vtCur = null; }
  });
  return t;
}

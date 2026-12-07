// Motion helpers for the content panels (transcript, summary, chat, vocabulary). Everything is one-shot
// and on demand: no timers or loops while idle. All of it turns off with reduced motion / the
// "no-motion" class on <html>.
const EASE = "cubic-bezier(.2,.8,.2,1)";
const rm = matchMedia("(prefers-reduced-motion: reduce)");
export const motionOK = () => !rm.matches && !document.documentElement.classList.contains("no-motion");
export const smooth = () => (motionOK() ? "smooth" : "auto");

/** one-shot Web Animation; returns null when motion is off */
export function play(el, frames, opts) {
  if (!el || !motionOK()) return null;
  try { return el.animate(frames, { duration: 200, easing: EASE, ...opts }); } catch (e) { return null; }
}

/** animate an element out, then run fn (fn runs at once without motion). Double calls are ignored. */
export function leave(el, fn, frames) {
  if (!el || el.dataset.leaving) return;
  const a = play(el, frames || [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.92)" }], { duration: 150, easing: "cubic-bezier(.65,0,.35,1)", fill: "forwards" });
  if (!a) return fn();
  el.dataset.leaving = "1"; el.style.pointerEvents = "none";
  a.finished.then(fn, fn);
}

/** a viewport rect -> position inside a scroll container (content coordinates, so it scrolls along) */
function local(scroller, r) {
  const b = scroller.getBoundingClientRect();
  return { x: r.left - b.left + scroller.scrollLeft - scroller.clientLeft, y: r.top - b.top + scroller.scrollTop - scroller.clientTop, w: r.width, h: r.height };
}

/** a soft flash box over a rect (find hits, uncertain-word ring), removed when done */
export function flashRect(scroller, rect, cls, frames, opts) {
  if (!scroller || !rect || !rect.width || !motionOK()) return;
  const p = local(scroller, rect), el = document.createElement("div");
  el.className = "mc-flash " + (cls || "");
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = `transform:translate(${p.x}px,${p.y}px);width:${p.w}px;height:${p.h}px`;
  scroller.append(el);
  const a = el.firstChild || el.appendChild(document.createElement("i"));
  const an = play(a, frames, opts);
  if (!an) return el.remove();
  an.finished.then(() => el.remove(), () => el.remove());
}

/**
 * The playing-word highlight as ONE box that glides from word to word (instead of a class jumping
 * between spans). Same line = slide; new line or a seek = snap + quick fade, so it never sweeps across
 * the page. Positions are in scroller content coordinates, so scrolling costs nothing.
 */
export function glider(scroller) {
  let box = null, cur = null, last = null;
  const ro = new ResizeObserver(() => { if (cur) place(cur, true); });
  ro.observe(scroller);
  function place(el, snap) {
    if (!box || !box.isConnected) {
      box = document.createElement("div"); box.className = "glide"; box.setAttribute("aria-hidden", "true");
      scroller.prepend(box); last = null;
    }
    const r = el.getBoundingClientRect();
    if (!r.width) return hide();
    const p = local(scroller, r), padX = 3, padY = 1;
    const jump = snap || !last || !box.classList.contains("on") || Math.abs(p.y - last.y) > r.height * 0.5 || Math.abs(p.x - last.x) > 260;
    if (jump) box.classList.add("snap");
    box.style.transform = `translate(${p.x - padX}px,${p.y - padY}px)`;
    box.style.width = p.w + padX * 2 + "px"; box.style.height = p.h + padY * 2 + "px";
    if (jump) {
      void box.offsetWidth;   // apply the snap before the transition comes back
      box.classList.remove("snap");
      if (box.classList.contains("on")) play(box, [{ opacity: 0.25 }, { opacity: 1 }], { duration: 160 });
    }
    box.classList.add("on");
    scroller.classList.add("glide-on");
    last = p;
  }
  function hide() {
    cur = null; last = null;
    if (box) box.classList.remove("on");
  }
  return {
    to(el, snap) { if (!el) return hide(); if (el === cur && !snap) return; cur = el; place(el, snap); },
    hide,
    reset() { cur = null; last = null; box = null; scroller.classList.remove("glide-on"); },   // after innerHTML replaced the box
  };
}

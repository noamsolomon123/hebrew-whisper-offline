// Small shared helpers: DOM, formatting, icons, toast, dialogs, context menu.
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export function fmtTime(s, tenths) {
  s = Math.max(0, s || 0);
  const whole = Math.floor(s), h = Math.floor(whole / 3600), m = Math.floor(whole % 3600 / 60), x = whole % 60;
  const t = (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
  return tenths ? t + "." + Math.floor((s - whole) * 10) : t;
}
export function fmtWhen(t) {
  if (!t) return "";
  const d = new Date(t * 1000), now = new Date();
  const hm = d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? "היום " + hm : d.toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "2-digit" }) + " " + hm;
}
export const stem = name => String(name || "").replace(/\.[^.]+$/, "");
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* ---- icons: inline SVG, stroke style, 24x24 ---- */
const P = {
  mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/>',
  rec: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  folder: '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.5-5 6.5-5s5.7 1.5 6.5 5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 15c2 .6 3.2 2.2 3.5 5"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.8M6.1 6.1C3.5 7.9 2 12 2 12s3.5 7 10 7c1.6 0 3-.4 4.2-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="1.5"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>',
  txt: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7M9 8h3"/>',
  word: '<path d="M6 3h9l4 4v14H6z"/><path d="M8.5 11l1.5 6 2-4.5 2 4.5 1.5-6"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z"/>',
  update: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="1.5"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  play: '<path d="M7 4.5v15L19.5 12z" fill="currentColor"/>',
  pause: '<path d="M6.5 4.5h3.5v15H6.5zM14 4.5h3.5v15H14z" fill="currentColor"/>',
  markin: '<path d="M9 4v16M9 4h6M9 20h6"/>', markout: '<path d="M15 4v16M15 4H9M15 20H9"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  zoomin: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2M8 11h6M11 8v6"/>',
  zoomout: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2M8 11h6"/>',
  send: '<path d="M20 12L4 4l3 8-3 8z"/><path d="M7 12h13"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor"/>',
  wave: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 7v10M21 12h0"/>',
};
export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ""}</svg>`;
}
export const ic = name => `<i data-ic="${name}">${icon(name)}</i>`;
export function paintIcons(root = document) {
  for (const el of root.querySelectorAll("i[data-ic]")) if (!el.firstChild) el.innerHTML = icon(el.dataset.ic);
}
export function setIcon(el, name) { const i = el.querySelector("i[data-ic]"); if (i && i.dataset.ic !== name) { i.dataset.ic = name; i.innerHTML = icon(name); } }

/* ---- toast: small stack above the timeline; new ones slide in, older ones glide up, each fades out ---- */
const TOASTS_MAX = 4;
export function toast(t, err) {
  const box = $("#toast"); box.classList.add("stack");
  let e = [...box.children].find(x => x.textContent === t && !x.classList.contains("out"));
  if (e) { e.classList.remove("mo-flash"); void e.offsetWidth; e.classList.add("mo-flash"); }   // same text again: flash, restart timer
  else {
    const before = flipFirst(box);
    e = document.createElement("div"); e.className = "tst"; e.textContent = t;
    box.appendChild(e); flipPlay(box, before);
    const live = [...box.children].filter(x => !x.classList.contains("out"));
    if (live.length > TOASTS_MAX) dropToast(live[0]);
  }
  e.classList.toggle("err", !!err);
  clearTimeout(e._t); e._t = setTimeout(() => dropToast(e), err ? 4200 : 2200);
}
function dropToast(e) {
  if (e.classList.contains("out")) return;
  clearTimeout(e._t); e.classList.add("out");
  const done = () => { if (!e.isConnected) return; const box = e.parentNode, before = flipFirst(box); e.remove(); flipPlay(box, before); };
  e.addEventListener("animationend", ev => { if (ev.target === e && ev.animationName === "mo-toast-out") done(); });
  setTimeout(done, 400);   // safety net (no-motion, hidden window)
}
// FLIP: remember positions, then animate the siblings from their old spot (transform only)
function flipFirst(box) { return new Map([...box.children].map(c => [c, c.getBoundingClientRect().top])); }
function flipPlay(box, before) {
  for (const c of box.children) {
    const y0 = before.get(c); if (y0 == null) continue;
    const dy = y0 - c.getBoundingClientRect().top;
    if (Math.abs(dy) > 0.5 && c.animate) c.animate([{ translate: `0 ${dy}px` }, { translate: "0 0" }], { duration: motionMs(240), easing: "cubic-bezier(.2,.8,.2,1)" });
  }
}
// 0 when animations are off (setting or OS reduced motion)
export function motionMs(ms) {
  return document.documentElement.classList.contains("no-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
}

/* ---- modal dialogs (one at a time) ---- */
const modal = () => $("#modal");
export function isModalOpen() { return modal().classList.contains("on"); }
export function closeModal() {
  const m = modal(); if (!m.classList.contains("on")) return;
  ghostOut(m, "mo-ghost overlay on");
  m.classList.remove("on", "chain"); const c = m._cancel; m._cancel = null; m.innerHTML = ""; c && c();
}
// Closing animates a non-interactive copy, so the real overlay/menu is free (and empty) at once:
// isModalOpen(), focus and keys never wait for the animation.
function ghostOut(src, cls) {
  if (!src.firstElementChild || !motionMs(1)) return;
  const g = document.createElement("div"); g.className = cls; g.setAttribute("aria-hidden", "true"); g.inert = true;
  if (src.id === "menu") { g.style.cssText = src.style.cssText; g.append(...src.childNodes); }
  else g.append(src.firstElementChild);
  document.body.appendChild(g);
  const rm = () => g.remove();
  g.addEventListener("animationend", e => { if (e.target === g) rm(); });
  setTimeout(rm, 450);
}
// opts: {title, body (html), wide, buttons:[{label, cls, fn(dlg) -> false keeps open}], onOpen(dlg), cancel}
export function dialog(opts) {
  const m = modal();
  m.innerHTML = `<div class="dlg${opts.wide ? " wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(opts.title)}">
    <div class="dh"><span>${esc(opts.title)}</span><span class="grow"></span><button class="tb icon" data-x aria-label="סגירה">${ic("x")}</button></div>
    <div class="db">${opts.body || ""}</div>${opts.buttons && opts.buttons.length ? '<div class="df"></div>' : ""}</div>`;
  const dlg = m.firstElementChild, foot = dlg.querySelector(".df");
  for (const b of opts.buttons || []) {
    const el = document.createElement("button");
    el.className = "tb " + (b.cls || "solid"); el.textContent = b.label;
    el.onclick = async () => {
      if (b.fn && (await b.fn(dlg)) === false) return;
      m._cancel = null; closeModal();
    };
    foot.appendChild(el);
  }
  dlg.querySelector("[data-x]").onclick = closeModal;
  m._cancel = opts.cancel || null;
  // dialog opened right after another one closed: keep the backdrop steady, only the panels swap
  const gh = document.querySelector(".mo-ghost:not(.menu)");
  m.classList.toggle("chain", !!gh); if (gh) gh.classList.add("bare");
  m.classList.add("on");
  dlg.addEventListener("keydown", e => {
    if (e.key === "Enter" && e.target.tagName === "INPUT" && foot) { e.preventDefault(); foot.firstChild.click(); }
  });
  setTimeout(() => {
    if (opts.onOpen) opts.onOpen(dlg);
    const f = dlg.querySelector("input:not([readonly]):not([type=checkbox]):not([disabled]), textarea") || (foot && foot.firstChild);
    if (f) { f.focus(); f.select && f.select(); }
  }, 20);
  return dlg;
}
export function ask(title, body, buttons) { return dialog({ title, body: `<div class="muted">${esc(body || "")}</div>`, buttons }); }
export function promptBox(title, value, label) {
  return new Promise(res => {
    dialog({ title, body: (label ? `<label>${esc(label)}</label>` : "") + `<input type="text" id="pbIn" value="${esc(value || "")}">`,
      buttons: [{ label: "שמירה", cls: "primary", fn: d => res(d.querySelector("#pbIn").value.trim()) }, { label: "ביטול", fn: () => res(null) }],
      cancel: () => res(null) });
  });
}

/* ---- context menu ---- */
// items: [{label, icon, fn} | {sep:true} | {head:"..."} | {html, bind(el)}]
export function menu(x, y, items) {
  const m = $("#menu");
  m.innerHTML = "";
  for (const it of items) {
    let el;
    if (it.sep) { el = document.createElement("div"); el.className = "msep"; }
    else if (it.head) { el = document.createElement("div"); el.className = "mh"; el.textContent = it.head; }
    else if (it.html) { el = document.createElement("div"); el.className = "min"; el.innerHTML = it.html; it.bind && setTimeout(() => it.bind(el), 0); }
    else {
      el = document.createElement("button"); el.className = "mi";
      el.innerHTML = (it.icon ? ic(it.icon) : '<i data-ic=""></i>') + `<span>${esc(it.label)}</span>`;
      el.onclick = () => { closeMenu(); it.fn && it.fn(); };
    }
    m.appendChild(el);
  }
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x - r.width, innerWidth - r.width - 4)) + "px";
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + "px";
  // grow out of the click point
  const ox = Math.max(0, Math.min(r.width, x - parseFloat(m.style.left))), oy = Math.max(0, Math.min(r.height, y - parseFloat(m.style.top)));
  m.style.transformOrigin = ox + "px " + oy + "px";
  setTimeout(() => (m.querySelector("input") || m.querySelector(".mi"))?.focus(), 0);
}
export function closeMenu() { const m = $("#menu"); if (!m.hidden) { ghostOut(m, "menu mo-ghost"); m.hidden = true; m.innerHTML = ""; } }
export const menuOpen = () => !$("#menu").hidden;
document.addEventListener("mousedown", e => { if (!e.target.closest("#menu")) closeMenu(); }, true);

export async function copyText(txt) {
  try { await navigator.clipboard.writeText(txt); }
  catch (e) { const t = document.createElement("textarea"); t.value = txt; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); }
  toast("הועתק");
}

// Resizable panels (sizes remembered) + side panel tabs.
import { $, $$ } from "./util.js";
import { emit } from "./store.js";

const root = document.documentElement;
const SIZES = { lib: ["--lib-w", 200, 480, 270], side: ["--side-w", 280, 700, 380], tl: ["--tl-h", 120, 520, 210] };
for (const [k, [v, , , def]] of Object.entries(SIZES)) root.style.setProperty(v, (+localStorage.getItem("hw.size." + k) || def) + "px");

for (const sp of $$(".split")) {
  sp.addEventListener("mousedown", e => {
    e.preventDefault();
    const k = sp.dataset.split, [v, min, max] = SIZES[k];
    const start = parseFloat(getComputedStyle(root).getPropertyValue(v)), x0 = e.clientX, y0 = e.clientY;
    sp.classList.add("drag"); document.body.style.cursor = k === "tl" ? "row-resize" : "col-resize";
    const move = ev => {
      // RTL: the library is on the right (dragging left = wider), the side panel on the left (dragging right = wider)
      const d = k === "tl" ? y0 - ev.clientY : k === "lib" ? x0 - ev.clientX : ev.clientX - x0;
      const val = Math.round(Math.max(min, Math.min(max, start + d)));
      root.style.setProperty(v, val + "px"); localStorage.setItem("hw.size." + k, val);
    };
    const up = () => { sp.classList.remove("drag"); document.body.style.cursor = ""; removeEventListener("mousemove", move); removeEventListener("mouseup", up); emit("layout"); };
    addEventListener("mousemove", move); addEventListener("mouseup", up);
  });
  sp.addEventListener("dblclick", () => {
    const k = sp.dataset.split, [v, , , def] = SIZES[k];
    root.style.setProperty(v, def + "px"); localStorage.removeItem("hw.size." + k);
  });
}

const PANES = { chat: "#sideChat", summary: "#sideSummary", speakers: "#sideSpeakers", vocab: "#sideVocab" };
export function showTab(name) {
  for (const b of $$("#side .tab")) { b.classList.toggle("on", b.dataset.tab === name); b.setAttribute("aria-selected", b.dataset.tab === name); }
  for (const [k, sel] of Object.entries(PANES)) $(sel).hidden = k !== name;
  localStorage.setItem("hw.tab", name);
  emit("tab", name);
}
$("#side .tabs").addEventListener("click", e => { const b = e.target.closest(".tab"); if (b) showTab(b.dataset.tab); });
showTab(PANES[localStorage.getItem("hw.tab")] ? localStorage.getItem("hw.tab") : "chat");

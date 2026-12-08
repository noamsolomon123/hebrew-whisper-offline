// Keyboard-first: Premiere-like transport and edit keys, plus app shortcuts. Shown in the keys dialog.
import { $, dialog, isModalOpen, closeModal, menuOpen, closeMenu } from "./util.js";
import { S } from "./store.js";
import * as player from "./player.js";
import { cutRange, keepOnly, undo, redo, setRange, hasRange } from "./edits.js";
import { openFind, closeFind, findOpen } from "./find.js";
import { save } from "./project.js";
import { renameJob, focusSearch, importFiles } from "./library.js";
import { zoom, fit } from "./timeline.js";
import { fixDialog } from "./textsel.js";
import { T, startEdit, jumpLow } from "./transcript.js";

export const KEYS = [
  ["רווח", "ניגון / עצירה"], ["Ctrl + רווח", "ניגון / עצירה גם בזמן הקלדה"],
  ["J", "5 שניות אחורה"], ["K", "עצירה"], ["L", "ניגון; לחיצה נוספת מאיצה"],
  ["← / →", "5 שניות אחורה / קדימה (Shift: שנייה)"],
  ["I / O", "נקודת כניסה / יציאה"], ["X", "סימון המשפט הנוכחי"], ["Delete", "חיתוך הקטע המסומן"],
  ["Ctrl + Delete", "השאר רק את הנבחר"], ["Ctrl + Z", "ביטול"], ["Ctrl + Shift + Z", "חזרה"],
  ["+ / -  ·  \\", "התקרבות / התרחקות · כל ההקלטה"], ["Enter", "עריכת המשפט הנוכחי"], ["N / Shift + N", "המילה הלא בטוחה הבאה / הקודמת"], ["Ctrl + E", "תקן ולמד (על טקסט מסומן)"],
  ["Ctrl + F", "חיפוש בתמלול"], ["Ctrl + H", "חיפוש והחלפה"], ["Ctrl + Shift + F", "חיפוש בכל הפגישות"],
  ["Ctrl + S", "שמירת הפרויקט"], ["Ctrl + O", "ייבוא קבצים"], ["F2", "שינוי שם ההקלטה"], ["Esc", "ביטול סימון / סגירה"]];
export function showKeys() {
  dialog({ title: "קיצורי מקלדת", body: `<div class="keysgrid">${KEYS.map(([k, v]) => `<span>${k.split(" ").map(x => /^[+/·]$/.test(x) || !x ? x : `<kbd>${x}</kbd>`).join(" ")}</span><span>${v}</span>`).join("")}</div>` });
}
$("#btnKeys").onclick = showKeys;

function currentSeg() {
  const j = S.job; if (!j || !j.segments) return -1;
  const t = player.now();
  let best = -1; for (let i = 0; i < j.segments.length && j.segments[i][0] <= t + 0.05; i++) best = i;
  return best;
}
document.addEventListener("keydown", e => {
  if (isModalOpen()) { if (e.key === "Escape") { e.preventDefault(); closeModal(); } return; }
  if (menuOpen()) { if (e.key === "Escape") { e.preventDefault(); closeMenu(); } return; }
  const ctrl = e.ctrlKey || e.metaKey, el = document.activeElement;
  const typing = el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.isContentEditable) && !el.readOnly;
  const k = e.code;
  if (ctrl && k === "KeyF") { e.preventDefault(); return e.shiftKey ? focusSearch() : openFind(false); }
  if (ctrl && k === "KeyH") { e.preventDefault(); return openFind(true); }
  if (ctrl && k === "KeyS") { e.preventDefault(); return save(); }
  if (ctrl && k === "KeyO") { e.preventDefault(); return importFiles(); }
  if (ctrl && k === "Space") { e.preventDefault(); return player.toggle(); }
  if (e.key === "F2") { e.preventDefault(); return renameJob(); }
  if (typing) return;
  if (ctrl && k === "KeyZ") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
  if (ctrl && k === "KeyY") { e.preventDefault(); return redo(); }
  if (ctrl && k === "KeyE") { e.preventDefault(); return fixDialog(); }
  if (ctrl && (k === "Delete" || k === "Backspace")) { e.preventDefault(); return keepOnly(); }
  if (ctrl || e.altKey) return;
  if (e.key === "Escape") {
    if (findOpen()) return closeFind();
    if (hasRange() || S.inPt != null || S.outPt != null) { setRange(null); getSelection().removeAllRanges(); }
    return;
  }
  // Premiere habit: Space always plays, even right after clicking a button (dialogs return above; Enter still presses)
  if (k === "Space" && el && el.tagName === "BUTTON") { e.preventDefault(); el.blur(); return player.toggle(); }
  const onList = el && el.closest && el.closest("#lib");
  switch (k) {
    case "Space": e.preventDefault(); return player.toggle();
    case "KeyK": return player.pause();
    case "KeyJ": return player.nudge(-5);
    case "KeyL": return player.faster();
    case "ArrowLeft": if (onList) return; e.preventDefault(); return player.nudge(e.shiftKey ? -1 : -5);
    case "ArrowRight": if (onList) return; e.preventDefault(); return player.nudge(e.shiftKey ? 1 : 5);
    case "KeyI": { const t = player.now(); return setRange(t, S.outPt != null && S.outPt > t ? S.outPt : t); }
    case "KeyO": { const t = player.now(); return setRange(S.inPt != null && S.inPt < t ? S.inPt : 0, t); }
    case "KeyX": { const i = currentSeg(); if (i >= 0) setRange(S.job.segments[i][0], S.job.segments[i][1]); return; }
    case "Delete": case "Backspace": e.preventDefault(); return cutRange();
    case "Equal": case "NumpadAdd": return zoom(0.6);
    case "Minus": case "NumpadSubtract": return zoom(1 / 0.6);
    case "Backslash": return fit();
    case "KeyN": return jumpLow(e.shiftKey ? -1 : 1);
    case "Enter": case "NumpadEnter": {
      if (onList) return;
      // just jumped to an uncertain word: edit its sentence (playback starts a second before it)
      const lw = T.lowCur >= 0 && T.words[T.lowCur], i = lw && Math.abs(player.now() - lw[0]) < 8 ? lw[2] : currentSeg();
      if (i >= 0 && S.job.state === "done") { e.preventDefault(); T.userScroll = 0; startEdit(i); }
      return;
    }
  }
});

// Filler words ("אה", "אממ"...): find them in the transcript, listen to an example, remove them from the
// text (and the word times) on the server, and optionally cut them from the audio as one undoable cut.
import { $, esc, ic, toast, dialog } from "./util.js";
import { api, isNA } from "./api.js";
import { S, emit, loadJob } from "./store.js";
import { T } from "./transcript.js";
import { addCuts } from "./edits.js";

const bare = t => String(t).replace(/[^\p{L}\p{N}_]/gu, "");
// pure sounds: א+ה+ (אה, אהה), א+מ+ (אמ, אממ), אהמ, המ, ממ - but never the word "אם" (if)
const SOUND = /^(א+ה+|א+מ+|א+ה+מ+|ה+מ+|מ{2,})$/;
const MAYBE = ["כאילו", "יעני"];   // real words that are often filler: listed, not ticked
const isFiller = w => (SOUND.test(w) && w !== "אם") || MAYBE.includes(w);

function scan(j) {
  const found = new Map();   // word -> {n, t}
  (j.segments || []).forEach((s, i) => {
    for (const tok of String(s[2]).split(/\s+/)) {
      const w = bare(tok); if (!w || !isFiller(w)) continue;
      const f = found.get(w) || { n: 0, t: s[0] };
      f.n++; found.set(w, f);
    }
  });
  // a real time for the example, when the word has one
  T.wEls.forEach((el, k) => { const f = found.get(bare(el.textContent)); if (f && !f.exact && T.words[k][3]) { f.t = T.words[k][0]; f.exact = true; } });
  return [...found].sort((a, b) => b[1].n - a[1].n);
}

export function openFillers() {
  const j = S.job; if (!j || j.state !== "done") return;
  const list = scan(j);
  if (!list.length) return toast("לא נמצאו מילות מילוי בתמלול");
  const rows = list.map(([w, f], i) => `<label class="frow" style="--i:${Math.min(i, 12)}"><input type="checkbox" data-w="${esc(w)}"${MAYBE.includes(w) ? "" : " checked"}>
    <b>${esc(w)}</b><span class="meta">${f.n === 1 ? "פעם אחת" : f.n + " פעמים"}</span><span class="grow"></span>
    <button class="tb icon" data-play="${f.t}" title="השמעת דוגמה" aria-label="השמעת דוגמה">${ic("play")}</button></label>`).join("");
  dialog({ title: "מילות מילוי", body: `<div class="muted">מסמנים מה להסיר. "כאילו" ו"יעני" הן גם מילים רגילות, ולכן לא מסומנות.</div>
    <div class="flist">${rows}</div>
    <label class="check"><input type="checkbox" id="fCutAudio"> לחתוך אותן גם מהשמע (אפשר לבטל ב-Ctrl+Z)</label>`,
    buttons: [{ label: "הסרה", cls: "primary", fn: dlg => apply(dlg) }, { label: "ביטול" }],
    onOpen: dlg => dlg.querySelector(".flist").addEventListener("click", e => {
      const b = e.target.closest("[data-play]"); if (!b) return;
      e.preventDefault(); emit("seek", Math.max(0, +b.dataset.play - 0.5), true);
    }) });
}

async function apply(dlg) {
  const j = S.job, drop = new Set([...dlg.querySelectorAll("[data-w]:checked")].map(x => x.dataset.w));
  if (!drop.size) { toast("לא סומנה אף מילה"); return false; }
  const ranges = [];
  if (dlg.querySelector("#fCutAudio").checked)   // only words with real times: a guessed time could cut speech
    T.wEls.forEach((el, k) => { if (T.words[k][3] && drop.has(bare(el.textContent))) ranges.push([Math.max(0, T.words[k][0] - 0.02), T.words[k][1] + 0.02]); });
  try {
    const d = await api.post("/api/fillers", { job: j.id, words: [...drop] });
    if (ranges.length) await addCuts(ranges, null);
    toast(`הוסרו ${d.removed} מילות מילוי` + (ranges.length ? `, ${ranges.length} נחתכו מהשמע` : ""));
  } catch (e) {
    toast(isNA(e) ? "הסרת מילות מילוי עוד לא זמינה בגרסה הזאת של המנוע" : "לא הוסרו: " + e.message, true);
    return false;
  }
  T.key = ""; loadJob(true);
}
$("#btnFillers").onclick = openFillers;

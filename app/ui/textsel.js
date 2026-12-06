// Selecting text in the transcript: the selection becomes the timeline range (cut it with Delete),
// and a small bar offers "תקן ולמד" (fix + learn), cut, and "save as a voice sample".
import { $, esc, toast, dialog, promptBox } from "./util.js";
import { api, isNA } from "./api.js";
import { S, on, emit } from "./store.js";
import { T, segText, fixSegment } from "./transcript.js";
import { setRange, cutRange } from "./edits.js";

const body = $("#txBody"), pop = $("#selPop");
let cur = null;   // {seg, off, text, a, z}

function wordIndex(node) {
  const w = node && (node.nodeType === 1 ? node : node.parentElement)?.closest(".w");
  return w ? T.wEls.indexOf(w) : -1;
}
function readSelection() {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed || T.editing >= 0) return null;
  const r = sel.getRangeAt(0);
  if (!body.contains(r.commonAncestorContainer)) return null;
  const text = sel.toString().replace(/\s+/g, " ").trim();
  if (!text) return null;
  let w0 = wordIndex(r.startContainer), w1 = wordIndex(r.endContainer);
  if (w0 < 0 || w1 < 0) {
    const ws = T.wEls.filter(w => r.intersectsNode(w));
    if (!ws.length) return null;
    w0 = T.wEls.indexOf(ws[0]); w1 = T.wEls.indexOf(ws[ws.length - 1]);
  }
  const s0 = T.words[w0][2], s1 = T.words[w1][2];
  const a = S.job.segments[s0][0] > T.words[w0][0] ? S.job.segments[s0][0] : T.words[w0][0];
  const z = T.words[w1][1];
  let off = -1;
  if (s0 === s1) {
    const segEl = T.segEls[s0], pre = document.createRange();
    pre.setStart(segEl, 0); pre.setEnd(r.startContainer, r.startOffset);
    off = pre.toString().replace(/\s+/g, " ").length;
    const st = segText(s0);
    if (st.slice(off, off + text.length) !== text) off = st.indexOf(text);
  }
  return { seg: s0 === s1 ? s0 : -1, off, text, a, z, rect: r.getBoundingClientRect() };
}
function place() {
  cur = readSelection();
  if (!cur || !S.job || S.job.state !== "done") { pop.hidden = true; return; }
  setRange(cur.a, cur.z);
  $("#selFix").hidden = cur.seg < 0 || cur.off < 0;
  pop.hidden = false;
  const host = $("#tx").getBoundingClientRect(), pr = pop.getBoundingClientRect();
  const x = Math.min(host.right - pr.width - 8, Math.max(host.left + 8, cur.rect.left + cur.rect.width / 2 - pr.width / 2));
  const y = cur.rect.top - host.top - pr.height - 6 < 40 ? cur.rect.bottom - host.top + 6 : cur.rect.top - host.top - pr.height - 6;
  pop.style.left = (x - host.left) + "px"; pop.style.top = y + "px";
}
body.addEventListener("mouseup", () => setTimeout(place, 0));
body.addEventListener("keyup", e => { if (e.shiftKey) place(); });
document.addEventListener("selectionchange", () => { if (!pop.hidden && getSelection().isCollapsed) pop.hidden = true; });
body.addEventListener("scroll", () => { pop.hidden = true; }, { passive: true });
on("job", () => { pop.hidden = true; });

export function fixDialog(c = cur) {
  if (!c || c.seg < 0) return toast("מסמנים מילה או כמה מילים בתוך משפט אחד");
  const seg = c.seg, off = c.off, len = c.text.length, orig = segText(seg);
  pop.hidden = true;
  dialog({ title: "תיקון ולמידה", body: `
    <div class="muted">במשפט: <span style="color:var(--text)">${esc(orig.slice(0, off))}<b style="background:rgba(217,162,59,.3)">${esc(c.text)}</b>${esc(orig.slice(off + len))}</span></div>
    <label for="fixIn">הנוסח הנכון</label><input type="text" id="fixIn" value="${esc(c.text)}">
    <label class="check"><input type="checkbox" id="fixLearn" checked> ללמוד: לתקן את זה אוטומטית גם בתמלולים הבאים</label>`,
    buttons: [{ label: "תיקון", cls: "primary", fn: d => {
      const v = d.querySelector("#fixIn").value.replace(/\s+/g, " ").trim();
      if (!v || v === c.text) return;
      fixSegment(seg, (orig.slice(0, off) + v + orig.slice(off + len)).replace(/\s+/g, " ").trim(), d.querySelector("#fixLearn").checked);
    } }, { label: "ביטול" }] });
}
$("#selFix").onclick = () => fixDialog();
$("#selCut").onclick = () => { pop.hidden = true; getSelection().removeAllRanges(); cutRange(); };
$("#selVoice").onclick = () => enrollRange(cur && cur.a, cur && cur.z);

export async function enrollRange(a, z) {
  pop.hidden = true;
  if (a == null || z == null || z - a < 1) return toast("מסמנים קטע של לפחות כמה שניות שבו מדבר רק אדם אחד");
  const name = await promptBox("דוגמת קול", "", "של מי הקול בקטע המסומן? (" + Math.round(z - a) + " שניות)");
  if (!name) return;
  try {
    await api.post("/api/voices/enroll", { name, job: S.job.id, start: a, end: z });
    toast(`הקול של "${name}" נשמר בספריית הקולות`);
    emit("voices-changed");
  } catch (e) { toast(isNA(e) ? "ספריית הקולות עוד לא זמינה בגרסה הזאת של המנוע" : "השמירה נכשלה: " + e.message, true); }
}

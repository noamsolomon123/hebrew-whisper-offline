// Settings > "מנוע AI": the built-in engine (gemma4 via AutoPoint/Ollama) or a server at work
// that speaks the OpenAI API (address + optional key + model picked from its list).
import { esc, toast, dialog, ic } from "./util.js";
import { api } from "./api.js";

export async function openAiEngine() {
  let c;
  try { c = await api.get("/api/ai/settings"); }
  catch (e) { return toast("הגדרות ה-AI לא זמינות בגרסה הזאת של המנוע", true); }
  const keyPh = c.has_key ? "שמור (להשאיר ריק כדי לא לשנות)" : "אם השרת דורש";
  dialog({ title: "מנוע AI", wide: true, body: `
    <div class="aopts">
      <label class="aopt"><input type="radio" name="aik" value="local"${c.kind === "remote" ? "" : " checked"}>
        <span><b>מובנה במחשב</b><small>המודל של AutoPoint (gemma4). שום דבר לא יוצא מהמחשב.</small></span></label>
      <label class="aopt"><input type="radio" name="aik" value="remote"${c.kind === "remote" ? " checked" : ""}>
        <span><b>שרת AI בעבודה</b><small>כל שרת שתומך ב-OpenAI API, למשל vLLM, LM Studio או Ollama.</small></span></label>
    </div>
    <div id="aiRemote" class="aform">
      <div class="fld"><label for="aiUrl">כתובת השרת</label><input type="text" id="aiUrl" dir="ltr" placeholder="http://server:8000/v1" value="${esc(c.url)}"></div>
      <div class="fld"><label for="aiKey">מפתח API</label><input type="password" id="aiKey" dir="ltr" placeholder="${esc(keyPh)}" autocomplete="off"></div>
      <div class="fld"><label for="aiModel">מודל</label><div class="row"><select id="aiModel" dir="auto">${c.model ? `<option dir="ltr">${esc(c.model)}</option>` : `<option value="">קודם טוענים את רשימת המודלים</option>`}</select>
        <button class="tb solid" id="aiList">${ic("update")}<span>טעינת מודלים</span></button>
        <button class="tb solid" id="aiTest">${ic("spark")}<span>בדיקה</span></button></div>
        <div id="aiMsg" class="amsg"></div></div>
      <div class="hint">הטקסט של התמלול נשלח לשרת הזה לסיכום ולצ'אט. המפתח נשמר רק במחשב הזה.</div>
    </div>`,
    buttons: [{ label: "שמירה", cls: "primary", fn: save }, { label: "ביטול" }],
    onOpen: d => {
      const show = () => { d.querySelector("#aiRemote").hidden = d.querySelector("input[name=aik]:checked").value !== "remote"; };
      d.querySelectorAll("input[name=aik]").forEach(r => r.onchange = show); show();
      d.querySelector("#aiList").onclick = () => list(d);
      d.querySelector("#aiTest").onclick = () => test(d);
    } });
}
const form = d => {
  const key = d.querySelector("#aiKey").value.trim();
  return { kind: d.querySelector("input[name=aik]:checked").value, url: d.querySelector("#aiUrl").value.trim(),
    model: d.querySelector("#aiModel").value, ...(key ? { key } : {}) };   // no key typed = keep the saved one
};
const msg = (d, t, err) => { const m = d.querySelector("#aiMsg"); m.textContent = t; m.className = "amsg" + (err === true ? " err" : err === false ? " ok" : ""); };
async function list(d) {
  const f = form(d); msg(d, "מתחבר…");
  try {
    const r = await api.post("/api/ai/models", f);
    d.querySelector("#aiUrl").value = r.url;
    const sel = d.querySelector("#aiModel"), cur = sel.value;
    sel.innerHTML = r.models.map(m => `<option${m === cur ? " selected" : ""}>${esc(m)}</option>`).join("");
    msg(d, r.models.length ? `נמצאו ${r.models.length} מודלים` : "השרת ענה, אבל בלי מודלים", !r.models.length ? true : false);
  } catch (e) { msg(d, e.message, true); }
}
async function test(d) {
  const f = form(d); if (!f.model) return msg(d, "קודם לטעון את רשימת המודלים ולבחור מודל", true);
  msg(d, "שולח שאלה קצרה…");
  try { const r = await api.post("/api/ai/test", f); msg(d, `עובד (${r.seconds} שנ'): ${r.text}`, false); }
  catch (e) { msg(d, e.message, true); }
}
async function save(d) {
  try {
    const r = await api.post("/api/ai/settings", form(d));
    toast(r.kind === "remote" ? `ה-AI יעבוד דרך ${r.model}` : "ה-AI יעבוד עם gemma4 במחשב הזה");
  } catch (e) { msg(d, e.message, true); return false; }
}

// 真机训练态自检：点开始 → 看 fps / 常亮 / 起势校验 / 音频
import WebSocket from "ws";

const list = await fetch("http://127.0.0.1:9333/json/list").then((r) => r.json());
const page = list.find((p) => p.type === "page") || list[0];
const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
ws.on("message", (b) => { const m = JSON.parse(b.toString()); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
const ev = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r?.exceptionDetails) return "ERR " + (r.exceptionDetails.text || "");
  return r?.result?.value;
};
await new Promise((r) => ws.on("open", r));
await send("Runtime.enable");

await ev("document.getElementById('start').click(); 1");
await new Promise((r) => setTimeout(r, 6000));

const out = {
  mode: await ev("window.__mode"),
  keepAwake: await ev("window.AndroidKeepAwake ? window.AndroidKeepAwake.isKeepAwake() : 'no-bridge'"),
  fps: await ev("document.getElementById('fps').textContent"),
  delegate: await ev("String(window.__delegate)"),
  bench: await ev("JSON.stringify(window.__delegateBench || [])"),
  setupEnabled: await ev("window.__engine?.setupEnabled"),
  setupDone: await ev("window.__engine?.setupDone"),
  status: await ev("document.getElementById('status-tag').textContent"),
  audioPlayed: await ev("window.__voice ? window.__voice.stats().played : -1"),
  videoSize: await ev("[document.getElementById('cam').videoWidth, document.getElementById('cam').videoHeight].join('x')"),
};
console.log(JSON.stringify(out, null, 1));
ws.close();

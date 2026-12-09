// 检查 APK 内 WebView 的启动状态（通过 adb forward 到 webview devtools）
import WebSocket from "ws";

const list = await fetch("http://127.0.0.1:9333/json/list").then((r) => r.json());
const page = list.find((p) => p.type === "page") || list[0];
if (!page) { console.log("no page"); process.exit(1); }

const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res) => {
  const mid = ++id;
  pending.set(mid, res);
  ws.send(JSON.stringify({ id: mid, method, params }));
});
ws.on("message", (buf) => {
  const msg = JSON.parse(buf.toString());
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
});

const evaluate = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r?.exceptionDetails) return "ERR " + (r.exceptionDetails.text || "");
  return r?.result?.value;
};

await new Promise((res) => ws.on("open", res));
await send("Runtime.enable");

const out = {
  url: await evaluate("location.href"),
  ready: await evaluate("window.__ready === true"),
  bootError: await evaluate("String(window.__bootError || 'none')"),
  mode: await evaluate("window.__mode"),
  rulesSource: await evaluate("window.__rulesSource"),
  rulesVersion: await evaluate("window.__rulesVersion"),
  exercises: await evaluate("window.__rules ? Object.keys(window.__rules.exercises).length : -1"),
  pools: await evaluate("window.__rules ? Object.keys(window.__rules.audio.pools).length : -1"),
  audioUrls: await evaluate("(() => { const a = window.__rules?.audio; if(!a) return -1; const s = new Set(); Object.values(a.urls||{}).forEach(u=>s.add(u)); Object.values(a.pools||{}).forEach(v=>(v||[]).forEach(u=>s.add(u))); return s.size; })()"),
  keepAwakeBridge: await evaluate("typeof window.AndroidKeepAwake"),
  camera: await evaluate("(async () => { try { const s = await navigator.mediaDevices.getUserMedia({video:true}); const ok = s.getVideoTracks().length > 0; s.getTracks().forEach(t=>t.stop()); return ok; } catch(e) { return 'ERR ' + e.name + ' ' + e.message; } })()"),
  audioFetchOk: await evaluate("fetch('/audio/a2e9bd50c3.mp3').then(r => r.status).catch(e => 'ERR ' + e.message)"),
  rulesFetchOk: await evaluate("fetch('/rules.json').then(r => r.status).catch(e => 'ERR ' + e.message)"),
};

console.log(JSON.stringify(out, null, 1));
ws.close();

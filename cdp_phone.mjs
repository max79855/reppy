// 通过 adb forward 的 CDP 驱动手机 Chrome 里的测试页
// 用法: node cdp_phone.mjs <expr|command> ...
import WebSocket from "ws";

const HTTP = "http://127.0.0.1:9222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageTarget() {
  const list = await fetch(`${HTTP}/json`).then((r) => r.json());
  const t = list.find((x) => x.type === "page" && x.url.includes("localhost:5174"));
  if (!t) throw new Error("找不到测试页 target");
  return t;
}

export async function connect() {
  const t = await pageTarget();
  const ws = new WebSocket(t.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  let id = 0;
  const pending = new Map();
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  const send = (method, params = {}) => new Promise((res) => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evaluate = async (expr) => {
    const r = await send("Runtime.evaluate", {
      expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.text };
    return r.result?.result?.value;
  };
  return { ws, send, evaluate, close: () => ws.close() };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}`) {
  const { evaluate, close } = await connect();
  const exprs = process.argv.slice(2);
  for (const e of exprs) {
    console.log(e, "=>", JSON.stringify(await evaluate(e)));
    await sleep(300);
  }
  close();
}

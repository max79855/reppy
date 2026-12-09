import { connect } from "./cdp_phone.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { evaluate, close } = await connect();
for (const e of process.argv.slice(2)) {
  let v;
  try { v = await evaluate(e); } catch (err) { v = "ERR " + err.message; }
  console.log(e, "=>", typeof v === "string" ? v : JSON.stringify(v));
  await sleep(250);
}
close();
process.exit(0);

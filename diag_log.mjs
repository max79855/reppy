// 诊断：找出日志里所有「像一次深蹲」的摆动，并说明每条为什么没被计数
import { Engine } from "./src/engine.js";
import fs from "node:fs";

const rules = JSON.parse(fs.readFileSync("public/rules.json", "utf-8"));
const log = JSON.parse(fs.readFileSync(process.argv[2] || "last_live_log.json", "utf-8"));
const ex = rules.exercises[log.exercise];
const toM = (f) => ({
  knee_L: f.kl ?? NaN, knee_R: f.kr ?? NaN, knee_mean: f.knee ?? NaN,
  hip_angle: f.hip ?? NaN, elbow_mean: f.elbow ?? NaN, arm_elev_mean: f.arm ?? NaN,
  torso_lean: f.lean ?? NaN, neck_back: f.neck ?? NaN, valgus_max: f.valgus ?? NaN,
  wrist_above_shoulder: f.was ?? NaN, wrist_above_elbow: f.wae ?? NaN,
  shoulder_tilt: f.tilt ?? NaN, torso_px: f.torso ?? NaN, knee_y: f.ky ?? NaN, ankle_y: f.ay ?? NaN,
});

const e = new Engine(ex, rules.global);
let prev = null, lastCount = 0, lastRej = 0;
const logRows = [];
for (const f of log.frames) {
  e.step(toM(f), f.t);
  const d = e.driverValue(toM(f));
  if (Number.isFinite(d)) {
    if (prev != null && Math.abs(d - prev) > 1) {
      logRows.push({
        t: f.t, d, pause: e.pausedReason, state: e.state, reps: e.repCount,
        knee: f.knee, kl: f.kl, kr: f.kr, torso: f.torso, ky: f.ky, ay: f.ay,
      });
    }
    prev = d;
  }
  if (e.repCount !== lastCount) { console.log(`  +1 @ ${f.t.toFixed(2)}s  reps=${e.repCount}`); lastCount = e.repCount; }
}

// 用时序找 knee 的显著摆动（幅度 > 40°）
const kn = [], ts = [];
for (const f of log.frames) { if (Number.isFinite(f.knee)) { kn.push(f.knee); ts.push(f.t); } }
const swings = [];
let mn = Infinity, mx = -Infinity, mnT = 0, mxT = 0, dir = 0;
for (let i = 0; i < kn.length; i++) {
  const v = kn[i];
  if (!Number.isFinite(v)) continue;
  if (i === 0) { mn = mx = v; mnT = mxT = ts[i]; continue; }
  const dv = v - kn[i - 1];
  if (dv > 0.8) {
    if (dir === -1) { if (mx - mn >= 40) swings.push({ dir: "up", from: mn, to: mx, t0: mnT, t1: mxT }); mn = v; mnT = ts[i]; }
    dir = 1; if (v > mx) { mx = v; mxT = ts[i]; }
  } else if (dv < -0.8) {
    if (dir === 1) { if (mx - mn >= 40) swings.push({ dir: "down", from: mn, to: mx, t0: mnT, t1: mxT }); mx = v; mxT = ts[i]; }
    dir = -1; if (v < mn) { mn = v; mnT = ts[i]; }
  }
}
console.log(`\n疑似深蹲摆动次数: ${swings.filter((s) => s.dir === "down").length}`);
for (const s of swings.slice(0, 30)) {
  const at = logRows.filter((r) => r.t >= s.t0 - 0.3 && r.t <= s.t1 + 0.3);
  const pause = at.find((r) => r.pause)?.pause || "-";
  const sync = at.map((r) => (Number.isFinite(r.kl) && Number.isFinite(r.kr) ? Math.abs(r.kl - r.kr) : NaN)).filter(Number.isFinite);
  const maxSync = sync.length ? Math.max(...sync).toFixed(0) : "n/a";
  const torso = at.map((r) => r.torso).filter(Number.isFinite);
  console.log(`  ${s.dir === "down" ? "下蹲" : "站起"} t=${s.t0.toFixed(1)}→${s.t1.toFixed(1)} 幅度=${(s.to - s.from).toFixed(0)}° 最低=${s.from.toFixed(0)} pause=${pause} |kl-kr|max=${maxSync} torso=${torso.length ? torso[0].toFixed(0) : "n/a"}`);
}
console.log(`\n最终: reps=${e.repCount} rejected=${e.rejected} paused=${e.pausedFrames}`);

// 用回放产生的真实逐次明细，跑一次完整的 /api/coach（DeepSeek 逐次诊断 + TTS）
import { Engine } from "./src/engine.js";
import fs from "node:fs";

const rules = JSON.parse(fs.readFileSync("public/rules.json", "utf-8"));
const log = JSON.parse(fs.readFileSync("last_live_log.json", "utf-8"));
const ex = rules.exercises[log.exercise];
const toM = (f) => ({
  knee_L: f.kl ?? NaN, knee_R: f.kr ?? NaN, knee_mean: f.knee ?? NaN, hip_angle: f.hip ?? NaN,
  elbow_mean: f.elbow ?? NaN, arm_elev_mean: f.arm ?? NaN, torso_lean: f.lean ?? NaN,
  neck_back: f.neck ?? NaN, valgus_max: f.valgus ?? NaN, wrist_above_shoulder: f.was ?? NaN,
  wrist_above_elbow: f.wae ?? NaN, shoulder_tilt: f.tilt ?? NaN,
  torso_px: f.torso ?? NaN, knee_y: f.ky ?? NaN, ankle_y: f.ay ?? NaN,
  arms_usable: 2, legs_usable: 2,
});
const e = new Engine(ex, rules.global);
for (const f of log.frames) e.step(toM(f), f.t);
const summary = e.summary();

console.log("逐次明细（前 6 次）：");
for (const r of summary.reps_stats.slice(0, 6)) {
  console.log(`  #${r.index} 总${r.total_s}s 下放${r.ecc_s}s 幅度${r.amplitude}° 前倾${r.torso_max}° ` +
    `内扣${r.valgus_peak}cm 提醒[${r.cues.join("/") || "无"}]`);
}

const resp = await fetch("http://127.0.0.1:5174/api/coach", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ exercise: summary.exercise, summary }),
});
const data = await resp.json();
console.log("\n=== DeepSeek 逐次诊断 ===");
console.log("完整文字：", data.text);
console.log("语音浓缩：", data.tts);
console.log("字数：", data.chars, "/ 语音", data.tts_chars, "字 | 音频:", data.audio);
console.log("tokens:", data.usage?.prompt_tokens, "in /", data.usage?.completion_tokens, "out");

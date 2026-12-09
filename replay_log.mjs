// 用 last_live_log.json 本地回放，复现手机端计数
// 用法: node replay_log.mjs [log文件路径]
import { Engine } from "./src/engine.js";
import { VoicePlayer } from "./src/audio.js";
import fs from "node:fs";

const file = process.argv[2] || "last_live_log.json";
const rules = JSON.parse(fs.readFileSync("public/rules.json", "utf-8"));
const log = JSON.parse(fs.readFileSync(file, "utf-8"));
const ex = rules.exercises[log.exercise];
if (!ex) throw new Error("rules.json 里没有动作 " + log.exercise);

const toM = (f) => ({
  knee_L: f.kl ?? NaN, knee_R: f.kr ?? NaN, knee_mean: f.knee ?? NaN,
  hip_angle: f.hip ?? NaN, elbow_mean: f.elbow ?? NaN, elbow_min: f.elbow ?? NaN,
  arm_elev_mean: f.arm ?? NaN, arm_elev_max: f.arm ?? NaN,
  torso_lean: f.lean ?? NaN, neck_back: f.neck ?? NaN, valgus_max: f.valgus ?? NaN,
  wrist_above_shoulder: f.was ?? NaN, wrist_above_elbow: f.wae ?? NaN,
  shoulder_tilt: f.tilt ?? NaN,
  torso_px: f.torso ?? NaN, knee_y: f.ky ?? NaN, ankle_y: f.ay ?? NaN,
});

const e = new Engine(ex, rules.global);
const marks = [];
const cues = [];
let last = 0;
for (const f of log.frames) {
  const r = e.step(toM(f), f.t);
  if (r && r.cue) {
    cues.push({
      t: r.cue.t, id: r.cue.ruleId, text: r.cue.text,
      value: Number.isFinite(r.cue.value) ? +r.cue.value.toFixed(1) : null,
      audio: r.cue.pool ? (rules.audio?.pools?.[r.cue.pool] || [])[0]
        : r.cue.audioKey ? rules.audio?.urls?.[r.cue.audioKey]
        : (r.cue.ruleId === "RE" ? rules.audio?.urls?.tempo1
          : ex.cues?.[r.cue.ruleId]?.audio || null),
    });
  }
  if (e.repCount !== last) { marks.push({ t: f.t, n: e.repCount }); last = e.repCount; }
}

const phoneReps = log.reps ?? log.frames[log.frames.length - 1]?.reps ?? null;
console.log(`动作      : ${log.exercise_cn || log.exercise} (${log.exercise})  driver=${ex.driver} settle=${ex.settle}`);
console.log(`日志      : ${file}  ${log.frames.length} 帧  ${log.frames[0]?.t}s → ${log.frames[log.frames.length - 1]?.t}s`);
console.log(`字段      : torso=${log.frames.some((f) => f.torso != null) ? "有" : "缺"} kl/kr=${log.frames.some((f) => f.kl != null) ? "有" : "缺"} ky/ay=${log.frames.some((f) => f.ky != null) ? "有" : "缺"}`);
console.log(`手机计数  : ${phoneReps}`);
console.log(`回放计数  : ${e.repCount}   被拒: ${e.rejected}   暂停帧: ${e.pausedFrames}`);
console.log(`计数时刻  : ${marks.map((m) => `${m.n}@${m.t}s`).join("  ") || "无"}`);
// 用真的 VoicePlayer 逻辑跑一遍，验证不会叠音
// 用虚拟时间模拟播放：音频时长 2.2s，事件时间来自日志，不用真实定时器
class FakeAudio {
  constructor(src) { this.src = src; this.paused = true; this.ended = false; this.currentTime = 0; this.volume = 1; }
  play() { this.paused = false; this.ended = false; this.startT = clock.now; return Promise.resolve(); }
  pause() { this.paused = true; this.ended = true; if (this.onpause) this.onpause(); }
  setAttribute() {}
}
const clock = { now: 0, dur: 2.2 };
const vp = new VoicePlayer({ AudioCtor: FakeAudio });

console.log(`\n实时语音事件（动作过程中的快通道）: ${cues.length} 条`);
let played = 0, skipped = 0, lastT = 0;
for (const c of cues) {
  clock.now = c.t;
  lastT = c.t;
  // 上一句播完（虚拟时间超过 2.2s）就释放通道
  if (vp.busy && vp.current.startT != null && clock.now - vp.current.startT >= clock.dur) {
    vp.current.pause();
  }
  const ok = vp.play(c.audio || "/missing.mp3", { volume: 1 });
  ok ? played++ : skipped++;
  console.log(`  [${c.t.toFixed(2)}s] ${c.id} ${c.text}  值=${c.value}  音频=${c.audio || "缺"}  ${ok ? "▶ 播出" : "× 丢弃(忙)"}`);
}
vp.stop();
console.log(`\n语音：实际播出 ${played} 条，因互斥丢弃 ${skipped} 条（不会叠音）`);

const ok = phoneReps == null || phoneReps === e.repCount;
console.log(ok ? "✔ 回放与手机一致" : "✘ 回放与手机不一致");

// 动作要领语音：绑定完整性 + 单通道防重叠
// 覆盖：每个动作都有 cue_audio/cue_text、文件存在且体积达标、防串音逻辑
import fs from "node:fs";
import path from "node:path";
import { VoicePlayer } from "./src/audio.js";

const APP = process.cwd();
const rules = JSON.parse(fs.readFileSync(path.join(APP, "public", "rules.json"), "utf8"));
const AUD = path.join(APP, "public", "audio");

let pass = 0, fail = 0;
const ok = (cond, msg) => {
  if (cond) { pass++; } else { fail++; console.log("  ✗", msg); }
};

const IDS = ["dumbbell_squat", "deadlift_pull", "curtsy_lunge", "reverse_lunge_raise",
             "bent_over_row", "floor_press", "lateral_raise", "curl_press",
             "high_knee_press", "russian_twist"];

// ---- 1) 每个动作都有要领音频与文案 ----
for (const id of IDS) {
  const ex = rules.exercises[id];
  ok(!!ex, `${id} 存在于 rules.json`);
  ok(!!ex.cue_audio, `${id} 有 cue_audio`);
  ok(!!ex.cue_text, `${id} 有 cue_text`);
  const url = ex.cue_audio || "";
  ok(url.startsWith("/audio/") && url.endsWith(".mp3"), `${id} cue_audio 路径规范 ${url}`);
  const file = path.join(APP, "public", url.replace(/^\//, ""));
  ok(fs.existsSync(file), `${id} 音频文件存在 ${url}`);
  if (fs.existsSync(file)) {
    const size = fs.statSync(file).size;
    ok(size > 5000, `${id} 音频非空 (${size}B)`);
    // 视频是循环播放的，要领语音不受时长限制；只约束单条不失控
    ok(size <= 200 * 1024, `${id} 音频 <200KB (${(size / 1024).toFixed(1)}KB)`);
  }
  const n = (ex.cue_text || "").length;
  ok(n >= 30 && n <= 90, `${id} 文案长度合理 (${n}字)`);
}

// ---- 2) 文件名与动作 ID 一一对应（无错配）----
for (const id of IDS) {
  const url = rules.exercises[id].cue_audio;
  ok(url === `/audio/cue_${id}.mp3`, `${id} 文件名与 ID 对应`);
}

// ---- 3) 单通道：忙时普通播放被丢弃，force 可打断 ----
class FakeAudio {
  constructor(src) {
    this.src = src; this.paused = true; this.ended = false; this.volume = 1;
    this.currentTime = 0; this._h = {};
  }
  setAttribute() {}
  addEventListener(k, f) { this._h[k] = f; }
  play() { this.paused = false; this.ended = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  finish() { this.paused = true; this.ended = true; this.onended?.(); }
}

{
  const v = new VoicePlayer({ AudioCtor: FakeAudio, maxMs: 60000 });
  // A 播报中
  ok(v.play("/audio/cue_dumbbell_squat.mp3") === true, "首条要领开始播放");
  ok(v.busy === true, "播放器处于 busy");
  // 要领未播完时，实时纠偏（force=false）必须被丢弃 → 不会叠音
  ok(v.play("/audio/cue_deadlift_pull.mp3") === false, "busy 时普通播放被丢弃（防叠音）");
  ok(v.skipped === 1, "skipped 计数 +1");
  // 实时提示优先级更高时会用 force 打断
  ok(v.play("/audio/cue_curtsy_lunge.mp3", { force: true }) === true, "force 可打断当前语音");
  ok(v.currentSrc === "/audio/cue_curtsy_lunge.mp3", "打断后当前源已切换");
  // stop 后完全静音
  v.stop();
  ok(v.busy === false, "stop 后不再 busy");
  ok(v.queue.length === 0, "stop 清空队列");
}

// ---- 4) 语速与全站一致：1.25 放慢后，同等字数应明显长于 1.0 语速 ----
// 参考：1.0 语速下 45-60 字约 9-11s；1.25 应约 11-14s。低于 9s 说明没走 1.25。
for (const id of IDS) {
  const f = path.join(AUD, `cue_${id}.mp3`);
  if (!fs.existsSync(f)) continue;
  const kb = fs.statSync(f).size / 1024;
  // 48kbps => 6KB/秒；9s 约 54KB。低于 50KB 基本可判定语速过快
  ok(kb >= 50, `${id} 体积符合 1.25 语速 (${kb.toFixed(1)}KB)`);
}

// ---- 5) 打标：要领音频总量增量 ----
{
  const total = IDS.reduce((s, id) => {
    const f = path.join(AUD, `cue_${id}.mp3`);
    return s + (fs.existsSync(f) ? fs.statSync(f).size : 0);
  }, 0);
  ok(total <= 2 * 1024 * 1024, `要领音频总增量 <2MB (${(total / 1024).toFixed(0)}KB)`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);

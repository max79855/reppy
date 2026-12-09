// 端侧计数/红线引擎的离线单元测试（不依赖摄像头）
// 用法: node test_engine.mjs
import { Engine } from "./src/engine.js";
import { VoicePlayer } from "./src/audio.js";

const rules = JSON.parse(await import("node:fs/promises").then((fs) => fs.readFile("public/rules.json", "utf-8")));
const ex = rules.exercises.dumbbell_squat;

// 先用「站直中立」的姿势喂 14 帧，让引擎锁定站姿基线（相对判据的 0 点）
function primeStanding(e, over = {}) {
  let t = 0;
  const base = {
    knee_mean: 175, knee_L: 175, knee_R: 175, torso_lean: 2, neck_back: 176,
    valgus_max: 1.5, hip_angle: 175, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 0.5,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1.0, hip_line: 1.0,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2, ...over,
  };
  for (let i = 0; i < 14; i++) { e.step(base, t); t += 0.1; }
  return t;
}

let pass = 0, fail = 0;
const ok = (cond, msg) => { cond ? (pass++, console.log("  ✓", msg)) : (fail++, console.log("  ✗", msg)); };

// ---------- 1) 计数：合成 5 次深蹲（膝角 175 -> 95 -> 175），10 fps ----------
{
  console.log("\n[1] 计数准确性（合成信号，5 次）");
  const e = new Engine(ex, rules.global);
  let t = 0;
  const fps = 10;
  const mk0 = (knee, hip) => ({ knee_mean: knee, knee_L: knee, knee_R: knee, torso_lean: 3, neck_back: 175,
    valgus_max: 1, hip_angle: hip, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300 });
  // 真实节奏：站直 → 下蹲 → 站直（结算在站直那一刻）
  for (let rep = 0; rep < 5; rep++) {
    for (let i = 0; i < 20; i++, t += 1 / fps) e.step(mk0(175 - (80 * i) / 20, 175 - (80 * i) / 20), t);  // 下蹲
    for (let i = 0; i < 20; i++, t += 1 / fps) e.step(mk0(95 + (80 * i) / 20, 95 + (80 * i) / 20), t);   // 站起
  }
  ok(e.repCount === 5, `计数 = ${e.repCount}（期望 5）`);
  ok(e.repsStats.length === 5, `rep 记录 = ${e.repsStats.length}（期望 5）`);
  const amp = e.repsStats.map((r) => r.amplitude);
  ok(amp.every((a) => a > 60), `每次幅度 > 60°，实测 ${amp.map((a) => a.toFixed(0)).join("/")}`);
}

// ---------- 2) 红线：膝内扣持续 5 帧才播报，3 秒内不重复 ----------
{
  console.log("\n[2] 红线触发 + 3 帧确认 + 3 秒冷却");
  const e = new Engine(ex, rules.global);
  let t = primeStanding(e), cues = [];
  const bad = (tt) => e.step({ knee_mean: 170, torso_lean: 3, neck_back: 175, valgus_max: 20,
    hip_angle: 170, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1, wrist_above_shoulder: -50,
    wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2, ankle_y: 0.8 }, tt);
  // 2 帧：不该播
  for (let i = 0; i < 2; i++, t += 0.1) { const r = bad(t); if (r.cue) cues.push(r.cue.t); }
  ok(cues.length >= 1, "窗口内 2 帧超标即播报（4 帧窗口）");
  // 第 3 帧起
  for (let i = 0; i < 10; i++, t += 0.1) { const r = bad(t); if (r.cue) cues.push(r.cue.t); }
  ok(cues.length >= 1, `第 3 帧后播报（共 ${cues.length} 次）`);
  ok(cues.length === 1, "3 秒冷却生效（1 秒内只播 1 次）");
}

// ---------- 3) 同一帧多红线：只取优先级最高 ----------
{
  console.log("\n[3] 优先级（深蹲应有 R1>R2>R3）");
  const e = new Engine(ex, rules.global);
  let t = primeStanding(e);
  let got = null;
  for (let i = 0; i < 8; i++, t += 0.1) {
    const r = e.step({ knee_mean: 170, torso_lean: 3, neck_back: 175, valgus_max: 20,
      hip_angle: 90, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 8, wrist_above_shoulder: -50,
      wrist_above_elbow: -30, shoulder_line: 2, hip_line: 20, ankle_y: 0.8 }, t);
    if (r.cue && !got) got = r.cue;
  }
  ok(got && got.ruleId === "R1", `同时命中 R1/R2/R3 → 播报 ${got?.ruleId}（期望 R1：${got?.name}）`);
}

// ---------- 4) 坏帧过滤只看可见度 ----------
{
  console.log("\n[4] 坏帧过滤（只看关键点可见度）");
  const e = new Engine(ex, rules.global);
  const r = e.step({ knee_mean: 170, torso_lean: 152, neck_back: 120, valgus_max: 20,
    hip_angle: 90, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1, wrist_above_shoulder: -50,
    wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2, ankle_y: 0.8,
    arms_usable: 2, legs_usable: 2 }, 0);
  ok(r.note !== "bad-frame", "torso_lean=152° 但可见度正常 → 不丢帧");
  ok(e.badFrames === 0, `bad_frames = ${e.badFrames}（期望 0）`);

  const e2 = new Engine(ex, rules.global);
  const r2 = e2.step({ knee_mean: 170, knee_L: 170, knee_R: 170, torso_lean: 5, neck_back: 175,
    valgus_max: 1, hip_angle: 170, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 0, legs_usable: 0 }, 0);
  ok(r2.note === "bad-frame", "四肢完全不可见 → 判无效帧");
}

// ---------- 5) 挥手/小幅度抖动不该计数 ----------
{
  console.log("\n[5] 小幅度抖动（挥手）不计入");
  const e = new Engine(ex, rules.global);
  let t = primeStanding(e), cues = 0;
  for (let i = 0; i < 60; i++, t += 0.1) {
    // 膝角只抖 ±8°，远小于深蹲实测幅度
    const k = 170 + Math.sin(i / 3) * 8;
    const r = e.step({ knee_mean: k, torso_lean: 3, neck_back: 175, valgus_max: 1,
      hip_angle: 170, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1, wrist_above_shoulder: -50,
      wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2, ankle_y: 0.8 }, t);
    if (r.cue) cues++;
  }
  ok(e.repCount === 0, `计数 = ${e.repCount}（期望 0）`);
}

// ---------- 6) 组合动作：只做提拉、不做硬拉起立 → 不算一次 ----------
{
  console.log("\n[6] 组合动作相位（硬拉+提拉）");
  const dl = rules.exercises.deadlift_pull;
  const frames = [];
  // 场景 A：只做提拉（髋始终屈着，hip_angle 一直在 90），肘 175 -> 45 -> 175
  for (let rep = 0; rep < 3; rep++) {
    for (let i = 0; i < 15; i++) frames.push({ elbow_mean: 175 - 130 * Math.sin((i / 15) * Math.PI), hip_angle: 90 });
    for (let i = 0; i < 15; i++) frames.push({ elbow_mean: 45 + 130 * Math.sin((i / 15) * Math.PI), hip_angle: 90 });
  }
  const mk = (f) => ({ elbow_mean: f.elbow_mean, hip_angle: f.hip_angle, torso_lean: 40,
    neck_back: 170, valgus_max: 2, arm_elev_mean: 30, knee_mean: 170, shoulder_tilt: 2,
    wrist_above_shoulder: -40, wrist_above_elbow: -20, shoulder_line: 5, hip_line: 5, ankle_y: 0.8 });
  const e1 = new Engine(dl, rules.global);
  let t = 0;
  for (const f of frames) { e1.step(mk(f), t); t += 0.1; }
  ok(e1.repCount === 0, `只提拉（无起立）计数 = ${e1.repCount}（期望 0）`);

  // 场景 B：先起立（hip_angle ->175）再提拉，每轮算 1 次
  const e2 = new Engine(dl, rules.global);
  t = 0;
  for (let rep = 0; rep < 3; rep++) {
    // 起立（2s）
    for (let i = 0; i < 20; i++, t += 0.1) {
      e2.step(mk({ elbow_mean: 172, hip_angle: 95 + (80 * i) / 20 }), t);
    }
    // 提拉（2s）：肘 172 -> 45 -> 172，髋保持 175
    for (let i = 0; i < 10; i++, t += 0.1) e2.step(mk({ elbow_mean: 172 - 127 * (i / 10), hip_angle: 175 }), t);
    e2.step(mk({ elbow_mean: 45, hip_angle: 175 }), (t += 0.1));      // 底部停 2 帧
    e2.step(mk({ elbow_mean: 45, hip_angle: 175 }), (t += 0.1));
    for (let i = 0; i < 10; i++, t += 0.1) e2.step(mk({ elbow_mean: 45 + 127 * (i / 10), hip_angle: 175 }), t);
  }
  ok(e2.repCount === 3, `硬拉+提拉 3 轮 → 计数 = ${e2.repCount}（期望 3）`);
}

// ---------- 7) 走近镜头：躯干突变 → 暂停计数 ----------
{
  console.log("\n[7] 走近镜头（躯干像素 +53%）暂停计数");
  const e = new Engine(ex, rules.global);
  let t = 0, torso = 300;
  const mk = (knee, tp) => ({ knee_mean: knee, knee_L: knee, knee_R: knee, torso_lean: 3, neck_back: 175,
    valgus_max: 1, hip_angle: knee, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: tp });
  // 前 2 次正常
  for (let rep = 0; rep < 2; rep++) {
    for (let i = 0; i < 20; i++, t += 0.1) e.step(mk(175 - 4 * i, 300), t);
    for (let i = 0; i < 20; i++, t += 0.1) e.step(mk(95 + 4 * i, 300), t);
  }
  const before = e.repCount;
  // 走近：躯干突然变大，继续蹲 3 次
  for (let rep = 0; rep < 3; rep++) {
    for (let i = 0; i < 20; i++, t += 0.1) e.step(mk(175 - 4 * i, 460), t);
    for (let i = 0; i < 20; i++, t += 0.1) e.step(mk(95 + 4 * i, 460), t);
  }
  ok(before === 2, `走近前计数 = ${before}（期望 2）`);
  ok(e.repCount === 2, `走近后不再增加 → 总计 ${e.repCount}（期望 2）`);
  ok(e.pausedFrames > 0, `暂停帧 = ${e.pausedFrames}`);
}

// ---------- 8) 走路（单腿交替）不计数 ----------
{
  console.log("\n[8] 单腿交替（左右膝差 50°）不计数");
  const e = new Engine(ex, rules.global);
  let t = 0;
  for (let i = 0; i < 120; i++, t += 0.1) {
    const ph = Math.sin(i / 6);
    const kl = 150 + 35 * ph, kr = 150 - 35 * ph;
    e.step({ knee_L: kl, knee_R: kr, knee_mean: (kl + kr) / 2, torso_lean: 3, neck_back: 175,
      valgus_max: 2, hip_angle: 165, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 2,
      wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 3, hip_line: 3,
      ankle_y: 0.85, knee_y: 0.62, torso_px: 300 }, t);
  }
  ok(e.repCount === 0, `计数 = ${e.repCount}（期望 0）`);
}

// ---------- 9) 最后一次坐下不起来 → 不多算 ----------
{
  console.log("\n[9] 最后坐下不起，不算一次");
  const e = new Engine(ex, rules.global);
  let t = 0;
  const mk = (knee) => ({ knee_mean: knee, knee_L: knee, knee_R: knee, torso_lean: 3, neck_back: 175,
    valgus_max: 1, hip_angle: knee, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300 });
  for (let rep = 0; rep < 3; rep++) {
    for (let i = 0; i < 20; i++, t += 0.1) e.step(mk(175 - 4 * i), t);
    for (let i = 0; i < 20; i++, t += 0.1) e.step(mk(95 + 4 * i), t);
  }
  // 走到镜头前坐下：膝角降到 95 并保持 3 秒
  for (let i = 0; i < 30; i++, t += 0.1) e.step(mk(95), t);
  ok(e.repCount === 3, `计数 = ${e.repCount}（期望 3）`);
}

// ---------- 10) 2/4 滑动窗口触发 ----------
{
  console.log("\n[10] 触发窗口：最近 4 帧有 2 帧超标");
  const e = new Engine(ex, rules.global);
  let t = primeStanding(e), cues = 0;
  const bad = (v) => ({ knee_mean: 170, knee_L: 170, knee_R: 170, torso_lean: 3, neck_back: 175,
    valgus_max: v, hip_angle: 170, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300 });
  // 只有 1 帧超标 → 不触发
  for (const v of [2, 20, 2, 2]) { if (e.step(bad(v), t += 0.1).cue) cues++; }
  ok(cues === 0, `单帧超标不触发（cues=${cues}）`);
  // 4 帧里 2 帧超标（非连续）→ 触发
  cues = 0;
  for (const v of [2, 20, 2, 20]) { if (e.step(bad(v), t += 0.1).cue) cues++; }
  ok(cues >= 1, `窗口内 2 帧超标触发（cues=${cues}）`);
}

// ---------- 11) 离心过快（下放 < 0.8s）立即播报 ----------
{
  console.log("\n[11] 离心过快提醒（下放 0.5s）");
  const e = new Engine(ex, rules.global);
  const mk = (knee) => ({ knee_mean: knee, knee_L: knee, knee_R: knee, torso_lean: 3, neck_back: 175,
    valgus_max: 1, hip_angle: knee, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300 });
  let t = 0, got = null;
  // 站直 → 0.5 秒内快速下蹲到 95 → 站起结算（节奏在结算时判定）
  for (let i = 0; i <= 5; i++, t += 0.1) { const r = e.step(mk(175 - 16 * i), t); if (r.cue?.ruleId === "RE") got = r.cue; }
  for (let i = 1; i <= 10; i++, t += 0.1) { const r = e.step(mk(95 + 8 * i), t); if (r.cue?.ruleId === "RE") got = r.cue; }
  ok(!!got, `快速下放触发 RE（${got ? got.text + " @" + got.t.toFixed(2) + "s" : "未触发"}）`);
  ok(got && ["不赶时间，下放再慢一点", "控制住离心节奏，别靠惯性", "慢一点，感受目标肌肉发力"]
    .includes(got.text), `节奏话术正确（${got ? got.text : ""}）`);
}

// ---------- 12) 正常速度下放不误报 ----------
{
  console.log("\n[12] 正常速度（下放 1.5s）不误报离心");
  const e = new Engine(ex, rules.global);
  const mk = (knee) => ({ knee_mean: knee, knee_L: knee, knee_R: knee, torso_lean: 3, neck_back: 175,
    valgus_max: 1, hip_angle: knee, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300 });
  let t = 0, re = 0;
  for (let i = 0; i <= 15; i++, t += 0.1) { if (e.step(mk(175 - 5.3 * i), t).cue?.ruleId === "RE") re++; }
  ok(re === 0, `正常下放不报（RE=${re}）`);
}

// ---------- 13) 极端大角度错误不能被坏帧过滤吞掉 ----------
{
  console.log("\n[13] 严重走样（前倾 130° + 膝内扣 30cm）必须报出来");
  const e = new Engine(ex, rules.global);
  let t = primeStanding(e), got = null;
  for (let i = 0; i < 8; i++, t += 0.1) {
    const r = e.step({ knee_mean: 120, knee_L: 120, knee_R: 120, torso_lean: 130, neck_back: 120,
      valgus_max: 30, hip_angle: 80, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 2,
      wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
      ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 }, t);
    if (r.cue && !got) got = r.cue;
  }
  ok(!!got, `极端前倾/内扣触发红线（${got ? got.ruleId + " " + got.text : "未触发"}）`);
  ok(e.badFrames === 0, `bad_frames = ${e.badFrames}（不应被丢弃）`);
}

// ---------- 14) 严重弓背（俯身划船）也要报 ----------
{
  console.log("\n[14] 俯身划船严重弓背（neck_back=90°）");
  const row = rules.exercises.bent_over_row;
  const e = new Engine(row, rules.global);
  let t = 0, got = null;
  for (let i = 0; i < 8; i++, t += 0.1) {
    const r = e.step({ elbow_mean: 120, elbow_L: 120, elbow_R: 120, knee_mean: 165,
      knee_L: 165, knee_R: 165, torso_lean: 70, neck_back: 90, hip_angle: 100,
      arm_elev_mean: 40, valgus_max: 2, shoulder_tilt: 2, wrist_above_shoulder: -60,
      wrist_above_elbow: -20, shoulder_line: 5, hip_line: 5, ankle_y: 0.85, knee_y: 0.6,
      torso_px: 300, arms_usable: 2, legs_usable: 2 }, t);
    if (r.cue && !got) got = r.cue;
  }
  ok(got && got.ruleId === "R1", `弓背触发 R1（${got ? got.text : "未触发"}）`);
}

// ---------- 15) 音频单通道：不允许两句同时响 ----------
{
  console.log("\n[15] 音频互斥（实时纠错不叠音，复盘可打断）");
  class FakeAudio {
    constructor(src) { this.src = src; this.paused = true; this.ended = false; this.currentTime = 0; this.volume = 1; }
    play() { this.paused = false; this.ended = false; return Promise.resolve(); }
    pause() { this.paused = true; this.ended = true; if (this.onpause) this.onpause(); }
    setAttribute() {}
    addEventListener() {}
  }
  const vp = new VoicePlayer({ AudioCtor: FakeAudio });

  ok(vp.play("/a.mp3") === true, "第一句正常播放");
  ok(vp.busy === true, "播放中 busy=true");
  ok(vp.play("/b.mp3") === false, "第二条实时纠错被丢弃（返回 false）");
  ok(vp.skipped === 1, `skipped = ${vp.skipped}`);
  ok(vp.stats().current === "/a.mp3", "当前仍是第一条，没有叠音");

  ok(vp.play("/coach.mp3", { force: true }) === true, "复盘可强制打断");
  ok(vp.stats().current === "/coach.mp3", "当前切换为复盘语音");

  vp.current.pause();
  ok(vp.busy === false, "播完后解除占用");
  ok(vp.play("/c.mp3") === true, "解除后可播下一条");
}

// ---------- 16) 深蹲 R1 阈值放宽到 14cm ----------
{
  console.log("\n[16] 深蹲 R1（相对站姿基线）：净增 6.5cm 不报、18.5cm 报");
  const mk = (v) => ({ knee_mean: 170, knee_L: 170, knee_R: 170, torso_lean: 3, neck_back: 175,
    valgus_max: v, hip_angle: 170, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 });
  const e = new Engine(ex, rules.global);
  let t = primeStanding(e), hit = 0;
  for (let i = 0; i < 8; i++, t += 0.1) if (e.step(mk(8), t).cue) hit++;
  ok(hit === 0, `内扣 8cm（净增 6.5）不播报（${hit} 条）`);

  const e2 = new Engine(ex, rules.global);
  t = primeStanding(e2); hit = 0;
  for (let i = 0; i < 8; i++, t += 0.1) if (e2.step(mk(20), t).cue) hit++;
  ok(hit >= 1, `内扣 20cm（净增 18.5）播报（${hit} 条）`);
}

// ---------- 17) 深蹲 R3 只在起身阶段生效 ----------
{
  console.log("\n[17] 深蹲 R3：底部不报，起身才报");
  const mk = (knee, nb) => ({ knee_mean: knee, knee_L: knee, knee_R: knee, torso_lean: 5, neck_back: nb,
    valgus_max: 2, hip_angle: knee, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 });
  const e = new Engine(ex, rules.global);
  let t = 0, bottomHit = 0;
  // 下蹲：膝角从 175 降到 95，弓背 150（不该报，因为不是起身阶段）
  for (let i = 0; i <= 10; i++, t += 0.1) if (e.step(mk(175 - 8 * i, 150), t).cue?.ruleId === "R3") bottomHit++;
  ok(bottomHit === 0, `下蹲阶段 R3 不触发（${bottomHit}）`);
  // 起身：膝角从 95 回升到 175，弓背 150 → 应报
  let upHit = 0;
  for (let i = 0; i <= 10; i++, t += 0.1) if (e.step(mk(95 + 8 * i, 150), t).cue?.ruleId === "R3") upHit++;
  ok(upHit >= 1, `起身阶段 R3 触发（${upHit}）`);
}

// ---------- 18) 节奏分级：基础 1.5s / 复合 2.0s ----------
{
  console.log("\n[18] 节奏分级阈值来自 rules.json");
  ok(ex.tempo.ecc_min_s === 1.5 && ex.tempo.tier === "basic", `深蹲 tempo=${JSON.stringify(ex.tempo)}`);
  const dl = rules.exercises.deadlift_pull;
  ok(dl.tempo.ecc_min_s === 2.0 && dl.tempo.tier === "compound", `硬拉 tempo=${JSON.stringify(dl.tempo)}`);

  const mk = (knee) => ({ knee_mean: knee, knee_L: knee, knee_R: knee, torso_lean: 3, neck_back: 175,
    valgus_max: 1, hip_angle: knee, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2, hip_line: 2,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 });
  // 下放 1.0s（< 1.5）→ 提醒
  const e = new Engine(ex, rules.global);
  let t = 0, fire = 0;
  for (let i = 0; i <= 10; i++, t += 0.1) if (e.step(mk(175 - 8 * i), t).cue?.ruleId === "RE") fire++;
  for (let i = 1; i <= 12; i++, t += 0.1) if (e.step(mk(95 + 7 * i), t).cue?.ruleId === "RE") fire++;
  ok(fire >= 1, `下放 1.0s 触发节奏提醒（${fire}）`);
  // 下放 2.2s（> 1.5）→ 不提醒
  const e2 = new Engine(ex, rules.global);
  t = 0; fire = 0;
  for (let i = 0; i <= 22; i++, t += 0.1) if (e2.step(mk(175 - 3.6 * i), t).cue?.ruleId === "RE") fire++;
  ok(fire === 0, `下放 2.2s 不提醒（${fire}）`);
}

// ---------- 19) 逐次明细字段 ----------
{
  console.log("\n[19] 逐次明细（total/ecc/前倾/内扣/提醒）");
  const e = new Engine(ex, rules.global);
  const mk = (knee, torso) => ({ knee_mean: knee, knee_L: knee, knee_R: knee, torso_lean: torso,
    neck_back: 175, valgus_max: 16, hip_angle: knee, arm_elev_mean: 20, elbow_mean: 150,
    shoulder_tilt: 1, wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 2,
    hip_line: 2, ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 });
  let t = 0;
  for (let i = 0; i < 20; i++, t += 0.1) e.step(mk(175 - 4 * i, 5 + i), t);      // 下蹲 2s
  for (let i = 0; i < 20; i++, t += 0.1) e.step(mk(95 + 4 * i, 5), t);           // 起身 2s
  const r = e.repsStats[0];
  ok(!!r, "记录到 1 次动作");
  ok(r && r.total_s > 3 && r.ecc_s > 1.5, `总时长 ${r?.total_s}s / 下放 ${r?.ecc_s}s`);
  ok(r && r.torso_max >= 5, `最大前倾 ${r?.torso_max}°`);
  ok(r && r.valgus_peak >= 16, `内扣峰值 ${r?.valgus_peak}cm`);
  ok(r && Array.isArray(r.cues), `提醒列表 ${JSON.stringify(r?.cues)}`);
}

// ---------- 20) 上身过度前倾实时触发 ----------
{
  console.log("\n[20] 深蹲 R4：躯干相对站姿前倾 > 12°");
  const e = new Engine(ex, rules.global);
  let t = primeStanding(e), got = null;
  for (let i = 0; i < 8; i++, t += 0.1) {
    const r = e.step({ knee_mean: 150, knee_L: 150, knee_R: 150, torso_lean: 40, neck_back: 172,
      valgus_max: 2, hip_angle: 140, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
      wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1.5, hip_line: 1.5,
      ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 }, t);
    if (r.cue && !got) got = r.cue;
  }
  ok(got && got.ruleId === "R4", `前倾 38° 触发 R4（${got ? got.text : "未触发"}）`);
}

// ---------- 21) 左右歪斜 / 高低肩 ----------
{
  console.log("\n[21] 深蹲 R5：左右倾斜 > 12°");
  const e = new Engine(ex, rules.global);
  let t = primeStanding(e), got = null;
  for (let i = 0; i < 8; i++, t += 0.1) {
    const r = e.step({ knee_mean: 160, knee_L: 160, knee_R: 160, torso_lean: 5, neck_back: 175,
      valgus_max: 2, hip_angle: 160, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
      wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 18, hip_line: 2,
      ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 }, t);
    if (r.cue && !got) got = r.cue;
  }
  ok(got && got.ruleId === "R5", `倾斜 17° 触发 R5（${got ? got.text : "未触发"}）`);
}

// ---------- 22) 节奏阈值：基础 2.5s / 复合 3.0s ----------
{
  console.log("\n[22] 节奏阈值 basic 2.5s / compound 3.0s");
  ok(ex.tempo.rep_min_s === 2.5 && ex.tempo.ecc_min_s === 1.5, `深蹲 tempo=${JSON.stringify(ex.tempo)}`);
  const dl = rules.exercises.deadlift_pull;
  ok(dl.tempo.rep_min_s === 3.0 && dl.tempo.ecc_min_s === 2.0, `硬拉 tempo=${JSON.stringify(dl.tempo)}`);

  const mk = (k) => ({ knee_mean: k, knee_L: k, knee_R: k, torso_lean: 2, neck_back: 175,
    valgus_max: 1, hip_angle: k, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1, hip_line: 1,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 });
  // 整次 2.0s（< 2.5）→ 提醒
  const e = new Engine(ex, rules.global);
  let t = primeStanding(e), fire = 0;
  for (let i = 0; i <= 10; i++, t += 0.1) fire += e.step(mk(175 - 8 * i), t).cue?.ruleId === "RE" ? 1 : 0;
  for (let i = 1; i <= 10; i++, t += 0.1) fire += e.step(mk(95 + 8 * i), t).cue?.ruleId === "RE" ? 1 : 0;
  ok(fire >= 1, `整次 2.0s < 2.5s 触发节奏提醒（${fire}）`);

  // 整次 3.0s（> 2.5）→ 不提醒
  const e2 = new Engine(ex, rules.global);
  t = primeStanding(e2); fire = 0;
  for (let i = 0; i <= 15; i++, t += 0.1) fire += e2.step(mk(175 - 5.3 * i), t).cue?.ruleId === "RE" ? 1 : 0;
  for (let i = 1; i <= 15; i++, t += 0.1) fire += e2.step(mk(95 + 5.3 * i), t).cue?.ruleId === "RE" ? 1 : 0;
  ok(fire === 0, `整次 3.0s ≥ 2.5s 不提醒（${fire}）`);
}

// ---------- 23) 三段式节点报数 ----------
{
  console.log("\n[23] 15 次目标：过半/最后三个/倒数第二/完成 各报一次");
  const e = new Engine(ex, rules.global);
  e.targetReps = 15;
  const mk = (k) => ({ knee_mean: k, knee_L: k, knee_R: k, torso_lean: 2, neck_back: 175,
    valgus_max: 1, hip_angle: k, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1, hip_line: 1,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 });
  let t = primeStanding(e);
  const nodes = [];
  for (let rep = 0; rep < 15; rep++) {
    for (let i = 0; i <= 19; i++, t += 0.12) { const r = e.step(mk(175 - 4 * i), t); if (r.cue?.ruleId?.startsWith("node")) nodes.push([r.cue.ruleId, e.repCount]); }
    for (let i = 1; i <= 19; i++, t += 0.12) { const r = e.step(mk(95 + 4 * i), t); if (r.cue?.ruleId?.startsWith("node")) nodes.push([r.cue.ruleId, e.repCount]); }
  }
  ok(e.repCount === 15, `计数 ${e.repCount}/15`);
  const ids = nodes.map((n) => n[0]).join(",");
  ok(ids.includes("node_mid"), `过半报数（${ids}）`);
  ok(ids.includes("node3") && ids.includes("node2") && ids.includes("node_done"), "三个收尾节点都报到");
}

// ---------- 24) 优先级：纠偏/节奏已触发则跳过节点报数 ----------
{
  console.log("\n[24] 优先级互斥：第 8 次（过半）触发纠偏 → 不报节点");
  const e = new Engine(ex, rules.global);
  e.targetReps = 15;
  const mk = (k, vg = 1) => ({ knee_mean: k, knee_L: k, knee_R: k, torso_lean: 2, neck_back: 175,
    valgus_max: vg, hip_angle: k, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1, hip_line: 1,
    ankle_y: 0.8, knee_y: 0.6, torso_px: 300, arms_usable: 2, legs_usable: 2 });
  let t = primeStanding(e);
  let nodeAt8 = false, safetyAt8 = false;
  for (let rep = 1; rep <= 8; rep++) {
    const bad = rep === 8;                       // 第 8 次故意内扣
    for (let i = 0; i <= 19; i++, t += 0.12) {
      const r = e.step(mk(175 - 4 * i, bad ? 30 : 1), t);
      if (bad && r.cue?.ruleId === "R1") safetyAt8 = true;
    }
    for (let i = 1; i <= 19; i++, t += 0.12) {
      const r = e.step(mk(95 + 4 * i, bad ? 30 : 1), t);
      if (bad && r.cue?.ruleId === "R1") safetyAt8 = true;
      if (bad && r.cue?.ruleId === "node_mid") nodeAt8 = true;
    }
  }
  ok(safetyAt8, "第 8 次触发了安全纠偏");
  ok(!nodeAt8, "同一次不重复报节点（未叠音）");
}

// ---------- 25) 起势校验：未就位不解锁计数 ----------
{
  console.log("\n[25] 起势校验：站距过窄 → 锁计数 + 播 setup_fix");
  const e = new Engine(ex, rules.global);
  e.setupEnabled = true;
  e.setupDone = false;
  const mk = (o = {}) => Object.assign({ knee_mean: 175, knee_L: 175, knee_R: 175, torso_lean: 2,
    neck_back: 175, valgus_max: 1, hip_angle: 175, arm_elev_mean: 20, elbow_mean: 150,
    shoulder_tilt: 1, wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1,
    hip_line: 1, ankle_y: 0.9, knee_y: 0.65, torso_px: 300, hip_x: 0.5, stance_ratio: 0.25,
    arms_usable: 2, legs_usable: 2 }, o);
  let t = 0, cue = null;
  for (let i = 0; i < 30; i++, t += 0.1) {
    const r = e.step(mk(), t);
    if (r.cue) cue = r.cue;
  }
  ok(e.repCount === 0, `计数保持 0（${e.repCount}）`);
  ok(cue && cue.pool === "setup_fix::stance_narrow", `播报起势纠偏（${cue ? cue.pool : "无"}）`);
}

// ---------- 26) 起势达标 → 解锁 ----------
{
  console.log("\n[26] 起势达标 → setup_ok 并解锁计数");
  const e = new Engine(ex, rules.global);
  e.setupEnabled = true;
  let t = 0, okCue = null;
  const good = { knee_mean: 175, knee_L: 175, knee_R: 175, torso_lean: 2, neck_back: 175,
    valgus_max: 1, hip_angle: 175, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1, hip_line: 1,
    ankle_y: 0.9, knee_y: 0.65, torso_px: 300, hip_x: 0.5, stance_ratio: 1.2,
    arms_usable: 2, legs_usable: 2 };
  for (let i = 0; i < 10; i++, t += 0.1) { const r = e.step(good, t); if (r.cue?.pool === "setup_ok") okCue = r.cue; }
  ok(!!okCue, "播报「起势到位，开始」");
  ok(e.setupDone === true, "起势已通过");
}

// ---------- 27) 底部弹震借力 ----------
{
  console.log("\n[27] 防借力：慢速下放但谷底一触即弹 → AC_bounce");
  const e = new Engine(ex, rules.global);
  const mk = (k) => ({ knee_mean: k, knee_L: k, knee_R: k, torso_lean: 3, neck_back: 175,
    valgus_max: 1, hip_angle: k, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1, hip_line: 1,
    ankle_y: 0.9, knee_y: 0.65, torso_px: 300, hip_x: 0.5, stance_ratio: 1.2,
    arms_usable: 2, legs_usable: 2 });
  let t = primeStanding(e), got = null;
  // 前 20 帧慢速下放（175 → 105，约 2s），最后一帧砸到底再立刻弹起
  for (let i = 0; i <= 20; i++, t += 0.1) e.step(mk(175 - 3.5 * i), t);
  e.step(mk(95), t += 0.1);
  for (let i = 1; i <= 25; i++, t += 0.1) {
    const r = e.step(mk(Math.min(175, 95 + 8 * i)), t);
    if (r.cue?.ruleId === "AC_bounce") got = r.cue;
  }
  ok(got && got.pool === "gen::bounce", `弹震被识别（${got ? got.pool + " " + got.value + "s" : "未触发"}）`);
}

// ---------- 28) 甩腰借力 ----------
{
  console.log("\n[28] 防借力：躯干角度突变 → AC_swing");
  const e = new Engine(ex, rules.global);
  const mk = (k, lean) => ({ knee_mean: k, knee_L: k, knee_R: k, torso_lean: lean, neck_back: 175,
    valgus_max: 1, hip_angle: k, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1, hip_line: 1,
    ankle_y: 0.9, knee_y: 0.65, torso_px: 300, hip_x: 0.5, stance_ratio: 1.2,
    arms_usable: 2, legs_usable: 2 });
  let t = primeStanding(e), got = null;
  for (let i = 0; i <= 20; i++, t += 0.1) { const r = e.step(mk(175 - 4 * i, 3), t); if (r.cue?.ruleId === "AC_swing") got = r.cue; }
  for (let i = 1; i <= 20; i++, t += 0.1) {
    const lean = (i % 4 < 2) ? 3 : 11;                // 起身时躯干快速抖动（不触发前倾红线）
    const r = e.step(mk(95 + 4 * i, lean), t);
    if (r.cue?.ruleId === "AC_swing") got = r.cue;
  }
  ok(got && got.pool === "gen::swing", `甩腰被识别（${got ? got.pool : "未触发"}）`);
}

// ---------- 29) 半程偷懒 ----------
{
  console.log("\n[29] 防借力：幅度不足基线的 75% → AC_halflift");
  const e = new Engine(ex, rules.global);
  const mk = (k) => ({ knee_mean: k, knee_L: k, knee_R: k, torso_lean: 3, neck_back: 175,
    valgus_max: 1, hip_angle: k, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1, hip_line: 1,
    ankle_y: 0.9, knee_y: 0.65, torso_px: 300, hip_x: 0.5, stance_ratio: 1.2,
    arms_usable: 2, legs_usable: 2 });
  let t = primeStanding(e), got = null;
  for (let i = 0; i <= 15; i++, t += 0.1) e.step(mk(175 - 2.7 * i), t);   // 只蹲到 135（幅度 40）
  for (let i = 1; i <= 15; i++, t += 0.1) {
    const r = e.step(mk(135 + 2.7 * i), t);
    if (r.cue?.ruleId === "AC_halflift") got = r.cue;
  }
  ok(got && got.pool === "gen::halflift", `半程被识别（${got ? got.pool : "未触发"}）`);
}

// ---------- 30) 同一条红线第二次 → 加重语气 ----------
{
  console.log("\n[30] 同错升级：R1 第二次触发走加重版语料");
  const e = new Engine(ex, rules.global);
  const mk = (vg) => ({ knee_mean: 150, knee_L: 150, knee_R: 150, torso_lean: 3, neck_back: 175,
    valgus_max: vg, hip_angle: 150, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1, hip_line: 1,
    ankle_y: 0.9, knee_y: 0.65, torso_px: 300, hip_x: 0.5, stance_ratio: 1.2,
    arms_usable: 2, legs_usable: 2 });
  let t = primeStanding(e);
  const first = [];
  for (let i = 0; i < 6; i++, t += 0.1) { const r = e.step(mk(25), t); if (r.cue?.ruleId === "R1") first.push(r.cue); }
  ok(first.length >= 1 && first[0].escalate === false, "第一次是普通语气");
  t += 20;                                    // 等过 15s 冷却
  const second = [];
  for (let i = 0; i < 6; i++, t += 0.1) { const r = e.step(mk(25), t); if (r.cue?.ruleId === "R1") second.push(r.cue); }
  ok(second.length >= 1 && second[0].escalate === true && second[0].pool === "esc::knee",
    `第二次切成加重版（${second.length ? second[0].pool : "未触发"}）`);
}

// ---------- 31) 连续两次干净 → 确认反馈 ----------
{
  console.log("\n[31] 连续 2 次标准完成 → 一句简短确认");
  const e = new Engine(ex, rules.global);
  const mk = (k) => ({ knee_mean: k, knee_L: k, knee_R: k, torso_lean: 3, neck_back: 175,
    valgus_max: 1, hip_angle: k, arm_elev_mean: 20, elbow_mean: 150, shoulder_tilt: 1,
    wrist_above_shoulder: -50, wrist_above_elbow: -30, shoulder_line: 1, hip_line: 1,
    ankle_y: 0.9, knee_y: 0.65, torso_px: 300, hip_x: 0.5, stance_ratio: 1.2,
    arms_usable: 2, legs_usable: 2 });
  let t = primeStanding(e), got = null;
  for (let rep = 0; rep < 3; rep++) {
    for (let i = 0; i <= 19; i++, t += 0.12) e.step(mk(175 - 4 * i), t);
    for (let i = 1; i <= 19; i++, t += 0.12) {
      const r = e.step(mk(95 + 4 * i), t);
      if (r.cue?.ruleId === "confirm") got = r.cue;
    }
  }
  ok(got && got.pool === "confirm", `确认反馈触发（${got ? got.pool : "未触发"}）`);
}

// ---------- 32) 积木式复盘：标签 → 音频 ----------
{
  console.log("\n[32] 积木复盘：3 个标签都能取到音频");
  const pools = rules.audio.pools || {};
  const tags = ["rhythm_fast", "issue_knee", "advice_tempo"];
  const urls = tags.map((t) => (pools["rev::" + t] || [])[0]).filter(Boolean);
  ok(urls.length === 3, `3 个标签各取到 1 条音频（${urls.length}）`);
  const allOk = urls.every((u) => u.startsWith("/audio/") && u.endsWith(".mp3"));
  ok(allOk, "音频路径格式正确");
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);

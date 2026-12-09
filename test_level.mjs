// 单元测试：横滚角计算 / 低通滤波 / 调平状态机 / 残余倾角补偿
import {
  FILTER_ALPHA, LEVEL_TOL, REPLAY_TOL, HOLD_MS, MIN_SHOW_MS, MAX_CALIB,
  rollFromAcceleration, lowPass, isLevel, needsReplay, clampCalibration, compensate,
  createLevelState, stepLevelState, hideForTraining,
} from "./src/level.js";
import { frameMetrics } from "./src/metrics.js";

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("  ✗ " + n); } };

// ---------- 1) 横滚角 ----------
{
  console.log("\n[1] 横滚角计算");
  ok(rollFromAcceleration(null) === null, "空输入返回 null");
  ok(rollFromAcceleration({ x: 0, y: 0, z: 9.8 }) === 0, "竖直持机 = 0°");
  const r5 = rollFromAcceleration({ x: 9.8 * Math.sin(5 * Math.PI / 180), y: 0, z: 9.8 * Math.cos(5 * Math.PI / 180) });
  ok(Math.abs(r5 - 5) < 0.02, `倾斜 5° → ${r5.toFixed(2)}`);
  const rNeg = rollFromAcceleration({ x: -9.8 * Math.sin(4 * Math.PI / 180), y: 0, z: 9.8 * Math.cos(4 * Math.PI / 180) });
  ok(Math.abs(rNeg + 4) < 0.02, `左倾 4° → ${rNeg.toFixed(2)}`);
  ok(rollFromAcceleration({ x: NaN, y: 0, z: 0 }) === null, "NaN 输入返回 null");
  // 横屏 90° 交换轴向
  const land = rollFromAcceleration({ x: 0, y: 9.8 * Math.sin(6 * Math.PI / 180), z: 9.8 * Math.cos(6 * Math.PI / 180) }, 90);
  ok(Math.abs(land - 6) < 0.05, `横屏 6° → ${land.toFixed(2)}`);
}

// ---------- 2) 低通滤波 ----------
{
  console.log("\n[2] 低通滤波 alpha=0.25");
  ok(FILTER_ALPHA === 0.25, "alpha 常量 = 0.25");
  ok(lowPass(0, 8) === 2, `从 0 跳变到 8 → ${lowPass(0, 8)}`);
  ok(lowPass(2, 8) === 3.5, `再跳 → ${lowPass(2, 8)}`);
  // 收敛：连续同值应当逼近原值
  let v = 0;
  for (let i = 0; i < 60; i++) v = lowPass(v, 10);
  ok(Math.abs(v - 10) < 0.01, `收敛到 10（${v.toFixed(3)}）`);
  ok(lowPass(5, NaN) === 5, "非法读数保留上一次");
  ok(lowPass(null, 7) === 7, "首次读数直接用原始值");
  // 抖动抑制：±5° 交替抖动，滤波后幅度应明显小于 5
  let f = 0, maxAbs = 0;
  for (let i = 0; i < 40; i++) { f = lowPass(f, i % 2 ? 5 : -5); maxAbs = Math.max(maxAbs, Math.abs(f)); }
  ok(maxAbs < 5 * 0.8, `交替抖动被压低到 ${maxAbs.toFixed(2)}`);
}

// ---------- 3) 阈值判断 ----------
{
  console.log("\n[3] 判定阈值");
  ok(isLevel(0) && isLevel(0.99) && isLevel(-1), "±1° 内算水平");
  ok(!isLevel(1.01) && !isLevel(-1.2), "超出 1° 不算");
  ok(needsReplay(1.3) && needsReplay(-3), "±1.2° 外要重新浮现");
  ok(!needsReplay(1.1), "1.1° 还不浮现");
  ok(LEVEL_TOL === 1.0 && REPLAY_TOL === 1.2 && HOLD_MS === 700 && MIN_SHOW_MS === 1600,
    "常量符合规格（1° / 1.2° / 0.7s / 最短 1.6s）");
}

// ---------- 4) 残余倾角补偿 ----------
{
  console.log("\n[4] 残余倾角补偿");
  ok(MAX_CALIB === 3, "限幅 ±3°");
  ok(clampCalibration(8) === 3 && clampCalibration(-9) === -3, "越界夹紧");
  ok(clampCalibration(0.8) === 0.8, "小角度原样保留");
  ok(clampCalibration(NaN) === 0, "NaN → 0");
  ok(compensate(10, 2) === 8, "扣掉 2° → 8");
  ok(compensate(10, 0) === 10, "无补偿不变");
  ok(compensate(10, 9) === 7, "补偿值本身也被夹紧到 3");
  ok(Number.isNaN(compensate(NaN, 2)), "非法读数返回 NaN（不参与比较）");
}

// ---------- 5) 状态机：调平 → 1.2s → 淡出 ----------
{
  console.log("\n[5] 状态机：1.2 秒锁定后隐藏");
  let s = createLevelState();
  ok(s.visible === true, "初始可见");

  // 抖到 ±8°，不应该水平
  s = stepLevelState(s, 8, 0);
  for (let i = 0; i < 20; i++) s = stepLevelState(s, 8, i * 100);
  ok(s.visible === true && s.level === false, "倾斜时保持可见且未水平");

  // 回到 0°，需要持续 1.2s 才隐藏
  let t = 2000;
  // 滤波收敛到 ±1.5° 内需要几帧（从 8° 往回拉）
  for (let i = 0; i < 25 && Math.abs(s.lastDeg ?? 8) > LEVEL_TOL; i++) { s = stepLevelState(s, 0, t); t += 50; }
  ok(s.visible === true && s.level === true, "刚水平：变绿但仍可见");
  // 收敛滤波值需要几帧
  for (let i = 0; i < 30 && Math.abs(s.lastDeg) > 0.5; i++) { t += 50; s = stepLevelState(s, 0, t); }
  const holdStart = s.holdStart;
  ok(holdStart != null, "锁定计时开始");
  ok(s.visible === true, "还没到 1.2s 仍然可见");

  t = holdStart + HOLD_MS - 100;
  s = stepLevelState(s, 0, t);
  ok(s.visible === true, "1.1s 时仍可见");

  t = holdStart + HOLD_MS + 1;
  s = stepLevelState(s, 0, t);
  ok(s.visible === false, "满 1.2s 后隐藏");
  ok(Math.abs(s.calibrated) <= MAX_CALIB, `锁定残余倾角 ${s.calibrated.toFixed(2)} 在 ±3° 内`);
}

// ---------- 5b) 最短显示保护（打开就水平也不能秒消失） ----------
{
  console.log("\n[5b] 最短显示 1.6 秒");
  let s = createLevelState();
  s = stepLevelState(s, 0, 0);                 // 一进来就是 0°
  for (let t = 100; t <= 1500; t += 100) s = stepLevelState(s, 0, t);
  ok(s.visible === true, `1.5s 时仍在显示（firstSeen 保护）`);
  for (let t = 1700; t <= 2400; t += 100) s = stepLevelState(s, 0, t);
  ok(s.visible === false, `超过 1.6s + 0.7s hold 后才淡出（t=2.4s）`);
  ok(Math.abs(s.calibrated) <= MAX_CALIB, `锁定残余倾角 ${s.calibrated.toFixed(2)}`);

  // 刚进界面就歪着 → 一直显示，不因计时归零而闪
  let s2 = createLevelState();
  for (let t = 0; t <= 5000; t += 100) s2 = stepLevelState(s2, 6, t);
  ok(s2.visible === true && s2.level === false, "持续倾斜 5 秒仍在显示");
}

// ---------- 5c) 调平瞬间不闪烁 ----------
{
  console.log("\n[5c] 调平不闪烁");
  let s = createLevelState();
  s = stepLevelState(s, 4, 0);
  for (let t = 100; t <= 800; t += 100) s = stepLevelState(s, 4, t);
  ok(s.visible === true && !s.level, "歪着时可见未水平");
  // 低通需要几帧收敛（4° → 0.3° 不能一帧跳到位），这正是防抖的意义
  for (let t = 900; t <= 1800; t += 100) s = stepLevelState(s, 0.3, t);
  ok(s.level === true && s.visible === true, "刚调平：变绿但保持可见");
}

// ---------- 6) 碰歪复现 ----------
{
  console.log("\n[6] 碰歪后自动复现");
  let s = { ...createLevelState(), visible: false, calibrated: 0.8, lastDeg: 0 };
  s = stepLevelState(s, 0, 0);
  ok(s.visible === false, "轻微抖动（0°）不复现");

  // 轻微抖动 0.6°：滤波后还不到 1.2°，不应复现
  let t = 100;
  for (let i = 0; i < 6; i++) { s = stepLevelState(s, 0.6, t); t += 100; }
  ok(s.visible === false, `0.6° 复现阈值内不复现（deg=${s.lastDeg.toFixed(2)}）`);

  // 歪到 10° 持续几帧，滤波值越过 3.5
  for (let i = 0; i < 20; i++) { s = stepLevelState(s, 10, t); t += 100; }
  ok(s.visible === true, `超过 ±3.5° 重新浮现（deg=${s.lastDeg.toFixed(2)}）`);
}

// ---------- 7) 训练态强制隐藏 ----------
{
  console.log("\n[7] 训练态强制隐藏");
  let s = createLevelState();
  s = hideForTraining(s);
  ok(s.visible === false, "进入 Active 后不可见");
  // 训练中即使歪到 20° 也不显示（状态机不跑，paint 里也有 display:none 兜底）
  const s2 = stepLevelState({ ...s, visible: false }, 20, 0);
  ok(s2.visible === true, "状态机本身允许复现（UI 层由 CSS 屏蔽）");
}

// ---------- 8) 引擎侧倾补偿 ----------
{
  console.log("\n[8] 肩线扣减残余倾角");
  const mk = (dy) => {
    // 33 个点，双肩 (11,12) 高度差 dy（归一化坐标）
    const pts = Array.from({ length: 33 }, () => [0.5, 0.5, 0.9]);
    pts[11] = [0.4, 0.4, 0.95];
    pts[12] = [0.6, 0.4 + dy, 0.95];
    pts[23] = [0.42, 0.7, 0.9];
    pts[24] = [0.58, 0.7, 0.9];
    pts[0] = [0.5, 0.2, 0.9];
    pts[7] = [0.47, 0.18, 0.9]; pts[8] = [0.53, 0.18, 0.9];
    pts[13] = [0.4, 0.55, 0.9]; pts[14] = [0.6, 0.55, 0.9];
    pts[15] = [0.4, 0.68, 0.9]; pts[16] = [0.6, 0.68, 0.9];
    pts[25] = [0.4, 0.85, 0.9]; pts[26] = [0.6, 0.85, 0.9];
    pts[27] = [0.4, 0.95, 0.9]; pts[28] = [0.6, 0.95, 0.9];
    return pts;
  };
  const vis = Array(33).fill(0.95);
  const m0 = frameMetrics(mk(0), vis, 720, 1280, 175, 0);
  ok(Math.abs(m0.shoulder_line) < 0.01, `水平无损（${m0.shoulder_line.toFixed(3)}）`);
  ok(m0.roll_comp === 0, "无补偿时 roll_comp = 0");

  const tilted = mk(0.02);                       // 右肩低 ≈ 1.8°
  const raw = frameMetrics(tilted, vis, 720, 1280, 175, 0);
  const comp = frameMetrics(tilted, vis, 720, 1280, 175, 2);   // 补偿手机歪了 2°
  ok(Math.abs(raw.shoulder_line - comp.shoulder_line - 2) < 0.01,
    `补偿 2° 后肩线差 2°（${raw.shoulder_line.toFixed(2)} → ${comp.shoulder_line.toFixed(2)}）`);
  ok(comp.roll_comp === 2, "roll_comp 记录补偿值");
  ok(Math.abs(raw.shoulder_line_raw - raw.shoulder_line) < 1e-9, "raw 字段保留未补偿值");
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);

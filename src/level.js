// 电子水平仪：重力传感器 → 横滚角 → 低通滤波 → 调平判定
// 纯逻辑，无 DOM 依赖，方便单测。

export const FILTER_ALPHA = 0.25;     // 低通系数
export const LEVEL_TOL = 1.0;         // ±1° 判定为已水平
export const REPLAY_TOL = 1.2;        // 超过 ±1.2° 重新浮现
export const HOLD_MS = 700;           // 连续水平 0.7 秒后开始淡出
export const MIN_SHOW_MS = 1600;      // 最少先显示 1.6 秒，避免"一打开就闪没"
export const MAX_CALIB = 3;           // 残余倾角补偿限幅 ±3°

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * 从 accelerationIncludingGravity 计算左右横滚角（度）。
 * 手机竖屏正对用户时，左右倾斜 = 绕屏幕法线/纵向轴的横滚。
 * @param {{x:number,y:number,z:number}} acc
 * @param {number} screenAngle  屏幕旋转角（0 / 90 / 180 / 270）
 */
export function rollFromAcceleration(acc, screenAngle = 0) {
  if (!acc) return null;
  const { x = 0, y = 0, z = 0 } = acc;
  if (![x, y, z].every((v) => Number.isFinite(v))) return null;
  // 横滚角：以重力在 X 轴的投影为主，Y 轴为辅（竖屏竖持）
  const roll = (Math.atan2(x, Math.hypot(y, z)) * 180) / Math.PI;
  // 横屏时交换轴向
  const deg = screenAngle % 180 === 0 ? roll : (Math.atan2(y, Math.hypot(x, z)) * 180) / Math.PI;
  return clamp(deg, -90, 90);
}

/** 一阶低通滤波：new = alpha*raw + (1-alpha)*prev */
export function lowPass(prev, raw, alpha = FILTER_ALPHA) {
  if (!Number.isFinite(raw)) return Number.isFinite(prev) ? prev : 0;
  if (!Number.isFinite(prev)) return raw;
  return alpha * raw + (1 - alpha) * prev;
}

export function isLevel(deg, tol = LEVEL_TOL) {
  return Number.isFinite(deg) && Math.abs(deg) <= tol;
}

/** 需要重新浮现提醒的判定（碰歪手机） */
export function needsReplay(deg, tol = REPLAY_TOL) {
  return Number.isFinite(deg) && Math.abs(deg) > tol;
}

/** 锁定的残余倾角，限幅 ±3°，用于扣减双肩/躯干侧倾读数 */
export function clampCalibration(deg) {
  if (!Number.isFinite(deg)) return 0;
  return clamp(deg, -MAX_CALIB, MAX_CALIB);
}

/** 扣除残余倾角（mirror=false 时做减法，可配置方向） */
export function compensate(value, calibrated) {
  if (!Number.isFinite(value)) return NaN;
  const c = clampCalibration(calibrated);
  return value - c;
}

/**
 * 水平仪状态机（纯函数式，便于测试与复现）。
 * feed(deg, nowMs) 返回新状态对象。
 */
export function createLevelState() {
  return {
    visible: true,
    level: false,
    holdStart: null,
    firstSeen: null,      // 首次收到读数的时刻，用于最短显示保护
    lastDeg: null,
    calibrated: 0,
    samples: 0,
  };
}

/**
 * 推进一步。返回 { state, changed }
 * state.visible  是否显示
 * state.level    当前是否水平
 * state.calibrated 锁定的残余倾角
 */
export function stepLevelState(state, rawDeg, nowMs, opts = {}) {
  const tol = opts.tol ?? LEVEL_TOL;
  const replayTol = opts.replayTol ?? REPLAY_TOL;
  const holdMs = opts.holdMs ?? HOLD_MS;
  const s = { ...state };

  const filtered = lowPass(s.lastDeg, rawDeg, opts.alpha ?? FILTER_ALPHA);
  s.lastDeg = filtered;
  s.samples += 1;
  if (s.firstSeen == null) s.firstSeen = nowMs;

  const level = isLevel(filtered, tol);
  s.level = level;
  const shownLongEnough = nowMs - s.firstSeen >= (opts.minShowMs ?? MIN_SHOW_MS);

  if (level) {
    if (s.holdStart == null) s.holdStart = nowMs;
    if (shownLongEnough && nowMs - s.holdStart >= holdMs) {
      s.calibrated = clampCalibration(filtered);   // 锁定残余倾角
      s.visible = false;                           // 自动淡出
    }
  } else {
    s.holdStart = null;
    // 只有在「曾经隐藏」之后碰歪到 ±3.5° 外才重新浮现
    if (!s.visible && needsReplay(filtered, replayTol)) {
      s.visible = true;
      s.calibrated = 0;
    }
  }
  return s;
}

/** 进入正式训练态：强制隐藏 */
export function hideForTraining(state) {
  return { ...state, visible: false };
}

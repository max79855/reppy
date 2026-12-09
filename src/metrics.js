// 33 关键点指标计算 —— 与后端 vision/metrics.py 保持同一套口径
// 坐标：mediapipe 归一化 (x,y)，y 向下

export const LM = {
  L_SHOULDER: 11, R_SHOULDER: 12,
  L_ELBOW: 13, R_ELBOW: 14,
  L_WRIST: 15, R_WRIST: 16,
  L_HIP: 23, R_HIP: 24,
  L_KNEE: 25, R_KNEE: 26,
  L_ANKLE: 27, R_ANKLE: 28,
  L_EAR: 7, R_EAR: 8,
};

export const EDGES = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [29, 31], [28, 30], [30, 32], [15, 19], [16, 20], [15, 17], [16, 18],
];

const SWAP = [[11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22],
  [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];

export const VIS_MIN = 0.45;
export const VIS_MIN_ANCHOR = 0.30;
export const TORSO_RATIO = 0.288;      // 躯干长 / 身高

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const norm = (v) => Math.hypot(v[0], v[1]);
const deg = (r) => (r * 180) / Math.PI;

function angle(u, v) {
  const nu = norm(u), nv = norm(v);
  if (nu < 1e-9 || nv < 1e-9) return NaN;
  const c = Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (nu * nv)));
  return deg(Math.acos(c));
}

const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];

/** 镜像还原：x -> 1-x + 左右对称点交换（解剖学左右复位） */
export function restoreMirror(pts, vis) {
  const p = pts.map(([x, y]) => [1 - x, y]);
  const v = vis ? vis.slice() : null;
  for (const [a, b] of SWAP) {
    [p[a], p[b]] = [p[b], p[a]];
    if (v) [v[a], v[b]] = [v[b], v[a]];
  }
  return { pts: p, vis: v };
}

/** 单个 pose 的指标。heightCm 用于 cm 换算（躯干 = 0.288 × 身高）。 */
export function frameMetrics(pts, vis, W, H, heightCm = 175, rollDeg = 0) {
  const P = pts, V = vis || pts.map(() => 1);
  const torsoCm = TORSO_RATIO * heightCm;

  const usable = (...idx) => {
    const v = idx.map((i) => V[i] ?? 1);
    return Math.min(v[0], v[1] ?? v[0]) >= VIS_MIN_ANCHOR &&
      v.reduce((a, b) => a + b, 0) / v.length >= VIS_MIN;
  };

  const shMid = mid(P[LM.L_SHOULDER], P[LM.R_SHOULDER]);
  const hipMid = mid(P[LM.L_HIP], P[LM.R_HIP]);
  const kneeMid = mid(P[LM.L_KNEE], P[LM.R_KNEE]);
  const earMid = mid(P[LM.L_EAR], P[LM.R_EAR]);

  const torsoPx = Math.hypot((shMid[0] - hipMid[0]) * W, (shMid[1] - hipMid[1]) * H);
  if (!(torsoPx > 1e-6)) return null;
  const cmPerPx = torsoCm / torsoPx;

  const m = { torso_px: torsoPx, cm_per_px: cmPerPx };

  // 上肢
  for (const [side, sh, el, wr] of [["L", 11, 13, 15], ["R", 12, 14, 16]]) {
    const ok = usable(sh, el, wr);
    m["elbow_" + side] = ok ? angle(sub(P[sh], P[el]), sub(P[wr], P[el])) : NaN;
    m["arm_elev_" + side] = ok ? angle(sub(P[el], P[sh]), sub(hipMid, P[sh])) : NaN;
  }
  const els = [m.elbow_L, m.elbow_R].filter(Number.isFinite);
  m.elbow_mean = els.length ? els.reduce((a, b) => a + b, 0) / els.length : NaN;
  m.elbow_min = els.length ? Math.min(...els) : NaN;
  const aer = [m.arm_elev_L, m.arm_elev_R].filter(Number.isFinite);
  m.arm_elev_mean = aer.length ? aer.reduce((a, b) => a + b, 0) / aer.length : NaN;
  m.arm_elev_max = aer.length ? Math.max(...aer) : NaN;
  m.arms_usable = els.length;

  // 下肢
  for (const [side, hp, kn, an] of [["L", 23, 25, 27], ["R", 24, 26, 28]]) {
    m["knee_" + side] = usable(hp, kn, an) ? angle(sub(P[hp], P[kn]), sub(P[an], P[kn])) : NaN;
  }
  const kns = [m.knee_L, m.knee_R].filter(Number.isFinite);
  m.knee_mean = kns.length ? kns.reduce((a, b) => a + b, 0) / kns.length : NaN;
  m.legs_usable = kns.length;

  // 躯干 / 颈背
  m.hip_angle = angle(sub(shMid, hipMid), sub(kneeMid, hipMid));
  m.hip_flex = 180 - m.hip_angle;
  m.torso_lean = angle(sub(shMid, hipMid), [0, -1]);   // 与竖直向上的夹角
  m.torso_lean_dir = Math.sign(shMid[0] - hipMid[0]);
  m.neck_back = angle(sub(earMid, shMid), sub(hipMid, shMid));

  // 肩线 / 髋线（[0,90] 稳定）
  const lineDeg = (a, b) => {
    const dx = Math.abs(a[0] - b[0]), dy = Math.abs(a[1] - b[1]);
    return dx < 1e-9 && dy < 1e-9 ? NaN : deg(Math.atan2(dy, dx));
  };
  // 扣掉手机残余倾角：支架歪了 2°，肩线就会一直"倾斜 2°"，规则会误报
  const roll = Number.isFinite(rollDeg) ? rollDeg : 0;
  m.shoulder_line_raw = lineDeg(P[LM.L_SHOULDER], P[LM.R_SHOULDER]);
  m.hip_line_raw = lineDeg(P[23], P[24]);
  m.shoulder_line = m.shoulder_line_raw - roll;
  m.hip_line = m.hip_line_raw - roll;
  m.roll_comp = roll;
  m.shoulder_tilt = Math.abs(P[12][1] - P[11][1]) * H * cmPerPx;

  // 高度关系（cm，正数 = 前者更高）
  const yCm = (a, b) => (P[b][1] - P[a][1]) * H * cmPerPx;
  m.wrist_above_shoulder = (yCm(15, 11) + yCm(16, 12)) / 2;
  m.wrist_above_elbow = (yCm(15, 13) + yCm(16, 14)) / 2;

  // 膝内扣：膝点相对髋-踝连线的水平偏移
  for (const [side, hp, kn, an] of [["L", 23, 25, 27], ["R", 24, 26, 28]]) {
    const [xh, yh] = P[hp], [xa, ya] = P[an], [xk, yk] = P[kn];
    const t = Math.abs(ya - yh) < 1e-6 ? 0 : (yk - yh) / (ya - yh);
    const line = xh + t * (xa - xh);
    const off = (xk - line) * W * cmPerPx;
    const sign = side === "L" ? -1 : 1;
    m["valgus_" + side] = Math.max(0, sign * off);
  }
  m.valgus_max = Math.max(m.valgus_L || 0, m.valgus_R || 0);

  // 前臂偏移（推举用）：肘→腕 与竖直向上夹角，左右取大
  const devs = [[13, 15], [14, 16]].map(([el, wr]) => angle(sub(P[wr], P[el]), [0, -1]))
    .filter(Number.isFinite);
  m.forearm_dev = devs.length ? Math.max(...devs) : NaN;

  // 站距 / 肩宽比（起势校验用）
  const shW = Math.abs(P[LM.L_SHOULDER][0] - P[LM.R_SHOULDER][0]);
  const knW = Math.abs(P[LM.L_KNEE][0] - P[LM.R_KNEE][0]);
  m.stance_ratio = shW > 1e-6 ? knW / shW : NaN;
  // 肩-耳距离（cm）：耸肩代偿的代理指标
  // 复用上面的 earMid / shMid（同一套关键点，避免重复声明）
  m.neck_len_cm = Math.hypot((earMid[0] - shMid[0]) * W, (earMid[1] - shMid[1]) * H) * cmPerPx;
  m.wrist_dy = Math.abs(P[15][1] - P[16][1]) * H * cmPerPx;   // 双手高度差（左右不同步）

  m.ankle_y = (P[27][1] + P[28][1]) / 2;
  m.knee_y = (P[25][1] + P[26][1]) / 2;
  m.hip_x = hipMid[0];
  m.knee_x = kneeMid[0];
  return m;
}

/** 坏帧过滤：torso_lean > 110° 物理上不成立（2D 翻转） */
export const TORSO_VALID_MAX = 110;

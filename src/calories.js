/* =========================================================
   动态卡路里积分引擎
   - 心率驱动：Keytel et al. (2005) 分段积分
   - 无心率：回退到现有的时长/组次估算
   - 边界保护：dt 截断 10s、kcalPerMin 下限 1.2
   ========================================================= */

/** dt 上限：断连恢复瞬间防数值暴涨 */
export const MAX_DT_S = 10;
/** 静息代谢下限，防止组间心率回落算出负数 */
export const MIN_KCAL_PER_MIN = 1.2;

export const DEFAULT_PROFILE = { sex: "male", weightKg: 70, age: 30 };

/**
 * Keytel et al. (2005) 每分钟千卡。
 * 男：(-55.0969 + 0.6309*hr + 0.1988*kg + 0.2017*age) / 4.184
 * 女：(-20.4022 + 0.4472*hr - 0.1263*kg + 0.0740*age) / 4.184
 */
export function kcalPerMin(hr, { sex = "male", weightKg = 70, age = 30 } = {}) {
  const h = Number(hr);
  if (!Number.isFinite(h) || h <= 0) return MIN_KCAL_PER_MIN;
  const w = Number.isFinite(+weightKg) && weightKg > 0 ? +weightKg : 70;
  const a = Number.isFinite(+age) && age > 0 ? +age : 30;
  const raw = sex === "female"
    ? (-20.4022 + 0.4472 * h - 0.1263 * w + 0.0740 * a) / 4.184
    : (-55.0969 + 0.6309 * h + 0.1988 * w + 0.2017 * a) / 4.184;
  return Math.max(MIN_KCAL_PER_MIN, raw);
}

/** 归一化用户档案，缺项走默认兜底 */
export function normalizeProfile(p = {}) {
  const sex = p.sex === "female" ? "female" : (p.sex === "male" ? "male" : (p.gender === "female" ? "female" : DEFAULT_PROFILE.sex));
  const weightKg = Number.isFinite(+p.weightKg) && +p.weightKg > 0
    ? +p.weightKg
    : (Number.isFinite(+p.weight) && +p.weight > 0 ? +p.weight : DEFAULT_PROFILE.weightKg);
  const age = Number.isFinite(+p.age) && +p.age > 0 ? Math.min(+p.age, 100) : DEFAULT_PROFILE.age;
  return { sex, weightKg, age };
}

/**
 * 心率卡路里积分器。
 * push(hr, atMs) 逐点喂入；每次返回累计 kcal。
 */
export function createCalorieEngine(profile) {
  const prof = normalizeProfile(profile);
  let kcal = 0;
  let lastAt = null;
  let sumHr = 0;
  let nHr = 0;
  let maxHr = 0;

  return {
    profile: prof,
    /** @param {number} hr @param {number} atMs */
    push(hr, atMs = Date.now()) {
      const h = Number(hr);
      if (!Number.isFinite(h) || h < 30 || h > 240) return kcal;

      if (lastAt != null) {
        let dt = (atMs - lastAt) / 1000;
        if (!Number.isFinite(dt) || dt <= 0) dt = 0;
        if (dt > MAX_DT_S) dt = MAX_DT_S;      // 防断连恢复暴涨
        // 用上一拍与当前拍均值做梯形积分，更平滑
        const rate = kcalPerMin(h, prof);
        kcal += rate * (dt / 60);
      }
      lastAt = atMs;

      sumHr += h;
      nHr += 1;
      if (h > maxHr) maxHr = h;
      return kcal;
    },
    /** 当前累计 */
    value() { return kcal; },
    avgHr() { return nHr ? Math.round(sumHr / nHr) : 0; },
    maxHr() { return maxHr; },
    samples() { return nHr; },
    reset() { kcal = 0; lastAt = null; sumHr = 0; nHr = 0; maxHr = 0; },
  };
}

/* ---------------- 无心率回退：沿用旧的时长/组次估算 ---------------- */

/** MET 近似：增肌 5.0 / 减脂 6.0 */
const MET = { fat: 6.0, muscle: 5.0 };

/**
 * 按时长估算千卡（无心率回退）。
 * kcal = MET * 3.5 * kg / 200 * minutes
 */
export function estimateKcalByDuration(minutes, profile = {}, goal = "muscle") {
  const { weightKg } = normalizeProfile(profile);
  const met = MET[goal] || MET.muscle;
  const m = Math.max(0, Number(minutes) || 0);
  return (met * 3.5 * weightKg / 200) * m;
}

/**
 * 按组次估算（没有时长时的兜底）。
 * 经验值：每组约 45 秒有效做功。
 */
export function estimateKcalBySets(sets, profile = {}, goal = "muscle") {
  const s = Math.max(0, Number(sets) || 0);
  return estimateKcalByDuration(s * 45 / 60, profile, goal);
}

/**
 * 汇总一次训练记录：
 * 有心率 → 用积分值 + ble 来源；否则按时长估算。
 * @returns {{calories_kcal:number, avg_hr:number, max_hr:number, hr_source:'ble'|'estimated'}}
 */
export function summarizeSession({ engine, minutes = 0, sets = 0, profile = {}, goal = "muscle" }) {
  const hasHr = engine && engine.samples && engine.samples() > 0;
  if (hasHr) {
    return {
      calories_kcal: Math.round(engine.value()),
      avg_hr: engine.avgHr(),
      max_hr: engine.maxHr(),
      hr_source: "ble",
    };
  }
  const kcal = minutes > 0 ? estimateKcalByDuration(minutes, profile, goal)
                           : estimateKcalBySets(sets, profile, goal);
  return {
    calories_kcal: Math.round(kcal),
    avg_hr: 0,
    max_hr: 0,
    hr_source: "estimated",
  };
}

/* ---------------- 心率分区 / 过快预警 ---------------- */

/** 估算最大心率：220 - 年龄（没填年龄按 30 岁） */
export function maxHeartRate(age) {
  const a = Number.isFinite(+age) && +age > 0 ? Math.min(+age, 100) : DEFAULT_PROFILE.age;
  return 220 - a;
}

/** 心率区间（%HRmax）：热身 / 燃脂 / 有氧 / 无氧 / 极限 */
export const HR_ZONES = [
  { key: "warmup", min: 0.50, max: 0.60 },
  { key: "fatburn", min: 0.60, max: 0.70 },
  { key: "aerobic", min: 0.70, max: 0.80 },
  { key: "anaerobic", min: 0.80, max: 0.90 },
  { key: "max", min: 0.90, max: 1.50 },
];

/**
 * 判断当前心率处于哪个区间、是否过快。
 * @param {number} hr 当前心率
 * @param {number} age 年龄
 * @returns {{zone:string, pct:number, maxHr:number, level:"low"|"ok"|"high"|"danger"}}
 *   level: low=偏低于热身, ok=正常, high=偏高(无氧), danger=超过 90% 上限
 */
export function hrZone(hr, age) {
  const maxHr = maxHeartRate(age);
  const h = Number(hr);
  if (!Number.isFinite(h) || h <= 0) {
    return { zone: "none", pct: 0, maxHr, level: "ok" };
  }
  const pct = h / maxHr;
  let zone = "warmup";
  if (pct >= 0.90) zone = "max";
  else if (pct >= 0.80) zone = "anaerobic";
  else if (pct >= 0.70) zone = "aerobic";
  else if (pct >= 0.60) zone = "fatburn";
  else zone = "warmup";

  let level = "ok";
  if (pct >= 0.90) level = "danger";
  else if (pct >= 0.80) level = "high";
  return { zone, pct: Math.round(pct * 100), maxHr, level };
}

/**
 * 持续过快判定：需要在阈值以上维持一段时间才报警，避免瞬时抖动。
 */
export function createHrWatch(age) {
  let overSince = null;
  const DANGER_MS = 8000;     // 超 90% 持续 8 秒才判 danger
  const HIGH_MS = 15000;      // 超 80% 持续 15 秒判 high
  let last = { zone: "none", pct: 0, maxHr: maxHeartRate(age), level: "ok" };

  return {
    maxHr: maxHeartRate(age),
    /** @param {number} hr @param {number} atMs */
    push(hr, atMs = Date.now()) {
      const z = hrZone(hr, age);
      last = z;
      if (z.level === "danger") {
        if (overSince == null) overSince = atMs;
        if (atMs - overSince < DANGER_MS) last = { ...z, level: "high" };
      } else if (z.level === "high") {
        if (overSince == null) overSince = atMs;
        if (atMs - overSince < HIGH_MS) last = { ...z, level: "ok" };
      } else {
        overSince = null;
      }
      return last;
    },
    current() { return last; },
    reset() { overSince = null; last = { zone: "none", pct: 0, maxHr: maxHeartRate(age), level: "ok" }; },
  };
}

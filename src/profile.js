// 身体档案 + 每日打卡持久化（纯函数，localStorage 可注入以便单测）

export const PROFILE_KEY = "js_profile";
export const CHECKIN_KEY = "js_checkins";

/** 性别/身高/体重/目标；身高体重非数字时返回 null */
export const LIMITS = {
  height: { min: 140, max: 220, step: 1, def: 175 },
  weight: { min: 35, max: 150, step: 1, def: 70 },
  bodyFat: { min: 5, max: 50, step: 0.5, defMale: 18, defFemale: 24 },
  age: { min: 10, max: 100, step: 1, def: 30 },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function normalizeProfile(raw = {}) {
  const height = Number(raw.height);
  const weight = Number(raw.weight);
  const bf = Number(raw.bodyFat);
  const gender = raw.gender === "female" ? "female" : raw.gender === "male" ? "male" : "";
  const ageNum = Number(raw.age);
  const goal = raw.goal === "fat" ? "fat" : raw.goal === "muscle" ? "muscle" : "";
  const L = LIMITS;
  return {
    gender,
    height: Number.isFinite(height) ? clamp(height, L.height.min, L.height.max) : null,
    weight: Number.isFinite(weight) ? clamp(weight, L.weight.min, L.weight.max) : null,
    // 体脂率：缺省按性别给默认值（男 18% / 女 24%），越界夹紧
    bodyFat: Number.isFinite(bf)
      ? Math.round(clamp(bf, L.bodyFat.min, L.bodyFat.max) * 2) / 2
      : (gender === "female" ? L.bodyFat.defFemale : gender === "male" ? L.bodyFat.defMale : null),
    // 年龄：用于心率上限判断（220 - 年龄），没填就是 null
    age: Number.isFinite(ageNum) && ageNum > 0
      ? Math.round(clamp(ageNum, L.age.min, L.age.max))
      : null,
    goal,
  };
}

/** 步进：返回夹紧后的新值（支持 long-press 连续加减时反复调用） */
export function stepValue(field, current, dir) {
  const L = LIMITS[field];
  if (!L) return current;
  const base = Number.isFinite(current) ? current : (field === "bodyFat" ? L.defMale : L.def);
  const next = base + dir * L.step;
  const v = clamp(next, L.min, L.max);
  return field === "bodyFat" ? Math.round(v * 2) / 2 : Math.round(v);
}

/** BMI = kg / m²，保留一位小数 */
export function calcBmi(profile) {
  const p = normalizeProfile(profile);
  if (!p.height || !p.weight) return null;
  const m = p.height / 100;
  return Math.round((p.weight / (m * m)) * 10) / 10;
}

/** 体脂率分档（男 / 女标准不同，按 ACE 常用区间） */
export function bodyFatLabel(bodyFat, gender) {
  if (!Number.isFinite(bodyFat)) return "";
  const male = gender !== "female";
  const [low, normal, high] = male ? [10, 20, 25] : [18, 28, 33];
  if (bodyFat < low) return "偏低";
  if (bodyFat <= normal) return "正常";
  if (bodyFat <= high) return "偏高";
  return "偏高较多";
}

/**
 * 体型评估：BMI × 体脂率 联合判断。
 * 单看 BMI 会把「体重正常但体脂 28%」这种隐性肥胖判成标准，所以两者一起看。
 * 返回 { label, tone, detail, advice }
 */
export function assessBody({ bmi, bodyFat, gender, goal } = {}) {
  if (!Number.isFinite(bmi)) return null;
  const hasFat = Number.isFinite(bodyFat);
  const fatText = hasFat ? bodyFatLabel(bodyFat, gender) : "";
  const fatHigh = fatText === "偏高";
  const fatVeryHigh = fatText === "偏高较多";
  const fatLow = fatText === "偏低";
  // 体脂不高（偏低或正常）：BMI 偏高多半来自肌肉量，不能机械判超重
  const leanByFat = hasFat && (fatLow || fatText === "正常");
  const g = goal === "fat" ? "fat" : goal === "muscle" ? "muscle" : "default";
  // 肌肉型 / 壮实型：建议随当前目标模式走，避免和「增肌」模式打架
  const leanAdvice = {
    muscle: "体脂不高，按增肌模式继续加重量——BMI 偏高主要是肌肉贡献",
    fat: "体脂已在理想区间，不必再减；建议转增肌或维持，砍掉长时间有氧",
    default: "按力量训练继续，这里的 BMI 偏高多半来自肌肉量，不用掉秤",
  }[g];
  const bulkyAdvice = {
    muscle: "力量基础不错，继续加重量；BMI 数字不用太在意",
    fat: "体脂控制得可以，建议维持或转增肌，别再追求掉秤",
    default: "按力量训练继续，注意关节保护与动作质量",
  }[g];

  let label, tone, detail;

  if (bmi < 18.5) {
    label = fatLow ? "偏瘦" : "偏瘦";
    tone = "warn";
    detail = hasFat
      ? `BMI ${bmi} 偏低，体脂 ${bodyFat}% ${fatLow ? "也偏低" : "尚可"}`
      : `BMI ${bmi} 偏低`;
    return { label, tone, detail, advice: "先把体重吃上去，练大肌群，别急着减脂" };
  }

  if (bmi < 24) {
    if (fatHigh || fatVeryHigh) {
      label = "隐性肥胖";
      tone = "warn";
      detail = `BMI ${bmi} 正常，但体脂 ${bodyFat}% 偏高`;
      return { label, tone, detail, advice: "体重不用减，但要减脂增肌：多做复合动作 + 控制精制碳水" };
    }
    if (fatLow) {
      label = "紧实型";
      tone = "good";
      detail = `BMI ${bmi} 正常，体脂 ${bodyFat}% 偏低，肌肉占比高`;
      return { label, tone, detail, advice: "状态不错，按增肌模式继续加重量" };
    }
    label = "标准";
    tone = "good";
    detail = hasFat ? `BMI ${bmi} 正常，体脂 ${bodyFat}% ${bodyFatLabel(bodyFat, gender)}` : `BMI ${bmi} 正常`;
    return { label, tone, detail, advice: "维持现状，按目标练力量或做有氧都行" };
  }

  if (bmi < 28) {
    // 体脂不高 → 肌肉型，不判超重、不劝减脂
    if (leanByFat) {
      return {
        label: "肌肉型", tone: "good",
        detail: `BMI ${bmi} 偏高，但体脂 ${bodyFat}% ${fatText}，属于肌肉量高的体型`,
        advice: leanAdvice,
      };
    }
    if (fatVeryHigh) {
      return {
        label: "肥胖倾向", tone: "warn",
        detail: `BMI ${bmi} 超重，体脂 ${bodyFat}% 偏高较多`,
        advice: "减脂模式：轻哑铃多组数 + 每周 3 次有氧",
      };
    }
    return {
      label: "超重", tone: "warn",
      detail: hasFat ? `BMI ${bmi} 超重，体脂 ${bodyFat}% ${fatText}` : `BMI ${bmi} 超重（未填体脂，也可能是肌肉量高）`,
      advice: hasFat ? "减脂模式：轻哑铃多组数 + 每周 3 次有氧" : "先补上体脂率再判断：BMI 偏高也可能是肌肉量高，别急着减脂",
    };
  }

  // BMI ≥ 28：体脂不高时按壮实处理，而不是一律判肥胖
  if (leanByFat) {
    return {
      label: "壮实型", tone: "good",
      detail: `BMI ${bmi} 高，但体脂 ${bodyFat}% ${fatText}，肌肉量大`,
      advice: bulkyAdvice,
    };
  }

  label = "肥胖";
  tone = "danger";
  detail = hasFat ? `BMI ${bmi} 肥胖，体脂 ${bodyFat}%` : `BMI ${bmi} 肥胖`;
  return { label, tone, detail, advice: "先从饮食和快走开始，力量训练选轻重量保护关节" };
}

/** 中国成人 BMI 分档（用于给一句人话判断） */
export function bmiLabel(bmi) {
  if (bmi == null) return "";
  if (bmi < 18.5) return "偏瘦";
  if (bmi < 24) return "正常";
  if (bmi < 28) return "偏胖";
  return "肥胖";
}

export function isProfileComplete(profile) {
  const p = normalizeProfile(profile);
  return !!(p.gender && p.height && p.weight && p.goal);
}

// ---------------------------------------------------------------- 打卡
const ymd = (d = new Date()) => {
  const t = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return t.toISOString().slice(0, 10);
};

export function normalizeRecord(raw = {}) {
  const rec = {
    date: raw.date || ymd(),
    planId: raw.planId || "free",
    title: raw.title || "自由单练",
    minutes: Math.max(0, Math.round(Number(raw.minutes) || 0)),
    sets: Math.max(0, Math.round(Number(raw.sets) || 0)),
    reps: Math.max(0, Math.round(Number(raw.reps) || 0)),
    muscles: Array.isArray(raw.muscles) ? raw.muscles.filter(Boolean) : [],
    at: raw.at || new Date().toISOString(),
  };
  // 卡路里与心率：只在真实存在时写入，旧记录不受影响
  const kcal = Number(raw.calories_kcal);
  if (Number.isFinite(kcal) && kcal > 0) rec.calories_kcal = Math.round(kcal);
  const avg = Number(raw.avg_hr);
  if (Number.isFinite(avg) && avg > 0) rec.avg_hr = Math.round(avg);
  const max = Number(raw.max_hr);
  if (Number.isFinite(max) && max > 0) rec.max_hr = Math.round(max);
  if (raw.hr_source === "ble" || raw.hr_source === "estimated") rec.hr_source = raw.hr_source;
  return rec;
}

export function addRecord(list, record) {
  const arr = Array.isArray(list) ? list.slice() : [];
  const rec = normalizeRecord(record);
  if (rec.sets <= 0) return arr;      // 一组都没完成 = 无效记录，直接丢弃
  arr.unshift(rec);
  // 只保留最近 500 条，避免 localStorage 无限增长
  return arr.slice(0, 500);
}

export function todayRecords(list, day = ymd()) {
  return (list || []).filter((r) => r.date === day);
}

/** 本周（周一起）7 天里哪些天有打卡 */
export function weekDots(list, now = new Date()) {
  const cur = new Date(now);
  const dow = (cur.getDay() + 6) % 7;           // 周一 = 0
  const monday = new Date(cur);
  monday.setDate(cur.getDate() - dow);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const key = ymd(d);
    const hit = (list || []).some((r) => r.date === key);
    days.push({ date: key, label: "一二三四五六日"[i], hit, isToday: key === ymd(now) });
  }
  return days;
}

/** 月历矩阵：返回该月的周数组，每格 { date, day, inMonth, hit, isToday } */
export function monthMatrix(list, year, month, now = new Date()) {
  const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const hitSet = new Set((list || []).map((r) => r.date));
  const todayKey = ymd(now);
  const first = new Date(year, month - 1, 1);
  const startDow = (first.getDay() + 6) % 7;          // 周一 = 0
  const daysInMonth = new Date(year, month, 0).getDate();

  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push({ empty: true, key: `pad-${i}` });
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${monthKey(first)}-${String(d).padStart(2, "0")}`;
    cells.push({ day: d, date, hit: hitSet.has(date), isToday: date === todayKey });
  }
  while (cells.length % 7 !== 0) cells.push({ empty: true, key: `pad-${cells.length}` });

  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** 某天的所有记录 */
export function recordsOn(list, date) {
  return (list || []).filter((r) => r.date === date);
}

/** 某天合计 */
export function dayTotals(list, date) {
  const arr = recordsOn(list, date);
  return {
    minutes: arr.reduce((a, r) => a + (r.minutes || 0), 0),
    sets: arr.reduce((a, r) => a + (r.sets || 0), 0),
    reps: arr.reduce((a, r) => a + (r.reps || 0), 0),
    count: arr.length,
  };
}

/** 累计统计 */
export function totals(list) {
  const arr = list || [];
  return {
    days: new Set(arr.map((r) => r.date)).size,
    minutes: arr.reduce((a, r) => a + (r.minutes || 0), 0),
    sets: arr.reduce((a, r) => a + (r.sets || 0), 0),
    reps: arr.reduce((a, r) => a + (r.reps || 0), 0),
  };
}

/** 某天练过的部位标签 */
export function musclesOfDay(list, day = ymd()) {
  const set = new Set();
  for (const r of todayRecords(list, day)) (r.muscles || []).forEach((m) => set.add(m));
  return [...set];
}

export { ymd };

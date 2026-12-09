// 主页 / 打卡 / 我的 —— 视图层（与姿态引擎解耦，只通过回调进入训练）
import { EXERCISES, PARTS, GOALS, DEFAULT_GOAL, exercisesByPart, paramsFor, getExercise } from "./plans.js";
import { t, getLang, exerciseName, exerciseMuscles, partLabel, weekHeader, monthTitle, dayLabel } from "./i18n.js";
import {
  PROFILE_KEY, CHECKIN_KEY, LIMITS, normalizeProfile, calcBmi, bmiLabel, isProfileComplete,
  addRecord, totals, musclesOfDay, monthMatrix, recordsOn, dayTotals, ymd, stepValue, assessBody,
} from "./profile.js";

const $ = (id) => document.getElementById(id);

export function readProfile() {
  try {
    const raw = JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}");
    const p = normalizeProfile(raw);
    if (!p.goal) p.goal = DEFAULT_GOAL;      // 默认按增肌出参数，用户可改
    return p;
  } catch { return normalizeProfile({ goal: DEFAULT_GOAL }); }
}
export function writeProfile(p) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(normalizeProfile(p)));
}
export function readCheckins() {
  try {
    const v = JSON.parse(localStorage.getItem(CHECKIN_KEY) || "[]");
    return Array.isArray(v) ? v.filter((r) => (r.sets || 0) > 0) : [];
  } catch { return []; }
}
export function pushCheckin(rec) {
  const list = addRecord(readCheckins(), rec);
  localStorage.setItem(CHECKIN_KEY, JSON.stringify(list));
  return list;
}

/** 中文肌群名 → 当前语言（按 EXERCISE_I18N 反查） */
function localizeMuscle(zhName) {
  const lang = getLang();
  if (lang === "zh") return zhName;
  for (const id of Object.keys(EXERCISES)) {
    const idx = (EXERCISES.find((e) => e.id === id)?.muscles || []).indexOf(zhName);
    if (idx < 0) continue;
    const out = exerciseMuscles(id, lang, []);
    if (out[idx]) return out[idx];
  }
  return zhName;
}

// 动作示范资源（由 main.js 注入 rules.json 的 demo，避免 home.js 直接依赖规则文件）
let demo3dMap = {};
export function setDemo3d(map) { demo3dMap = map || {}; }
function rules3d(id) { return demo3dMap[id] || null; }

/** 豆腐块里的轻量 SVG 白模循环动画（按部位给不同轨迹） */
export function thumbSvg(part) {
  if (part === "upper") {
    return `<svg class="thumb-fig" viewBox="0 0 100 100" aria-hidden="true">
      <g class="tf-body">
        <circle cx="50" cy="26" r="7" />
        <path d="M50 33 v18 M50 40 L38 34 M50 40 L62 34 M50 51 L42 70 M50 51 L58 70" />
      </g>
      <g class="tf-arm"><path d="M38 34 L30 22 M62 34 L70 22" /></g>
      <circle class="tf-muscle" cx="44" cy="42" r="3.2" />
      <circle class="tf-muscle" cx="56" cy="42" r="3.2" />
    </svg>`;
  }
  if (part === "core") {
    return `<svg class="thumb-fig" viewBox="0 0 100 100" aria-hidden="true">
      <g class="tf-twist">
        <circle cx="50" cy="24" r="7" />
        <path d="M50 31 v20 M50 38 L36 46 M50 38 L64 46 M50 51 L40 72 M50 51 L60 72" />
      </g>
      <circle class="tf-muscle" cx="46" cy="44" r="3.2" />
      <circle class="tf-muscle" cx="54" cy="44" r="3.2" />
    </svg>`;
  }
  // 下肢（默认）：深蹲轨迹
  return `<svg class="thumb-fig" viewBox="0 0 100 100" aria-hidden="true">
    <g class="tf-squat">
      <circle cx="50" cy="24" r="7" />
      <path d="M50 31 v20 M50 51 L36 66 L36 84 M50 51 L64 66 L64 84 M50 38 L40 46 M50 38 L60 46" />
    </g>
    <circle class="tf-muscle" cx="40" cy="66" r="3.2" />
    <circle class="tf-muscle" cx="60" cy="66" r="3.2" />
  </svg>`;
}

let activePart = "all";
let handlers = {};
let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth() + 1;
let pickedDate = null;

/** 动作图标：按部位给对应内联 SVG symbol */
function partIcon(part) {
  if (part === "upper") return "ic-rowing";
  if (part === "core") return "ic-gymnastics";
  return "ic-body";
}

// ---------------------------------------------------------------- 主页动作列表
export function renderPlans() {
  const list = $("plan-list");
  if (!list) return;
  const profile = readProfile();
  const goal = profile.goal || DEFAULT_GOAL;
  const items = exercisesByPart(activePart);

  const lang = getLang();
  list.innerHTML = items.map((ex) => {
    const p = paramsFor(ex.id, goal);
    const thumb = rules3d(ex.id)?.image || "";
    const nm = exerciseName(ex.id, lang, ex.cn);
    const ms = exerciseMuscles(ex.id, lang, ex.muscles).join(" · ");
    const meta = `${ms} · ${p.sets}${t("common.sets")}×${p.reps}${t("common.reps")} · ${t("common.rest")}${p.restS}${t("common.sec")}`;
    return `
    <div class="plan-card" data-ex="${ex.id}">
      <div class="pc-left">
        <h3 class="pc-name">${nm}</h3>
        <div class="pc-meta">${meta}</div>
        <div class="pc-actions">
          <button class="pc-start" data-start="${ex.id}">${t("home.start")}</button>
        </div>
      </div>
      <button class="pc-thumb" data-action="demo" data-demo="${ex.id}" aria-label="${nm} ${t("demo.title")}">
        <img src="${thumb}" alt="${nm}" class="thumb-img" loading="lazy" decoding="async" />
        <span class="thumb-play" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M9 7.5v9l7.5-4.5z" fill="currentColor"/></svg>
        </span>
      </button>
    </div>`;
  }).join("");

  list.querySelectorAll("[data-start]").forEach((b) =>
    b.addEventListener("click", () => handlers.onStartExercise?.(b.dataset.start, goal)));
  list.querySelectorAll("[data-demo]").forEach((b) =>
    b.addEventListener("click", () => handlers.onDemo?.(b.dataset.demo)));

  renderWeekStats();
}

/** 本周状态 bento：本周组数 / 分钟 / 估算千卡 / AI 纠错组数 */
export function renderWeekStats() {
  const list = readCheckins();
  const now = new Date();
  const day = (now.getDay() + 6) % 7;                 // 周一为 0
  const monday = new Date(now.getTime() - day * 86400000);
  const from = ymd(monday);
  const week = list.filter((r) => r.date >= from);
  const sets = week.reduce((a, r) => a + (r.sets || 0), 0);
  const mins = week.reduce((a, r) => a + (r.minutes || 0), 0);
  // 千卡：优先汇总打卡里记录的真实值（BLE 心率积分），无记录的条目按时长兜底
  const realKcal = week.reduce((a, r) => a + (Number(r.calories_kcal) || 0), 0);
  const estKcal = week
    .filter((r) => !Number(r.calories_kcal))
    .reduce((a, r) => a + (r.minutes || 0) * 7.2, 0);  // 哑铃循环约 7 kcal/min
  const kcal = Math.round(realKcal + estKcal);
  const aiSets = week.filter((r) => r.ai !== false).length;

  const setTxt = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  setTxt("wb-sets", sets);
  setTxt("wb-min", mins);
  setTxt("wb-kcal", kcal);
  setTxt("wb-ai", aiSets ? aiSets : "--");

  const p = readProfile();
  setTxt("wb-title", t("home.weekStatus"));
  setTxt("wb-mode", t((p.goal || DEFAULT_GOAL) === "fat" ? "goal.fatMode" : "goal.muscleMode"));
  const pill = $("wb-kcal-pill");
  if (pill) pill.textContent = `${kcal} ${t("common.kcalShort")}`;
  setTxt("wb-sets-l", t("common.sets"));
  setTxt("wb-min-l", t("common.minShort"));
  setTxt("wb-kcal-l", t("common.kcalShort"));
  setTxt("wb-ai-l", t("home.aiShort"));
}

/** 顶部目标提示条 */
export function renderGoalBanner() {
  const p = readProfile();
  const g = GOALS[p.goal || DEFAULT_GOAL];
  const el = $("goal-banner");
  if (!el) return;
  const lang = getLang();
  const hintKey = (p.goal || DEFAULT_GOAL) === "fat" ? "goal.fatHint" : "goal.muscleHint";
  el.innerHTML = `<svg class="ic"><use href="#ic-tips"></use></svg>`
    + `<span class="gb-hint">${t(hintKey)}</span>`;
}

// ---------------------------------------------------------------- 打卡月历
export function renderCheckin() {
  const list = readCheckins();
  const grid = $("cal-grid");
  if (!grid) return;

  $("cal-title").textContent = monthTitle(calYear, calMonth, getLang());
  const weeks = monthMatrix(list, calYear, calMonth);
  const head = `<div class="cal-row cal-head">${weekHeader(getLang()).map((d) => `<span>${d}</span>`).join("")}</div>`;
  const body = weeks.map((w) => `<div class="cal-row">${w.map((c) =>
    c.empty ? "<span></span>"
      : `<button class="cal-day ${c.hit ? "hit" : ""} ${c.isToday ? "today" : ""} ${pickedDate === c.date ? "picked" : ""}" data-date="${c.date}">${c.day}</button>`
  ).join("")}</div>`).join("");
  grid.innerHTML = head + body;

  grid.querySelectorAll("[data-date]").forEach((b) =>
    b.addEventListener("click", () => { pickedDate = b.dataset.date; renderCheckin(); }));

  const tt = totals(list);
  $("st-days").textContent = tt.days;
  $("st-min").textContent = tt.minutes;
  $("st-sets").textContent = tt.sets;

  // 选中日期（默认今天）的记录
  const day = pickedDate || ymd();
  const d = dayTotals(list, day);
  $("cal-day-title").textContent = day === ymd()
    ? t("checkin.todayLine", { sets: d.sets, min: d.minutes })
    : t("checkin.dayLine", { date: dayLabel(day, getLang()), sets: d.sets, min: d.minutes });
  const ms = [...new Set(recordsOn(list, day).flatMap((r) => r.muscles || []))];
  $("today-muscles").innerHTML = ms.length
    ? ms.map((m) => `<span class="tag">${localizeMuscle(m)}</span>`).join("")
    : `<span class="mini">${t("checkin.noRecord")}</span>`;

  $("history-list").innerHTML = (recordsOn(list, day).length ? recordsOn(list, day) : list.slice(0, 30))
    .map((r) => `
      <div class="hist-item">
        <div>
          <div class="hi-main">${r.title}</div>
          <div class="hi-sub">${r.minutes} 分钟 · ${r.sets} 组 · ${r.reps} 次</div>
        </div>
        <span class="hi-date">${r.date === ymd() ? t("checkin.today") : dayLabel(r.date, getLang())}</span>
      </div>`).join("") || `<p class="mini">${t("checkin.empty")}</p>`;
}

export function shiftMonth(delta) {
  let m = calMonth + delta, y = calYear;
  if (m < 1) { m = 12; y -= 1; }
  if (m > 12) { m = 1; y += 1; }
  calYear = y; calMonth = m;
  renderCheckin();
}

// ---------------------------------------------------------------- 我的（点选式）
export function renderProfile() {
  const p = readProfile();
  const bmi = calcBmi(p);

  // 性别 / 目标胶囊
  document.querySelectorAll("[data-gender]").forEach((b) =>
    b.classList.toggle("on", b.dataset.gender === (p.gender || "")));
  document.querySelectorAll("[data-goal]").forEach((b) =>
    b.classList.toggle("on", b.dataset.goal === (p.goal || DEFAULT_GOAL)));

  // 身高 / 体重胶囊 + 当前值
  document.querySelectorAll("[data-height]").forEach((b) =>
    b.classList.toggle("on", Number(b.dataset.height) === p.height));
  document.querySelectorAll("[data-weight]").forEach((b) =>
    b.classList.toggle("on", Number(b.dataset.weight) === p.weight));

  // 引擎读的是 #height（已从设置页移除，改为档案唯一来源）
  const hb = $("height");
  if (hb && Number.isFinite(p.height)) hb.value = String(p.height);

  const ageEl = $("pf-age-val");
  if (ageEl) ageEl.textContent = p.age ?? "--";
  const hmEl = $("pf-hrmax");
  if (hmEl) hmEl.textContent = p.age ? `${220 - p.age} bpm` : "--";

  $("pf-height-val").textContent = p.height ?? "--";
  $("pf-weight-val").textContent = p.weight ?? "--";
  $("pf-fat-val").textContent = Number.isFinite(p.bodyFat) ? p.bodyFat.toFixed(1) : "--";
  $("pf-bmi").textContent = bmi ?? "--";
  $("pf-bmi-note").textContent = bmi
    ? `${assessName(assessBody({ bmi, bodyFat: p.bodyFat, gender: p.gender, goal: p.goal })?.label || bmiLabel(bmi))}`
      + ` · ${t("goal.current", { goal: t((p.goal || DEFAULT_GOAL) === "fat" ? "goal.fat" : "goal.muscle") })}`
    : t("me.autoCalc");

  renderAssess(p, bmi);
  if (p.height) $("height").value = p.height;
}

const ASSESS_I18N = {
  zh: { "偏瘦": "偏瘦", "紧实型": "紧实型", "标准": "标准", "隐性肥胖": "隐性肥胖", "超重": "超重", "肥胖倾向": "肥胖倾向", "肥胖": "肥胖", "肌肉型": "肌肉型", "壮实型": "壮实型" },
  en: { "偏瘦": "Underweight", "紧实型": "Lean & strong", "标准": "Balanced", "隐性肥胖": "Skinny-fat", "超重": "Overweight", "肥胖倾向": "Obese trend", "肥胖": "Obese", "肌肉型": "Muscular", "壮实型": "Solid build" },
};
const ASSESS_ADVICE = {
  zh: {
    "偏瘦": "先把体重吃上去，练大肌群，别急着减脂",
    "紧实型": "状态不错，按增肌模式继续加重量",
    "标准": "维持现状，按目标练力量或做有氧都行",
    "隐性肥胖": "体重不用减，但要减脂增肌：多做复合动作 + 控制精制碳水",
    "超重": "减脂模式：轻哑铃多组数 + 每周 3 次有氧",
    "肥胖倾向": "减脂模式：轻哑铃多组数 + 每周 3 次有氧",
    "肥胖": "先从饮食和快走开始，力量训练选轻重量保护关节",
    "肌肉型": {
      muscle: "体脂不高，按增肌模式继续加重量——BMI 偏高主要是肌肉贡献",
      fat: "体脂已在理想区间，不必再减；建议转增肌或维持，砍掉长时间有氧",
      default: "按力量训练继续，这里的 BMI 偏高多半来自肌肉量，不用掉秤",
    },
    "壮实型": {
      muscle: "力量基础不错，继续加重量；BMI 数字不用太在意",
      fat: "体脂控制得可以，建议维持或转增肌，别再追求掉秤",
      default: "按力量训练继续，注意关节保护与动作质量",
    },
  },
  en: {
    "偏瘦": "Eat more and train big muscle groups first — don't cut yet",
    "紧实型": "Solid shape — keep adding weight in build mode",
    "标准": "Hold this — train strength or cardio as you like",
    "隐性肥胖": "Weight is fine, but lose fat and build muscle: compound lifts + fewer refined carbs",
    "超重": "Cut mode: lighter dumbbells, more sets, 3 cardio sessions a week",
    "肥胖倾向": "Cut mode: lighter dumbbells, more sets, 3 cardio sessions a week",
    "肥胖": "Start with diet and brisk walking; use light weights to protect joints",
    "肌肉型": {
      muscle: "Body fat is low — keep adding weight in build mode; that BMI is mostly muscle",
      fat: "Fat is already in range — don't cut further; switch to building or maintenance and drop the long cardio",
      default: "Keep training for strength; the high BMI here is mostly muscle, not fat to lose",
    },
    "壮实型": {
      muscle: "Solid base — keep adding weight, don't worry about the BMI number",
      fat: "Fat is well controlled; maintain or build, stop chasing the scale",
      default: "Keep training for strength, watch joint care and rep quality",
    },
  },
};

export function assessName(label) {
  return (ASSESS_I18N[getLang()] || ASSESS_I18N.zh)[label] || label;
}
export function assessAdvice(label, goal) {
  const v = (ASSESS_ADVICE[getLang()] || ASSESS_ADVICE.zh)[label];
  if (!v) return "";
  if (typeof v === "string") return v;
  const g = goal === "fat" ? "fat" : goal === "muscle" ? "muscle" : "default";
  return v[g] || v.default || "";
}
function assessLabelOf(bmi, profile) {
  return assessName(assessBody({ bmi, bodyFat: profile.bodyFat, gender: profile.gender, goal: profile.goal })?.label || bmiLabel(bmi));
}

/** 体型评估（BMI × 体脂率） */
export function renderAssess(profile, bmi) {
  const a = assessBody({ bmi, bodyFat: profile.bodyFat, gender: profile.gender, goal: profile.goal });
  const tag = $("assess-tag");
  if (!tag) return;
  if (!a) {
    tag.textContent = "--";
    tag.className = "assess-tag";
    $("assess-detail").textContent = t("me.assessEmpty");
    $("assess-advice").textContent = "";
    return;
  }
  tag.textContent = assessName(a.label);
  tag.className = "assess-tag " + a.tone;
  const bf = Number.isFinite(profile.bodyFat) ? profile.bodyFat.toFixed(1) : null;
  $("assess-detail").textContent = bf
    ? `BMI ${bmi} · ${t("me.bodyFat")} ${bf}%`
    : `BMI ${bmi}`;
  $("assess-advice").textContent = assessAdvice(a.label, profile.goal);
}

/** 点选后立即保存 + 重算 + 刷新主页参数 */
export function applyProfileChange(patchObj) {
  const cur = readProfile();
  const next = normalizeProfile({ ...cur, ...patchObj });
  if (!next.goal) next.goal = DEFAULT_GOAL;
  writeProfile(next);
  if (next.height) $("height").value = next.height;
  renderProfile();
  renderPlans();
  renderGoalBanner();
  renderGreeting();
  return next;
}

export function renderGreeting() {
  const p = readProfile();
  const h = new Date().getHours();
  const partKey = h < 5 ? "home.night" : h < 11 ? "home.morning" : h < 14 ? "home.noon" : h < 18 ? "home.afternoon" : "home.evening";
  const el = $("home-hi");
  if (!el) return;
  if (!isProfileComplete(p)) {
    el.textContent = `${t(partKey)} · ${t("home.emptyProfile")}`;
    return;
  }
  const bmi = calcBmi(p);
  const a = assessBody({ bmi, bodyFat: p.bodyFat, gender: p.gender, goal: p.goal });
  el.textContent = `${t(partKey)} · BMI ${bmi} ${assessName(a ? a.label : bmiLabel(bmi))}`
    + ` · ${t("goal.target", { goal: t(p.goal === "fat" ? "goal.fat" : "goal.muscle") })}`;
}

/** 切换 训练/打卡/我的（同时更新顶部大标题） */
export function switchTab(name) {
  const titles = { train: t("home.train"), checkin: t("home.checkin"), me: t("home.me") };
  document.querySelectorAll(".tab-panel").forEach((el) => {
    el.classList.toggle("hidden", el.dataset.tab !== name);
  });
  document.querySelectorAll(".tb").forEach((el) => {
    el.classList.toggle("on", el.dataset.tabBtn === name);
  });
  const titleEl = $("home-title");
  if (titleEl) titleEl.textContent = titles[name] || t("home.train");
  renderGreeting();                    // 顶栏问候语在所有 tab 上都要跟着语言刷新
  if (name === "train") { renderGoalBanner(); renderPlans(); }
  if (name === "checkin") renderCheckin();
  if (name === "me") renderProfile();
}

export function setFilter(part) {
  activePart = part || "all";
  document.querySelectorAll("#plan-filters .chip").forEach((el) => {
    el.classList.toggle("on", el.dataset.filter === activePart);
  });
  renderPlans();
}

export function initHome(h) {
  handlers = h || {};
  document.querySelectorAll("#plan-filters .chip").forEach((el) => {
    el.addEventListener("click", () => setFilter(el.dataset.filter));
  });
  document.querySelectorAll(".tb").forEach((el) => {
    el.addEventListener("click", () => switchTab(el.dataset.tabBtn));
  });

  // 点选式档案：一点即存
  document.querySelectorAll("[data-gender]").forEach((b) =>
    b.addEventListener("click", () => {
      const cur = readProfile();
      const next = { gender: b.dataset.gender };
      // 体脂率还没手动改过（等于任一性别的默认值）→ 跟着性别切默认值
      const defaults = [LIMITS.bodyFat.defMale, LIMITS.bodyFat.defFemale];
      if (!Number.isFinite(cur.bodyFat) || defaults.includes(cur.bodyFat)) {
        next.bodyFat = b.dataset.gender === "female" ? LIMITS.bodyFat.defFemale : LIMITS.bodyFat.defMale;
      }
      applyProfileChange(next);
    }));
  document.querySelectorAll("[data-goal]").forEach((b) =>
    b.addEventListener("click", () => applyProfileChange({ goal: b.dataset.goal })));
  document.querySelectorAll("[data-height]").forEach((b) =>
    b.addEventListener("click", () => applyProfileChange({ height: Number(b.dataset.height) })));
  document.querySelectorAll("[data-weight]").forEach((b) =>
    b.addEventListener("click", () => applyProfileChange({ weight: Number(b.dataset.weight) })));

  // 三行步进器：单击 ±1 步，长按连续加减
  bindStepper("pf-age", "age");
  bindStepper("pf-height", "height");
  bindStepper("pf-weight", "weight");
  bindStepper("pf-fat", "bodyFat");

  $("cal-prev")?.addEventListener("click", () => shiftMonth(-1));
  $("cal-next")?.addEventListener("click", () => shiftMonth(1));

  renderGreeting();
  renderGoalBanner();
  renderPlans();
  renderCheckin();
  renderProfile();
}

/** 步进器：点一下走一步；长按(>350ms)每 120ms 连续走 */
export function bindStepper(prefix, field) {
  const minus = $(`${prefix}-minus`);
  const plus = $(`${prefix}-plus`);
  const run = (dir) => {
    const cur = readProfile()[field];
    const next = stepValue(field, cur, dir);
    if (next === cur) return;                 // 到边界不再写盘
    applyProfileChange({ [field]: next });
  };
  for (const [el, dir] of [[minus, -1], [plus, 1]]) {
    if (!el) continue;
    let holdTimer = null, repeat = null;
    const start = (e) => {
      e.preventDefault();
      run(dir);
      holdTimer = setTimeout(() => {
        repeat = setInterval(() => run(dir), 120);
      }, 350);
    };
    const stop = () => {
      clearTimeout(holdTimer); clearInterval(repeat);
      holdTimer = null; repeat = null;
    };
    el.addEventListener("pointerdown", start);
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointerleave", stop);
    el.addEventListener("pointercancel", stop);
  }
}

export function recordSession(rec) {
  const list = pushCheckin(rec);
  renderCheckin();
  return list;
}

export { getExercise, EXERCISES, PARTS, GOALS };

// 中文 / 英文 双语文案 + 动作库译名
// 约定：所有界面静态文案都走 t('key')；带 {n} 的是占位符。

export const LANGS = [
  { id: "zh", label: "中文", speech: "zh-CN", locale: "zh-CN" },
  { id: "en", label: "English", speech: "en-US", locale: "en-US" },
];

export const LANG_KEY = "js_lang";
export const DEFAULT_LANG = "zh";

export function isValidLang(id) {
  return LANGS.some((l) => l.id === id);
}

// ---------------------------------------------------------------- 界面文案
const DICT = {
  zh: {
    // 通用
    "app.title": "举举 · 实时教练",
    "common.settings": "设置",
    "common.close": "关闭",
    "common.save": "保存",
    "common.done": "完成",
    "common.min": "分钟",
    "common.sets": "组",
    "common.reps": "次",
    "common.group": "组",
    "common.rest": "歇",
    "common.sec": "秒",
    "common.gotIt": "知道了",
    "common.minShort": "分钟",
    "common.kcalShort": "千卡",

    // 主页
    "home.morning": "早上好",
    "home.night": "夜深了",
    "home.noon": "中午好",
    "home.afternoon": "下午好",
    "home.evening": "晚上好",
    "home.emptyProfile": "去「我的」点选身体数据，参数会自动适配",
    "home.train": "训练",
    "home.checkin": "打卡",
    "home.me": "我的",
    "home.settings": "设置",
    "home.start": "开始训练",
    "home.weekStatus": "本周状态",
    "home.aiShort": "AI 纠错",

    // 筛选
    "filter.all": "全部",
    "filter.upper": "上肢",
    "filter.lower": "下肢",
    "filter.core": "核心",

    // 目标
    "goal.fat": "减脂",
    "goal.muscle": "增肌",
    "goal.fatMode": "减脂模式",
    "goal.muscleMode": "增肌模式",
    "goal.fatHint": "减脂：选轻哑铃、多组数，节奏连贯别停",
    "goal.muscleHint": "增肌：选重哑铃、慢离心，下放控 3–4 秒",
    "goal.fatShort": "轻哑铃·多组数",
    "goal.muscleShort": "重哑铃·慢离心",
    "goal.current": "当前{goal}模式",
    "goal.target": "目标{goal}",

    // 打卡
    "checkin.title": "打卡",
    "checkin.days": "累计天数",
    "checkin.minutes": "累计分钟",
    "checkin.sets": "完成组数",
    "checkin.today": "今天",
    "checkin.todayLine": "今天 · {sets} 组 · {min} 分钟",
    "checkin.dayLine": "{date} · {sets} 组 · {min} 分钟",
    "checkin.noRecord": "这天没有训练记录",
    "checkin.dayRecords": "当日记录",
    "checkin.empty": "还没有记录，去训练一次吧",
    "checkin.prevMonth": "上个月",
    "checkin.nextMonth": "下个月",

    // 我的
    "me.title": "我的",
    "me.gender": "性别",
    "me.male": "男",
    "me.female": "女",
    "me.goal": "训练目标",
    "me.height": "身高",
    "me.weight": "体重",
    "me.bodyFat": "体脂率",
    "me.bmi": "BMI",
    "me.autoCalc": "自动计算",
    "me.assess": "体型评估",
    "me.assessEmpty": "填完身高体重后给出评估",
    "me.advice": "建议",
    "me.quick": "快捷入口",
    "me.quickSettings": "大模型 / 动作库设置",
    "me.quickCheckin": "查看打卡记录",

    // 训练相机
    "cam.readyHint": "点「开始本组」后授权摄像头",
    "cam.ready": "已就绪，点「开始本组」",
    "cam.camFail": "摄像头不可用：",
    "cam.start": "开始本组",
    "cam.stop": "结束本组",
    "cam.noPose": "无姿态",
    "cam.calibrating": "起势校准中",
    "cam.autoStop": "目标 {n} 次已到 · 2 秒后自动收组",
    "cam.autoStopShort": "目标已到，正在收组…",
    "cam.slowTempo": "慢放控制 · {range}s",
    "cam.targetDone": "目标完成",
    "cam.quit": "已退出练习",
    "cam.readyTag": "准备中",
    "cam.hintAuth": "点「开始本组」后授权摄像头",
    "cam.hintDebug": "调试模式：静态图检测中…",
    "cam.setDone": "本套完成，已打卡",
    "cam.targetN": "目标 {n} 次",
    "cam.done": "本套完成，已打卡",
    "cam.camError": "摄像头不可用：{msg}",
    "cam.planDone": "已完成",
    "cam.setLine": "{title} · 第 {i}/{total} 组 × {reps} 次",
    "cam.testSound": "🔊 测试声音",
    "cam.noTestAudio": "没有测试音频",
    "level.tilt": "倾斜 {deg}°",
    "level.hint": "请左右调平手机",
    "level.ok": "水平已校准 ✓",

    // 复盘抽屉
    "review.title": "教练复盘",
    "review.loading": "生成复盘中…",
    "review.tts": "🔊 教练口播",
    "review.replay": "重听语音",
    "review.reps": "完成次数",
    "review.avg": "平均单次",
    "review.cues": "红线次数",
    "review.again": "再来一组",
    "review.next": "下一组",
    "review.viewCheckin": "查看打卡",
    "review.end": "终止练习",

    // 动作示范
    "demo.title": "示范",
    "demo.muscles": "发力肌群",
    "demo.guide": "要领：",
    // 心率设备
    "set.devices": "设备",
    "hr.title": "心率设备",
    "hr.nearby": "附近的设备",
    "hr.bound": "已连接",
    "hr.scanning": "正在搜索心率设备…",
    "hr.noneFound": "没找到心率设备，确认手环已开启心率广播",
    "hr.unsupported": "当前环境不支持蓝牙，请用手机 App",
    "hr.connected": "已连接",
    "hr.notConnected": "未连接心率设备",
    "hr.savedNotConnected": "有已记住的设备，进入训练会自动重连",
    "hr.disconnect": "断开",
    "hr.forget": "忘记设备",
    "hr.rescan": "重新搜索",
    "hr.tip": "手环请先在设备端开启心率广播",
    "hr.showAll": "显示全部附近蓝牙设备",
    "hr.scanningCount": "正在搜索…已发现 {n} 个蓝牙设备",
    "hr.foundOthers": "发现 {n} 个蓝牙设备，但都不像心率带；勾选下面「显示全部」挨个试",
    "hr.noHrAmong": "扫描到 {n} 个蓝牙设备，其中没有带心率服务的设备",
    "hr.connecting": "正在连接…",
    "hr.noneAtAll": "一个蓝牙设备都没扫到：确认系统蓝牙已开、距离够近",
    "hr.errPermission": "缺少「附近设备」权限，请在系统设置里授予蓝牙权限",
    "hr.errBtOff": "系统蓝牙未开启，请先打开蓝牙",
    "hr.errBtOffAsk": "系统蓝牙未开启，正在请求开启…",
    "hr.errLocation": "扫描被定位权限拦截（Android 11 及以下需要）",
    "hr.errNoService": "连上了，但这个设备没有标准心率服务 0x180D",
    "hr.errSubscribe": "订阅心率特征失败，试试断开后重连",
    "hr.errScan": "扫描失败",
    "me.age": "年龄",
    "me.ageUnit": "岁",
    "me.hrMax": "心率上限",
    "hr.warnHigh": "心率 {hr} 偏高，注意节奏",
    "hr.warnDanger": "心率 {hr} 已进入极限区，先停下缓一缓",
    "hr.zone.warmup": "热身",
    "hr.zone.fatburn": "燃脂",
    "hr.zone.aerobic": "有氧",
    "hr.zone.anaerobic": "无氧",
    "hr.zone.max": "极限",
    "hr.zone.none": "",



    "demo.play": "播放",
    "demo.pause": "暂停",

    // 设置
    "set.title": "设置",
    "set.language": "语言 / Language",
    "set.llm": "大模型（组末复盘）",
    "set.apiKey": "API Key",
    "set.keyPlaceholder": "粘贴 Key，可多个",
    "set.keyHint": "支持多 Key 轮换：用逗号或换行分隔，报错/限流自动换下一个",
    "set.model": "模型",
    "set.show": "显示",
    "set.keyCount": "{n} 个 Key · {protocol}",
    "set.hide": "隐藏",
    "set.modelPlaceholder": "手动输入模型名",
    "set.custom": "自定义",
    "set.customNote": "自定义：填接口地址，Key 可留空",
    "set.fetchModels": "获取模型",
    "set.manual": "手动",
    "set.base": "接口地址",
    "set.keyLink": "去官网申请 Key ↗",
    "set.testSave": "测试并保存",
    "set.others": "其它",
    "set.debug": "显示调试遥测（FPS / 角度）",
    "set.dual": "双视角（真人 + 镜面反射）",
    "set.sound": "🔊 测试声音",
    "set.mute": "语音播报",
    "set.saved": "设置已保存",
    "set.connected": "大模型已连接",
    "set.noKey": "请先填写 API Key",
    "set.testing": "正在测试连接…",
    "set.ok": "连接成功并已保存",
    "set.fail": "失败：{msg}",
    "set.fetching": "正在获取模型…",
    "set.fetched": "取到 {n} 个模型",
    "set.fetchFail": "获取失败：{msg}",
    "set.modelManual": "手动输入模型名",
    "set.langChanged": "已切换语言",
  },

  en: {
    "app.title": "Reppy · Live Coach",
    "common.settings": "Settings",
    "common.close": "Close",
    "common.save": "Save",
    "common.done": "Done",
    "common.min": "min",
    "common.sets": "sets",
    "common.reps": "reps",
    "common.group": "sets",
    "common.rest": "rest",
    "common.sec": "s",
    "common.gotIt": "Got it",
    "common.minShort": "min",
    "common.kcalShort": "kcal",

    "home.morning": "Good morning",
    "home.night": "Late night",
    "home.noon": "Good noon",
    "home.afternoon": "Good afternoon",
    "home.evening": "Good evening",
    "home.emptyProfile": "Pick your body stats in Me — sets and reps adapt automatically",
    "home.train": "Train",
    "home.checkin": "Log",
    "home.me": "Me",
    "home.settings": "Settings",
    "home.weekStatus": "This week",
    "home.aiShort": "AI cues",
    "home.start": "Start",

    "filter.all": "All",
    "filter.upper": "Upper",
    "filter.lower": "Lower",
    "filter.core": "Core",

    "goal.fat": "Cut",
    "goal.muscle": "Build",
    "goal.fatMode": "Cut mode",
    "goal.muscleMode": "Build mode",
    "goal.fatHint": "Cut: lighter dumbbells, high sets, keep the pace flowing",
    "goal.muscleHint": "Build: heavier dumbbells, 3–4s slow eccentric",
    "goal.fatShort": "Light · high reps",
    "goal.muscleShort": "Heavy · slow",
    "goal.current": "{goal} mode",
    "goal.target": "Goal: {goal}",

    "checkin.title": "Log",
    "checkin.days": "Days",
    "checkin.minutes": "Minutes",
    "checkin.sets": "Sets",
    "checkin.today": "Today",
    "checkin.todayLine": "Today · {sets} sets · {min} min",
    "checkin.dayLine": "{date} · {sets} sets · {min} min",
    "checkin.noRecord": "No workout on this day",
    "checkin.dayRecords": "Session log",
    "checkin.empty": "Nothing yet — go train once",
    "checkin.prevMonth": "Previous month",
    "checkin.nextMonth": "Next month",

    "me.title": "Me",
    "me.gender": "Gender",
    "me.male": "Male",
    "me.female": "Female",
    "me.goal": "Goal",
    "me.height": "Height",
    "me.weight": "Weight",
    "me.bodyFat": "Body fat",
    "me.bmi": "BMI",
    "me.autoCalc": "Calculated automatically",
    "me.assess": "Body assessment",
    "me.assessEmpty": "Set height and weight to get an assessment",
    "me.advice": "Tip",
    "me.quick": "Shortcuts",
    "me.quickSettings": "LLM / exercise library",
    "me.quickCheckin": "View workout log",

    "cam.readyHint": "Tap Start to allow camera",
    "cam.ready": "Ready — tap Start",
    "cam.camFail": "Camera unavailable: ",
    "cam.noPose": "No pose",
    "cam.start": "Start",
    "cam.stop": "Finish set",
    "cam.calibrating": "Calibrating stance",
    "cam.autoStop": "Target {n} reached · auto finish in 2s",
    "cam.autoStopShort": "Target reached, wrapping up…",
    "cam.slowTempo": "Slow control · {range}s",
    "cam.targetDone": "Target done",
    "cam.quit": "Session ended",
    "cam.readyTag": "Ready",
    "cam.hintAuth": "Tap Start to enable the camera",
    "cam.hintDebug": "Debug mode: detecting on a still image…",
    "cam.targetN": "{n} reps",
    "cam.setDone": "Session complete — checked in",
    "cam.done": "Workout complete — logged",
    "cam.camError": "Camera unavailable: {msg}",
    "cam.planDone": "Completed",
    "cam.setLine": "{title} · set {i}/{total} × {reps} reps",
    "cam.testSound": "🔊 Test sound",
    "cam.noTestAudio": "No test audio",
    "level.tilt": "Tilt {deg}°",
    "level.hint": "Level your phone",
    "level.ok": "Level ✓",

    "review.title": "Coach review",
    "review.loading": "Reviewing…",
    "review.tts": "🔊 Coach voice",
    "review.replay": "Replay",
    "review.reps": "Reps",
    "review.avg": "Avg per rep",
    "review.cues": "Form alerts",
    "review.again": "Another set",
    "review.next": "Next set",
    "review.viewCheckin": "View log",
    "review.end": "End session",

    "demo.title": "Demo",
    "demo.muscles": "Target muscles",
    "demo.guide": "Key points",
    // Heart rate device
    "set.devices": "Devices",
    "hr.title": "Heart Rate",
    "hr.nearby": "Nearby devices",
    "hr.bound": "Connected",
    "hr.scanning": "Searching for heart rate devices…",
    "hr.noneFound": "No heart rate device found — enable HR broadcast on your band",
    "hr.unsupported": "Bluetooth is unavailable here — use the mobile app",
    "hr.connected": "Connected",
    "hr.notConnected": "No heart rate device",
    "hr.savedNotConnected": "Saved device — auto-reconnects when training starts",
    "hr.disconnect": "Disconnect",
    "hr.forget": "Forget",
    "hr.rescan": "Scan again",
    "hr.tip": "Enable heart rate broadcast on your band first",
    "hr.showAll": "Show all nearby Bluetooth devices",
    "hr.scanningCount": "Scanning… {n} devices found",
    "hr.foundOthers": "Found {n} devices but none look like a heart rate strap — tick “Show all” below and try them",
    "hr.noHrAmong": "Scanned {n} devices, none expose a heart rate service",
    "hr.connecting": "Connecting…",
    "hr.noneAtAll": "No Bluetooth device found at all — check Bluetooth is on and move closer",
    "hr.errPermission": "Missing Nearby devices permission — grant Bluetooth access in system settings",
    "hr.errBtOff": "Bluetooth is off — turn it on first",
    "hr.errBtOffAsk": "Bluetooth is off — requesting to enable…",
    "hr.errLocation": "Scan blocked by location permission (required on Android 11 and below)",
    "hr.errNoService": "Connected, but this device has no standard heart rate service 0x180D",
    "hr.errSubscribe": "Failed to subscribe to heart rate characteristic — try reconnecting",
    "hr.errScan": "Scan failed",
    "me.age": "Age",
    "me.ageUnit": "yrs",
    "me.hrMax": "Max HR",
    "hr.warnHigh": "Heart rate {hr} is high — ease off",
    "hr.warnDanger": "Heart rate {hr} hit the max zone — stop and recover",
    "hr.zone.warmup": "Warm-up",
    "hr.zone.fatburn": "Fat burn",
    "hr.zone.aerobic": "Aerobic",
    "hr.zone.anaerobic": "Anaerobic",
    "hr.zone.max": "Max",
    "hr.zone.none": "",



    "demo.play": "Play",
    "demo.pause": "Pause",

    "set.title": "Settings",
    "set.language": "Language",
    "set.llm": "LLM (set review)",
    "set.apiKey": "API Key",
    "set.keyPlaceholder": "Paste one or more keys",
    "set.keyHint": "Multiple keys supported: separate by comma or newline, rotated on 429/401",
    "set.model": "Model",
    "set.show": "Show",
    "set.keyCount": "{n} key(s) · {protocol}",
    "set.hide": "Hide",
    "set.modelPlaceholder": "Type a model name",
    "set.custom": "Custom",
    "set.customNote": "Custom: enter the base URL, Key can be empty",
    "set.fetchModels": "Fetch models",
    "set.manual": "Manual",
    "set.base": "Base URL",
    "set.keyLink": "Get an API key ↗",
    "set.testSave": "Test & save",
    "set.others": "Other",
    "set.debug": "Show debug telemetry (FPS / angles)",
    "set.dual": "Dual view (live + mirror)",
    "set.sound": "🔊 Test sound",
    "set.mute": "Voice",
    "set.saved": "Settings saved",
    "set.connected": "LLM connected",
    "set.noKey": "Enter an API key first",
    "set.testing": "Testing connection…",
    "set.ok": "Connected and saved",
    "set.fail": "Failed: {msg}",
    "set.fetching": "Fetching models…",
    "set.fetched": "Found {n} models",
    "set.fetchFail": "Fetch failed: {msg}",
    "set.modelManual": "Type a model name",
    "set.langChanged": "Language switched",
  },
};

// ---------------------------------------------------------------- 动作译名
// id → { en: [name, [muscles]] }
export const EXERCISE_I18N = {
  dumbbell_squat: {
    en: ["Dumbbell Squat", ["Quads", "Glutes", "Core"]],
  },
  deadlift_pull: {
    en: ["Deadlift + Upright Row", ["Hamstrings", "Glutes", "Lats"]],
  },
  curtsy_lunge: {
    en: ["Curtsy Lunge", ["Glute medius", "Quads", "Adductors"]],
  },
  reverse_lunge_raise: {
    en: ["Reverse Lunge + Raise", ["Glutes", "Quads", "Delts"]],
  },
  bent_over_row: {
    en: ["Bent-over Row", ["Lats", "Rhomboids", "Rear delts"]],
  },
  floor_press: {
    en: ["Floor Press", ["Chest", "Triceps", "Front delts"]],
  },
  lateral_raise: {
    en: ["Lateral Raise", ["Side delts"]],
  },
  curl_press: {
    en: ["Curl to Shoulder Press", ["Biceps", "Delts", "Triceps"]],
  },
  russian_twist: {
    en: ["Russian Twist", ["Obliques", "Rectus abdominis"]],
  },
  high_knee_press: {
    en: ["High-knee Press", ["Hip flexors", "Core", "Delts"]],
  },
};

const PART_I18N = {
  zh: { upper: "上肢", lower: "下肢", core: "核心" },
  en: { upper: "Upper", lower: "Lower", core: "Core" },
};

const MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEK = {
  zh: "一二三四五六日".split(""),
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
};

export function exerciseName(id, lang, fallbackCn) {
  const o = EXERCISE_I18N[id];
  if (!o) return fallbackCn || id;
  if (lang === "en") return o.en[0];
  return fallbackCn || id;
}

export function exerciseMuscles(id, lang, fallback) {
  const o = EXERCISE_I18N[id];
  if (!o) return fallback || [];
  if (lang === "en") return o.en[1];
  return fallback || [];
}

export function partLabel(part, lang) {
  return (PART_I18N[lang] || PART_I18N.zh)[part] || part;
}

/** 月历表头 */
export function weekHeader(lang) {
  return WEEK[lang] || WEEK.zh;
}

/** 月标题：zh「2026年12月」/ en「Dec 2026」 */
export function monthTitle(year, month, lang) {
  if (lang === "en") return `${MONTH_EN[month - 1]} ${year}`;
  return `${year}年${month}月`;
}

/** 日期显示：en「Dec 3」/ zh「12-03」 */
export function dayLabel(date, lang) {
  const [y, m, d] = String(date).split("-");
  if (lang === "en") return `${MONTH_EN[Number(m) - 1]} ${Number(d)}`;
  return `${m}-${d}`;
}

// ---------------------------------------------------------------- 运行时
let current = DEFAULT_LANG;
const listeners = new Set();

export function getLang() {
  return current;
}

export function langMeta(id = current) {
  return LANGS.find((l) => l.id === id) || LANGS[0];
}

export function setLang(id, { persist = true } = {}) {
  const next = isValidLang(id) ? id : DEFAULT_LANG;
  const changed = next !== current;
  current = next;
  if (persist) {
    try { localStorage.setItem(LANG_KEY, next); } catch { /* 隐身模式 */ }
  }
  if (changed) listeners.forEach((fn) => { try { fn(next); } catch { /* ignore */ } });
  return next;
}

export function initLang() {
  let saved = DEFAULT_LANG;
  try { saved = localStorage.getItem(LANG_KEY) || DEFAULT_LANG; } catch { /* ignore */ }
  current = isValidLang(saved) ? saved : DEFAULT_LANG;
  return current;
}

export function onLangChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 取文案，支持 {name} 占位 */
export function t(key, vars) {
  const dict = DICT[current] || DICT.zh;
  let s = dict[key];
  if (s == null) s = (DICT.zh[key] != null ? DICT.zh[key] : key);
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  }
  return s;
}

/** 复盘 Prompt 里要求大模型输出的语言名 */
export function llmLanguageName(lang = current) {
  if (lang === "en") return "English";
  return "简体中文";
}

/** 给大模型的一句话语言指令 */
export function llmLanguageInstruction(lang = current) {
  if (lang === "en") return "Write all review text in natural English (concise, coach tone).";
  return "请用简体中文输出复盘内容（简洁的教练口吻）。";
}

export function dictKeys(lang = current) {
  return Object.keys(DICT[lang] || {});
}

export function allLangs() {
  return LANGS.map((l) => l.id);
}

export { DICT };

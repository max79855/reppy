// 中英双语字典完整性 / 动作译名 / 月历格式 / 复盘 Prompt 语言注入
import {
  LANGS, DICT, EXERCISE_I18N, allLangs, getLang, setLang, initLang, t,
  exerciseName, exerciseMuscles, partLabel, weekHeader, monthTitle, dayLabel,
  llmLanguageName, llmLanguageInstruction, isValidLang, dictKeys,
} from "./src/i18n.js";
import { EXERCISES } from "./src/plans.js";
import { buildCoachPrompt } from "./src/providers.js";

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("  ✗ " + n); } };

initLang();

// ---------- 1) 语言列表 ----------
{
  console.log("\n[1] 语言");
  ok(LANGS.length === 2, `双语（${LANGS.length}）`);
  ok(allLangs().join(",") === "zh,en", "zh/en（日语已移除）");
  ok(LANGS.every((l) => l.label && l.speech && l.locale), "每个语言都有标签与 TTS locale");
  ok(isValidLang("en") && !isValidLang("ja") && !isValidLang("fr"), "校验器：ja 已失效");
}

// ---------- 2) 字典完整性 ----------
{
  console.log("\n[2] 字典完整性");
  const zhKeys = dictKeys("zh").sort();
  ok(zhKeys.length > 100, `中文词条 ${zhKeys.length} 条`);
  for (const lang of ["en"]) {
    const keys = dictKeys(lang).sort();
    const missing = zhKeys.filter((k) => !keys.includes(k));
    const extra = keys.filter((k) => !zhKeys.includes(k));
    ok(missing.length === 0, `${lang} 缺 ${missing.length} 条：${missing.slice(0, 5)}`);
    ok(extra.length === 0, `${lang} 多 ${extra.length} 条：${extra.slice(0, 5)}`);
  }
  // 占位符一致性
  const ph = (s) => (String(s).match(/\{[a-z]+\}/g) || []).sort().join(",");
  for (const k of zhKeys) {
    const a = ph(DICT.zh[k]);
    ok(ph(DICT.en[k]) === a, `占位符一致：${k}（${a} vs ${ph(DICT.en[k])}）`);
  }
}

// ---------- 3) 运行时切换 ----------
{
  console.log("\n[3] 运行时切换");
  setLang("en", { persist: false });
  ok(getLang() === "en", "切到 en");
  ok(t("home.train") === "Train", `t(home.train) = ${t("home.train")}`);
  ok(t("cam.autoStop", { n: 15 }).includes("15"), "占位符替换");
  // 日语已移除：切到 ja 应被校验器拒绝，保持当前语言
  setLang("ja", { persist: false });
  ok(getLang() !== "ja", `ja 已移除，不会被切换（当前 ${getLang()}）`);
  setLang("zh", { persist: false });
  ok(t("me.height") === "身高", "切回中文");
  ok(t("no.such.key") === "no.such.key", "缺键回退键名（不崩）");
}

// ---------- 4) 动作译名 ----------
{
  console.log("\n[4] 动作译名");
  ok(EXERCISES.length === 10, "10 个动作");
  const missing = EXERCISES.filter((e) => !EXERCISE_I18N[e.id]);
  ok(missing.length === 0, `全部有译名（缺 ${missing.map((e) => e.id)}）`);
  for (const e of EXERCISES) {
    const o = EXERCISE_I18N[e.id];
    ok(!!o.en[0], `${e.id} 有英文名称`);
    ok(!o.ja, `${e.id} 日语译名已移除`);
    ok(o.en[1].length >= 1, `${e.id} 有英文肌群`);
  }
  ok(exerciseName("dumbbell_squat", "en") === "Dumbbell Squat", "英文名称");
  ok(exerciseName("dumbbell_squat", "zh", "哑铃深蹲") === "哑铃深蹲", "中文回退");
  ok(exerciseMuscles("dumbbell_squat", "en")[0] === "Quads", "英文肌群");
  ok(partLabel("upper", "en") === "Upper" && partLabel("upper", "zh") === "上肢", "部位译名");
}

// ---------- 5) 月历与日期格式 ----------
{
  console.log("\n[5] 日期格式");
  ok(weekHeader("zh").join("") === "一二三四五六日", "中文表头");
  ok(weekHeader("en").join(",") === "Mon,Tue,Wed,Thu,Fri,Sat,Sun", "英文表头");
  ok(monthTitle(2026, 12, "zh") === "2026年12月", "中文月标题");
  ok(monthTitle(2026, 12, "en") === "Dec 2026", "英文月标题");
  ok(dayLabel("2026-12-03", "zh") === "12-03", "中文日");
  ok(dayLabel("2026-12-03", "en") === "Dec 3", "英文日");
}

// ---------- 6) 复盘 Prompt 语言注入 ----------
{
  console.log("\n[6] 复盘 Prompt 语言");
  const summary = { exercise: "dumbbell_squat", exercise_cn: "哑铃深蹲", reps: 4, target: 4, reps_stats: [] };
  const ex = { tempo: { target_s: "2.5–3.5", ecc_min_s: 1.5 } };

  const zh = buildCoachPrompt(ex, summary, { lang: "zh" });
  ok(zh.includes("简体中文"), "中文 prompt 要求中文");
  ok(llmLanguageName("zh") === "简体中文", "语言名 zh");

  const en = buildCoachPrompt(ex, summary, { lang: "en" });
  ok(/English/.test(en), "英文 prompt 要求 English");
  ok(!/简体中文/.test(en), "英文 prompt 不残留中文指令");
  ok(llmLanguageName("en") === "English", "语言名 en");

  // 日语已移除：传 ja 应回退到中文指令，不再产出日文
  const ja = buildCoachPrompt(ex, summary, { lang: "ja" });
  ok(!/日本語/.test(ja), "已无日文 prompt");
  ok(llmLanguageName("ja") === "简体中文", "ja 回退为中文");

  // 双语指令都非空且互不相同
  const ins = ["zh", "en"].map((l) => llmLanguageInstruction(l));
  ok(ins.every((s) => s.length > 5), "指令非空");
  ok(new Set(ins).size === 2, "两条指令互不相同");
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);

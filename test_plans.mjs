// 单元测试：单动作库 / 目标参数 / 身体档案 / 打卡（含月历）
import {
  EXERCISES, PARTS, GOALS, DEFAULT_GOAL, getExercise, exercisesByPart,
  paramsFor, buildSession, estimateSeconds, goalParams,
} from "./src/plans.js";
import {
  LIMITS, normalizeProfile, calcBmi, bmiLabel, isProfileComplete, stepValue,
  bodyFatLabel, assessBody,
  normalizeRecord, addRecord, totals, musclesOfDay, monthMatrix, recordsOn, dayTotals, ymd,
} from "./src/profile.js";

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("  ✗ " + n); } };

// ---------- 1) 动作库 ----------
{
  console.log("\n[1] 动作库与部位");
  ok(EXERCISES.length === 10, `10 个单动作（${EXERCISES.length}）`);
  ok(PARTS.map((p) => p.label).join(",") === "全部,上肢,下肢,核心", "4 个部位筛选");
  ok(exercisesByPart("all").length === 10, "全部筛选");
  ok(exercisesByPart("upper").length === 4, `上肢 4 个（${exercisesByPart("upper").length}）`);
  ok(exercisesByPart("lower").length === 4, `下肢 4 个（${exercisesByPart("lower").length}）`);
  ok(exercisesByPart("core").length === 2, `核心 2 个（${exercisesByPart("core").length}）`);
  ok(getExercise("dumbbell_squat").cn === "哑铃深蹲", "按 id 取动作");
  ok(getExercise("nope") === null, "不存在返回 null");
  ok(EXERCISES.every((e) => e.muscles.length > 0 && e.cn), "每个动作都有中文名和肌群");
}

// ---------- 2) 目标参数 ----------
{
  console.log("\n[2] 减脂 / 增肌参数");
  const fat = goalParams("fat");
  ok(fat.repsRange[0] === 15 && fat.repsRange[1] === 20, "减脂 15–20 次");
  ok(fat.sets === 4 && fat.restS === 30, "减脂 4 组 / 歇 30s");
  ok(/轻哑铃/.test(fat.hint) && /燃脂心率/.test(fat.coachHint), "减脂提示文案");

  const ms = goalParams("muscle");
  ok(ms.repsRange[0] === 8 && ms.repsRange[1] === 12, "增肌 8–12 次");
  ok(ms.sets >= 3 && ms.sets <= 4 && ms.restS === 60, "增肌 3–4 组 / 歇 60s");
  ok(/重哑铃/.test(ms.hint) && /慢离心/.test(ms.coachHint), "增肌提示文案");
  ok(goalParams("bogus").id === DEFAULT_GOAL, "未知目标回退默认");

  const p1 = paramsFor("dumbbell_squat", "fat");
  const p2 = paramsFor("dumbbell_squat", "muscle");
  ok(p1.sets === 4 && p1.reps === 15 && p1.label === "4 组 × 15 次 · 歇 30s", `减脂卡片参数（${p1.label}）`);
  ok(p2.reps === 10 && p2.label === "4 组 × 10 次 · 歇 60s", `增肌卡片参数（${p2.label}）`);
  ok(p1.muscles.length > 0 && p1.cn === "哑铃深蹲", "卡片带动作名与肌群");
}

// ---------- 3) 会话编排 ----------
{
  console.log("\n[3] 单动作会话");
  const s = buildSession("dumbbell_squat", "fat");
  ok(s.blocks.length === 4, `4 组（${s.blocks.length}）`);
  ok(s.blocks[0].setIndex === 1 && s.blocks[3].setIndex === 4, "组序号正确");
  ok(s.blocks.every((b) => b.reps === 15 && b.exId === "dumbbell_squat"), "每组次数一致");
  ok(s.restS === 30, "会话带休息秒数");
  ok(buildSession("nope", "fat") === null, "非法动作返回 null");
  const secs = estimateSeconds("dumbbell_squat", "fat");
  ok(secs === 4 * 15 * 3 + 3 * 30, `预估时长正确（${secs}s）`);
  const custom = buildSession("dumbbell_squat", "fat", { sets: 2, reps: 20 });
  ok(custom.blocks.length === 2 && custom.reps === 20, "可覆盖组数次数");
}

// ---------- 4) 身体档案 ----------
{
  console.log("\n[4] 身体档案与 BMI");
  const p = normalizeProfile({ gender: "male", height: "175", weight: "70", goal: "fat" });
  ok(p.height === 175 && p.weight === 70 && p.gender === "male", "字段归一");
  ok(calcBmi(p) === 22.9, `BMI 22.9（${calcBmi(p)}）`);
  ok(bmiLabel(22.9) === "正常" && bmiLabel(17) === "偏瘦" && bmiLabel(26) === "偏胖" && bmiLabel(30) === "肥胖", "BMI 分档");
  ok(isProfileComplete(p) === true, "完整档案");
  ok(isProfileComplete({ gender: "male", height: 175 }) === false, "缺体重不算完整");
  ok(normalizeProfile({ height: "999" }).height === 220, "越界身高夹到上限 220");
  ok(normalizeProfile({ height: "100" }).height === 140, "过低身高夹到下限 140");
  ok(normalizeProfile({ weight: "999" }).weight === 150, "越界体重夹到 150");
  ok(calcBmi({ height: 175 }) === null, "缺项 BMI 为 null");
}

// ---------- 5) 打卡与过滤 ----------
{
  console.log("\n[5] 打卡记录");
  let list = [];
  list = addRecord(list, { title: "哑铃深蹲", minutes: 8, sets: 4, reps: 60, muscles: ["腿"] });
  ok(list.length === 1 && list[0].sets === 4, "有效记录入库");

  const before = list.length;
  list = addRecord(list, { title: "空记录", minutes: 1, sets: 0, reps: 0 });
  ok(list.length === before, "sets<=0 的无效记录被丢弃");

  list = addRecord(list, { title: "俯身划船", minutes: 6, sets: 3, reps: 30, muscles: ["背"] });
  ok(list[0].title === "俯身划船", "新记录插到最前");
  const t = totals(list);
  ok(t.sets === 7 && t.minutes === 14, `累计 ${JSON.stringify(t)}`);
  ok(musclesOfDay(list).includes("腿"), "今日部位标签");
}

// ---------- 6) 月历 ----------
{
  console.log("\n[6] 月历矩阵");
  const list = [
    normalizeRecord({ date: "2026-12-03", title: "a", sets: 3, minutes: 5 }),
    normalizeRecord({ date: "2026-12-18", title: "b", sets: 4, minutes: 6 }),
  ];
  const weeks = monthMatrix(list, 2026, 12, new Date("2026-12-18T10:00:00"));
  ok(weeks.every((w) => w.length === 7), "每周 7 格");
  const flat = weeks.flat();
  const days = flat.filter((c) => !c.empty);
  ok(days.length === 31, `12 月 31 天（${days.length}）`);
  ok(days.find((d) => d.date === "2026-12-03").hit === true, "3 号标记已打卡");
  ok(days.find((d) => d.date === "2026-12-18").isToday === true, "18 号标记今天");
  ok(days.find((d) => d.date === "2026-12-05").hit === false, "5 号未打卡");

  // 2 月与跨年
  const feb = monthMatrix([], 2026, 2).flat().filter((c) => !c.empty);
  ok(feb.length === 28, `2026 年 2 月 28 天（${feb.length}）`);

  const recs = recordsOn(list, "2026-12-03");
  ok(recs.length === 1 && recs[0].title === "a", "按日筛选记录");
  const dt = dayTotals(list, "2026-12-03");
  ok(dt.sets === 3 && dt.count === 1, `当日合计 ${JSON.stringify(dt)}`);
  ok(recordsOn(list, "2026-11-11").length === 0, "无记录日期返回空");
}

// ---------- 7) 卡片所需字段 + rules.json 的 3D 预留字段 ----------
{
  console.log("\n[7] 卡片字段与 demo_3d");
  const p = paramsFor("dumbbell_squat", "fat");
  // 卡片左列三行需要的字段
  ok(p.cn === "哑铃深蹲", "第 1 行动作名");
  ok(p.muscles.join(" · ").length > 0, "第 1 行肌群文案");
  ok(/^4 组 × 15 次 · 歇 30s$/.test(p.label), `第 2 行参数（${p.label}）`);
  ok(p.part === "lower", "部位标签");

  const fs = await import("node:fs");
  const rules = JSON.parse(fs.readFileSync("public/rules.json", "utf8"));
  const exs = Object.values(rules.exercises);
  ok(exs.length >= 10, `rules.json 有 ${exs.length} 个动作`);
  ok(exs.every((e) => e.demo && "image" in e.demo), "每个动作都有 demo.image");
  ok(exs.every((e) => /^\/demos\/images\/[a-z_]+\.webp$/.test(e.demo.image)), "demo.image 指向本地 webp");
  ok(exs.every((e) => /^\/demos\/videos\/[a-z_]+\.mp4$/.test(e.demo.video)), "demo.video 指向本地 mp4");
  ok(exs.every((e) => Array.isArray(e.demo.highlight_muscles)), "highlight_muscles 是数组");
  const squat = rules.exercises.dumbbell_squat.demo;
  ok(squat.highlight_muscles.length > 0 && squat.image.endsWith("dumbbell_squat.webp"), "白模字段齐备");
}

// ---------- 8) 体脂率与三行步进器 ----------
{
  console.log("\n[8] 体脂率 / 步进器边界");
  const male = normalizeProfile({ gender: "male", height: 175, weight: 70, goal: "fat" });
  ok(male.bodyFat === 18, `男默认体脂 18（${male.bodyFat}）`);
  const female = normalizeProfile({ gender: "female", height: 165, weight: 55, goal: "fat" });
  ok(female.bodyFat === 24, `女默认体脂 24（${female.bodyFat}）`);

  ok(normalizeProfile({ gender: "male", bodyFat: "12.5" }).bodyFat === 12.5, "显式体脂保留");
  ok(normalizeProfile({ gender: "male", bodyFat: 3 }).bodyFat === 5, "低于 5% 夹到 5");
  ok(normalizeProfile({ gender: "male", bodyFat: 99 }).bodyFat === 50, "高于 50% 夹到 50");
  ok(normalizeProfile({ gender: "male", bodyFat: 17.26 }).bodyFat === 17.5, "0.5 步长取整");

  // 步进
  ok(stepValue("height", 175, 1) === 176 && stepValue("height", 175, -1) === 174, "身高 ±1");
  ok(stepValue("height", 219, 1) === 220 && stepValue("height", 141, -1) === 140, "身高边界");
  ok(stepValue("weight", 70, 1) === 71 && stepValue("weight", 35, -1) === 35, "体重步进与下限");
  ok(stepValue("bodyFat", 18, 1) === 18.5 && stepValue("bodyFat", 18, -1) === 17.5, "体脂 ±0.5");
  ok(stepValue("bodyFat", 49.8, 1) === 50 && stepValue("bodyFat", 5.2, -1) === 5, "体脂边界");
  ok(stepValue("height", null, 1) === LIMITS.height.def + 1, "空值从默认起步");
  ok(stepValue("bodyFat", null, 1) === LIMITS.bodyFat.defMale + 0.5, "体脂空值从男默认起步");

  // 序列化：localStorage 里的 profile 含 bodyFat
  const serialized = JSON.parse(JSON.stringify(normalizeProfile({ gender: "female", height: 168, weight: 58, bodyFat: 24.5, goal: "muscle" })));
  ok(serialized.bodyFat === 24.5, "序列化保留 bodyFat");
  ok(Object.keys(serialized).sort().join(",") === "age,bodyFat,gender,goal,height,weight", `字段集 ${Object.keys(serialized)}`);
  ok(calcBmi(serialized) === 20.5, `BMI 随身高体重算（${calcBmi(serialized)}）`);
}

// ---------- 9) 月历行高与打卡密度 ----------
{
  console.log("\n[9] 月历数据完整性");
  const list = [
    normalizeRecord({ date: "2026-12-01", title: "深蹲", sets: 4, minutes: 8, muscles: ["腿"] }),
    normalizeRecord({ date: "2026-12-06", title: "划船", sets: 3, minutes: 6, muscles: ["背"] }),
    normalizeRecord({ date: "2026-12-06", title: "卧推", sets: 4, minutes: 7, muscles: ["胸"] }),
  ];
  const weeks = monthMatrix(list, 2026, 12, new Date("2026-12-06T10:00:00"));
  const flat = weeks.flat().filter((c) => !c.empty);
  ok(flat.length === 31, "31 天");
  ok(flat.filter((c) => c.hit).length === 2, "两天有打卡（1 号 / 6 号）");
  ok(flat.find((c) => c.day === 6).isToday === true, "6 号是今天");
  ok(recordsOn(list, "2026-12-06").length === 2, "6 号两条记录");
  ok(dayTotals(list, "2026-12-06").sets === 7, "6 号共 7 组");
  ok(new Set(recordsOn(list, "2026-12-06").flatMap((r) => r.muscles)).size === 2, "肌群去重 2 个");
}

// ---------- 10) BMI + 体型评估 ----------
{
  console.log("\n[10] BMI 与体型评估");
  const bmiOf = (h, w) => calcBmi({ height: h, weight: w });
  ok(bmiOf(175, 70) === 22.9, "BMI 175/70 = 22.9");
  ok(bmiOf(160, 45) === 17.6, "BMI 160/45 = 17.6");
  ok(bmiOf(180, 95) === 29.3, "BMI 180/95 = 29.3");

  // 体脂分档（男/女阈值不同）
  ok(bodyFatLabel(8, "male") === "偏低", "男 8% 偏低");
  ok(bodyFatLabel(15, "male") === "正常", "男 15% 正常");
  ok(bodyFatLabel(23, "male") === "偏高", "男 23% 偏高");
  ok(bodyFatLabel(30, "male") === "偏高较多", "男 30% 偏高较多");
  ok(bodyFatLabel(25, "female") === "正常", "女 25% 正常（男标准算偏高）");
  ok(bodyFatLabel(30, "female") === "偏高", "女 30% 偏高");

  // 典型组合
  const a1 = assessBody({ bmi: 22.9, bodyFat: 15, gender: "male" });
  ok(a1.label === "标准" && a1.tone === "good", `BMI 正常+体脂正常 → 标准（${a1.label}）`);
  const a2 = assessBody({ bmi: 22.9, bodyFat: 28, gender: "male" });
  ok(a2.label === "隐性肥胖" && a2.tone === "warn", `BMI 正常+体脂高 → 隐性肥胖（${a2.label}）`);
  ok(/减脂增肌/.test(a2.advice), "隐性肥胖给减脂增肌建议");
  const a3 = assessBody({ bmi: 22.9, bodyFat: 8, gender: "male" });
  ok(a3.label === "紧实型" && a3.tone === "good", `BMI 正常+体脂低 → 紧实型（${a3.label}）`);
  const a4 = assessBody({ bmi: 17.6, bodyFat: 12, gender: "male" });
  ok(a4.label === "偏瘦" && /体重/.test(a4.advice), "BMI 偏低 → 偏瘦");
  // 体脂不高时不能机械判超重（BMI 25 但体脂 5% 属于肌肉型）
  const a5 = assessBody({ bmi: 26.2, bodyFat: 20, gender: "male" });
  ok(a5.label === "肌肉型" && a5.tone === "good", `BMI 26 + 体脂 20% 正常 → 肌肉型（${a5.label}）`);
  ok(!/减脂|有氧/.test(a5.advice), `肌肉型不劝减脂（${a5.advice}）`);

  const lowFatHighBmi = assessBody({ bmi: 25, bodyFat: 5, gender: "male" });
  ok(lowFatHighBmi.label === "肌肉型", `BMI 25 + 体脂 5% → 肌肉型（${lowFatHighBmi.label}）`);
  ok(!/减脂|有氧/.test(lowFatHighBmi.advice), "低体脂不给减脂/有氧建议");

  const lowFatMuscleGoal = assessBody({ bmi: 25, bodyFat: 5, gender: "male", goal: "muscle" });
  ok(/增肌/.test(lowFatMuscleGoal.advice), `增肌模式下建议与模式一致（${lowFatMuscleGoal.advice}）`);
  const lowFatCutGoal = assessBody({ bmi: 25, bodyFat: 5, gender: "male", goal: "fat" });
  ok(/不必再减/.test(lowFatCutGoal.advice) && !/减脂模式/.test(lowFatCutGoal.advice),
     `减脂模式下体脂已低也会劝阻继续减（${lowFatCutGoal.advice}）`);

  const fatHighOverweight = assessBody({ bmi: 27, bodyFat: 23, gender: "male" });
  ok(fatHighOverweight.label === "超重" && fatHighOverweight.tone === "warn",
     `BMI 27 + 体脂 23% 偏高 → 超重（${fatHighOverweight.label}）`);
  ok(/减脂/.test(fatHighOverweight.advice), "真超重仍然给减脂建议");

  const bulky = assessBody({ bmi: 31, bodyFat: 12, gender: "male" });
  ok(bulky.label === "壮实型" && bulky.tone === "good", `BMI 31 + 体脂 12% → 壮实型（${bulky.label}）`);
  ok(!/减脂|有氧/.test(bulky.advice), "壮实型不劝减脂");

  const noFatOverweight = assessBody({ bmi: 26, gender: "male" });
  ok(noFatOverweight.label === "超重" && /体脂/.test(noFatOverweight.advice),
     "未填体脂时提示先补体脂，而不是直接劝减");
  const a6 = assessBody({ bmi: 31, bodyFat: 32, gender: "male" });
  ok(a6.label === "肥胖" && a6.tone === "danger", `BMI 31 → 肥胖（${a6.label}）`);
  ok(assessBody({ bmi: null }) === null, "缺 BMI 返回 null");
  const noFat = assessBody({ bmi: 22.9 });
  ok(noFat.label === "标准" && /BMI/.test(noFat.detail), "无体脂时只按 BMI 判");

  // 评估文本可序列化（存 localStorage 的 profile 里要能算回来）
  const saved = normalizeProfile({ gender: "male", height: 175, weight: 70, bodyFat: 18, goal: "fat" });
  const fromSaved = assessBody({ bmi: calcBmi(saved), bodyFat: saved.bodyFat, gender: saved.gender });
  ok(fromSaved.label === "标准", "从持久化 profile 能算出评估");
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);

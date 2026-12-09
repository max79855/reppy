/* 心率解析 + 卡路里引擎 单元测试 */
import {
  parseHeartRate, HR_SERVICE, HR_MEASUREMENT,
  hrScore, isLikelyHr, sortDevices,
} from "./src/ble_hr.js";
import {
  kcalPerMin, normalizeProfile, createCalorieEngine, summarizeSession,
  estimateKcalByDuration, estimateKcalBySets,
  MAX_DT_S, MIN_KCAL_PER_MIN, DEFAULT_PROFILE,
  maxHeartRate, hrZone, createHrWatch,
} from "./src/calories.js";

let pass = 0, fail = 0;
const ok = (cond, name) => {
  if (cond) { pass++; } else { fail++; console.log(`  ✗ ${name}`); }
};
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

// ---------- 1) 0x2A37 解析 ----------
console.log("[1] 0x2A37 心率解析");
ok(HR_SERVICE === "0000180d-0000-1000-8000-00805f9b34fb", "心率服务 UUID 0x180D");
ok(HR_MEASUREMENT === "00002a37-0000-1000-8000-00805f9b34fb", "测量特征 UUID 0x2A37");

// flags bit0=0 → uint8
ok(parseHeartRate([0x00, 72])?.hr === 72, "8-bit: flags=0x00 → 72");
ok(parseHeartRate([0x00, 128])?.hr === 128, "8-bit: 128");
ok(parseHeartRate([0x04, 100])?.hr === 100, "8-bit + 接触支持 0x04");

// flags bit0=1 → uint16 小端
ok(parseHeartRate([0x01, 0x2C, 0x01]) === null, "16-bit 0x012C=300 越界 → null");
ok(parseHeartRate([0x01, 0x05, 0x00]) === null, "16-bit 0x0005=5 低于下限 → null");
ok(parseHeartRate([0x01, 0x64, 0x00])?.hr === 100, "16-bit: 0x0064 = 100");
ok(parseHeartRate([0x01, 0x2C, 0x01]) === null, "16-bit 300 BPM 越界 → null");
ok(parseHeartRate([0x01, 0xE8, 0x03]) === null, "16-bit 1000 BPM 越界 → null");

// 边界过滤
ok(parseHeartRate([0x00, 29]) === null, "29 BPM 低于下限 → null");
ok(parseHeartRate([0x00, 30])?.hr === 30, "30 BPM 边界值有效");
ok(parseHeartRate([0x00, 240])?.hr === 240, "240 BPM 边界值有效");
ok(parseHeartRate([0x00, 241]) === null, "241 BPM 超上限 → null");
ok(parseHeartRate([0x00]) === null, "长度不足 → null");
ok(parseHeartRate(null) === null, "null 输入 → null");
ok(parseHeartRate(new DataView(new Uint8Array([0x00, 88]).buffer))?.hr === 88, "DataView 输入");
ok(parseHeartRate(new Uint8Array([0x00, 66]))?.hr === 66, "Uint8Array 输入");

// 传感器接触
ok(parseHeartRate([0x06, 90])?.sensorContact === true, "0x06: 支持且检测到接触");
ok(parseHeartRate([0x04, 90])?.sensorContact === false, "0x04: 支持但未接触");
ok(parseHeartRate([0x00, 90])?.sensorContact === null, "0x00: 不支持接触检测");

// 能量消耗
const e = parseHeartRate([0x08, 80, 0x10, 0x27]);
ok(e?.hr === 80 && e?.energyExpended === 10000, "能量消耗字段 0x2710");
// RR 间期
const rr = parseHeartRate([0x10, 80, 0x00, 0x04, 0x00, 0x02]);
ok(rr?.hr === 80 && rr.rr.length === 2, "RR 间期 2 个");
ok(near(rr.rr[0], 1024 / 1024, 0.001), "RR[0] = 1.0s");

// ---------- 1b) 扫描软筛选与排序 ----------
console.log("[1b] 设备软筛选 / 排序");
const HR_UUID = "0000180d-0000-1000-8000-00805f9b34fb";
ok(hrScore({ uuids: [HR_UUID] }) >= 100, "广播含 0x180D → 高分");
ok(hrScore({ serviceData: { [HR_UUID]: "01" } }) >= 100, "serviceData 含 0x180D → 高分");
ok(hrScore({ name: "iGPSPORT HR40" }) >= 60, "名字 iGPSPORT → 命中");
ok(hrScore({ name: "Polar H10" }) >= 60, "名字 Polar → 命中");
ok(hrScore({ name: "Magene HRM" }) >= 60, "名字 Magene → 命中");
ok(hrScore({ name: "CooSpo H808S" }) >= 60, "名字 CooSpo → 命中");
ok(hrScore({ name: "Garmin HRM-Dual" }) >= 60, "名字 Garmin → 命中");
ok(hrScore({ name: "Wahoo TICKR" }) >= 60, "名字 Wahoo → 命中");
ok(hrScore({ name: "Mi Band 8" }) >= 30, "名字 Mi Band → 手环级");
ok(hrScore({ name: "Redmi Watch" }) >= 30, "名字 Watch → 手环级");
ok(hrScore({ name: "Soundcore Mini" }) === 0, "音箱 → 0 分");
ok(hrScore({ name: "JBL Flip 5" }) === 0, "JBL 音箱 → 0 分");
ok(hrScore({}) === 0, "空广播 → 0 分");
ok(isLikelyHr({ name: "iGPSPORT" }) && !isLikelyHr({ name: "JBL" }), "isLikelyHr 判定");
// 排序：0x180D 优先，其次相似名字，同分按 rssi
const devs = [
  { deviceId: "c", name: "JBL Flip", score: 0, rssi: -40 },
  { deviceId: "a", name: "HR Belt", score: 60, rssi: -80 },
  { deviceId: "b", name: "Strap", score: 60, rssi: -50 },
  { deviceId: "d", name: "X", score: 100, rssi: -90 },
];
const sorted = [...devs].sort(sortDevices).map((d) => d.deviceId);
ok(sorted[0] === "d", "0x180D 排第一");
ok(sorted.indexOf("b") < sorted.indexOf("a"), "同分按 rssi 排序");
ok(sorted[sorted.length - 1] === "c", "无关设备排最后");

// ---------- 2) Keytel 公式 ----------
console.log("[2] Keytel 卡路里公式");
const male150 = kcalPerMin(150, { sex: "male", weightKg: 70, age: 30 });
const expectMale = (-55.0969 + 0.6309 * 150 + 0.1988 * 70 + 0.2017 * 30) / 4.184;
ok(near(male150, expectMale, 0.001), `男 150bpm/70kg/30y = ${male150.toFixed(3)}`);

const female150 = kcalPerMin(150, { sex: "female", weightKg: 60, age: 28 });
const expectFemale = (-20.4022 + 0.4472 * 150 - 0.1263 * 60 + 0.0740 * 28) / 4.184;
ok(near(female150, expectFemale, 0.001), `女 150bpm/60kg/28y = ${female150.toFixed(3)}`);
ok(female150 !== male150, "男女公式结果不同");

// 下限截断
ok(kcalPerMin(40, { sex: "female", weightKg: 45, age: 20 }) >= MIN_KCAL_PER_MIN, "低心率不低于下限 1.2");
const lowMale = kcalPerMin(30, { sex: "male", weightKg: 40, age: 18 });
ok(lowMale === MIN_KCAL_PER_MIN, "男 30bpm 极低值 → 截断到 1.2");
ok(kcalPerMin(0) === MIN_KCAL_PER_MIN, "HR=0 → 下限");
ok(kcalPerMin(NaN) === MIN_KCAL_PER_MIN, "NaN → 下限");

// ---------- 3) 档案归一化 ----------
console.log("[3] 用户档案兜底");
ok(normalizeProfile({}).weightKg === 70, "缺体重 → 70kg");
ok(normalizeProfile({}).age === 30, "缺年龄 → 30");
ok(normalizeProfile({}).sex === "male", "缺性别 → 男");
ok(normalizeProfile({ sex: "female" }).sex === "female", "女");
ok(normalizeProfile({ weight: 82 }).weightKg === 82, "兼容 weight 字段");
ok(normalizeProfile({ weightKg: 0 }).weightKg === 70, "体重 0 → 兜底");
ok(normalizeProfile({ age: 999 }).age === 100, "年龄上限 100");
ok(DEFAULT_PROFILE.weightKg === 70 && DEFAULT_PROFILE.age === 30, "默认常量正确");

// ---------- 4) 积分引擎 ----------
console.log("[4] 心率卡路里积分");
const eng = createCalorieEngine({ sex: "male", weightKg: 70, age: 30 });
ok(eng.value() === 0, "初始 0");
eng.push(150, 1000);
ok(eng.value() === 0, "首个采样不积分（无 dt）");
eng.push(150, 61000);   // dt = 60s，但按规格截断到 10s
const rate = kcalPerMin(150, { sex: "male", weightKg: 70, age: 30 });
ok(near(eng.value(), rate * (MAX_DT_S / 60), 0.001),
   `60s 间隔被截断到 ${MAX_DT_S}s = ${eng.value().toFixed(3)} kcal`);
ok(eng.avgHr() === 150, "平均心率 150");
ok(eng.maxHr() === 150, "最大心率 150");

// 正常 10 秒采样间隔连续积分
const engA = createCalorieEngine({ sex: "male", weightKg: 70, age: 30 });
for (let i = 0; i <= 6; i++) engA.push(150, i * 10000);   // 0..60s，每 10s 一次
ok(near(engA.value(), rate * 1.0, 0.001), `6×10s = 60s 累计 ${engA.value().toFixed(3)} kcal`);

// dt 截断 10 秒
const eng2 = createCalorieEngine({ sex: "male", weightKg: 70, age: 30 });
eng2.push(150, 0);
eng2.push(150, 120000);  // 声称 120 秒
const capped = kcalPerMin(150, { sex: "male", weightKg: 70, age: 30 }) * (MAX_DT_S / 60);
ok(near(eng2.value(), capped, 0.001), `dt 截断到 ${MAX_DT_S}s，得 ${eng2.value().toFixed(3)}`);

// 异常心率被忽略
const eng3 = createCalorieEngine({});
eng3.push(200, 0);
eng3.push(999, 30000);
ok(eng3.samples() === 1, "999 BPM 被过滤，只记 1 个采样");

// reset
eng3.reset();
ok(eng3.value() === 0 && eng3.samples() === 0, "reset 清零");

// ---------- 5) 无心率回退 ----------
console.log("[5] 无心率回退估算");
const byDur = estimateKcalByDuration(30, { weightKg: 70 }, "muscle");
ok(near(byDur, (5.0 * 3.5 * 70 / 200) * 30, 0.001), `30min 增肌 = ${byDur.toFixed(1)} kcal`);
const byDurFat = estimateKcalByDuration(30, { weightKg: 70 }, "fat");
ok(byDurFat > byDur, "减脂 MET 更高");
ok(estimateKcalByDuration(0, {}, "muscle") === 0, "0 分钟 = 0");
ok(estimateKcalByDuration(-5, {}, "muscle") === 0, "负数分钟 = 0");

const bySets = estimateKcalBySets(4, { weightKg: 70 }, "muscle");
ok(bySets > 0 && near(bySets, estimateKcalByDuration(3, { weightKg: 70 }, "muscle"), 0.001), "4 组 ≈ 3 分钟");

// ---------- 6) 会话汇总 ----------
console.log("[6] 训练记录汇总");
const s1 = summarizeSession({ engine: eng, minutes: 10, sets: 4, profile: {}, goal: "muscle" });
ok(s1.hr_source === "ble", "有心率 → ble");
ok(s1.calories_kcal === Math.round(eng.value()), "用积分值");
ok(s1.avg_hr === 150 && s1.max_hr === 150, "带 avg/max HR");

const empty = createCalorieEngine({});
const s2 = summarizeSession({ engine: empty, minutes: 20, sets: 4, profile: { weightKg: 70 }, goal: "muscle" });
ok(s2.hr_source === "estimated", "无心率 → estimated");
ok(s2.calories_kcal === Math.round(estimateKcalByDuration(20, { weightKg: 70 }, "muscle")), "按时长估算");
ok(s2.avg_hr === 0 && s2.max_hr === 0, "estimated 时 HR 为 0");

const s3 = summarizeSession({ engine: null, minutes: 0, sets: 6, profile: { weightKg: 70 }, goal: "muscle" });
ok(s3.hr_source === "estimated" && s3.calories_kcal > 0, "engine 为 null 也能估算");

// ---------- 8) 心率分区 / 过快预警 ----------
console.log("[8] 心率分区与过快预警");
ok(maxHeartRate(30) === 190, "220-30 = 190");
ok(maxHeartRate(50) === 170, "220-50 = 170");
ok(maxHeartRate(undefined) === 190, "缺年龄按 30 岁 → 190");
ok(maxHeartRate(200) === 120, "年龄封顶 100 → 120");

const z30 = hrZone(110, 30);   // max 190 → 58%
ok(z30.zone === "warmup", "58% → 热身");
ok(hrZone(120, 30).zone === "fatburn", "63% → 燃脂");
ok(hrZone(140, 30).zone === "aerobic", "74% → 有氧");
ok(hrZone(160, 30).zone === "anaerobic", "84% → 无氧");
ok(hrZone(175, 30).zone === "max", "92% → 极限");
ok(hrZone(175, 30).level === "danger", ">90% → danger");
ok(hrZone(160, 30).level === "high", "80-90% → high");
ok(hrZone(140, 30).level === "ok", "正常区间 → ok");
ok(hrZone(0, 30).zone === "none", "0 → none");

// 同龄不同年龄的差异：50 岁 150bpm 已进危险区
ok(hrZone(150, 50).level === "high", "50 岁 150bpm → 88% high");
ok(hrZone(160, 50).level === "danger", "50 岁 160bpm → 94% danger");
ok(hrZone(160, 50).level !== hrZone(160, 30).level, "同心率不同年龄判定不同");

// 持续时长判定：瞬时超标不立即报警
const w = createHrWatch(30);
const r1 = w.push(180, 0);        // 94% 但刚超
ok(r1.level === "high", "刚进入 danger 暂降级为 high");
const r2 = w.push(180, 9000);     // 持续 9 秒
ok(r2.level === "danger", "持续 >8 秒 → danger");
w.reset();
const r3 = w.push(130, 0);
ok(r3.level === "ok", "正常心率不报警");

// ---------- 7) 打卡记录字段保留 ----------
console.log("[7] 打卡记录保留卡路里字段");
const { normalizeRecord, addRecord } = await import("./src/profile.js");
const rec = normalizeRecord({
  planId: "dumbbell_squat", title: "哑铃深蹲",
  minutes: 8, sets: 4, reps: 40,
  calories_kcal: 57.6, avg_hr: 128.4, max_hr: 151, hr_source: "ble",
});
ok(rec.calories_kcal === 58, "calories_kcal 保留并取整");
ok(rec.avg_hr === 128, "avg_hr 保留");
ok(rec.max_hr === 151, "max_hr 保留");
ok(rec.hr_source === "ble", "hr_source 保留");

// 旧记录（无这些字段）不应被塞入默认值
const legacy = normalizeRecord({ planId: "x", title: "y", minutes: 5, sets: 2, reps: 20 });
ok(!("calories_kcal" in legacy), "旧记录不产生 calories_kcal");
ok(!("avg_hr" in legacy), "旧记录不产生 avg_hr");
ok(!("hr_source" in legacy), "旧记录不产生 hr_source");

// addRecord 端到端保留
const list = addRecord([], {
  planId: "dumbbell_squat", title: "哑铃深蹲", minutes: 8, sets: 4, reps: 40,
  calories_kcal: 57, avg_hr: 128, max_hr: 151, hr_source: "ble",
});
ok(list.length === 1 && list[0].calories_kcal === 57 && list[0].hr_source === "ble", "addRecord 端到端保留");
// 无心率回退也保留 estimated
const list2 = addRecord([], { title: "z", minutes: 20, sets: 4, reps: 40, calories_kcal: 120, hr_source: "estimated" });
ok(list2[0].hr_source === "estimated" && list2[0].calories_kcal === 120, "estimated 回退保留");

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);

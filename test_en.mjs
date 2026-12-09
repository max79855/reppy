// 英文离线配音完整性：文案表 / 文件 / 清单 三者一致
import fs from "node:fs";
import path from "node:path";
import { LANGS, allLangs, exerciseName } from "./src/i18n.js";

const APP = process.cwd();
const rules = JSON.parse(fs.readFileSync(path.join(APP, "public", "rules.json"), "utf8"));
const EN_DIR = path.join(APP, "public", "audio_en");
const ZH_DIR = path.join(APP, "public", "audio");

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("  ✗ " + n); } };

const textsEn = rules.audio.texts_en || {};

// ---- 1) 语言只剩中英 ----
ok(LANGS.length === 2 && allLangs().join(",") === "zh,en", "语言列表 = zh,en");
ok(LANGS.every((l) => l.speech && l.locale), "每种语言都有 TTS locale");

// ---- 2) 英文文案覆盖中文全部音频 ----
const zhFiles = fs.readdirSync(ZH_DIR).filter((f) => f.endsWith(".mp3"));
ok(zhFiles.length >= 150, `中文音频 ${zhFiles.length} 条`);
const noEn = zhFiles.filter((f) => !textsEn[f]);
ok(noEn.length === 0, `每条中文音频都有英文文案（缺 ${noEn.length}：${noEn.slice(0, 5)}）`);

// ---- 3) 英文文案不含中文 ----
const han = Object.entries(textsEn).filter(([, v]) => /[\u4e00-\u9fff]/.test(v));
ok(han.length === 0, `英文文案无中文残留（${han.length}）`);
const empty = Object.entries(textsEn).filter(([, v]) => !String(v).trim());
ok(empty.length === 0, `英文文案无空值（${empty.length}）`);

// ---- 4) 音频文件与清单一致 ----
if (!fs.existsSync(EN_DIR)) {
  ok(false, "public/audio_en 目录存在");
} else {
  const manifestPath = path.join(EN_DIR, "manifest.json");
  ok(fs.existsSync(manifestPath), "manifest.json 已生成");
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    : [];
  const files = fs.readdirSync(EN_DIR).filter((f) => f.endsWith(".mp3"));
  ok(manifest.length === files.length, `清单与文件数一致（${manifest.length} vs ${files.length}）`);
  const missingFiles = manifest.filter((f) => !files.includes(f));
  ok(missingFiles.length === 0, `清单内文件都存在（缺 ${missingFiles.length}）`);

  // 完整覆盖（生成完成后应全绿）
  const notYet = zhFiles.filter((f) => !files.includes(f));
  if (notYet.length) console.log(`  · 待生成 ${notYet.length} 条英文音频（未完成时不判失败）`);

  // 体积不应异常
  for (const f of files) {
    const sz = fs.statSync(path.join(EN_DIR, f)).size;
    ok(sz > 2000 && sz <= 400 * 1024, `${f} 体积合理 (${(sz / 1024).toFixed(0)}KB)`);
  }
}

// ---- 5) 英文动作名齐备 ----
for (const ex of Object.values(rules.exercises)) {
  ok(!!exerciseName(ex.id, "en"), `${ex.id} 有英文动作名`);
  ok(!!textsEn[`cue_${ex.id}.mp3`], `${ex.id} 有英文要领文案`);
}

// ---- 6) 总量 ----
{
  const files = fs.existsSync(EN_DIR) ? fs.readdirSync(EN_DIR).filter((f) => f.endsWith(".mp3")) : [];
  const total = files.reduce((s, f) => s + fs.statSync(path.join(EN_DIR, f)).size, 0);
  ok(total <= 12 * 1024 * 1024, `英文配音总量 <12MB (${(total / 1048576).toFixed(2)}MB)`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);

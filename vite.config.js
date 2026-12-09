import { defineConfig } from "vite";
import basicSsl from "@vitejs/plugin-basic-ssl";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import crypto from "node:crypto";

// 复盘文本是动态的，没法预生成 —— 服务端用 edge-tts 现合成一个 mp3 再给手机播
const APP_DIR = process.cwd();                        // npm run dev 时就是 app/
const PYTHON = path.join(APP_DIR, "..", ".venv", "Scripts", "python.exe");
const TTS_ONCE = path.join(APP_DIR, "..", "vision", "tts_once.py");

function synth(text, cb) {
  const dir = path.join(process.cwd(), "public", "audio");
  const name = "coach_" + crypto.createHash("sha1").update(text).digest("hex").slice(0, 10) + ".mp3";
  const out = path.join(dir, name);
  if (fs.existsSync(out) && fs.statSync(out).size > 1200) return cb(null, "/audio/" + name);
  execFile(PYTHON, [TTS_ONCE, text, out], { timeout: 20000 }, (err) => {
    if (err) return cb(err);
    cb(null, "/audio/" + name);
  });
}

// ---------------------------------------------------------------- 本地 Key 读取
// Key 只在 Node 侧使用，绝不下发到前端。优先环境变量，其次 ~/.hermes/.env
const ENV_FILE = path.join(os.homedir(), "AppData", "Local", "hermes", ".env");

function readEnv() {
  const env = {};
  try {
    for (const line of fs.readFileSync(ENV_FILE, "utf-8").split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith("#") || !s.includes("=")) continue;
      const i = s.indexOf("=");
      env[s.slice(0, i).trim()] = s.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    }
  } catch (e) {
    console.warn("[proxy] 读不到 .env：", e.message);
  }
  return env;
}

// ---------------------------------------------------------------- 真机数据回传
// 手机点「结束本组」时把逐帧角度写回电脑：app/last_live_log.json
function liveLogSink() {
  return {
    name: "live-log-sink",
    configureServer(server) {
      server.middlewares.use("/api/log", (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          return res.end(JSON.stringify({ error: "POST only" }));
        }
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            const data = JSON.parse(body || "{}");
            const dst = path.join(process.cwd(), "last_live_log.json");
            fs.writeFileSync(dst, JSON.stringify(data, null, 1), "utf-8");
            const n = Array.isArray(data.frames) ? data.frames.length : 0;
            console.log(`[live-log] 写入 ${n} 帧 -> ${dst}`);
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ ok: true, frames: n, path: dst }));
          } catch (e) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: String(e.message || e) }));
          }
        });
      });
    },
  };
}

// ---------------------------------------------------------------- 慢通道代理
function coachProxy() {
  return {
    name: "coach-proxy",
    configureServer(server) {
      server.middlewares.use("/api/coach", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          return res.end(JSON.stringify({ error: "POST only" }));
        }
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", async () => {
          const send = (code, obj) => {
            res.statusCode = code;
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.end(JSON.stringify(obj));
          };
          try {
            const env = readEnv();
            const key = process.env.DEEPSEEK_API_KEY || env.DEEPSEEK_API_KEY;
            const base = process.env.DEEPSEEK_BASE_URL || env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
            if (!key) return send(500, { error: "服务端未配置 DEEPSEEK_API_KEY" });

            const { exercise, summary } = JSON.parse(body || "{}");
            if (!summary) return send(400, { error: "missing summary" });

            // 从 rules.json 取该动作的标准与红线文案，避免模型凭空编造问题
            let ex = null;
            try {
              const rulesPath = path.join(process.cwd(), "public", "rules.json");
              ex = JSON.parse(fs.readFileSync(rulesPath, "utf-8")).exercises?.[summary.exercise || exercise];
            } catch { /* 读不到就不带标准 */ }

            const cues = Object.entries(summary.cues || {})
              .map(([id, v]) => `${id} ${v.name} ×${v.count}`)
              .join("；") || "无明显代偿";

            const reps = Array.isArray(summary.reps_stats) ? summary.reps_stats : [];
            const table = reps.slice(0, 20).map((r) =>
              `#${r.index} 总${r.total_s ?? "?"}s 下放${r.ecc_s ?? "?"}s 幅度${r.amplitude ?? "?"}° ` +
              `最深${r.depth ?? "?"}° 前倾${r.torso_max ?? "?"}° 内扣${r.valgus_peak ?? "?"}cm ` +
              `提醒[${(r.cues || []).join("/") || "无"}]`
            ).join("\n");

            const prompt =
              `动作：${summary.exercise_cn || ex?.cn || exercise}（${ex?.tempo?.label || ""}，` +
              `要求下放≥${ex?.tempo?.ecc_min_s ?? 1.5}s、单次≥${ex?.tempo?.rep_min_s ?? 2}s）\n` +
              (ex?.form ? `正确标准：${ex.form}\n` : "") +
              `共 ${summary.reps} 次，总时长 ${summary.duration_s} 秒。提醒汇总：${cues}\n` +
              (table ? `逐次明细：\n${table}\n` : "") +
              `\n你是专业健身私教。请完成两件事：\n` +
              `1) 对比前几次与后几次的节奏和动作变形，指出从第几次开始抢速度/变形，并说清表现（例如「前3个下放都稳在2秒以上，第4个掉到1.1秒，前倾变大」）；\n` +
              `2) 给 2~3 条下一组能立刻执行的具体建议。\n` +
              `要求：全中文口语、不用解剖术语、不喊口号，总长不超过 120 字。\n` +
              `另外给一句不超过 60 字、适合语音播报的浓缩版（2~3 句短句）。\n` +
              `只输出 JSON：{"text":"完整诊断","tts":"语音浓缩版"}`;

            const r = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
              method: "POST",
              headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
              body: JSON.stringify({
                model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
                messages: [{ role: "user", content: prompt }],
                temperature: 0.3,
                max_tokens: 500,
                response_format: { type: "json_object" },
              }),
            });
            const j = await r.json();
            if (!r.ok) return send(r.status, { error: j?.error?.message || `upstream ${r.status}` });
            const raw = j.choices?.[0]?.message?.content?.trim() || "";
            if (!raw) return send(200, { text: "", chars: 0, usage: j.usage });

            // 模型被要求输出 JSON，容错解析（可能带 ```json 包裹）
            let full = raw, tts = raw;
            try {
              const m = raw.match(/\{[\s\S]*\}/);
              const obj = JSON.parse(m ? m[0] : raw);
              if (obj.text) full = String(obj.text).trim();
              if (obj.tts) tts = String(obj.tts).trim();
            } catch {
              // 解析失败（例如模型把 JSON 截断）时，把裸 JSON 痕迹去掉，避免把 {"text": 念给用户听
              full = raw.replace(/^\s*\{[\s\S]*?"text"\s*:\s*"/, "").replace(/",?\s*"tts"[\s\S]*$/, "")
                .replace(/\\n/g, " ").replace(/["{}]/g, "").trim() || raw;
              tts = full;
            }

            // 语音只念浓缩版（2~3 句，控制在 8 秒内）
            synth(tts, (err, audioUrl) => {
              if (err) console.warn("[tts] 合成失败:", err.message);
              send(200, {
                text: full, tts, chars: full.length, tts_chars: tts.length,
                audio: err ? null : audioUrl, usage: j.usage,
              });
            });
          } catch (e) {
            send(500, { error: String(e.message || e) });
          }
        });
      });
    },
  };
}

// adb reverse + http://localhost 属于安全上下文，摄像头可用且不用自签名证书
const HTTP_ONLY = process.env.HTTP_ONLY === "1";

export default defineConfig({
  plugins: HTTP_ONLY ? [coachProxy(), liveLogSink()] : [basicSsl(), coachProxy(), liveLogSink()],
  server: {
    host: true,          // 监听 0.0.0.0，手机可访问
    port: Number(process.env.PORT) || 5173,
    strictPort: true,
    https: !HTTP_ONLY,
  },
  optimizeDeps: { include: ["@mediapipe/tasks-vision"] },
});

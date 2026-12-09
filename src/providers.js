// 服务商预设 + 三套原生协议（openai / gemini / anthropic）
// 纯函数设计：不碰 DOM，方便在 Node 里跑单元测试。

export const PROVIDERS = [
  // ---- 国内 ----
  { id: "deepseek", label: "DeepSeek", protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat",
    keyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "qwen", label: "通义千问", labelEn: "Qwen (Alibaba)", protocol: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus",
    keyUrl: "https://bailian.console.aliyun.com/?apiKey=1" },
  { id: "kimi", label: "Kimi", protocol: "openai",
    baseUrl: "https://api.moonshot.cn/v1", model: "moonshot-v1-8k",
    keyUrl: "https://platform.moonshot.cn/console/api-keys" },
  { id: "zhipu", label: "智谱", labelEn: "Zhipu GLM", protocol: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4-flash",
    keyUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys" },
  { id: "siliconflow", label: "硅基流动", labelEn: "SiliconFlow", protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1", model: "deepseek-ai/DeepSeek-V3",
    keyUrl: "https://cloud.siliconflow.cn/account/ak" },
  { id: "volcano", label: "火山方舟", labelEn: "Volcengine Ark", protocol: "openai",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3", model: "doubao-pro-32k",
    keyUrl: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey" },
  { id: "minimax", label: "MiniMax", protocol: "openai",
    baseUrl: "https://api.minimax.chat/v1", model: "abab6.5s-chat",
    keyUrl: "https://platform.minimaxi.com/user-center/basic-information/interface-key" },
  { id: "hunyuan", label: "腾讯混元", labelEn: "Tencent Hunyuan", protocol: "openai",
    baseUrl: "https://api.hunyuan.cloud.tencent.com/v1", model: "hunyuan-turbos-latest",
    keyUrl: "https://console.cloud.tencent.com/hunyuan/api-key" },
  // ---- 海外 / 本地 ----
  { id: "gemini", label: "Gemini", protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-flash",
    keyUrl: "https://aistudio.google.com/app/apikey" },
  { id: "openai", label: "OpenAI", protocol: "openai",
    baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini",
    keyUrl: "https://platform.openai.com/api-keys" },
  { id: "anthropic", label: "Anthropic", protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1", model: "claude-3-5-haiku-latest",
    keyUrl: "https://console.anthropic.com/settings/keys" },
  { id: "xai", label: "xAI", protocol: "openai",
    baseUrl: "https://api.x.ai/v1", model: "grok-2-latest",
    keyUrl: "https://console.x.ai/" },
  { id: "openrouter", label: "OpenRouter", protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini",
    keyUrl: "https://openrouter.ai/keys" },
  { id: "groq", label: "Groq", protocol: "openai",
    baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile",
    keyUrl: "https://console.groq.com/keys" },
  { id: "ollama", label: "Ollama", protocol: "openai",
    baseUrl: "http://localhost:11434/v1", model: "llama3.2",
    keyUrl: "https://ollama.com/download" },
  // ---- 自定义中转 ----
  { id: "custom", label: "自定义", protocol: "openai", baseUrl: "", model: "", keyUrl: "" },
];

export const ANTHROPIC_VERSION = "2023-06-01";

// ---------------------------------------------------------------- 复盘 Prompt
/**
 * 组末复盘提示词。纯函数：profile / goalLine 由调用方传入，便于单测与多语言。
 * @param {{tempo?: object}} ex      动作定义（取节奏标准）
 * @param {object} summary           本组统计
 * @param {{lang?: string, profile?: object, goalLine?: string, bodyLine?: string}} opts
 */
export function buildCoachPrompt(ex, summary, opts = {}) {
  const lang = opts.lang || "zh";
  const t = ex?.tempo || {};
  const reps = (summary.reps_stats || []).map((r) =>
    `#${r.index}: total ${r.total_s}s / eccentric ${r.ecc_s ?? "-"}s / ROM ${r.amplitude} / depth ${r.depth} / torso ${r.torso_max}° / valgus ${r.valgus_peak}cm / cues[${(r.cues || []).join("/") || "none"}]`).join("\n");

  const langInstr = lang === "en"
    ? "Write the whole review in natural, concise English with a coach's tone."
      : "请用简体中文输出复盘内容（简洁的教练口吻）。";

  const persona = lang === "en"
    ? "You are a restrained, professional personal trainer. Plain and steady tone, no slogans, no flattery."
      : "你是一位克制、专业的私人教练。用平实笃定的语气，不喊口号、不讨好。";

  const goalLine = opts.goalLine
    || (opts.profile?.goal === "fat"
      ? "用户当前目标为减脂，请提示其选用较轻哑铃、以高组数与连贯节奏维持燃脂心率"
      : "用户当前目标为增肌，请提示其选用较重哑铃、严格控制 3–4 秒慢离心发力");

  const bodyLine = opts.bodyLine || "";

  return `${goalLine}。
${bodyLine}
${persona}
${langInstr}

动作 Exercise: ${summary.exercise_cn || summary.exercise}
本组完成 ${summary.reps} 次 / target ${summary.target || 15}
节奏标准 Tempo: 单次 ${t.target_s || "2.5–3.5"} 秒，离心下放 ≥ ${t.ecc_min_s ?? 1.5} 秒
逐次明细 Reps:
${reps || "(no per-rep data)"}

请像真人私教复盘：先对比前几次与后几次的节奏和变形变化，再点出最突出的一个问题，最后给 2–3 条下一组的具体建议。
同时从这些标签里选 2–3 个最贴合的，用来拼播报音频（tags 本身保持英文不变）：
节奏 rhythm_good rhythm_fast rhythm_slow
问题 issue_knee issue_lean issue_back issue_bounce issue_swing issue_depth
建议 advice_tempo advice_depth advice_brace advice_rest
只输出 JSON（键名固定英文）：{"text":"<${langInstr}>","audio_tags":["rhythm_fast","issue_lean","advice_tempo"]}`;
}

export function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) || PROVIDERS[PROVIDERS.length - 1];
}

const trimSlash = (s) => String(s || "").replace(/\/+$/, "");

/** 解析 Key：支持逗号 / 换行 / 分号分隔 */
export function parseKeys(raw) {
  return String(raw || "")
    .split(/[\s,;，；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 把「服务商 + 用户改动」合并成最终配置 */
export function normalizeConfig(cfg = {}) {
  const prov = getProvider(cfg.provider);
  return {
    provider: prov.id,
    protocol: cfg.protocol || prov.protocol,
    baseUrl: trimSlash(cfg.baseUrl || prov.baseUrl),
    model: cfg.model || prov.model,
    keys: Array.isArray(cfg.keys) ? cfg.keys : parseKeys(cfg.key || ""),
  };
}

// ---------------------------------------------------------------- 请求构造
export function buildChatRequest(cfg, { system = "", user = "", maxTokens = 600, temperature = 0.4, json = true } = {}) {
  const c = normalizeConfig(cfg);
  const key = c.keys[0] || "";
  if (c.protocol === "gemini") {
    return {
      url: `${c.baseUrl}/models/${encodeURIComponent(c.model)}:generateContent?key=${encodeURIComponent(key)}`,
      options: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: system ? { parts: [{ text: system }] } : undefined,
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: {
            temperature,
            maxOutputTokens: maxTokens,
            ...(json ? { responseMimeType: "application/json" } : {}),
          },
        }),
      },
    };
  }
  if (c.protocol === "anthropic") {
    return {
      url: `${c.baseUrl}/messages`,
      options: {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": ANTHROPIC_VERSION,
        },
        body: JSON.stringify({
          model: c.model,
          max_tokens: maxTokens,
          temperature,
          system: system || undefined,
          messages: [{ role: "user", content: user }],
        }),
      },
    };
  }
  // openai 兼容（含中转站）
  return {
    url: `${c.baseUrl}/chat/completions`,
    options: {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: c.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature,
        max_tokens: maxTokens,
        // DeepSeek 等会校验：用 json_object 时提示词里必须出现 "json"，
        // 所以探活这类短请求不带 response_format。
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }),
    },
  };
}

export function buildModelsRequest(cfg) {
  const c = normalizeConfig(cfg);
  const key = c.keys[0] || "";
  if (c.protocol === "gemini") {
    return {
      url: `${c.baseUrl}/models?key=${encodeURIComponent(key)}`,
      options: { method: "GET" },
    };
  }
  if (c.protocol === "anthropic") {
    return {
      url: `${c.baseUrl}/models`,
      options: {
        method: "GET",
        headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION },
      },
    };
  }
  return {
    url: `${c.baseUrl}/models`,
    options: { method: "GET", headers: { authorization: `Bearer ${key}` } },
  };
}

// ---------------------------------------------------------------- 响应解析
function parseMaybeJson(text) {
  if (typeof text !== "string") return text;
  const s = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try { return JSON.parse(s); } catch { /* 不是纯 JSON */ }
  const m = s.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* ignore */ } }
  return { text: s, audio_tags: [] };
}

export function parseChatResponse(protocol, json) {
  let raw = "";
  if (protocol === "gemini") {
    const parts = json?.candidates?.[0]?.content?.parts || [];
    raw = parts.map((p) => p.text || "").join("");
  } else if (protocol === "anthropic") {
    const blocks = json?.content || [];
    raw = blocks.filter((b) => b.type === "text").map((b) => b.text).join("");
  } else {
    raw = json?.choices?.[0]?.message?.content || "";
  }
  const parsed = parseMaybeJson(raw);
  if (typeof parsed === "string") return { text: parsed, audio_tags: [] };
  return {
    text: parsed.text || parsed.content || "",
    audio_tags: Array.isArray(parsed.audio_tags) ? parsed.audio_tags : [],
    tts: parsed.tts || "",
  };
}

export function parseModelsResponse(protocol, json) {
  if (protocol === "gemini") {
    return (json?.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter(Boolean);
  }
  const list = json?.data || json?.models || [];
  return list.map((m) => m.id || m.name).filter(Boolean);
}

// ---------------------------------------------------------------- 网络封装
/** 依次尝试多个 Key，遇到 401/403/429/网络错误就换下一个 */
export async function withKeyRotation(keys, fn) {
  const list = (keys || []).filter(Boolean);
  if (!list.length) throw new Error("没有可用的 API Key");
  let lastErr = null;
  for (let i = 0; i < list.length; i++) {
    try {
      return await fn(list[i], i);
    } catch (e) {
      lastErr = e;
      const retriable = !e.status || e.status === 401 || e.status === 403 || e.status === 429 || e.status >= 500;
      if (!retriable) throw e;
    }
  }
  throw lastErr;
}

/** 从各家错误响应里抽出人话 */
export function extractError(body) {
  if (!body) return "";
  try {
    const j = JSON.parse(body);
    return j?.error?.message || j?.error?.msg || j?.message || j?.msg || "";
  } catch {
    const m = String(body).match(/"message"\s*:\s*"([^"]{1,200})"/);
    return m ? m[1] : "";
  }
}

async function doFetch(fetchImpl, url, options, timeoutMs) {
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const resp = await fetchImpl(url, ctl ? { ...options, signal: ctl.signal } : options);
    if (!resp.ok) {
      const body = await resp.text().catch(() => "");
      const detail = extractError(body) || body.slice(0, 160);
      const err = new Error(`HTTP ${resp.status} ${detail}`);
      err.status = resp.status;
      err.body = body;
      throw err;
    }
    return await resp.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 拉模型列表（多 Key 轮换） */
export async function listModels(cfg, fetchImpl = globalThis.fetch, { timeoutMs = 12000 } = {}) {
  const c = normalizeConfig(cfg);
  const models = await withKeyRotation(c.keys, async (key) => {
    const req = buildModelsRequest({ ...c, keys: [key] });
    const json = await doFetch(fetchImpl, req.url, req.options, timeoutMs);
    const ids = parseModelsResponse(c.protocol, json);
    if (!ids.length) throw new Error("模型列表为空");
    return ids;
  });
  return [...new Set(models)];
}

/** 发一次复盘对话 */
export async function chat(cfg, messages, fetchImpl = globalThis.fetch, { timeoutMs = 45000 } = {}) {
  const c = normalizeConfig(cfg);
  return withKeyRotation(c.keys, async (key) => {
    const run = async (withJson) => {
      const req = buildChatRequest({ ...c, keys: [key] }, { ...messages, json: withJson });
      const json = await doFetch(fetchImpl, req.url, req.options, timeoutMs);
      answer = parseChatResponse(c.protocol, json);
      if (!answer.text) throw new Error("返回内容为空");
    };
    let answer = null;
    try {
      await run(true);
    } catch (e) {
      // 某些服务商（DeepSeek/部分中转）要求提示词里出现 "json" 才能用 json_object，
      // 报这个错就退一步：不带 response_format 再试一次
      if (/json/i.test(e.message || "") && /response_format|json_object|400/i.test(e.message || "")) {
        answer = null;
        await run(false);
      } else {
        throw e;
      }
    }
    return answer;
  });
}

/** 测试连通性：发一条极短请求 */
export async function testConnection(cfg, fetchImpl = globalThis.fetch) {
  const c = normalizeConfig(cfg);
  if (!c.keys.length) return { ok: false, error: "请先填写 API Key" };
  if (!c.baseUrl) return { ok: false, error: "请先填写接口地址" };
  if (!c.model) return { ok: false, error: "请先选择模型" };
  // 只要 HTTP 2xx 就算连通——测试请求的返回内容不一定是复盘 JSON
  try {
    const req = buildChatRequest(
      { ...c, keys: [c.keys[0]] },
      { system: "只回复 OK", user: "ping", maxTokens: 16, json: false },
    );
    const json = await doFetch(fetchImpl, req.url, req.options, 15000);
    const out = parseChatResponse(c.protocol, json);
    return { ok: true, text: out.text || "(空回复，但连接正常)" };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

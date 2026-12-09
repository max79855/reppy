// 单元测试：服务商预设 / 三套协议请求构造与响应解析 / 模型列表 / 多 Key 轮换
import {
  PROVIDERS, getProvider, parseKeys, normalizeConfig,
  buildChatRequest, buildModelsRequest, parseChatResponse, parseModelsResponse,
  listModels, chat, testConnection, withKeyRotation,
} from "./src/providers.js";

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; } else { fail++; console.log("  ✗ " + name); } };

// ---------- 1) 预设目录 ----------
{
  console.log("\n[1] 服务商预设");
  const ids = PROVIDERS.map((p) => p.id);
  const need = ["deepseek", "qwen", "kimi", "zhipu", "siliconflow", "volcano", "minimax", "hunyuan",
    "gemini", "openai", "anthropic", "xai", "openrouter", "groq", "ollama", "custom"];
  ok(need.every((n) => ids.includes(n)), `16 个预设齐全（${ids.length}）`);
  ok(getProvider("gemini").protocol === "gemini", "Gemini 走 gemini 协议");
  ok(getProvider("anthropic").protocol === "anthropic", "Anthropic 走 anthropic 协议");
  ok(getProvider("deepseek").protocol === "openai", "DeepSeek 走 openai 协议");
  ok(PROVIDERS.every((p) => p.id === "custom" || p.keyUrl), "除自定义外都有申请链接");
}

// ---------- 2) Key 解析与配置归一 ----------
{
  console.log("\n[2] 多 Key 解析");
  ok(JSON.stringify(parseKeys("a,b\nc；d")) === JSON.stringify(["a", "b", "c", "d"]), "逗号/换行/中文分号都切分");
  ok(parseKeys("  ").length === 0, "空串得到空数组");
  const c = normalizeConfig({ provider: "deepseek", key: "k1,k2" });
  ok(c.baseUrl === "https://api.deepseek.com/v1" && c.model === "deepseek-chat", "缺省填服务商默认 base/model");
  ok(c.keys.length === 2, "keys 数组来自输入");
  ok(normalizeConfig({ provider: "custom", baseUrl: "https://x.com/v1/", model: "m", key: "k" }).baseUrl === "https://x.com/v1",
    "结尾斜杠被去掉");
}

// ---------- 3) openai 协议 ----------
{
  console.log("\n[3] openai 协议请求/响应");
  const req = buildChatRequest({ provider: "deepseek", key: "sk-1" }, { system: "S", user: "U", maxTokens: 100 });
  ok(req.url === "https://api.deepseek.com/v1/chat/completions", `URL 正确（${req.url}）`);
  ok(req.options.headers.authorization === "Bearer sk-1", "Authorization: Bearer");
  const body = JSON.parse(req.options.body);
  ok(body.model === "deepseek-chat" && body.max_tokens === 100, "model/max_tokens 正确");
  ok(body.messages[0].role === "system" && body.messages[1].content === "U", "messages 结构正确");
  ok(body.response_format?.type === "json_object", "要求 JSON 输出");

  const out = parseChatResponse("openai", {
    choices: [{ message: { content: '{"text":"先慢放","audio_tags":["rhythm_fast","advice_tempo"]}' } }],
  });
  ok(out.text === "先慢放" && out.audio_tags.length === 2, "解析 text + audio_tags");

  const messy = parseChatResponse("openai", { choices: [{ message: { content: '```json\n{"text":"x"}\n```' } }] });
  ok(messy.text === "x", "剥掉 ```json 围栏");
}

// ---------- 4) gemini 协议 ----------
{
  console.log("\n[4] gemini 协议");
  const req = buildChatRequest({ provider: "gemini", key: "gk" }, { system: "S", user: "U", maxTokens: 88 });
  ok(req.url === "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=gk",
    `URL 带 key（${req.url.slice(0, 70)}…)`);
  const body = JSON.parse(req.options.body);
  ok(body.contents[0].parts[0].text === "U" && body.systemInstruction.parts[0].text === "S", "contents/systemInstruction");
  ok(body.generationConfig.maxOutputTokens === 88, "maxOutputTokens");

  const out = parseChatResponse("gemini", {
    candidates: [{ content: { parts: [{ text: '{"text":"稳住了","audio_tags":["issue_knee"]}' }] } }],
  });
  ok(out.text === "稳住了" && out.audio_tags[0] === "issue_knee", "解析 gemini 返回");

  const models = parseModelsResponse("gemini", {
    models: [
      { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent", "countTokens"] },
      { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] },
    ],
  });
  ok(models.length === 1 && models[0] === "gemini-2.5-flash", `只留 generateContent 且去前缀（${models}）`);
}

// ---------- 5) anthropic 协议 ----------
{
  console.log("\n[5] anthropic 协议");
  const req = buildChatRequest({ provider: "anthropic", key: "ak" }, { system: "S", user: "U" });
  ok(req.url === "https://api.anthropic.com/v1/messages", req.url);
  ok(req.options.headers["x-api-key"] === "ak", "x-api-key");
  ok(req.options.headers["anthropic-version"] === "2023-06-01", "anthropic-version");
  const body = JSON.parse(req.options.body);
  ok(body.system === "S" && body.messages[0].content === "U", "system 独立字段");

  const out = parseChatResponse("anthropic", {
    content: [{ type: "text", text: '{"text":"幅度做满","audio_tags":["issue_depth"]}' }],
  });
  ok(out.text === "幅度做满" && out.audio_tags.length === 1, "解析 anthropic 返回");

  const mreq = buildModelsRequest({ provider: "anthropic", key: "ak" });
  ok(mreq.url.endsWith("/models") && mreq.options.headers["x-api-key"] === "ak", "anthropic 模型列表请求头");
}

// ---------- 6) 模型列表解析（openai 系） ----------
{
  console.log("\n[6] openai 系模型列表");
  const ids = parseModelsResponse("openai", { data: [{ id: "gpt-4o-mini" }, { id: "gpt-4o" }] });
  ok(ids.length === 2 && ids[0] === "gpt-4o-mini", "data[].id");
  const mreq = buildModelsRequest({ provider: "deepseek", key: "k" });
  ok(mreq.url === "https://api.deepseek.com/v1/models" && mreq.options.headers.authorization === "Bearer k", "模型列表 URL/头");
}

// ---------- 7) 多 Key 轮换 ----------
{
  console.log("\n[7] 多 Key 轮换");
  const tried = [];
  const fakeFetch = async (url, opts) => {
    const key = (opts.headers.authorization || opts.headers["x-api-key"] || "").replace("Bearer ", "");
    tried.push(key);
    if (key.startsWith("bad")) return { ok: false, status: 401, text: async () => "unauthorized" };
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"text":"ok"}' } }] }) };
  };
  const out = await chat({ provider: "deepseek", keys: ["bad", "good"], model: "deepseek-chat" },
    { system: "s", user: "u" }, fakeFetch);
  ok(out.text === "ok", "第一个 Key 401 后自动换第二个");
  ok(tried.join(",") === "bad,good", `按顺序尝试（${tried}）`);

  let allFail = false;
  try {
    await chat({ provider: "deepseek", keys: ["bad", "bad2"], model: "m" }, { system: "s", user: "u" }, fakeFetch);
  } catch (e) { allFail = /HTTP 401/.test(e.message); }
  ok(allFail, "全部失败时抛错");
}

// ---------- 8) 模型列表走轮换 + testConnection ----------
{
  console.log("\n[8] listModels / testConnection");
  const fakeFetch = async (url, opts) => {
    const key = (opts.headers?.authorization || "").replace("Bearer ", "");
    if (opts.method === "GET") {
      if (key === "bad") return { ok: false, status: 429, text: async () => "rate limited" };
      return { ok: true, json: async () => ({ data: [{ id: "m1" }, { id: "m2" }] }) };
    }
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"ok":true}' } }] }) };
  };
  const models = await listModels({ provider: "deepseek", keys: ["bad", "good"], model: "x" }, fakeFetch);
  ok(models.join(",") === "m1,m2", `限流 429 后换 Key 取到模型（${models}）`);

  const good = await testConnection({ provider: "deepseek", keys: ["good"], model: "m" }, fakeFetch);
  ok(good.ok === true, "连通测试成功");
  const bad = await testConnection({ provider: "deepseek", keys: [], model: "m" }, fakeFetch);
  ok(bad.ok === false && /Key/.test(bad.error), "没填 Key 时提示");
}

// ---------- 9) DeepSeek 400 "response_format 需要提示词含 json" 的兜底 ----------
{
  console.log("\n[9] 探活不带 response_format / 400 自动降级重试");
  const probe = buildChatRequest({ provider: "deepseek", key: "k" }, { system: "只回复 OK", user: "ping", maxTokens: 16, json: false });
  ok(!("response_format" in JSON.parse(probe.options.body)), "探活请求不带 response_format");

  const coach = buildChatRequest({ provider: "deepseek", key: "k" }, { system: "只输出 JSON", user: "复盘", maxTokens: 100 });
  ok(JSON.parse(coach.options.body).response_format?.type === "json_object", "复盘请求仍要求 JSON");

  // 第一次 400（json_object 校验失败），第二次去掉 response_format 成功
  let calls = [];
  const fakeFetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(!!body.response_format);
    if (body.response_format) {
      return { ok: false, status: 400, text: async () =>
        '{"error":{"message":"Prompt must contain the word \'json\' in some form to use \'response_format\' of type \'json_object\'.","type":"invalid_request_error"}}' };
    }
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"text":"稳住了"}' } }] }) };
  };
  const out = await chat({ provider: "deepseek", keys: ["k"], model: "deepseek-chat" }, { system: "s", user: "u" }, fakeFetch);
  ok(out.text === "稳住了", "降级重试后拿到复盘内容");
  ok(calls.join(",") === "true,false", `只重试一次且去掉 response_format（${calls}）`);

  // 其他 400（比如 model 不存在）不应该被误重试
  let n = 0;
  const fake2 = async () => { n++; return { ok: false, status: 400, text: async () => '{"error":{"message":"Model Not Exist"}}' }; };
  let msg = "";
  try { await chat({ provider: "deepseek", keys: ["k"], model: "bad" }, { system: "s", user: "u" }, fake2); } catch (e) { msg = e.message; }
  ok(n === 1 && /Model Not Exist/.test(msg), `非 json 类 400 直接报错（${msg.slice(0, 40)}）`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);

// 动作库 / 语音包热更新
// 协议：manifest.json = {
//   "version": "2026.12.05-1",
//   "rules_url": "https://host/jiansheng/rules.json",
//   "audio_base": "https://host/jiansheng/",        // 可选，音频相对路径前缀
//   "audio_files": ["audio/xxxx.mp3", ...]
// }
// 策略：manifest 3 秒超时；rules 与音频全部下载成功才切换版本，任何一步失败都保留本地内置版本。

const LS_RULES = "js_rules_cache";       // {version, rules}
const LS_VER = "js_rules_version";
const LS_URL = "js_update_url";
const CACHE_PREFIX = "js-audio-";


/** 收集 rules 里真正引用到的音频路径 */
export function collectAudioRefs(rules) {
  const set = new Set();
  const add = (u) => { if (typeof u === "string" && u && !u.startsWith("blob:")) set.add(u); };
  const a = rules.audio || {};
  Object.values(a.urls || {}).forEach(add);
  Object.values(a.pools || {}).forEach((arr) => (arr || []).forEach(add));
  for (const ex of Object.values(rules.exercises || {})) {
    for (const c of Object.values(ex.cues || {})) add(c.audio);
  }
  return [...set];
}

const baseName = (u) => String(u).split("?")[0].split("/").pop();

/** 内置 /audio/ 里已有的文件（来自打包进 App 的 rules.json） */
async function builtinAudioSet() {
  try {
    const r = await fetchWithTimeout("/rules.json", 3000);
    const j = await r.json();
    return new Set(collectAudioRefs(j).map(baseName));
  } catch {
    return new Set();
  }
}

/** 历史版本缓存里已有的文件名（跨版本复用，不重复下载） */
async function cachedAudioSet() {
  const out = new Set();
  if (!("caches" in window)) return out;
  for (const name of await caches.keys()) {
    if (!name.startsWith(CACHE_PREFIX)) continue;
    const cache = await caches.open(name);
    for (const req of await cache.keys()) out.add(baseName(new URL(req.url).pathname));
  }
  return out;
}

/** 把远端规则里「本地已有」的音频改写回 /audio/xxx.mp3，保证离线也能播 */
function localizeAudio(rules, builtinSet) {
  const fix = (u) => {
    if (typeof u !== "string" || !u || u.startsWith("blob:")) return u;
    const b = baseName(u);
    return builtinSet.has(b) ? "/audio/" + b : u;
  };
  const a = rules.audio || {};
  for (const k of Object.keys(a.urls || {})) a.urls[k] = fix(a.urls[k]);
  for (const k of Object.keys(a.pools || {})) a.pools[k] = (a.pools[k] || []).map(fix);
  for (const ex of Object.values(rules.exercises || {})) {
    for (const c of Object.values(ex.cues || {})) if (c.audio) c.audio = fix(c.audio);
  }
  return rules;
}

export function getUpdateUrl() {
  return localStorage.getItem(LS_URL) || "";
}
export function setUpdateUrl(u) {
  if (u) localStorage.setItem(LS_URL, u.trim());
  else localStorage.removeItem(LS_URL);
}

export function activeVersion() {
  return localStorage.getItem(LS_VER) || "builtin";
}

export async function fetchWithTimeout(url, ms = 3000, opts = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

/** 把缓存里的音频变成本地 blob URL，供 <audio> 直接播 */
async function blobMapOf(cacheName, files) {
  const map = new Map();
  if (!("caches" in window)) return map;
  const cache = await caches.open(cacheName);
  for (const f of files) {
    const hit = await cache.match(f.url);
    if (!hit) continue;
    const blob = await hit.blob();
    map.set(f.key, URL.createObjectURL(blob));
  }
  return map;
}

/** 远端规则里的音频路径 → blob URL（没有缓存到的保留原地址） */
function rewriteAudio(rules, map) {
  const fix = (u) => map.get(u) || u;
  if (rules.audio) {
    for (const k of Object.keys(rules.audio.urls || {})) rules.audio.urls[k] = fix(rules.audio.urls[k]);
    for (const k of Object.keys(rules.audio.pools || {})) rules.audio.pools[k] = (rules.audio.pools[k] || []).map(fix);
  }
  for (const ex of Object.values(rules.exercises || {})) {
    for (const c of Object.values(ex.cues || {})) if (c.audio) c.audio = fix(c.audio);
  }
  return rules;
}

/** 启动时取规则：有热更新缓存就用缓存，否则用内置 /rules.json */
export async function loadRules() {
  const cached = localStorage.getItem(LS_RULES);
  const ver = activeVersion();
  if (cached) {
    try {
      const rules = JSON.parse(cached);
      const name = CACHE_PREFIX + ver;
      if ("caches" in window && (await caches.has(name))) {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        // 同一份缓存按三种 key 索引：绝对 URL / pathname / 文件名
        const files = [];
        for (const req of keys) {
          const p = new URL(req.url).pathname;
          files.push({ url: req.url, key: req.url });
          files.push({ url: req.url, key: p });
          files.push({ url: req.url, key: p.split("/").pop() });
        }
        const map = await blobMapOf(name, files);
        const fix = (u) => {
          if (!u) return u;
          const p = new URL(u, document.baseURI).pathname;
          return map.get(u) || map.get(p) || map.get(p.split("/").pop()) || u;
        };
        rules.audio = rules.audio || {};
        for (const k of Object.keys(rules.audio.urls || {})) rules.audio.urls[k] = fix(rules.audio.urls[k]);
        for (const k of Object.keys(rules.audio.pools || {})) rules.audio.pools[k] = (rules.audio.pools[k] || []).map(fix);
        for (const ex of Object.values(rules.exercises || {})) {
          for (const c of Object.values(ex.cues || {})) if (c.audio) c.audio = fix(c.audio);
        }
      }
      window.__rulesVersion = ver;
      window.__rulesSource = "hot";
      return rules;
    } catch (e) {
      console.warn("[update] 缓存规则损坏，回退内置", e);
    }
  }
  const r = await fetch("/rules.json", { cache: "no-store" }).then((x) => x.json());
  window.__rulesVersion = "builtin";
  window.__rulesSource = "builtin";
  return r;
}

/**
 * 检查并应用更新。返回 {status, version, added, error}
 * status: "no-url" | "up-to-date" | "updated" | "failed"
 */
export async function checkUpdate({ timeoutMs = 3000, onProgress = () => {} } = {}) {
  const url = getUpdateUrl();
  if (!url) return { status: "no-url" };

  let manifest;
  try {
    const resp = await fetchWithTimeout(url, timeoutMs);
    if (!resp.ok) throw new Error("manifest HTTP " + resp.status);
    manifest = await resp.json();
  } catch (e) {
    return { status: "failed", error: "manifest: " + e.message };
  }
  if (!manifest || !manifest.version || !manifest.rules_url) {
    return { status: "failed", error: "manifest 缺字段" };
  }
  if (manifest.version === activeVersion()) {
    return { status: "up-to-date", version: manifest.version };
  }

  const cacheName = CACHE_PREFIX + manifest.version;
  try {
    onProgress("下载规则…");
    const rulesResp = await fetchWithTimeout(manifest.rules_url, 8000);
    if (!rulesResp.ok) throw new Error("rules HTTP " + rulesResp.status);
    const rulesText = await rulesResp.text();
    const newRules = JSON.parse(rulesText);      // 先验 JSON，坏包不落地

    // base 必须是绝对地址（manifest 里可能写相对路径）
    const rulesAbs = new URL(manifest.rules_url, document.baseURI).href;
    const base = manifest.audio_base
      ? new URL(manifest.audio_base, document.baseURI).href
      : rulesAbs.replace(/[^/]*$/, "");

    // ---- 增量同步：只下「内置没有 + 历史缓存没有」的文件 ----
    const builtinSet = await builtinAudioSet();
    const cachedSet = await cachedAudioSet();
    const refs = collectAudioRefs(newRules);
    const todo = [];
    for (const ref of refs) {
      const b = baseName(ref);
      if (builtinSet.has(b) || cachedSet.has(b)) continue;      // 直接复用
      const abs = /^https?:/.test(ref) ? ref : new URL(ref.replace(/^\/+/, ""), base).href;
      todo.push({ ref, abs, b });
    }
    onProgress(`需下载 ${todo.length} / 共 ${refs.length} 条音频`);

    if ("caches" in window && todo.length) {
      const cache = await caches.open(cacheName);
      let done = 0;
      for (const t of todo) {
        const hit = await cache.match(t.abs);
        done++;
        onProgress(`音频 ${done}/${todo.length}`);
        if (hit) continue;
        const r = await fetchWithTimeout(t.abs, 8000);
        if (!r.ok) throw new Error(`音频 ${t.b} HTTP ${r.status}`);
        await cache.put(t.abs, r.clone());
      }
    }

    // 本地已有的音频改写回 /audio/xxx.mp3，断网也能播
    localizeAudio(newRules, builtinSet);
    localStorage.setItem(LS_RULES, JSON.stringify(newRules));
    localStorage.setItem(LS_VER, manifest.version);
    return {
      status: "updated",
      version: manifest.version,
      added: todo.length,
      reused: refs.length - todo.length,
    };
  } catch (e) {
    // 失败就整体回退，不让半成品生效
    if ("caches" in window) await caches.delete(cacheName).catch(() => {});
    return { status: "failed", error: e.message };
  }
}

export function clearUpdateCache() {
  localStorage.removeItem(LS_RULES);
  localStorage.removeItem(LS_VER);
}

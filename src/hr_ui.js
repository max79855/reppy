/* =========================================================
   心率 UI：主页入口 / 设备抽屉 / 训练 HUD / 卡路里积分接线
   ========================================================= */
import { t } from "./i18n.js";
import {
  isBleSupported, scanAll, stopScan, isScanning,
  connectHeartRate, disconnect as bleDisconnect, autoReconnect,
  forgetDevice, loadSavedDevice, onHeartRate,
  initBle, isBluetoothOn, requestBluetoothOn,
  hrScore, sortDevices, rememberLast,
} from "./ble_hr.js";
import {
  createCalorieEngine, summarizeSession, normalizeProfile, createHrWatch,
} from "./calories.js";

let engine = null;
let engineStarted = false;
let connected = null;
let liveHr = 0;
let known = new Map();       // deviceId -> dev（本次扫描全部结果）
let showAll = false;
let unsub = null;
let uiWired = false;
let profileGetter = () => ({});
let goalGetter = () => "muscle";
let scanTimer = null;
let watch = null;            // 心率分区观察器
let lastLevel = "ok";
let warnCooldownUntil = 0;
let onWarnCb = null;         // 过快时回调（由 main.js 接语音）

const $ = (id) => document.getElementById(id);

/* ---------------- 状态渲染 ---------------- */

function paintHomeBtn() {
  const btn = $("btn-hr");
  if (!btn) return;
  btn.classList.toggle("on", !!connected);
  const bpm = $("hr-bpm-top");
  if (bpm) bpm.textContent = connected && liveHr ? String(liveHr) : "";
  // 快慢由心率分区驱动：数字变色 + 心形呼吸节奏变化
  if (connected && watch) {
    const z = watch.current();
    btn.dataset.level = z?.level || "ok";
  } else {
    delete btn.dataset.level;
  }
  btn.setAttribute("aria-label", connected
    ? `${t("hr.title")} ${liveHr || ""}` : t("hr.title"));
}

function paintDrawer() {
  const st = $("hr-status");
  if (st) {
    const name = connected?.name || loadSavedDevice()?.name || "";
    if (connected) {
      st.className = "hr-status on";
      st.innerHTML = `<i class="st-dot"></i><span>${esc(name) || t("hr.connected")}</span>`
        + `<span class="st-bpm">${liveHr || "--"}</span>`;
    } else {
      st.className = "hr-status";
      const saved = loadSavedDevice();
      st.innerHTML = `<i class="st-dot"></i><span>${saved ? t("hr.savedNotConnected") : t("hr.notConnected")}</span>`;
    }
  }
  $("hr-bound")?.classList.toggle("hidden", !connected);
}

function paintEntry() {
  const el = $("hr-entry-state");
  if (!el) return;
  if (connected) {
    el.textContent = liveHr ? `${liveHr} BPM` : t("hr.connected");
    el.classList.add("on");
  } else {
    el.textContent = t("hr.notConnected");
    el.classList.remove("on");
  }
}

/** 训练画面上的大心形心率球 */
function paintOrb() {
  const orb = $("hr-orb");
  if (!orb) return;
  const show = !!connected;
  orb.classList.toggle("hidden", !show);
  if (!show) return;

  const bpm = $("orb-bpm");
  const zoneEl = $("orb-zone");
  const z = watch ? watch.current() : null;

  // 顶部灵动岛只保留动态卡路里（心率由画面左下角大心形承担）
  const kcalEl = $("kcal-hud");
  const kcalV = $("kcal-hud-v");
  if (kcalEl) kcalEl.classList.toggle("hidden", !connected);
  if (kcalV) kcalV.textContent = String(Math.round(engine ? engine.value() : 0));

  if (bpm) bpm.textContent = liveHr ? String(liveHr) : "--";
  if (z) {
    orb.dataset.level = z.level;
    if (zoneEl) zoneEl.textContent = liveHr ? t(`hr.zone.${z.zone}`) : "";
  }
}

function paintAll() {
  paintHomeBtn();
  paintDrawer();
  paintEntry();
  paintOrb();
}

/** 心率过快时触发一次语音提醒（带冷却，避免刷屏） */
function maybeWarn(z, at) {
  if (!z) return;
  if (z.level === "ok" || z.level === "low") { lastLevel = z.level; return; }
  if (z.level === "high" && lastLevel === "high") return;
  if (at < warnCooldownUntil) return;
  warnCooldownUntil = at + 25000;      // 25 秒内不重复
  lastLevel = z.level;
  onWarnCb?.({ level: z.level, hr: liveHr, pct: z.pct, maxHr: z.maxHr });
}

function esc(s) {
  return String(s || "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

/* ---------------- 列表 ---------------- */

function visibleDevices() {
  const all = [...known.values()];
  const list = showAll ? all : all.filter((d) => d.score > 0);
  return list.sort(sortDevices);
}

function renderList() {
  const list = $("hr-list");
  const empty = $("hr-empty");
  if (!list) return;
  const items = visibleDevices();

  if (!items.length) {
    list.innerHTML = "";
    if (empty) empty.classList.remove("hidden");
    return;
  }
  if (empty) empty.classList.add("hidden");

  list.innerHTML = items.map((d) => `
    <button class="hr-item" data-hr-dev="${esc(d.deviceId)}" data-hr-name="${esc(d.name)}">
      <span class="hi-ic"><svg class="ic"><use href="#ic-heart"></use></svg></span>
      <span class="hi-name">${esc(d.name) || d.deviceId}</span>
      <span class="hi-rssi">${d.rssi} dBm</span>
    </button>`).join("");

  list.querySelectorAll("[data-hr-dev]").forEach((b) => {
    b.addEventListener("click", async () => {
      await stopScan();
      stopScanTicker();
      b.classList.add("connecting");
      setStatusText(t("hr.connecting"));
      try {
        const dev = { deviceId: b.dataset.hrDev, name: b.dataset.hrName || "" };
        rememberLast(dev);
        await connectHeartRate(dev.deviceId, dev.name);
        clearStatusText();
      } catch (e) {
        b.classList.remove("connecting");
        showError(e);
        startScan();
      }
    });
  });
}

/* ---------------- 状态文案 ---------------- */

function setStatusText(msg, isError) {
  const empty = $("hr-empty");
  if (!empty) return;
  empty.textContent = msg;
  empty.classList.toggle("err", !!isError);
  empty.classList.remove("hidden");
}

function clearStatusText() {
  $("hr-empty")?.classList.add("hidden");
}

function showError(e) {
  const code = e?.code;
  let msg;
  if (code === "PERMISSION") msg = t("hr.errPermission");
  else if (code === "BT_OFF") msg = t("hr.errBtOff");
  else if (code === "LOCATION") msg = t("hr.errLocation");
  else if (code === "NO_HR_SERVICE") msg = t("hr.errNoService");
  else if (code === "SUBSCRIBE") msg = t("hr.errSubscribe");
  else if (code === "NO_NATIVE") msg = t("hr.unsupported");
  else msg = t("hr.errScan") + (e?.message ? ` (${e.message})` : "");
  setStatusText(msg, true);
}

/* ---------------- 扫描 ---------------- */

function stopScanTicker() {
  if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
}

async function startScan() {
  const list = $("hr-list");

  if (!isBleSupported()) {
    setStatusText(t("hr.unsupported"), true);
    return;
  }

  // 重扫前清空，避免旧结果让人误判
  known.clear();
  if (list) list.innerHTML = "";

  setStatusText(t("hr.scanning"));

  try {
    // 权限/蓝牙先探一遍，能立刻报错
    await initBle();
    if (!(await isBluetoothOn())) {
      setStatusText(t("hr.errBtOffAsk"), true);
      await requestBluetoothOn();
    }
  } catch (e) {
    showError(e);
    return;
  }

  try {
    await scanAll((dev) => {
      known.set(dev.deviceId, dev);
      renderList();
      if (visibleDevices().length) clearStatusText();
      else setStatusText(t("hr.scanningCount", { n: known.size }));
    }, { timeoutMs: 15000 });
  } catch (e) {
    showError(e);
    return;
  }

  // 扫描结束：按结果给出明确结论，绝不静默
  const visible = visibleDevices().length;
  if (visible) return;
  if (known.size > 0 && !showAll) {
    // 扫到了设备，但都不像心率带 —— 引导用户打开「显示全部」
    setStatusText(t("hr.foundOthers", { n: known.size }), true);
  } else if (known.size > 0 && showAll) {
    setStatusText(t("hr.noHrAmong", { n: known.size }), true);
  } else {
    setStatusText(t("hr.noneAtAll"), true);
  }
}

/* ---------------- 抽屉开关 ---------------- */

export function openHrDrawer() {
  $("hr-drawer")?.classList.remove("hidden");
  $("hr-mask")?.classList.remove("hidden");
  paintDrawer();
  startScan();
}

export function closeHrDrawer() {
  $("hr-drawer")?.classList.add("hidden");
  $("hr-mask")?.classList.add("hidden");
  stopScan();
  stopScanTicker();
}

/* ---------------- 训练期卡路里 ---------------- */

export async function onEnterTrain() {
  wireUi();
  const prof = normalizeProfile(profileGetter());
  engine = createCalorieEngine(prof);
  watch = createHrWatch(prof.age);
  lastLevel = "ok";
  warnCooldownUntil = 0;
  engineStarted = false;
  paintAll();

  if (connected) return;
  try {
    const r = await autoReconnect();
    if (r) { connected = r; paintAll(); }
  } catch {}
}

export function beginSetTracking() {
  engineStarted = true;
  paintOrb();
}

export function summarize({ minutes = 0, sets = 0 } = {}) {
  return summarizeSession({
    engine: engineStarted ? engine : null,
    minutes, sets,
    profile: normalizeProfile(profileGetter()),
    goal: goalGetter(),
  });
}

export function setHrProfileSource(fn, goalFn) {
  profileGetter = fn || (() => ({}));
  goalGetter = goalFn || (() => "muscle");
}

/* ---------------- 初始化 ---------------- */

export function initHrUi({ getProfile, getGoal } = {}) {
  setHrProfileSource(getProfile, getGoal);
  wireUi();
  paintAll();
  return { isSupported: isBleSupported() };
}

function wireUi() {
  if (uiWired) return;
  uiWired = true;

  unsub = onHeartRate((evt) => {
    if (evt.type === "hr") {
      liveHr = evt.hr;
      const at = evt.at || Date.now();
      if (engine && engineStarted) engine.push(evt.hr, at);
      if (!watch) watch = createHrWatch(normalizeProfile(profileGetter()).age);
      const z = watch.push(evt.hr, at);
      maybeWarn(z, at);
      paintAll();
    } else if (evt.type === "connected") {
      connected = { deviceId: evt.deviceId, name: evt.name };
      paintAll();
    } else if (evt.type === "disconnected") {
      connected = null;
      liveHr = 0;
      paintAll();
    }
  });

  $("hr-entry")?.addEventListener("click", () => {
    $("drawer")?.classList.add("hidden");
    $("drawer-mask")?.classList.add("hidden");
    openHrDrawer();
  });

  $("hr-close")?.addEventListener("click", closeHrDrawer);
  $("hr-mask")?.addEventListener("click", closeHrDrawer);
  $("hr-rescan")?.addEventListener("click", () => startScan());

  // 「显示全部附近蓝牙设备」
  $("hr-showall")?.addEventListener("change", (e) => {
    showAll = !!e.target.checked;
    renderList();
    if (visibleDevices().length) clearStatusText();
  });

  $("hr-disconnect")?.addEventListener("click", async () => {
    await bleDisconnect();
    connected = null;
    liveHr = 0;
    paintAll();
    startScan();
  });

  $("hr-forget")?.addEventListener("click", async () => {
    try { await bleDisconnect(); } catch {}
    forgetDevice();
    connected = null;
    liveHr = 0;
    paintAll();
    startScan();
  });
}

/** 注册「心率过快」回调（main.js 用它播语音） */
export function setHrWarnHandler(fn) { onWarnCb = fn; }

export function getLiveHr() { return liveHr; }
export function isHrConnected() { return !!connected; }

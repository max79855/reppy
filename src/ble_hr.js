/* =========================================================
   标准 BLE 心率读取（Bluetooth SIG Heart Rate Service）
   - 扫描不硬过滤：心率带广播包常常不含 0x180D，硬过滤会一枚都扫不到
   - 扫描回调里软排序：命中 0x180D / 心率相关名字的设备置顶
   - 连接后用 getServices 校验 0x180D + 0x2A37，避免连错设备
   - 记忆设备 + 静默重连，失败绝不弹窗
   - 非原生环境（桌面/单测）全部降级为 no-op
   ========================================================= */

export const HR_SERVICE = "0000180d-0000-1000-8000-00805f9b34fb";
export const HR_MEASUREMENT = "00002a37-0000-1000-8000-00805f9b34fb";

const LS_KEY = "js_hr_device";
const LS_LAST = "js_hr_last_seen";
const RECONNECT_TIMEOUT_MS = 5000;
const SCAN_TIMEOUT_MS = 15000;

/* ---------------- 纯函数：协议解析（可单测） ---------------- */

/**
 * 解析 0x2A37 Heart Rate Measurement。
 * flags bit0 = 0 → uint8 心率（第 1 字节）
 * flags bit0 = 1 → uint16 小端（第 1–2 字节）
 * 有效域 30–240 BPM，越界返回 null。
 */
export function parseHeartRate(data) {
  let bytes;
  if (data instanceof DataView) {
    bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  } else if (data instanceof Uint8Array) {
    bytes = data;
  } else if (Array.isArray(data)) {
    bytes = Uint8Array.from(data);
  } else {
    return null;
  }
  if (!bytes || bytes.length < 2) return null;

  const flags = bytes[0];
  const is16 = (flags & 0x01) !== 0;
  let hr;
  if (is16) {
    if (bytes.length < 3) return null;
    hr = bytes[1] | (bytes[2] << 8);          // 小端
  } else {
    hr = bytes[1];
  }
  if (!Number.isFinite(hr) || hr < 30 || hr > 240) return null;

  const contactSupported = (flags & 0x04) !== 0;
  const contactDetected = (flags & 0x02) !== 0;
  const sensorContact = contactSupported ? contactDetected : null;

  let offset = is16 ? 3 : 2;
  let energyExpended = null;
  if ((flags & 0x08) !== 0 && bytes.length >= offset + 2) {
    energyExpended = bytes[offset] | (bytes[offset + 1] << 8);
    offset += 2;
  }

  const rr = [];
  if ((flags & 0x10) !== 0) {
    while (bytes.length >= offset + 2) {
      rr.push((bytes[offset] | (bytes[offset + 1] << 8)) / 1024);
      offset += 2;
    }
  }

  return { hr, flags, sensorContact, energyExpended, rr };
}

/* ---------------- 纯函数：设备打分（可单测） ---------------- */

const STRONG_RE = /heart|hrm|strap|belt|chest|pulse|igpsport|igps|polar|magene|garmin|coospo|wahoo/i;
const WEAK_RE = /(^|[^a-z])(mi|band|watch|amazfit|honor|huawei)([^a-z]|$)/i;

/**
 * 给一个广播包打分：越像心率设备分越高。
 * 命中 0x180D 服务最高，其次心率相关名字，再其次手环类名字。
 * @param {{name?:string, uuids?:string[], serviceData?:object}} adv
 * @returns {number} 0 = 不像心率设备
 */
export function hrScore(adv = {}) {
  const name = String(adv.name || "");
  const uuids = (adv.uuids || []).map((u) => String(u).toLowerCase());
  const sdKeys = Object.keys(adv.serviceData || {}).map((k) => String(k).toLowerCase());

  let score = 0;
  const hasHrUuid =
    uuids.some((u) => u.startsWith("0000180d")) ||
    sdKeys.some((u) => u.startsWith("0000180d"));
  if (hasHrUuid) score += 100;
  if (STRONG_RE.test(name)) score += 60;
  if (WEAK_RE.test(name)) score += 30;
  return score;
}

export function isLikelyHr(adv = {}) {
  return hrScore(adv) > 0;
}

/** 排序：分数高的在前，同分按信号强度 */
export function sortDevices(a, b) {
  if ((b.score || 0) !== (a.score || 0)) return (b.score || 0) - (a.score || 0);
  return (b.rssi ?? -99) - (a.rssi ?? -99);
}

/* ---------------- 设备记忆 ---------------- */

export function loadSavedDevice() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    return o && o.deviceId ? o : null;
  } catch {
    return null;
  }
}

export function saveDevice(dev) {
  try {
    if (!dev?.deviceId) return;
    localStorage.setItem(LS_KEY, JSON.stringify({ deviceId: dev.deviceId, name: dev.name || "" }));
  } catch {}
}

export function forgetDevice() {
  try { localStorage.removeItem(LS_KEY); localStorage.removeItem(LS_LAST); } catch {}
}

export function rememberLast(dev) {
  try {
    if (!dev?.deviceId) return;
    localStorage.setItem(LS_LAST, JSON.stringify({ deviceId: dev.deviceId, name: dev.name || "" }));
  } catch {}
}
export function loadLastSeen() {
  try { return JSON.parse(localStorage.getItem(LS_LAST) || "null"); } catch { return null; }
}

/* ---------------- 原生能力 / 客户端 ---------------- */

function isNative() {
  const C = globalThis.Capacitor;
  return !!(C && typeof C.isNativePlatform === "function" && C.isNativePlatform());
}

export function isBleSupported() {
  return isNative();
}

let client = null;
let ScanModeEnum = null;

/** 懒加载插件，保证 Node 单测可以直接 import 本模块 */
async function getClient() {
  if (!isNative()) return null;
  if (client) return client;
  const mod = await import("@capacitor-community/bluetooth-le");
  client = mod.BleClient;
  ScanModeEnum = mod.ScanMode;
  return client;
}

/* ---------------- 错误 ---------------- */

export class HrError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "HrError";
    this.code = code;
  }
}

function wrapError(e) {
  const msg = String(e?.message || e || "");
  if (/permission|denied|not authorized|not granted/i.test(msg)) return new HrError("PERMISSION", msg);
  if (/bluetooth.*(off|disabled|not enabled)|not enabled/i.test(msg)) return new HrError("BT_OFF", msg);
  if (/location/i.test(msg)) return new HrError("LOCATION", msg);
  return new HrError("SCAN", msg);
}

/* ---------------- 连接状态 ---------------- */

let connectedId = null;
let connectedName = "";
let lastHr = null;
const listeners = new Set();

function emit(evt) {
  for (const fn of listeners) {
    try { fn(evt); } catch {}
  }
}

export function onHeartRate(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getLastHr() { return lastHr; }
export function getConnected() {
  return connectedId ? { deviceId: connectedId, name: connectedName } : null;
}

/** 初始化插件并触发 Android 12+ 运行时权限申请（BLUETOOTH_SCAN / CONNECT） */
export async function initBle() {
  const c = await getClient();
  if (!c) return null;
  try {
    await c.initialize({ androidNeverForLocation: true });
    return c;
  } catch (e) {
    throw wrapError(e);
  }
}

export async function isBluetoothOn() {
  const c = await getClient();
  if (!c) return false;
  try { return await c.isEnabled(); } catch { return false; }
}

export async function requestBluetoothOn() {
  const c = await getClient();
  if (!c) return;
  try { await c.requestEnable(); } catch (e) { throw wrapError(e); }
}

/* ---------------- 扫描 ---------------- */

const scanState = { active: false, stop: null };

/**
 * 扫描附近全部 BLE 广播（不传 services 硬过滤）。
 * @param {(dev:{deviceId,name,rssi,score,uuids})=>void} onDevice
 */
export async function scanAll(onDevice, { timeoutMs = SCAN_TIMEOUT_MS } = {}) {
  const c = await initBle();
  if (!c) throw new HrError("NO_NATIVE");

  if (!(await isBluetoothOn())) {
    await requestBluetoothOn();
    if (!(await isBluetoothOn())) throw new HrError("BT_OFF");
  }

  await stopScan();

  const seen = new Map();
  scanState.active = true;
  const stopped = new Promise((resolve) => { scanState.stop = resolve; });

  try {
    await c.requestLEScan(
      { allowDuplicates: false, scanMode: ScanModeEnum?.SCAN_MODE_LOW_LATENCY ?? 2 },
      (result) => {
        const d = result?.device;
        if (!d?.deviceId) return;
        const name = result.localName || d.name || "";
        const uuids = result.uuids || d.uuids || [];
        const score = hrScore({ name, uuids, serviceData: result.serviceData });
        const rssi = result.rssi ?? -99;
        const prev = seen.get(d.deviceId);
        if (prev && prev.score > score) {
          prev.rssi = rssi;              // 同分数只刷新信号强度
          onDevice?.({ ...prev });
          return;
        }
        const dev = { deviceId: d.deviceId, name, rssi, score, uuids };
        seen.set(d.deviceId, dev);
        onDevice?.(dev);
      },
    );
  } catch (e) {
    scanState.active = false;
    scanState.stop = null;
    throw wrapError(e);
  }

  const timer = setTimeout(async () => {
    try { await stopScan(); } catch {}
  }, timeoutMs);

  await stopped;
  clearTimeout(timer);
  return [...seen.values()].sort(sortDevices);
}

export async function stopScan() {
  const c = await getClient();
  if (!c) return;
  try { await c.stopLEScan(); } catch {}
  if (scanState.active) {
    scanState.active = false;
    const s = scanState.stop;
    scanState.stop = null;
    s?.();
  }
}

export function isScanning() { return scanState.active; }

/* ---------------- 连接 ---------------- */

/**
 * 连接设备并订阅 0x2A37。
 * 先 connect，再用 getServices 校验 0x180D 是否存在，最后 startNotifications。
 */
export async function connectHeartRate(deviceId, name = "") {
  const c = await initBle();
  if (!c) throw new HrError("NO_NATIVE");

  await stopScan();

  try {
    await c.connect(deviceId, () => {
      connectedId = null;
      lastHr = null;
      emit({ type: "disconnected" });
    }, { timeout: 10000 });
  } catch (e) {
    throw wrapError(e);
  }

  // 校验服务 0x180D
  let hasSvc = false;
  try {
    const services = await c.getServices(deviceId);
    hasSvc = (services || []).some((s) =>
      String(s.uuid).toLowerCase().startsWith("0000180d"));
  } catch {}

  if (!hasSvc) {
    try { await c.disconnect(deviceId); } catch {}
    throw new HrError("NO_HR_SERVICE", "此设备没有标准心率服务 0x180D");
  }

  try {
    await c.startNotifications(deviceId, HR_SERVICE, HR_MEASUREMENT, (value) => {
      const parsed = parseHeartRate(value);
      if (!parsed) return;
      lastHr = parsed.hr;
      emit({ type: "hr", hr: parsed.hr, contact: parsed.sensorContact, at: Date.now() });
    });
  } catch (e) {
    try { await c.disconnect(deviceId); } catch {}
    throw new HrError("SUBSCRIBE", String(e?.message || e));
  }

  connectedId = deviceId;
  connectedName = name || "";
  saveDevice({ deviceId, name: connectedName });
  emit({ type: "connected", deviceId, name: connectedName });
  return { deviceId, name: connectedName };
}

export async function disconnect() {
  const c = await getClient();
  const id = connectedId;
  connectedId = null;
  connectedName = "";
  lastHr = null;
  if (c && id) {
    try { await c.disconnect(id); } catch {}
  }
  emit({ type: "disconnected" });
}

/** 静默重连上次设备。超时 5 秒；失败返回 null，绝不抛给 UI。 */
export async function autoReconnect() {
  const saved = loadSavedDevice();
  if (!saved || !isNative()) return null;

  const timeout = new Promise((res) => setTimeout(() => res(null), RECONNECT_TIMEOUT_MS));
  const attempt = (async () => {
    try {
      return await connectHeartRate(saved.deviceId, saved.name);
    } catch {
      return null;
    }
  })();

  const result = await Promise.race([attempt, timeout]);
  if (!result) {
    const c = await getClient();
    try { await c?.disconnect(saved.deviceId); } catch {}
    connectedId = null;
  }
  return result;
}

// 端侧实时原型：摄像头 + MediaPipe Tasks Vision(GPU) + 双视角 → 骨骼/计数/红线 → 语音
import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { EDGES, frameMetrics, restoreMirror } from "./metrics.js";
import { Engine } from "./engine.js";
import { VoicePlayer } from "./audio.js";
import { loadRules as loadRulesHot, checkUpdate, getUpdateUrl, setUpdateUrl } from "./update.js";
import { PROVIDERS, getProvider, parseKeys, normalizeConfig, listModels, chat as llmChat, testConnection, buildCoachPrompt } from "./providers.js";
import { LANGS, initLang, getLang, setLang, onLangChange, t, exerciseName, exerciseMuscles, partLabel, weekHeader, monthTitle, dayLabel, langMeta, llmLanguageName } from "./i18n.js";
import {
  rollFromAcceleration, createLevelState, stepLevelState, hideForTraining,
  clampCalibration, FILTER_ALPHA,
} from "./level.js";
import { EXERCISES, buildSession, paramsFor, goalParams, getExercise } from "./plans.js";
import { initHome, switchTab, recordSession, renderPlans, readProfile, renderGoalBanner, setDemo3d } from "./home.js";
import {
  initHrUi, openHrDrawer, closeHrDrawer, onEnterTrain,
  beginSetTracking, summarize as summarizeHr, setHrWarnHandler,
} from "./hr_ui.js";
import { calcBmi, assessBody } from "./profile.js";

const $ = (id) => document.getElementById(id);
const video = $("cam");
const canvas = $("overlay");
const ctx = canvas.getContext("2d");
const debugMode = new URLSearchParams(location.search).has("debug");

/** 就绪态提示统一放到顶部胶囊下面的副标签里，画面中央一律不遮挡 */
function setHint(text) {
  const el = document.getElementById("ready-sub");
  if (el) el.textContent = text;
}

const WORK_MAX_W = Number(new URLSearchParams(location.search).get("w")) || 384;  // 检测降采样宽度
const REGIONS = [[0, 0.55], [0.45, 1]]; // 双视角重叠分区
const DEDUP_DIST = 0.08;
const DEDUP_CX = 0.16;   // 中心点距离更小 → 必定是同一人被两个分区各检一次

let rules = null;
let landmarker = null;
let engine = null;
let running = false;
let lastVideoTime = -1;
let speaking = true;
let guidePlaying = false;          // 动作要领语音是否正在播（用于防串音）
const guideDone = new Set();       // 本会话内已自动播过要领的动作ID
let fps = 0, frames = 0, tPrev = performance.now();
let lastPoses = [];   // [{rawPts, pts, vis, cx, tag}]
let lowFpsTicks = 0;
let lastReviewAudio = [];               // 复盘积木音频（重听用）
// ---- 电子水平仪 ----
let levelState = createLevelState();
let levelSupported = true;
let levelEverHadData = false;           // 只要来过一帧真实读数，就永不再判定"不支持"
let levelRawDeg = 0;
let calibratedRollDeg = 0;              // 锁定的残余倾角（传给引擎补偿）
let motionBound = false;

/** 手动叫回水平仪（隐藏后歪手机没触发时，点画面任意处） */
function wakeLevel() {
  if (window.__mode === "active") return;
  levelState = { ...createLevelState(), lastDeg: levelState.lastDeg, firstSeen: performance.now() };
  paintLevel();
  levelLoopStart();
}

function paintLevel() {
  const box = $("level");
  if (!box) return;
  // 设备没重力传感器：整块移出布局（不是淡出，是真的没有这个功能）
  if (!levelSupported) { box.classList.remove("show"); box.classList.add("unsupported"); return; }
  box.classList.remove("unsupported");
  const deg = levelState.lastDeg ?? 0;
  const limit = 18;                     // 视觉上最大旋转 18°，再大就顶住
  const shown = Math.max(-limit, Math.min(limit, deg));
  $("level-bar").style.transform = `rotate(${-shown}deg)`;   // 反向旋转
  $("level-deg").textContent = t("level.tilt", { deg: Math.abs(deg).toFixed(1) });
  $("level-text").textContent = levelState.level ? t("level.ok") : t("level.hint");
  box.classList.toggle("ok", levelState.level);
  // 只靠 .show 控制透明度：隐藏是 0.45s 淡出，不是硬切
  box.classList.toggle("show", levelState.visible && window.__mode !== "active");

  // 顶部常驻芯片：大组件淡出后，这里仍然实时显示角度
  const chip = $("tilt-chip");
  if (chip) {
    const supported = levelState.samples > 0;
    chip.classList.toggle("hidden", !supported || window.__mode === "active");
    if (supported) {
      $("tilt-txt").textContent = levelState.level
        ? t("level.ok")
        : t("level.tilt", { deg: Math.abs(deg).toFixed(1) });
      chip.classList.toggle("ok", levelState.level);
    }
  }
}

function tickLevel(nowMs = performance.now()) {
  levelState = stepLevelState(levelState, levelRawDeg, nowMs);
  if (!levelState.visible) calibratedRollDeg = levelState.calibrated;
  paintLevel();
}

// 独立 rAF 驱动：Ready 期间常驻，不因隐藏而停（停了就再也接不上角度）
let levelRaf = 0;
function levelLoop() {
  levelRaf = 0;
  if (window.__mode === "active" || !levelSupported) return;
  tickLevel(performance.now());
  levelRaf = requestAnimationFrame(levelLoop);   // 无条件续帧
}
function levelLoopStart() {
  if (!levelRaf) levelRaf = requestAnimationFrame(levelLoop);
}
function levelLoopStop() {
  if (levelRaf) { cancelAnimationFrame(levelRaf); levelRaf = 0; }
}

let simUntil = 0;                      // 测试钩子接管窗口（2 秒后自动交还真实传感器）

function onDeviceMotion(e) {
  if (performance.now() < simUntil) return;
  const acc = e.accelerationIncludingGravity;
  const deg = rollFromAcceleration(acc, screen?.orientation?.angle ?? 0);
  if (deg == null) return;
  levelEverHadData = true;
  if (!levelSupported) { levelSupported = true; }   // 数据来了就恢复
  levelRawDeg = deg;
  tickLevel();
  if (levelState.visible) levelLoopStart();   // 重新浮现后恢复 rAF
}

function bindLevelSensor() {
  if (motionBound) return;
  motionBound = true;
  const start = () => window.addEventListener("devicemotion", onDeviceMotion);
  try {
    if (typeof DeviceMotionEvent !== "undefined"
      && typeof DeviceMotionEvent.requestPermission === "function") {
      // iOS：需要显式授权
      DeviceMotionEvent.requestPermission().then((r) => {
        if (r === "granted") start();
        else { levelSupported = false; paintLevel(); }
      }).catch(() => { levelSupported = false; paintLevel(); });
    } else {
      start();
    }
  } catch { levelSupported = false; paintLevel(); }

  // 6 秒内一帧都没收到 → 判定设备不支持，静默隐藏（拿过数据就不再判）
  setTimeout(() => {
    if (!levelEverHadData && levelState.samples === 0) {
      levelSupported = false;
      paintLevel();
    }
  }, 6000);
}

// ---- 课程会话（多组跟练）----
let session = null;   // { planId, title, muscles, blocks, idx, setsDone, repsDone, startedAt }
let restTimer = null;

let lastTtsText = "";
let autoStopTimer = null;               // 达标自动收组
let liveLog = [];                       // 本组逐帧角度（结束本组时回传电脑）
let work = document.createElement("canvas");
let wctx = work.getContext("2d", { willReadFrequently: true });
let cropCv = document.createElement("canvas");
let cctx = cropCv.getContext("2d", { willReadFrequently: true });

// ---------------------------------------------------------------- 初始化
async function loadRules() {
  // 优先用热更新缓存（Cache API），没有就用内置 /rules.json
  const r = await loadRulesHot();
  rules = r;
  // 把每个动作的 3D 示范元数据交给主页（豆腐块缩略图/白模）
  setDemo3d(Object.fromEntries(
    Object.entries(r.exercises || {}).map(([id, ex]) => [id, ex.demo || {}]),
  ));
  window.__rules = r;                    // 调试/自动化可直接读规则
  const sel = $("exercise");
  sel.innerHTML = "";
  for (const [id, ex] of Object.entries(r.exercises)) {
    if (!ex.rules || !ex.rules.length) continue;
    const o = document.createElement("option");
    o.value = id;
    o.textContent = exerciseName(id, getLang(), ex.cn);
    sel.appendChild(o);
  }
  // 记住上次选的动作：页面一刷新就跳回默认动作，会让测的是深蹲、日志却记成硬拉（真发生过）
  const savedEx = localStorage.getItem("js_exercise");
  sel.value = savedEx && rules.exercises[savedEx] ? savedEx : "dumbbell_squat";

  // 目标次数选择（来自 rules.json 的 target_options，默认 15）
  const tsel = $("target");
  const opts = rules.global?.target_options || [10, 12, 15, 20];
  tsel.innerHTML = "";
  for (const n of opts) {
    const o = document.createElement("option");
    o.value = n;
    o.textContent = t("cam.targetN", { n });
    tsel.appendChild(o);
  }
  tsel.value = localStorage.getItem("js_target") || String(rules.global?.target_reps || 15);
  $("dual").checked = true;
  $("target-big").textContent = tsel.value;
  return r;
}

// 最终选定的模型（实测锁定：Full 在 384×512 线上尺寸下 avg 22.46ms <= 38ms 门槛）
// public/models 下只保留这一个 .task
const MODEL_PATH = "/models/pose_landmarker_full.task";
let poseFileset = null;                  // 复用于模型压测

async function loadModel() {
  // APK 里没有 node_modules，wasm 必须随包发布（public/wasm，构建时复制进 dist）
  const candidates = [
    "/wasm",
    "/node_modules/@mediapipe/tasks-vision/wasm",
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm",
  ];
  let fileset = null, lastErr = null;
  for (const c of candidates) {
    try {
      fileset = await FilesetResolver.forVisionTasks(c);
      console.log("[pose] wasm 源:", c);
      break;
    } catch (e) {
      lastErr = e;
      console.warn("[pose] wasm 源不可用:", c);
    }
  }
  if (!fileset) throw lastErr || new Error("wasm 加载失败");
  poseFileset = fileset;
  const make = (delegate, modelPath = MODEL_PATH) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: modelPath, delegate },
    runningMode: "IMAGE",
    // 每个分区只要 1 个人：双视角靠「2 个分区」拿 2 个人，而不是让模型在同一帧里解 2 个人。
    // 后者会把 landmark 阶段的算力翻倍，手机上直接掉到 6fps（实测）。
    numPoses: 1,
    minPoseDetectionConfidence: 0.3,
    minPosePresenceConfidence: 0.3,
    outputSegmentationMasks: false,
  });

  // 不要盲信 GPU：部分机型的 WebGL 路径比 CPU 还慢（实测某机型 GPU 105ms vs CPU 66ms）。
  // 启动时两种 delegate 各跑几帧，谁快用谁。
  const probe = document.createElement("canvas");
  probe.width = 448; probe.height = 256;
  const pctx = probe.getContext("2d");
  pctx.fillStyle = "#7d8a99"; pctx.fillRect(0, 0, probe.width, probe.height);

  const bench = async (delegate) => {
    try {
      const t0 = performance.now();
      const lm = await make(delegate);
      lm.detect(probe);                                  // 预热
      const t1 = performance.now();
      for (let i = 0; i < 3; i++) lm.detect(probe);
      const ms = (performance.now() - t1) / 3;
      lm.close();
      return { delegate, ms, initMs: t1 - t0 };
    } catch (e) {
      return { delegate, ms: Infinity, err: String(e?.message || e) };
    }
  };
  const results = [await bench("GPU"), await bench("CPU")];
  results.sort((a, b) => a.ms - b.ms);
  const best = results[0];
  console.log("[pose] delegate 基准:", results.map((r) => `${r.delegate} ${r.ms.toFixed(1)}ms`).join(" / "));
  landmarker = await make(best.delegate);
  window.__delegate = best.delegate;
  window.__delegateBench = results.map((r) => ({ d: r.delegate, ms: +r.ms.toFixed(1) }));
  const badge = document.getElementById("state");
  if (badge) badge.dataset.delegate = best.delegate;
}

// ---------------------------------------------------------------- 相机
let camStream = null;

async function startCamera() {
  if (debugMode) return;                       // 调试模式用静态图

  // 复用仍然活着的轨道，避免反复 getUserMedia（部分机型会因此黑屏）
  if (camStream && camStream.getVideoTracks().some((t) => t.readyState === "live")) {
    if (video.srcObject !== camStream) video.srcObject = camStream;
    await video.play().catch(() => {});
    return;
  }

  if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; }
  camStream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    // 前置原生为 4:3（1280×960 上限）。请求 3:4 竖幅，浏览器给横置缓冲，
    // 由 CSS 的 transform 旋正 —— 这样能拿到比 540×960 高一倍的采样量。
    video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  });
  video.srcObject = camStream;

  // 拿到真实帧才淡入，否则安卓 WebView 会露出默认的大黑播放图标
  await new Promise((resolve) => {
    let done = false;
    const reveal = () => {
      if (done) return;
      done = true;
      video.classList.add("live");
      document.getElementById("cam-shade")?.classList.add("gone");
      resolve();
    };
    video.addEventListener("pointerdown", () => { if (!levelState.visible) wakeLevel(); });
  video.addEventListener("loadeddata", reveal, { once: true });
    video.addEventListener("playing", reveal, { once: true });
    setTimeout(reveal, 2500);           // 兜底，别把界面卡住
  });

  await video.play().catch(() => {});
  // 缓冲横置（前置 4:3 传感器给横图）→ 打上旋正类，canvas 映射会同步换轴
  const applyRot = () => {
    const vw = video.videoWidth || 0, vh = video.videoHeight || 0;
    // 缓冲是竖幅(vh>vw)就是正确的 3:4，不需要任何旋转；只有横置才要转
    const needRot = vw > 0 && vh > 0 && vw > vh;
    video.classList.toggle("rot90", needRot);
    video.dataset.buf = `${vw}x${vh}`;
    window.__camBuf = { w: vw, h: vh, rotated: needRot };
    if (needRot) fitCanvas();
  };
  applyRot();
  video.addEventListener("loadedmetadata", applyRot, { once: true });
}

/** 摄像头健康检查：画面卡死/轨道断开时自动恢复 */
let camHealAt = 0;
async function healCamera() {
  if (debugMode || !camStream) return;
  const now = performance.now();
  if (now - camHealAt < 1500) return;      // 别每帧都试

  const track = camStream.getVideoTracks()[0];
  const dead = !track || track.readyState === "ended";
  const frozen = video.paused || video.readyState < 2;

  if (dead) {
    camHealAt = now;
    try { await startCamera(); } catch (e) { console.warn("[cam] 重启失败", e); }
    return;
  }
  if (frozen) {
    camHealAt = now;
    video.play().catch(() => {});
    // 播放还没回来就重建一次流（有些机型切后台后 decoder 死掉）
    setTimeout(() => {
      if (video.paused || video.readyState < 2) startCamera().catch(() => {});
    }, 600);
  }
}

// ---------------------------------------------------------------- 检测
function drawWork() {
  const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
  // 相机缓冲若是横置（vw>vh）才需要旋成竖幅再降采样；竖幅直接缩放
  const rotated = vw > vh;
  const bw = rotated ? vh : vw;
  const bh = rotated ? vw : vh;
  const scale = Math.min(1, WORK_MAX_W / bw);
  work.width = Math.round(bw * scale);
  work.height = Math.round(bh * scale);
  wctx.save();
  if (rotated) {
    wctx.translate(work.width / 2, work.height / 2);
    wctx.rotate(Math.PI / 2);
    wctx.translate(-work.height / 2, -work.width / 2);
  }
  wctx.drawImage(video, 0, 0, work.width, work.height);
  wctx.restore();
}

function detectRegions(useDual) {
  const out = [];
  const regions = useDual ? REGIONS : [[0, 1]];
  const { width: ww, height: wh } = work;
  for (const [a, b] of regions) {
    const x0 = Math.round(a * ww), x1 = Math.round(b * ww);
    const cw = x1 - x0, chh = wh;
    cropCv.width = cw; cropCv.height = chh;
    cctx.drawImage(work, x0, 0, cw, chh, 0, 0, cw, chh);
    let res;
    try {
      res = landmarker.detect(cropCv);
    } catch (e) {
      continue;
    }
    const span = (x1 - x0) / ww;
    for (const lms of res.landmarks || []) {
      const rawPts = lms.map((p) => [a + p.x * span, p.y]);
      const vis = lms.map((p) => p.visibility ?? 1);
      const cx = rawPts.reduce((s, p) => s + p[0], 0) / rawPts.length;
      out.push({ rawPts, vis, cx, region: [a, b] });
    }
  }
  // 去重（同一人在重叠区被检两次）
  out.sort((p, q) => meanVis(q.vis) - meanVis(p.vis));
  const kept = [];
  for (const p of out) {
    const dup = kept.some((k) =>
      meanDist(k.rawPts, p.rawPts) < DEDUP_DIST || Math.abs(k.cx - p.cx) < DEDUP_CX);
    if (!dup) kept.push(p);
  }
  kept.sort((p, q) => p.cx - q.cx);
  return kept;
}

const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const meanVis = (v) => v.reduce((a, b) => a + b, 0) / v.length;
function meanDist(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i][0] - b[i][0]) + Math.abs(a[i][1] - b[i][1]);
  return s / a.length;
}
const coreVis = (v) => [11, 12, 13, 14, 23, 24, 25, 26].reduce((s, i) => s + (v[i] ?? 1), 0) / 8;

// ---------------------------------------------------------------- 渲染
function fitCanvas() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// 纠偏时把对应关节标红：规则 metric → 关键点
const JOINT_OF_METRIC = [
  [/valgus|knee|heel/i, [23, 24, 25, 26, 27, 28]],
  [/torso_lean|tilt|shoulder/i, [11, 12]],
  [/neck_back|back/i, [11, 12, 23, 24]],
  [/elbow|arm_elev|wrist/i, [13, 14, 15, 16]],
  [/hip/i, [23, 24]],
];
let hotJoints = null, hotUntil = 0;
const BODY_JOINTS = [...new Set(EDGES.flat())].sort((a, b) => a - b);

function jointsForCue(cue) {
  const id = cue?.ruleId || "";
  if (id.startsWith("AC_bounce") || id.startsWith("AC_halflift")) return [23, 24, 25, 26, 27, 28];
  if (id.startsWith("AC_swing")) return [11, 12, 23, 24];
  if (id.startsWith("AC_shrug")) return [7, 8, 11, 12];
  if (id.startsWith("AC_asym")) return [15, 16];
  if (id === "RE" || id.startsWith("node") || id === "confirm") return null;
  const rule = (engine?.ex?.rules || []).find((r) => r.id === id);
  if (!rule) return null;
  for (const [re, idx] of JOINT_OF_METRIC) if (re.test(rule.metric)) return idx;
  return null;
}

function drawSkeleton(pts, color, w = 4.5, opts = {}) {
  const W = canvas.clientWidth, H = canvas.clientHeight;
  const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
  // 只有缓冲横置(vw>vh)才需要旋正；竖幅缓冲直接按原方向映射
  const rotated = vw > vh;
  const bw = rotated ? vh : vw;      // 旋正后的逻辑宽
  const bh = rotated ? vw : vh;      // 旋正后的逻辑高
  // 必须与 CSS 完全一致：video 是 object-fit:contain，等比缩放居中，
  // 余下的是黑边。把坐标先映射到「contain 后的实际画面矩形」，再叠加黑边偏移。
  const scale = Math.min(W / bw, H / bh);
  const drawW = bw * scale, drawH = bh * scale;
  const ox = (W - drawW) / 2, oy = (H - drawH) / 2;
  const toPx = (p) => {
    let x = p[0], y = p[1];
    if (rotated) { const f = x; x = 1 - y; y = f; }   // 与 CSS rotate 对齐
    return [x * drawW + ox, y * drawH + oy];
  };
  const glow = opts.glow !== false;

  ctx.save();
  ctx.lineWidth = w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  if (glow) {
    ctx.shadowColor = "rgba(221, 242, 71, 0.55)";
    ctx.shadowBlur = 10;
  }
  for (const [a, b] of EDGES) {
    const p = toPx(pts[a]), q = toPx(pts[b]);
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
  }
  ctx.restore();

  // 关节点：白色实心 + 酸橙绿描边（跳过面部关键点）
  ctx.save();
  for (const i of BODY_JOINTS) {
    const [x, y] = toPx(pts[i]);
    ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = opts.jointStroke || "#C4B5FD";
    ctx.stroke();
  }
  // 头部保持简洁细环
  if (pts[0]) {
    const [hx, hy] = toPx(pts[0]);
    ctx.beginPath(); ctx.arc(hx, hy, 9, 0, Math.PI * 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = opts.jointStroke || "rgba(196,181,253,0.78)";
    ctx.stroke();
  }
  ctx.restore();

  // 触发纠偏的关节：红色高亮 + 微光
  if (hotJoints && performance.now() / 1000 < hotUntil) {
    ctx.save();
    ctx.strokeStyle = "#FF3B30";
    ctx.fillStyle = "#FF3B30";
    ctx.shadowColor = "rgba(255,59,48,0.9)";
    ctx.shadowBlur = 14;
    for (const i of hotJoints) {
      const [x, y] = toPx(pts[i]);
      ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 1.8; ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------- 主循环
/**
 * 真机模型压测：用当前相机帧做真实推理，采样 15 秒。
 * 返回 {model, bytes, initMs, avgMs, p95Ms, fps, delegate, frames}
 */
async function benchModel(fileName, seconds = 15, delegate = "GPU") {
  if (!poseFileset) throw new Error("wasm fileset 未就绪");
  const t0 = performance.now();
  const lm = await PoseLandmarker.createFromOptions(poseFileset, {
    baseOptions: { modelAssetPath: `/models/${fileName}`, delegate },
    runningMode: "IMAGE",
    numPoses: 1,
    minPoseDetectionConfidence: 0.3,
    minPosePresenceConfidence: 0.3,
    outputSegmentationMasks: false,
  });
  const initMs = performance.now() - t0;

  // 复用主循环的裁剪画布，保证和线上同一路径
  const cv = cropCanvasForBench();
  // 预热 3 帧，排除首帧 JIT / 纹理上传
  for (let i = 0; i < 3; i++) lm.detect(cv);

  const samples = [];
  const tStart = performance.now();
  let frames = 0;
  while (performance.now() - tStart < seconds * 1000) {
    const a = performance.now();
    lm.detect(cv);
    samples.push(performance.now() - a);
    frames++;
    // 让出主线程，别把 UI 卡死；也让出真实帧节奏
    await new Promise((r) => setTimeout(r, 0));
  }
  const wall = performance.now() - tStart;
  lm.close();

  const sorted = [...samples].sort((a, b) => a - b);
  const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return {
    model: fileName,
    initMs: +initMs.toFixed(1),
    avgMs: +avg.toFixed(2),
    p95Ms: +p95.toFixed(2),
    fps: +(frames / (wall / 1000)).toFixed(1),
    frames,
    delegate,
  };
}

/** 压测用的固定输入帧：优先取真实相机帧，退化为灰底 */
function cropCanvasForBench(size) {
  const c = document.createElement("canvas");
  const w = size?.w || 448, h = size?.h || 256;
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  const v = document.getElementById("cam");
  if (v && v.videoWidth) {
    // 与主循环同样的中心裁剪比例
    const sw = Math.min(v.videoWidth, v.videoHeight * (w / h));
    const sh = sw * (h / w);
    ctx.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, w, h);
  } else {
    ctx.fillStyle = "#7d8a99"; ctx.fillRect(0, 0, w, h);
  }
  return c;
}

/**
 * 纯模型推理压测：不夹任何 setTimeout / rAF 等待，只量 detect() 本身。
 * 用真实相机帧作输入，跑 N 帧连续推理，取平均与 P95。
 * 判定标准：avg <= 38ms 即视为达标（与相机自动曝光导致的低帧率解耦）。
 */
async function benchPure(fileName, frames = 120, delegate = "GPU", size) {
  if (!poseFileset) throw new Error("wasm fileset 未就绪");
  const t0 = performance.now();
  const lm = await PoseLandmarker.createFromOptions(poseFileset, {
    baseOptions: { modelAssetPath: `/models/${fileName}`, delegate },
    runningMode: "IMAGE",
    numPoses: 1,
    minPoseDetectionConfidence: 0.3,
    minPosePresenceConfidence: 0.3,
    outputSegmentationMasks: false,
  });
  const initMs = performance.now() - t0;

  const cv = cropCanvasForBench(size);
  for (let i = 0; i < 5; i++) lm.detect(cv);   // 预热

  const samples = [];
  for (let i = 0; i < frames; i++) {
    const a = performance.now();
    lm.detect(cv);
    samples.push(performance.now() - a);
  }
  lm.close();

  const sorted = [...samples].sort((a, b) => a - b);
  const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return {
    model: fileName,
    delegate,
    initMs: +initMs.toFixed(1),
    avgMs: +avg.toFixed(2),
    p95Ms: +p95.toFixed(2),
    minMs: +sorted[0].toFixed(2),
    frames,
    pass38: avg <= 38,
  };
}

function loop() {
  if (!running) return;
  requestAnimationFrame(loop);
  if (!landmarker) return;

  const now = performance.now();
  if (!debugMode) {
    healCamera();                        // 卡死/断流时自动恢复预览
    if (video.readyState < 2) return;
  }

  drawWork();
  const useDual = $("dual").checked;
  const raw = detectRegions(useDual);

  // 视角分配：cx 小的真人，大的镜像
  let real = null, mirror = null;
  if (raw.length === 1) {
    if (useDual && raw[0].cx > 0.5) mirror = raw[0];
    else real = raw[0];
  } else if (raw.length >= 2) {
    real = raw[0];
    mirror = raw[raw.length - 1];
  }

  const hCm = parseFloat($("height").value) || 175;
  const W = work.width, H = work.height;

  // 采信侧：侧面/俯拍动作优先真人；否则比可见度
  const SIDE_VIEW = new Set(["bent_over_row", "floor_press", "deadlift_pull"]);
  const exId = $("exercise").value;
  let pick = null, tag = "none";
  if (SIDE_VIEW.has(exId)) {
    if (real && coreVis(real.vis) >= 0.30) { pick = real; tag = "real"; }
    else if (mirror) { pick = mirror; tag = "mirror"; }
  } else {
    const vr = real ? meanVis(real.vis) : -1;
    const vm = mirror ? meanVis(mirror.vis) : -1;
    if (vr >= vm && real) { pick = real; tag = "real"; }
    else if (mirror) { pick = mirror; tag = "mirror"; }
  }

  let m = null;
  if (pick) {
    let pts = pick.rawPts, vis = pick.vis;
    if (tag === "mirror") ({ pts, vis } = restoreMirror(pts, vis));
    m = frameMetrics(pts, vis, W, H, hCm, calibratedRollDeg);
    // 单侧肢体被挡时用另一侧补
    if (m && (m.arms_usable === 0 || m.legs_usable === 0)) {
      const other = tag === "real" ? mirror : real;
      if (other) {
        let op = other.rawPts, ov = other.vis;
        if (tag === "real") ({ pts: op, vis: ov } = restoreMirror(op, ov));
        const m2 = frameMetrics(op, ov, W, H, hCm, calibratedRollDeg);
        if (m2) {
          if (m.arms_usable === 0 && m2.arms_usable > 0) {
            Object.assign(m, { elbow_L: m2.elbow_L, elbow_R: m2.elbow_R, elbow_mean: m2.elbow_mean,
              elbow_min: m2.elbow_min, arm_elev_L: m2.arm_elev_L, arm_elev_R: m2.arm_elev_R,
              arm_elev_mean: m2.arm_elev_mean, arm_elev_max: m2.arm_elev_max, arms_usable: m2.arms_usable });
          }
          if (m.legs_usable === 0 && m2.legs_usable > 0) {
            Object.assign(m, { knee_L: m2.knee_L, knee_R: m2.knee_R, knee_mean: m2.knee_mean,
              legs_usable: m2.legs_usable });
          }
        }
      }
    }
  }

  // 渲染：按画布真实像素尺寸清除，避免 DPR / 尺寸变化时残留上一帧的半截骨架
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.restore();

  if (real) drawSkeleton(real.rawPts, "#DDF247", 4.5);

  // 同一人被两个分区各检一次、关键点距离刚好超过去重阈值时，会同时被当成 real 和 mirror，
  // 叠出两条夹角不同的骨架（iOS 上表现为肩部/躯干双线）。这里再做一层保底判定。
  const sameBody = !!(real && mirror) && (
    Math.abs(real.cx - mirror.cx) < DEDUP_CX + 0.06 ||
    meanDist(real.rawPts, mirror.rawPts) < DEDUP_DIST + 0.04
  );
  if (mirror && !sameBody) {
    drawSkeleton(mirror.rawPts, "rgba(221,242,71,0.35)", 2.6, { glow: false, jointStroke: "rgba(196,181,253,0.45)" });
  }

  // 计数 + 红线
  const tSec = now / 1000;
  const r = engine.step(m, tSec);
  // 一旦真正开始计数，立刻停掉未播完的动作要领，绝不与纠偏/报数叠音
  if (guidePlaying) {
    if (r.repCount > 0 || !voice.busy) { guidePlaying = false; if (r.repCount > 0) voice.stop(); }
  }
  if (r.repCount !== undefined) {
    const rEl = $("reps"); if (rEl) rEl.textContent = r.repCount;
    $("reps-big").textContent = String(r.repCount).padStart(2, "0");
    if (r.repCount > 0) $("island").dataset.reps = r.repCount;
    if (engine.setupDone) {
      const tp = rules.exercises[$("exercise").value]?.tempo;
      setStatus(tp ? t("cam.slowTempo", { range: tp.target_s }) : t("home.train"), "ok");
    }
  }

  // 达标自动收组：先让「目标次数到位，稳住收杆」播完，再结束并生成复盘
  const target = engine?.targetReps || 0;
  if (running && target > 0 && r.repCount >= target && !autoStopTimer) {
    $("auto-note").textContent = t("cam.autoStop", { n: target });
    $("auto-note").classList.remove("hidden");
    setStatus(t("cam.targetDone"), "ok");
    autoStopTimer = setTimeout(() => {
      autoStopTimer = null;
      if (running) stopSet(true);
    }, 2600);
  }
  $("state").textContent = { IDLE: "待机", BOTTOM: "底", ASCENDING: "上推", TOP: "顶", DESCENDING: "下放" }[r.state] || r.state;
  $("poses").textContent = `${raw.length} 人`;
  $("view").textContent = tag === "mirror" ? "镜像采信" : tag === "real" ? "真人采信" : "无";

  // ---- 真机核对：实时角度 + 逐帧记录 ----
  const deg = (v) => (Number.isFinite(v) ? v.toFixed(0) + "°" : "--");
  if (m) {
    const stCn = { IDLE: "待机", BOTTOM: "底", ASCENDING: "上推", TOP: "顶", DESCENDING: "下放", PAUSED: "暂停(走近/出画)" }[r.state] || r.state;
    $("angles").textContent =
      `膝 ${deg(m.knee_mean)} · 髋 ${deg(m.hip_angle)} · 肘 ${deg(m.elbow_mean)} · 臂 ${deg(m.arm_elev_mean)}`;
    $("state2").textContent = stCn;

    // 主红线实时进度：实测值 / 阈值 + 窗口命中数
    const dbg = engine?.debugRules?.();
    if (dbg) {
      const val = Number.isFinite(dbg.value) ? dbg.value.toFixed(1) : "--";
      const thr = `${dbg.op} ${dbg.thr}${dbg.unit || ""}`;
      const mark = dbg.hits >= dbg.need ? "●" : "○";
      const pz = dbg.paused ? " [暂停]" : "";
      $("hud-rule").textContent =
        `${dbg.id} ${dbg.name} ${val}/${thr}  ${mark}${dbg.hits}/${dbg.need}  已报${dbg.count}${pz}`;
    }
    liveLog.push({
      t: +tSec.toFixed(2), st: r.state, reps: r.repCount, src: tag,
      knee: r1(m.knee_mean), hip: r1(m.hip_angle), elbow: r1(m.elbow_mean),
      arm: r1(m.arm_elev_mean), lean: r1(m.torso_lean), neck: r1(m.neck_back),
      valgus: r1(m.valgus_max), was: r1(m.wrist_above_shoulder), wae: r1(m.wrist_above_elbow),
      tilt: r1(m.shoulder_tilt),
      // Step 2 物理拦截所需的原始量
      torso: r1(m.torso_px), ky: r1(m.knee_y), ay: r1(m.ankle_y),
      kl: r1(m.knee_L), kr: r1(m.knee_R),
    });
    if (liveLog.length > 12000) liveLog.shift();
    window.__liveLog = liveLog;      // 调试：手机上可直接查看最近一帧的记录字段
  } else {
    $("angles").textContent = t("cam.noPose");
    $("state2").textContent = "—";
  }

  if (r.cue) showCue(r.cue);

  // fps
  frames++;
  if (now - tPrev >= 500) {
    fps = (frames * 1000) / (now - tPrev);
    frames = 0; tPrev = now;
    const dl = window.__delegate ? ` · ${window.__delegate}` : "";
    $("fps").textContent = `${fps.toFixed(0)} fps${dl}`;
    // 自动降级：双视角跑不动就退回单视角，保住 10fps 以上的可用性
    if (fps < 12 && $("dual").checked && !debugMode) {
      lowFpsTicks++;
      if (lowFpsTicks >= 6) {          // 连续 3 秒低于 12fps
        $("dual").checked = false;
        lowFpsTicks = 0;

        setHint("帧率偏低，已自动切到单视角（可手动切回）");

      }
    } else {
      lowFpsTicks = 0;
    }
  }
}

// ---------------------------------------------------------------- 语音
let cueTimer = null;

// ---------------- 离线语音（预生成 MP3 + 原生 Audio） ----------------
// 手机 Chrome 的 speechSynthesis 实测不出声（系统缺中文语音包/被静音），
// 所以口令全部用服务端预合成的 MP3，这里只负责播放与解锁。
// 全局单通道：同时只允许一句语音出声（实时纠错遇到占用直接丢弃，复盘可打断）
const voice = new VoicePlayer();
if (typeof window !== "undefined") { window.__voice = voice; window.__guide = () => ({ playing: guidePlaying, done: [...guideDone] }); }
let audioUnlocked = false;
window.__voice = voice;                 // 调试：手机上可查播放/丢弃计数

/** 非中文模式：用系统 TTS 读文本；没有可用引擎就静默跳过（绝不阻塞） */
let ttsWarned = false;
function speakText(text) {
  const lang = getLang();
  if (lang === "zh" || !text) return false;
  try {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") return false;
    const locale = langMeta(lang).speech;
    const voices = synth.getVoices?.() || [];
    // 没有对应语种的语音包 → 直接放弃（安卓 WebView 常见）
    const hasVoice = voices.length === 0 ? true : voices.some((v) => (v.lang || "").startsWith(locale.slice(0, 2)));
    if (!hasVoice) {
      if (!ttsWarned) { ttsWarned = true; console.warn("[tts] 无可用", locale, "语音包，降级为文字提示"); }
      return false;
    }
    speechSynthesis.cancel();                    // 单通道：先掐掉上一句
    const u = new SpeechSynthesisUtterance(String(text));
    u.lang = locale;
    u.rate = 1.0;
    u.onerror = () => {};
    synth.speak(u);
    return true;
  } catch (e) {
    console.warn("[tts] speechSynthesis 失败", e);
    return false;
  }
}

// 英文离线配音：与中文同名，放在 /audio_en/ 下。清单由构建期生成。
let enAudioSet = null;          // Set<basename>，null = 尚未加载
let enAudioLoaded = false;

async function loadEnManifest() {
  if (enAudioLoaded) return enAudioSet;
  enAudioLoaded = true;
  try {
    const r = await fetch("/audio_en/manifest.json", { cache: "force-cache" });
    if (!r.ok) throw new Error(r.status);
    const list = await r.json();
    enAudioSet = new Set(Array.isArray(list) ? list : []);
  } catch { enAudioSet = null; }
  return enAudioSet;
}
loadEnManifest();

/** 当前语言下该音频的最终路径；英文且清单里有同名文件时切到 audio_en */
function localizedAudio(src) {
  if (!src) return src;
  if (getLang() !== "en") return src;
  const base = String(src).split("/").pop();
  if (enAudioSet && enAudioSet.has(base)) return "/audio_en/" + base;
  return src;   // 英文音频缺失时回退中文，绝不静音
}

/** 该音频对应的英文文案（字幕用）；没有则返回 null */
function enTextFor(src) {
  if (!src) return null;
  const base = String(src).split("/").pop();
  return rules?.audio?.texts_en?.[base] || null;
}

function playPath(src, volume = 1, force = false) {
  if (!speaking || !src) return false;
  return voice.play(localizedAudio(src), { volume, force });
}

if (typeof window !== "undefined") window.__audioPath = (s) => localizedAudio(s);

/** 用户手势内解锁音频：播放一个极短音量 0 的音轨，后续程序化播放才不会被拦 */
function unlockAudio() {
  if (audioUnlocked) return;
  const all = Object.values(rules.exercises).flatMap((ex) => Object.values(ex.cues || {}));
  const first = all.find((c) => c.audio);
  if (!first) return;
  // 用音量 0 播一次同源音频来解锁（不占用单通道锁：播完立刻停）
  try {
    const a = new Audio(first.audio);
    a.volume = 0;
    a.play().then(() => { a.pause(); audioUnlocked = true; }).catch(() => {});
  } catch { /* ignore */ }
}

/** 从语料池里随机取一句（同义轮播）；返回 {url, text} */
function pickPool(key) {
  const urls = rules?.audio?.pools?.[key];
  const texts = rules?.audio?.pool_texts?.[key];
  if (!urls || !urls.length) return null;
  const i = Math.floor(Math.random() * urls.length);
  return { url: urls[i], text: texts ? texts[i] || texts[0] : "" };
}

function cueAudioOf(cue) {
  const ruleId = typeof cue === "string" ? cue : cue?.ruleId;
  if (cue && cue.pool) { const p = pickPool(cue.pool); if (p) { cue._text = p.text; return p.url; } }
  // 节奏提醒是三条话术随机轮播，用 audioKey 指定具体文件
  if (cue && cue.audioKey) return rules.audio?.urls?.[cue.audioKey] || null;
  if (ruleId === "RE") return rules.audio?.urls?.tempo1 || null;
  const ex = rules.exercises[$("exercise").value];
  return ex?.cues?.[ruleId]?.audio || null;
}

function renderProvWall(activeId) {
  const wall = $("prov-wall");
  wall.innerHTML = "";
  for (const p of PROVIDERS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "prov-chip" + (p.id === activeId ? " on" : "");
    b.dataset.id = p.id;
    b.textContent = (getLang() === "en" && p.labelEn) || (p.id === "custom" ? t("set.custom") : p.label);
    b.addEventListener("click", () => applyProvider(p.id));
    wall.appendChild(b);
  }
}

/** 选中服务商：填默认 base/model/链接（用户已填的 Key 保留） */
function applyProvider(id, opts = {}) {
  const p = getProvider(id);
  const cur = parseKeys($("ai-key").value);
  window.__provId = p.id;
  window.__provProtocol = opts.protocol || p.protocol;
  renderProvWall(p.id);
  if (!opts.keepBase) $("ai-base").value = opts.baseUrl ?? p.baseUrl;
  if (!opts.keepModel) $("ai-model").value = opts.model ?? p.model;
  setModelOptions(cur.length ? [opts.model || p.model] : [opts.model || p.model], opts.model || p.model);
  $("key-link").style.display = p.keyUrl ? "" : "none";
  if (p.keyUrl) $("key-link").href = p.keyUrl;
  $("ai-state").textContent = p.id === "custom" ? t("set.customNote") : "";
  if (cur.length) $("ai-key").value = cur.join(",");
}

/** 模型下拉：给个默认选项 + 已取到的列表 */
function setModelOptions(list, selected) {
  const sel = $("ai-model-sel");
  sel.innerHTML = "";
  const arr = (list && list.length) ? list : [""];
  for (const m of arr) {
    const o = document.createElement("option");
    o.value = m;
    o.textContent = m || "（未获取）";
    sel.appendChild(o);
  }
  if (selected) sel.value = selected;
  $("ai-model").value = sel.value || "";
}

function currentAiCfg() {
  const manual = !$("ai-model").classList.contains("hidden");
  const model = manual ? $("ai-model").value.trim() : ($("ai-model-sel").value || $("ai-model").value).trim();
  return normalizeConfig({
    provider: window.__provId || "custom",
    protocol: window.__provProtocol,
    baseUrl: $("ai-base").value.trim(),
    model,
    keys: parseKeys($("ai-key").value),
  });
}

function openDrawer() {
  const cfg = getAiCfg();
  window.__provId = cfg.provider;
  window.__provProtocol = cfg.protocol;
  renderProvWall(cfg.provider);
  $("ai-base").value = cfg.baseUrl || "";
  $("ai-key").value = (cfg.keys || []).join(",");
  $("ai-key").type = "password";
  $("key-eye").textContent = t("set.show");
  $("ai-model").value = cfg.model || "";
  setModelOptions([cfg.model].filter(Boolean), cfg.model);
  const p = getProvider(cfg.provider);
  $("key-link").style.display = p.keyUrl ? "" : "none";
  if (p.keyUrl) $("key-link").href = p.keyUrl;
  $("ai-state").textContent = cfg.keys.length ? t("set.keyCount", { n: cfg.keys.length, protocol: cfg.protocol }) : "";
  $("drawer").classList.remove("hidden");
  $("drawer-mask").classList.remove("hidden");
}

function closeDrawer() {
  $("drawer")?.classList.add("hidden");
  $("drawer-mask")?.classList.add("hidden");
  // 抽屉里动过输入法/原生下拉，安卓上容易让 video 定格：关闭后强制恢复
  setTimeout(() => {
    if (debugMode || !camStream) return;
    if (video.paused || video.readyState < 2) {
      video.play().catch(() => {});
      setTimeout(() => {
        if (video.paused || video.readyState < 2) startCamera().catch(() => {});
      }, 500);
    }
    if (running) { requestAnimationFrame(loop); }
  }, 120);
}

/** 把当前语言应用到所有 data-i18n 静态文案 + 动态视图 */
function applyLang() {
  const lang = getLang();
  document.documentElement.lang = langMeta(lang).locale;
  document.title = t("app.title");
  // 训练页两个下拉是动态生成的，切语言必须重建，否则仍是旧语言
  const selEx = $("exercise");
  if (selEx && rules?.exercises) {
    const keep = selEx.value;
    selEx.innerHTML = "";
    for (const [id, ex] of Object.entries(rules.exercises)) {
      if (!ex.rules || !ex.rules.length) continue;
      const o = document.createElement("option");
      o.value = id;
      o.textContent = exerciseName(id, lang, ex.cn);
      selEx.appendChild(o);
    }
    if (rules.exercises[keep]) selEx.value = keep;
  }
  const selT = $("target");
  if (selT) {
    const keepN = selT.value;
    selT.innerHTML = "";
    for (const n of (rules?.global?.target_options || [10, 12, 15, 20])) {
      const o = document.createElement("option");
      o.value = n;
      o.textContent = t("cam.targetN", { n });
      selT.appendChild(o);
    }
    if (keepN) selT.value = keepN;
  }
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (key) el.textContent = t(key);
  });
  // 输入框占位符
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
    const key = el.dataset.i18nPh;
    if (key) el.setAttribute("placeholder", t(key));
  });
  // 示范按钮的无障碍标签
  document.querySelectorAll("[data-demo-btn]").forEach((el) => {
    el.setAttribute("aria-label", t("demo.title"));
  });
  // 动态渲染的视图
  if (window.__view !== "train" || !running) {
    renderPlans();
    renderGoalBanner();
    switchTab(document.querySelector(".tb.on")?.dataset.tabBtn || "train");
  }
  updatePlanProgress();
  if ($("ready-sub") && !window.__running) $("ready-sub").textContent = t("cam.readyHint");
  window.__lang = lang;
}

/** 语言切换（设置抽屉的下拉选择器） */
function switchLang(id) {
  setLang(id);
  applyLang();
  const sel = $("lang-select");
  if (sel && sel.value !== id) sel.value = id;
  const st = $("ai-state");
  if (st) { st.textContent = t("set.langChanged"); }
}

/** 视图路由：home（主页）/ train（相机）—— 主页绝不拉摄像头 */
function showView(name) {
  const app = $("app");
  app.dataset.view = name;
  $("view-home").classList.toggle("hidden", name !== "home");
  $("view-train").classList.toggle("hidden", name !== "train");
  window.__view = name;

  if (name === "home") {
    stopCamera();                    // 释放视频轨道
    setKeepAwake(false);
  }
}

// 屏幕常亮：Android 走 MainActivity 注入的原生接口；iOS/浏览器走 Screen Wake Lock
let wakeLockSentinel = null;

function setKeepAwake(on) {
  // 1) Android 原生（FLAG_KEEP_SCREEN_ON），iOS 上不存在该接口
  try { window.AndroidKeepAwake?.setKeepAwake(!!on); } catch { /* 非原生环境 */ }

  // 2) 标准 Screen Wake Lock API（iOS 16.4+ / 桌面 Chrome / Android Chrome）
  try {
    if (on) {
      if (!("wakeLock" in navigator)) return;
      if (wakeLockSentinel && !wakeLockSentinel.released) return;
      navigator.wakeLock.request("screen").then((s) => {
        wakeLockSentinel = s;
        s.addEventListener("release", () => { wakeLockSentinel = null; });
      }).catch(() => { wakeLockSentinel = null; });
    } else if (wakeLockSentinel) {
      wakeLockSentinel.release().catch(() => {});
      wakeLockSentinel = null;
    }
  } catch { /* 不支持则静默忽略，不影响训练 */ }
}

// 切后台会把 wake lock 回收，回到前台且仍在训练时重新申请（iOS 必需）
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && window.__mode === "active") {
    setKeepAwake(true);
  }
});

/** 释放摄像头：停止所有轨道并断开 srcObject */
function stopCamera() {
  try {
    camStream?.getTracks().forEach((t) => t.stop());
  } catch { /* ignore */ }
  camStream = null;
  try { video.pause(); video.srcObject = null; } catch { /* ignore */ }
  $("cam-shade")?.classList.remove("gone");
}

/** 重置水平仪：每次进训练界面都重新校准一次 */
function resetLevel() {
  levelState = createLevelState();          // visible:true, firstSeen:null
  simUntil = 0;                             // 清掉测试钩子的接管窗口
  levelSupported = true;                    // 每次进入重试，不要被上一次的误判锁死
  calibratedRollDeg = 0;
  levelRawDeg = levelState.lastDeg ?? levelRawDeg;
  paintLevel();
  levelLoopStart();
}

/** 进入训练视图：此刻才拉起摄像头与常亮 */
async function enterTrainView() {
  showView("train");
  bindLevelSensor();                 // 重新进入 Ready 态时启用水平仪
  resetLevel();
  syncPip();                         // 画中画小图跟随当前动作
  onEnterTrain().catch(() => {});    // 静默重连心率带（失败安静退回）
  if (debugMode) { levelSupported = false; paintLevel(); return; }
  try {
    await startCamera();
    setHint(t("cam.ready"));
  } catch (e) {
    setHint(t("cam.camFail") + e.message);
  }
}

async function backToHome() {
  if (session) finishSession(true);   // 提前退出也算一次记录
  stopSet(true);
  showView("home");
  setMode("ready");
  renderPlans();
  switchTab("train");
}

/** 三态：ready（准备站位）/ active（专注训练）/ review（组末复盘） */
function setMode(mode) {
  const app = $("app");
  app.dataset.mode = mode;
  // 离开训练态时清掉残留的起势/纠偏气泡，避免它停在准备页或复盘页上
  if (mode !== "active") {
    const c = $("cue");
    if (c) { c.classList.remove("show"); c.textContent = ""; }
    clearTimeout(cueTimer);
    $("island-text") && ($("island-text").textContent = "");
  }
  $("coach").classList.toggle("hidden", mode !== "review");
  $("start").classList.toggle("hidden", mode !== "ready");
  $("stop").classList.toggle("hidden", mode !== "active");
  if (mode !== "active") {
    $("auto-note").classList.add("hidden");
    $("island")?.classList.remove("expanded");
  }
  // 训练态锁屏常亮（Capacitor 原生桥；浏览器里不存在则静默跳过）
  setKeepAwake(mode === "active");
  // 水平仪：训练态强制隐藏；回到 ready 时重新浮现提醒调平
  if (mode === "active") {
    levelState = hideForTraining(levelState);
  } else if (mode === "ready") {
    levelState = createLevelState();
    levelLoopStart();
  }
  if (mode === "active") { levelLoopStop(); calibratedRollDeg = 0; }
  paintLevel();
  closeDrawer();
  window.__mode = mode;
}

function setStatus(text, kind = "") {
  const el = $("status-tag");
  if (!el) return;
  el.textContent = text;
  // 保留元素自身的基类（tr-tag / status-tag），只替换状态后缀
  const base = el.classList.contains("tr-tag") ? "tr-tag" : "status-tag";
  el.className = base + (kind ? " " + kind : "");
  // 顶部状态绿点：ok → 酸橙绿，warn → 红，其余灰
  const dot = $("tr-dot");
  if (dot) dot.className = "tr-dot" + (kind === "ok" ? " on" : kind === "warn" ? " warn" : "");
}

/** 只更新字幕/灵动岛，不触发任何音频（给要领语音配文字用） */
function showCueText(text) {
  const msg = text || "";
  if (window.__mode === "active") {
    const island = $("island");
    if (!island) return;
    $("island-text").textContent = msg;
    island.classList.add("expanded");
    clearTimeout(cueTimer);
    cueTimer = setTimeout(() => island.classList.remove("expanded"), Math.max(3000, msg.length * 260));
  } else {
    const el = $("cue");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(cueTimer);
    cueTimer = setTimeout(() => el.classList.remove("show"), Math.max(3000, msg.length * 260));
  }
}

function showCue(cue) {
  // 实时提示优先级高于要领语音：先掐断，严禁两条语音重叠
  if (guidePlaying) { guidePlaying = false; voice.stop(); }
  // 先定文本再播音频：语料池的句子要一次性取定，避免文字和声音不是同一句
  let url = null;
  if (cue.pool && !cue._text) {
    const p = pickPool(cue.pool);
    if (p) { cue._text = p.text; url = p.url; }
  }
  // 音频源只解析一次：语料池是随机抽取，重复调用会导致字幕与语音不是同一句
  const src = cue._url || url || cueAudioOf(cue);
  let text = cue._text || cue.text || "（提醒）";
  // 英文模式：字幕跟音频用同一句英文，避免「英文报音 + 中文字幕」
  if (getLang() === "en") {
    const enT = enTextFor(src);
    if (enT) text = enT;
  }

  // 训练态：展开顶部灵动岛药丸，3 秒后收起
  if (window.__mode === "active") {
    const island = $("island");
    $("island-text").textContent = text;
    island.classList.add("expanded");
    clearTimeout(cueTimer);
    cueTimer = setTimeout(() => island.classList.remove("expanded"), 3000);
  } else {
    const el = $("cue");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(cueTimer);
    cueTimer = setTimeout(() => el.classList.remove("show"), 3000);
  }

  // 关节高亮
  const joints = jointsForCue(cue);
  if (joints) { hotJoints = joints; hotUntil = performance.now() / 1000 + 1.6; }

  // 中英文都走内置 MP3（英文在 /audio_en/，缺失自动回退中文）；其他语言走系统 TTS
  const lang = getLang();
  if (lang === "zh" || lang === "en") {
    playPath(src);
  } else if (!speakText(text)) {
    // 无 TTS 引擎：什么也不做，避免报错或阻塞
  }
}

// ---------------------------------------------------------------- 交互
async function startSet() {
  beginSetTracking();
  const ex = rules.exercises[$("exercise").value];
  if (autoStopTimer) { clearTimeout(autoStopTimer); autoStopTimer = null; }
  engine = new Engine(ex, rules.global);
  engine.targetReps = parseInt($("target").value, 10) || rules.global?.target_reps || 15;
  engine.setupEnabled = true;             // 起势校验：未就位不解锁计数
  // 锁定此刻的残余倾角（限幅 ±3°），交给引擎扣减侧倾读数
  calibratedRollDeg = clampCalibration(levelState.lastDeg ?? 0);
  engine.calibratedRollDeg = calibratedRollDeg;
  window.__calibratedRoll = calibratedRollDeg;
  window.__engine = engine;               // 调试：手机上可直接查/改引擎状态
  window.__voice = voice;                 // 调试：查播放通道状态（busy / currentSrc / stats）
  window.__guide = () => ({ playing: guidePlaying, done: [...guideDone] });
  window.__showCue = showCue;             // 调试：手动触发一次字幕/灵动岛
  window.__wakeLevel = wakeLevel;         // 调试：手动叫回水平仪
  $("tilt-chip")?.addEventListener("click", () => wakeLevel());

  // 先切到训练态：提示要落在顶部灵动岛里，而不是相机卡片上的浮动气泡
  $("start").disabled = true;
  $("stop").disabled = false;
  setMode("active");
  setStatus(t("cam.calibrating"));

  // ---- 起势阶段语音 ----
  // 每项动作「第 1 组」开始前播一次完整动作要领；其余组维持原来的短起势口令。
  const exId = $("exercise").value;
  const blk = session?.blocks?.[session?.idx];
  const isFirstSet = blk ? blk.setIndex === 1 : false;
  const guideUrl = engine.ex.cue_audio || rules.exercises[exId]?.cue_audio;
  const guideText = engine.ex.cue_text || rules.exercises[exId]?.cue_text || "";
  const playGuide = isFirstSet && !!guideUrl && !guideDone.has(exId) && speaking
                    && (getLang() === "zh" || getLang() === "en");

  if (playGuide) {
    guideDone.add(exId);
    guidePlaying = true;
    voice.play(localizedAudio(guideUrl), { volume: 1, force: true });
    const guideShown = (getLang() === "en" && enTextFor(guideUrl)) || guideText;
    if (guideShown) showCueText(guideShown);
  } else {
    // 起势指导：点开始本组立即播（不计入纠偏通道，播完进入校验）
    const setupPool = pickPool(engine.ex.setup_cue || "setup::generic");
    // 传 _url：字幕与音频锁定同一句（英文模式由 showCue 换成 texts_en）
    if (setupPool) showCue({ ruleId: "setup", _text: setupPool.text, _url: setupPool.url });
    // 按档案目标追一句模式提示（减脂/增肌）
    const goal = readProfile().goal || "muscle";
    const goalPool = pickPool("goal::" + goal);
    if (goalPool) setTimeout(() => showCue({ ruleId: "setup", _text: goalPool.text, _url: goalPool.url }), 2200);
  }
  liveLog = [];
  const repsEl = $("reps"); if (repsEl) repsEl.textContent = "0";
  $("reps-big").textContent = "00";
  $("target-big").textContent = engine.targetReps;

  unlockAudio();
  if (!running) {
    running = true;
    fitCanvas();
    loop();
  }
  updatePlanProgress();
  const startUrl = rules.audio?.urls?.start;
  if (startUrl) setTimeout(() => playPath(startUrl), 120);
}

/** 课程进度显示（第几组 / 共几块） */
function updatePlanProgress() {
  const b = session ? session.blocks[session.idx] : null;
  // 底部操控台的动作 / 组次标签
  const cap = $("tr-caption");
  if (cap) {
    const nm = exerciseName($("exercise")?.value || "dumbbell_squat", getLang(),
      window.__rules?.exercises?.[$("exercise")?.value]?.cn || "哑铃深蹲");
    cap.textContent = b
      ? `${nm} · ${t("cam.setLine", { title: "", i: b.setIndex, total: b.setTotal, reps: b.reps }).replace(/^ · /, "")}`
      : nm;
  }
  const el = $("plan-progress");
  if (!el) return;
  // 底部已有 tr-caption 承载同一信息，避免重复显示
  el.classList.add("hidden");
}

/** 用课程块启动一组。
 *  第一组先停在 Ready 态（让用户调平手机/站位），之后各组自动开。 */
function startPlanBlock({ holdInReady = false } = {}) {
  if (!session) return;
  const b = session.blocks[session.idx];
  if (!b) { finishSession(false); return; }
  $("exercise").value = b.exId;
  $("target").value = String(b.reps);
  $("target-big").textContent = b.reps;
  updatePlanProgress();
  if (holdInReady) { setMode("ready"); return; }
  startSet();
}

/** 收组后推进课程：还有下一组就休息倒计时，否则结束 */
function advanceSession() {
  if (!session) return;
  session.setsDone += 1;
  session.repsDone += engine?.repCount || 0;
  session.idx += 1;
  if (session.idx >= session.blocks.length) { finishSession(false); return; }
  startRest(session.plan?.restS || 30);
}

function startRest(sec) {
  const b = session.blocks[session.idx];
  const box = $("rest");
  box.classList.remove("hidden");
  let left = sec;
  $("rest-count").textContent = left;
  $("rest-next").textContent = b
    ? `下一组：${rules.exercises[b.exId]?.cn || b.exId} · 第 ${b.setIndex}/${b.setTotal} 组 × ${b.reps} 次`
    : "";
  clearInterval(restTimer);
  restTimer = setInterval(() => {
    left -= 1;
    $("rest-count").textContent = Math.max(0, left);
    if (left <= 0) endRest(true);
  }, 1000);
}

function endRest(auto) {
  clearInterval(restTimer);
  restTimer = null;
  $("rest").classList.add("hidden");
  if (session) startPlanBlock();
}

/** 整套结束：写打卡 + 回主页 */
function finishSession(aborted) {
  if (!session) return;
  // 终止/结束整套时立刻静音，别让口令继续在后台念
  guidePlaying = false;
  try { voice.stop(); } catch {}
  closeDemo();
  const s = session;
  session = null;
  clearInterval(restTimer);
  restTimer = null;
  const minutes = Math.max(1, Math.round((Date.now() - s.startedAt) / 60000));
  // 一组都没完成（进来就退）不写打卡，避免脏数据
  if (s.setsDone > 0) {
    // 卡路里：有心率用积分值，无心率回退时长估算
    const cals = summarizeHr({ minutes, sets: s.setsDone });
    recordSession({
      planId: s.planId, title: s.title, minutes,
      sets: s.setsDone, reps: s.repsDone,
      muscles: s.muscles || [],
      calories_kcal: cals.calories_kcal,
      avg_hr: cals.avg_hr,
      max_hr: cals.max_hr,
      hr_source: cals.hr_source,
    });
  }
  $("rest").classList.add("hidden");
  $("plan-progress").classList.add("hidden");
  setStatus(aborted ? t("cam.quit") : t("cam.setDone"), "ok");
  if (!aborted) playPath(rules.audio?.urls?.node_done, 1, true);
  setTimeout(() => { if (window.__view === "train") backToHome(); }, aborted ? 0 : 1200);
}

/** 从主页开始一个单动作（参数按档案里的目标自动配） */
function beginExercise(exId, goal) {
  const s = buildSession(exId, goal);
  if (!s) return;
  session = {
    planId: exId, title: s.title, exId, goal,
    muscles: s.muscles || [], blocks: s.blocks,
    idx: 0, setsDone: 0, repsDone: 0,
    startedAt: Date.now(),
  };
  switchTab("train");
  enterTrainView().then(() => { if (session) startPlanBlock({ holdInReady: true }); });
}

/** 自由单练：不带会话，直接进相机 */
function beginFree() {
  session = null;
  switchTab("train");
  enterTrainView().then(() => {
    setMode("ready");
    $("plan-progress").classList.add("hidden");
  });
}

// 调试/自动化：进入 Ready 训练视图（不拉会话）
window.__enterReady = () => enterTrainView();
// 纯推理压测：window.__benchPure("pose_landmarker_full.task", 120, "GPU")
window.__benchPure = benchPure;
window.__benchModels = async (list = ["lite", "full", "heavy"], seconds = 15, delegate = "GPU") => {
  const out = [];
  for (const k of list) {
    try {
      const r = await benchModel(`pose_landmarker_${k}.task`, seconds, delegate);
      out.push(r);
      console.log("[bench]", JSON.stringify(r));
    } catch (e) {
      out.push({ model: `pose_landmarker_${k}.task`, error: String(e?.message || e) });
    }
  }
  return out;
};
// 水平仪测试钩子（自动化 / 无重力传感器环境）
window.__setTiltAngle = (deg) => {
  levelSupported = true;
  simUntil = performance.now() + 2000;   // 只接管 2 秒，之后交还真实传感器
  levelRawDeg = Number(deg) || 0;
  tickLevel();
  if (levelState.visible) levelLoopStart();
  return { ...levelState, calibrated: calibratedRollDeg };
};
window.__levelState = () => ({ ...levelState, supported: levelSupported, calibrated: calibratedRollDeg });

// ---------------------------------------------------------------- 大模型直连（无需电脑端代理）
const AI_CFG_KEY = "js_ai_cfg";

function getAiCfg() {
  let cfg = {};
  try { cfg = JSON.parse(localStorage.getItem(AI_CFG_KEY) || "{}"); } catch { cfg = {}; }
  if (!cfg.provider) {
    // 旧版只存了 {base,key,model}：迁移成自定义服务商
    try {
      const old = JSON.parse(localStorage.getItem("js_ai") || "{}");
      if (old && (old.base || old.key)) {
        cfg = { provider: "custom", protocol: "openai", baseUrl: old.base || "", model: old.model || "", keys: parseKeys(old.key) };
        localStorage.setItem(AI_CFG_KEY, JSON.stringify(cfg));
      }
    } catch { /* ignore */ }
  }
  return normalizeConfig(cfg);
}

function setAiCfg(cfg) {
  localStorage.setItem(AI_CFG_KEY, JSON.stringify(cfg || {}));
}

function coachPrompt(ex, summary) {
  const prof = readProfile();
  const bmiV = calcBmi(prof);
  const assess = assessBody({ bmi: bmiV, bodyFat: prof.bodyFat, gender: prof.gender, goal: prof.goal });
  const body = [
    prof.height ? `身高 ${prof.height}cm` : null,
    prof.weight ? `体重 ${prof.weight}kg` : null,
    Number.isFinite(prof.bodyFat) ? `体脂率 ${prof.bodyFat.toFixed(1)}%` : null,
    bmiV ? `BMI ${bmiV}` : null,
    assess ? `体型评估 ${assess.label}` : null,
  ].filter(Boolean).join(" / ");
  return buildCoachPrompt(ex, summary, {
    lang: getLang(),
    profile: prof,
    goalLine: goalParams(prof.goal || "muscle").coachHint,
    bodyLine: body ? `用户身体数据：${body}。` : "",
  });
}

async function callLlmDirect(cfg, summary) {
  const ex = rules.exercises[summary.exercise];
  // 由 openai / gemini / anthropic 三套协议统一封装，内部还做多 Key 轮换
  return await llmChat(cfg, {
    system: "你是中文健身私教，只输出严格 JSON。",
    user: coachPrompt(ex, summary),
    maxTokens: 600,
  });
}

/** 未配置 API / 断网时的本地积木选择 */
function buildLocalTags(summary) {
  const ex = rules.exercises[summary.exercise];
  const reps = summary.reps_stats || [];
  const minS = ex?.tempo?.rep_min_s ?? 2.5;
  const fast = reps.filter((r) => (r.total_s ?? 99) < minS).length;
  const cues = reps.flatMap((r) => r.cues || []);
  const count = (k) => cues.filter((c) => c === k).length;
  const tags = [];
  if (!reps.length) tags.push("rhythm_slow");
  else if (fast > reps.length * 0.4) tags.push("rhythm_fast");
  else if (fast === 0) tags.push("rhythm_good");
  else tags.push("rhythm_slow");

  if (count("R1")) tags.push("issue_knee");
  else if (count("R4")) tags.push("issue_lean");
  else if (count("R3")) tags.push("issue_back");
  else if (count("AC_bounce")) tags.push("issue_bounce");
  else if (count("AC_swing")) tags.push("issue_swing");
  else if (count("AC_halflift")) tags.push("issue_depth");

  if (tags.includes("rhythm_fast")) tags.push("advice_tempo");
  else if (tags.includes("issue_depth")) tags.push("advice_depth");
  else if (tags.includes("issue_back") || tags.includes("issue_lean")) tags.push("advice_brace");
  else tags.push("advice_rest");
  return tags.slice(0, 3);
}

function fallbackText(summary) {
  const reps = summary.reps_stats || [];
  const ex = rules.exercises[summary.exercise];
  const minS = ex?.tempo?.rep_min_s ?? 2.5;
  const fast = reps.filter((r) => (r.total_s ?? 99) < minS).length;
  const avg = reps.length ? (reps.reduce((a, r) => a + (r.total_s || 0), 0) / reps.length).toFixed(1) : "-";
  const cues = reps.flatMap((r) => r.cues || []);
  const isEn = getLang() === "en";
  const nm = (id) => {
    const AC = isEn
      ? { AC_bounce: "bounce at the bottom", AC_swing: "swinging", AC_shrug: "shrugging",
          AC_halflift: "short range", AC_asym: "left/right out of sync" }
      : { AC_bounce: "底部弹震", AC_swing: "甩腰借力", AC_shrug: "耸肩", AC_halflift: "幅度不够", AC_asym: "左右不同步" };
    if (id === "RE") return isEn ? "lowering too fast" : "下放过快";
    if (id.startsWith("AC_")) return AC[id] || (isEn ? "compensation" : "代偿");
    const rule = (ex?.rules || []).find((r) => r.id === id);
    return (isEn && rule?.name_en) || rule?.name || id;
  };
  const top = [...new Set(cues)].filter((c) => !c.startsWith("node") && c !== "confirm").slice(0, 2).map(nm);
  if (isEn) {
    return `${summary.reps} reps this set, averaging ${avg}s per rep, ${fast} of them faster than ${minS}s. ` +
      (top.length ? `Main cues: ${top.join(", ")}. ` : "No red lines triggered. ") +
      `Next set, lower for at least ${minS + 0.5}s.`;
  }
  return `本组 ${summary.reps} 次，平均 ${avg}s / 次，其中 ${fast} 次快于 ${minS}s。` +
    (top.length ? `主要提醒：${top.join("、")}。` : "没有触发红线。") +
    `下一组把下放放到 ${minS + 0.5}s 以上。`;
}

function tagsToUrls(tags = []) {
  return tags.map((t) => { const p = pickPool("rev::" + t); return p ? p.url : null; }).filter(Boolean);
}

async function stopSet(auto = false) {
  if (autoStopTimer) { clearTimeout(autoStopTimer); autoStopTimer = null; }
  if (!running && !auto) return;          // 已经在收组就不重复发
  // 收组立刻静音：避免上一条纠错/报数还在念，盖住复盘
  guidePlaying = false;
  try { voice.stop(); } catch {}
  running = false;
  $("start").disabled = false;
  $("stop").disabled = true;
  const summary = engine ? engine.summary() : null;
  if (!summary) return;
  const txt = $("coach-text");
  setMode("review");
  if (session) {
    const last = session.idx + 1 >= session.blocks.length;
    $("again").textContent = last ? t("review.viewCheckin") : t("review.next");
    $("switch-ex").textContent = t("review.end");
  } else {
    $("again").textContent = t("review.again");
    $("switch-ex").textContent = t("review.end");
  }
  txt.textContent = t("review.loading");
  $("rv-tts").textContent = "…";
  lastReviewAudio = [];
  lastTtsText = "";

  // 复盘顶部三个数据胶囊
  const reps = summary.reps_stats || [];
  const avgS = reps.length
    ? (reps.reduce((a, r) => a + (r.total_s || 0), 0) / reps.length).toFixed(1) + "s" : "–";
  const cueCount = reps.reduce((a, r) => a + (r.cues || []).filter((c) => !c.startsWith("node") && c !== "confirm").length, 0);
  $("rv-reps").textContent = summary.reps ?? 0;
  $("rv-avg").textContent = avgS;
  $("rv-cues").textContent = cueCount;

  // Apple Watch 风格完成度圆环
  const pct = Math.max(0, Math.min(1, (summary.reps || 0) / (summary.target || 1)));
  const CIRC = 2 * Math.PI * 52;
  const ring = $("ring-fg");
  if (ring) {
    ring.style.strokeDasharray = `${CIRC} ${CIRC}`;
    ring.style.strokeDashoffset = String(CIRC * (1 - pct));
  }
  let data = null;
  const cfg = getAiCfg();
  try {
    if (cfg.base && cfg.key && cfg.model) {
      data = await callLlmDirect(cfg, summary);          // 直连大模型，不依赖电脑
      if (data && !data.audio_tags) data.audio_tags = [];
    } else {
      // 没配 API：退回电脑端代理（在线才可用）
      const resp = await fetch("/api/coach", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ exercise: summary.exercise, summary }),
      });
      data = await resp.json();
      if (data.audio) { txt.textContent = data.text || ""; playPath(data.audio, 1, true); }
    }
  } catch (e) {
    console.warn("[coach] 在线复盘失败，改用本地积木", e);
    data = { text: (getLang() === "en" ? "(Offline) " : "（离线模式）") + fallbackText(summary), audio_tags: [] };
  }

  if (!data) data = { text: fallbackText(summary), audio_tags: [] };
  txt.textContent = data.text || data.error || (getLang() === "en" ? "No response" : "无返回");
  lastTtsText = data.tts || "";

  // 积木式复盘语音：优先用大模型给的标签，没有就用本地规则挑
  const tags = (data.audio_tags && data.audio_tags.length) ? data.audio_tags : buildLocalTags(summary);
  const urls = tagsToUrls(tags);
  if (urls.length) {
    lastReviewAudio = urls;
    // 字幕与实际播放的音频保持一致：英文模式取 texts_en（按音频文件名查）
    const isEn = getLang() === "en";
    // 英文句子自带句号，拼接时用空格避免出现「broken., Recover」
    const joinEn = (arr) => arr.reduce((acc, s) => acc ? acc + (/[.!?]$/.test(acc) ? " " : ", ") + s : s, "");
    $("rv-tts").textContent = lastTtsText || (isEn
      ? joinEn(urls.map((u) => enTextFor(u)).filter(Boolean))
      : tags.map((t) => (rules.audio?.pool_texts?.["rev::" + t] || [""])[0]).join("，"));
    voice.playSequence(urls.map(localizedAudio));   // 英文模式切 /audio_en/，走单通道
  }
  console.log("[summary]", summary);

  // 逐帧角度回传电脑：app/last_live_log.json
  try {
    const payload = {
      saved_at: new Date().toISOString(),
      exercise: summary.exercise,
      exercise_cn: summary.exercise_cn,
      driver: rules.exercises[summary.exercise]?.driver,
      height_cm: parseFloat($("height").value) || 175,
      fps_display: +fps.toFixed(1),
      delegate: window.__delegate || null,
      reps: summary.reps,
      frames: liveLog,
    };
    const r = await fetch("/api/log", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const j = await r.json();
    console.log("[live-log]", j);

    setHint(`已回传 ${j.frames ?? 0} 帧角度到电脑`);

  } catch (e) {
    console.warn("[live-log] 回传失败", e);
  }
}

/** 训练页画中画小图/循环视频跟随当前动作 */
function syncPip() {
  const img = $("pip-img");
  const vid = $("pip-video");
  const id = $("exercise")?.value;
  if (!img || !id) return;
  const d = rules.exercises?.[id]?.demo;
  if (!d) return;

  // 1) 先保证静音小图正确（视频未就绪/失败时的兜底）
  if (d.image && img.getAttribute("src") !== d.image) {
    img.onerror = () => { img.style.opacity = ".3"; };
    img.src = d.image;
  }

  // 2) 若该动作有静音循环视频，就播放它
  if (!vid) return;
  // 视频已统一为无音轨，直接复用主视频；_mute 变体仅作历史兼容
  const muteSrc = d.videoMute || d.video || "";
  if (!muteSrc) { vid.classList.add("hidden"); img.classList.remove("hidden"); return; }

  if (vid.dataset.src === muteSrc) return;   // 已经是这个动作的视频
  vid.dataset.src = muteSrc;
  vid.classList.add("hidden");
  img.classList.remove("hidden");

  vid.onloadeddata = () => {
    vid.classList.remove("hidden");
    img.classList.add("hidden");
    vid.play().catch(() => { vid.classList.add("hidden"); img.classList.remove("hidden"); });
  };
  vid.onerror = () => { vid.classList.add("hidden"); img.classList.remove("hidden"); };
  vid.src = muteSrc;
  vid.load();
}

/** 动作示范：优先循环视频，缺视频/加载失败自动降级为白模大图 */
let demoVideoEl = null;
let demoFromHome = false;   // 从主页卡片打开：关闭后应进入该动作的训练准备页

function openDemo(exId, opts = {}) {
  const ex = rules.exercises[exId];
  if (!ex) return;
  demoFromHome = !!opts.fromHome;
  const d = ex.demo || {};
  $("demo-title").textContent = `${exerciseName(exId, getLang(), ex.cn)} · ${t("demo.title")}`;
  $("demo-modal").dataset.exId = exId;

  const stage = $("demo-stage");
  if (demoVideoEl) { demoVideoEl.pause(); demoVideoEl = null; }
  // 先贴白模图作 poster/兜底，再尝试挂视频
  stage.innerHTML = `<div class="demo-frame">
    <img class="demo-img" src="${d.image || ""}" alt="" />
    <div class="demo-fallback hidden"></div>
    <button class="demo-play" id="demo-play" type="button" aria-label="播放/暂停" hidden>
      <svg class="dp-ic dp-pause" viewBox="0 0 24 24"><rect x="7" y="5" width="3.4" height="14" rx="1.2" fill="currentColor"/><rect x="13.6" y="5" width="3.4" height="14" rx="1.2" fill="currentColor"/></svg>
      <svg class="dp-ic dp-play" viewBox="0 0 24 24"><path d="M8.5 5.4l10 6.6-10 6.6z" fill="currentColor"/></svg>
    </button>
    <button class="demo-voice" id="demo-voice" type="button" aria-label="语音要领" hidden>
      <svg class="dv-ic dv-on" viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 010 7" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/><path d="M19 6a8.5 8.5 0 010 12" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>
      <svg class="dv-ic dv-off" viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M17 9.5l5 5M22 9.5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
    </button>
  </div>`;

  const frame = stage.querySelector(".demo-frame");
  const img = stage.querySelector(".demo-img");
  const fb = stage.querySelector(".demo-fallback");
  const playBtn = stage.querySelector("#demo-play");

  const toFallback = () => {
    if (demoVideoEl) { demoVideoEl.remove(); demoVideoEl = null; }
    frame.classList.add("is-fallback");
    img.classList.remove("hidden");
    fb.classList.add("hidden");
    if (playBtn) playBtn.hidden = true;
  };
  img.addEventListener("error", toFallback);

  const syncBtn = () => {
    if (!demoVideoEl || !playBtn) return;
    const paused = demoVideoEl.paused;
    playBtn.classList.toggle("is-paused", paused);
    playBtn.setAttribute("aria-label", paused ? t("demo.play") : t("demo.pause"));
  };

  if (d.video) {
    const v = document.createElement("video");
    v.className = "demo-video";
    v.src = d.video;
    v.autoplay = true; v.loop = true; v.playsInline = true;
    // 示范视频本身无音轨（-an）：必须 muted 才能在 Android WebView 里自动播放并无限循环，
    // 否则自动播放策略会拦下 play()，循环只跑第一遍。
    v.muted = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");
    v.poster = d.image || "";
    v.addEventListener("loadeddata", () => {
      frame.classList.add("has-video");
      img.classList.add("hidden");
      if (playBtn) playBtn.hidden = false;
      syncBtn();
    });
    v.addEventListener("error", toFallback);
    v.addEventListener("play", syncBtn);
    v.addEventListener("pause", syncBtn);
    frame.appendChild(v);
    demoVideoEl = v;

    if (playBtn) {
      playBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!demoVideoEl) return;
        if (demoVideoEl.paused) demoVideoEl.play().catch(() => {});
        else demoVideoEl.pause();
      });
    }
    // 点画面本身也能暂停/继续
    v.addEventListener("click", () => {
      if (!demoVideoEl) return;
      if (demoVideoEl.paused) demoVideoEl.play().catch(() => {});
      else demoVideoEl.pause();
    });

    const p = v.play();
    if (p && p.catch) p.catch(() => { v.muted = true; v.play().catch(() => {}); });
    // 1.2s 内没出画面就当没有视频
    setTimeout(() => { if (!frame.classList.contains("has-video")) toFallback(); }, 1200);
  }

  // 动作要领语音：进弹窗自动播一次，不随视频循环重播
  const voiceBtn = stage.querySelector("#demo-voice");
  const cueUrl = ex.cue_audio;
  const cueText = ex.cue_text || "";
  let cueOn = false;
  const setVoiceIcon = (on) => {
    cueOn = on;
    if (voiceBtn) {
      voiceBtn.classList.toggle("is-off", !on);
      voiceBtn.setAttribute("aria-label", on ? "静音要领语音" : "播放要领语音");
    }
  };
  if (voiceBtn && cueUrl) {
    voiceBtn.hidden = false;
    setVoiceIcon(false);
    voiceBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (cueOn) { guidePlaying = false; voice.stop(); setVoiceIcon(false); }
      else { playDemoCue(cueUrl); setVoiceIcon(true); }
    });
    if (cueUrl && (getLang() === "zh" || getLang() === "en") && speaking) { playDemoCue(cueUrl); setVoiceIcon(true); }
  }

  const points = [];
  const ms = exerciseMuscles(exId, getLang(), d.highlight_muscles || ex.muscles || []);
  // 英文模式显示英文要领，和播报内容一致
  const guideShown = (getLang() === "en" && enTextFor(cueUrl)) || cueText;
  if (guideShown) points.push(`${t("demo.guide")}${getLang() === "en" ? ": " : "："}${guideShown}`);
  if (ms.length) points.push(`${t("demo.muscles")}${getLang() === "en" ? ": " : "："}${ms.join(" · ")}`);
  const isEn = getLang() === "en";
  for (const r of (ex.rules || []).slice(0, 3)) {
    const nm = (isEn && r.name_en) || r.name;
    points.push(isEn ? `${nm}: ${r.op} ${r.thr}${r.unit || ""}` : `${nm}：${r.op} ${r.thr}${r.unit || ""}`);
  }
  if (ex.tempo) {
    points.push(isEn
      ? `Tempo: ${ex.tempo.target_s || "2.5-3.5"}s per rep, lowering ≥ ${ex.tempo.ecc_min_s}s`
      : `节奏：单次 ${ex.tempo.target_s || "2.5–3.5"} 秒，离心 ≥ ${ex.tempo.ecc_min_s} 秒`);
  }
  $("demo-points").innerHTML = points.map((t) => `<div class="demo-point">${t}</div>`).join("");
  $("demo-modal").classList.remove("hidden");
}

/** 示范弹窗专用：播一次要领语音（不循环、不排队） */
function playDemoCue(src) {
  if (!src) return false;
  guidePlaying = true;
  const ok = voice.play(localizedAudio(src), { volume: 1, force: true });
  // 播完自动复位标记
  const tick = setInterval(() => {
    if (!voice.busy) { guidePlaying = false; clearInterval(tick); }
  }, 400);
  setTimeout(() => clearInterval(tick), 60000);
  return ok;
}

function closeDemo(enterTrain = false) {
  if (demoVideoEl) { demoVideoEl.pause(); demoVideoEl = null; }
  // 关闭弹窗立即停止要领播报
  guidePlaying = false;
  try { voice.stop(); } catch { /* ignore */ }
  $("demo-modal").classList.add("hidden");
  // 从主页看示范后点「知道了」：直接进入该动作的训练准备页，而不是停在主页
  if (enterTrain && demoFromHome && window.__view !== "train") {
    const sel = $("exercise");
    const target = $("demo-modal").dataset.exId;
    if (sel && target && sel.value !== target) {
      sel.value = target;
      // 必须触发 change：底部动作名、画中画、引擎都靠这个事件同步
      sel.dispatchEvent(new Event("change"));
    }
    beginFree();
  }
  demoFromHome = false;
}

// ---------------------------------------------------------------- 启动
(async function boot() {
  try {
    window.__stage = "rules";
    await loadRules();
    window.__stage = "model";
  setHint(debugMode ? t("cam.hintDebug") : t("cam.hintAuth"));
  await loadModel();
  window.__stage = "ui";
  $("target").addEventListener("change", () => {
    localStorage.setItem("js_target", $("target").value);
    $("target-big").textContent = $("target").value;
    if (engine) engine.targetReps = parseInt($("target").value, 10);
  });

  $("exercise").addEventListener("change", () => {
    localStorage.setItem("js_exercise", $("exercise").value);
    engine = new Engine(rules.exercises[$("exercise").value], rules.global);
    syncPip();
    updatePlanProgress();
  });
  // ---- 设置侧滑抽屉 ----
  // 设置入口由 [data-action="open-settings"] 统一处理（主页 + 我的页共用）
  $("drawer-close").addEventListener("click", () => {
    document.activeElement?.blur?.();      // 收起输入法，避免键盘遮挡导致画面定格
    closeDrawer();
  });
  $("drawer-mask").addEventListener("click", closeDrawer);
  $("ai-cancel").addEventListener("click", closeDrawer);

  // Key 显示/隐藏
  $("key-eye").addEventListener("click", () => {
    const inp = $("ai-key");
    const show = inp.type === "password";
    inp.type = show ? "text" : "password";
    $("key-eye").textContent = show ? t("set.hide") : t("set.show");
  });

  // 手动 / 下拉切换
  $("btn-manual").addEventListener("click", () => {
    const inp = $("ai-model");
    const hidden = inp.classList.contains("hidden");
    inp.classList.toggle("hidden", !hidden);
    if (hidden) { inp.value = $("ai-model-sel").value || inp.value; inp.focus(); }
    else { setModelOptions([inp.value.trim()].filter(Boolean), inp.value.trim()); }
  });

  // 拉取模型列表：Key 失焦 / 点按钮都触发
  const fetchModels = async () => {
    const cfg = currentAiCfg();
    if (!cfg.keys.length) { $("ai-state").textContent = t("set.noKey"); return; }
    $("ai-state").textContent = t("set.fetching");
    try {
      const ids = await listModels(cfg);
      setModelOptions(ids, ids[0]);
      $("ai-state").textContent = `取到 ${ids.length} 个模型`;
    } catch (e) {
      $("ai-state").textContent = t("set.fetchFail", { msg: e.message || e });
    }
  };
  $("btn-models").addEventListener("click", fetchModels);
  $("ai-key").addEventListener("blur", () => { if (parseKeys($("ai-key").value).length) fetchModels(); });

  // 测试并保存
  // 说明：设置项均为即时保存（改动即写 localStorage），底部只需「完成」关闭抽屉，
  // 大模型配置由上面的「Test & save」真正测试并保存，避免出现两个 save 按钮。

  $("ai-test-save").addEventListener("click", async () => {
    const cfg = currentAiCfg();
    if (!cfg.keys.length && cfg.provider !== "ollama") {
      $("ai-state").textContent = t("set.noKey");
      return;
    }
    $("ai-state").textContent = t("set.testing");
    const r = await testConnection(cfg);
    if (r.ok) {
      setAiCfg(cfg);
      $("ai-state").textContent = t("set.ok");
      setStatus(t("set.connected"), "ok");
      setTimeout(closeDrawer, 900);
    } else {
      $("ai-state").textContent = t("set.fail", { msg: r.error });
    }
  });

  // 调试遥测开关（默认关闭）
  $("dbg-toggle").addEventListener("change", () => {
    const on = $("dbg-toggle").checked;
    $("telemetry").classList.toggle("hidden", !on);
    localStorage.setItem("js_debug", on ? "1" : "0");
  });
  const dbgOn = localStorage.getItem("js_debug") === "1";
  $("dbg-toggle").checked = dbgOn;
  $("telemetry").classList.toggle("hidden", !dbgOn);

  // ---- 动作库热更新 ----
  // 启动时静默检查（3 秒超时，失败无声降级）
  if (getUpdateUrl()) {
    checkUpdate({ timeoutMs: 3000 }).then((r) => {
      if (r.status === "updated") {
        console.log("[update] 新版本", r.version);
        // 规则已落 localStorage，重载一次让新规则生效
        setTimeout(() => location.reload(), 400);
      }
    }).catch(() => {});
  }

  // ---- 复盘抽屉 ----
  $("again").addEventListener("click", () => {
    if (session) advanceSession();
    else startSet();
  });
  $("switch-ex").addEventListener("click", () => {
    if (session) { finishSession(true); }
    $("coach").classList.add("hidden");
    setMode("ready");
  });
  $("rv-replay").addEventListener("click", () => {
    if (lastReviewAudio.length) voice.playSequence(lastReviewAudio.map(localizedAudio));
  });

  // ---- 主页：课程 / 打卡 / 我的 ----
  initHome({
    onStartExercise: (exId, goal) => beginExercise(exId, goal),
    onDemo: (exId) => openDemo(exId, { fromHome: true }),
  });

  // 心率 UI：注入档案与目标读取器（未连接时零打扰）
  initHrUi({
    getProfile: () => readProfile(),
    getGoal: () => (readProfile().goal || "muscle"),
  });

  // 心率过快提醒：双声提示音 + 屏幕中央醒目文字
  setHrWarnHandler(({ level, hr, pct }) => {
    const isDanger = level === "danger";
    // 优先播离线语音（V07 科技感男生）；文件缺失/被占用时退回提示音
    const clip = isDanger ? "/audio/hr_danger.mp3" : "/audio/hr_high.mp3";
    const spoke = playPath(clip, 1, true);
    if (!spoke) beepAlert(isDanger ? 3 : 2);
    showHrWarn(isDanger ? t("hr.warnDanger", { hr }) : t("hr.warnHigh", { hr }), isDanger);
  });

  // data-action 统一入口（视图层用 data-action 打钩子，方便后续换皮）
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const act = el.dataset.action;
    if (act === "open-settings") openDrawer();
    else if (act === "open-hr") openHrDrawer();
    else if (act === "back-home") backToHome();
    else if (act === "skip-rest") endRest(false);
    else if (act === "close-demo") closeDemo(true);
    else if (act === "free-train") beginFree();
    else if (act === "goto-checkin") switchTab("checkin");
    else if (act === "demo-current") openDemo($("exercise")?.value || "dumbbell_squat");
  });

  $("start").addEventListener("click", startSet);
  $("stop").addEventListener("click", () => stopSet(false));
  $("test-sound").addEventListener("click", () => {
    const url = rules.audio?.urls?.test;
    const text = rules.audio?.lines?.test || "测试声音";
    speaking = true;
    $("mute").textContent = "🔊";
    if (!url) { setHint("没有测试音频"); return; }
    const ok = playPath(url, 1, true);      // 测试按钮永远要出声，强制打断
    audioUnlocked = audioUnlocked || ok;
    $("cue").textContent = text;
    $("cue").classList.add("show");
    clearTimeout(cueTimer);
    cueTimer = setTimeout(() => $("cue").classList.remove("show"), 2000);
    if (!ok) {

      setHint("播放被拒（浏览器自动播放限制）");
    }
  });

  $("mute").addEventListener("click", () => {
    speaking = !speaking;
    $("mute").textContent = speaking ? "🔊" : "🔇";
    if (!speaking) voice.stop();
  });

  // ---- 多语言（Stitch 版式：下拉选择器） ----
  initLang();
  const langSel = $("lang-select");
  if (langSel) {
    langSel.innerHTML = "";
    for (const l of LANGS) {
      const o = document.createElement("option");
      o.value = l.id;
      o.textContent = l.label;
      if (l.id === getLang()) o.selected = true;
      langSel.appendChild(o);
    }
    langSel.addEventListener("change", () => switchLang(langSel.value));
  }
  onLangChange(() => { /* applyLang 里已处理，这里只留钩子 */ });
  applyLang();

  window.addEventListener("resize", fitCanvas);

  if (debugMode) {
    showView("train");
    // 用 samples 里抽的一帧代替摄像头，验证整条链路与帧率
    const img = new Image();
    img.src = "/test_frame.jpg";
    await new Promise((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error("test_frame.jpg 载入失败"));
      setTimeout(res, 4000);      // 兜底：某些环境 decode() 会挂住
    });
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    c.getContext("2d").drawImage(img, 0, 0);
    Object.defineProperty(video, "videoWidth", { get: () => img.width });
    Object.defineProperty(video, "videoHeight", { get: () => img.height });
    Object.defineProperty(video, "readyState", { get: () => 4 });
    drawWork = function () {
      const scale = Math.min(1, WORK_MAX_W / img.width);
      work.width = Math.round(img.width * scale);
      work.height = Math.round(img.height * scale);
      wctx.drawImage(img, 0, 0, work.width, work.height);
    };
    video.classList.add("live");
    $("cam-shade")?.classList.add("gone");
    engine = new Engine(rules.exercises[$("exercise").value], rules.global);
    running = true;
    fitCanvas();
    loop();
    window.__debug = {
      get fps() { return fps; },
      get engine() { return engine; },
      // 手动驱动一帧（后台标签页 rAF 会被节流）
      tick() { loop(); },
      // 纯检测耗时基准：n 次双视角推理
      async bench(n = 10, dual = true) {
        const t0 = performance.now();
        for (let i = 0; i < n; i++) { drawWork(); detectRegions(dual); }
        const ms = (performance.now() - t0) / n;
        return { ms_per_frame: +ms.toFixed(1), fps: +(1000 / ms).toFixed(1) };
      },
      get lastPoses() { return lastPoses.map((p) => ({ cx: +p.cx.toFixed(3) })); },
    };
  } else {
    // 冷启动只进主页，绝不调用 getUserMedia / 不开常亮
    showView("home");
    setMode("ready");
  }
  if (debugMode) showView("train");
  setKeepAwake(false);
  window.__stage = "done";
  window.__ready = true;
  } catch (e) {
    window.__bootError = String(e && (e.stack || e.message || e));
    console.error("[boot]", e);
  }
})();

// ---------------------------------------------------------------- 心率提醒
/** 无语音包也能出声：Web Audio 合成短提示音 */
let alertCtx = null;
function beepAlert(times = 2) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!alertCtx) alertCtx = new AC();
    if (alertCtx.state === "suspended") alertCtx.resume();
    const now = alertCtx.currentTime;
    for (let i = 0; i < times; i++) {
      const t0 = now + i * 0.26;
      const osc = alertCtx.createOscillator();
      const gain = alertCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, t0);
      osc.frequency.setValueAtTime(660, t0 + 0.09);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.28, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.19);
      osc.connect(gain).connect(alertCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.2);
    }
  } catch {}
}

let hrWarnTimer = null;
/** 相机画面中央的醒目心率警告 */
function showHrWarn(text, danger) {
  const el = $("hr-warn");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("danger", !!danger);
  el.classList.add("show");
  clearTimeout(hrWarnTimer);
  hrWarnTimer = setTimeout(() => el.classList.remove("show"), 4200);
}

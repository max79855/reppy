// 端侧教练引擎：计数状态机 + 红线判定（3 帧确认 / 3 秒冷却 / 优先级）+ 整组统计
// 与后端 vision/extract.py + coach_test.py 同一套规则语义

export class Engine {
  constructor(exercise, globalCfg) {
    this.ex = exercise;
    this.cfg = Object.assign({
      persist_frames: 3,
      window: 4,          // 滑动窗口帧数
      window_hits: 2,     // 窗口内命中几帧即触发
      cooldown_s: 15.0,
      re_cooldown_s: 6.0,
      silent_top_ratio: 0.25,
      torso_lean_valid_max: 110,
    }, globalCfg || {});
    // 幅度门槛：小于「该动作实测幅度的一半」的波动不当作动作（挥手/抖腿之类）
    const baseAmp = exercise.baseline?.amplitude?.median ?? 0;
    this.minSpan = Math.max(25, baseAmp * 0.45);
    this.minRepDur = 0.8;                    // 一次动作至少 0.8 秒
    this.phases = exercise.phases || [];      // 组合动作：所有相位都出现才算一次
    // 全动作通用：一次完整动作的「下放/回落」耗时 < 0.8s 视为离心失控
    this.tempo = exercise.tempo || { ecc_min_s: 1.5, rep_min_s: 2.0, tier: "basic" };
    this.eccThr = this.tempo.ecc_min_s;      // 离心下限（秒），来自 rules.json
    this.repMinS = this.tempo.rep_min_s;     // 单次完整动作下限
    // 目标次数与三段式报数（默认取 rules.json global.target_reps，界面可覆写）
    this.targetReps = (globalCfg && globalCfg.target_reps) || 15;
    this.nodeText = {
      node_mid: "过半了，呼吸稳住，下放别抢",
      node3: "还有三个，节奏别乱，控制住",
      node2: "倒数第二个，把幅度做满",
      node_done: "目标次数到位，稳住收杆",
    };
    // 站姿基线（开局站直时采样，用于把前倾/内扣/歪斜改成相对量，抵消 2D 透视误差）
    this.base = { torso: [], shoulderLine: [], valgus: [], torsoPx: [], neck: [] };
    this.baseReady = false;
    this.tempoKeys = ["tempo1", "tempo2", "tempo3"];
    // —— 起势校验（UI 开始时 setupEnabled=true 才生效，避免影响离线回放）——
    this.setupEnabled = false;
    this.setupDone = false;
    this.setupChecks = exercise.setup_checks || [];
    this.setupPassStreak = 0;
    this.setupFixT = -99;
    this.setupStartT = null;
    this.setupTimeoutS = 25;      // 兜底：25s 还没通过就放行（宁可少拦，不能把人卡死）
    // —— 全动作防借力 ——
    const ac = (globalCfg && globalCfg.anti_cheat) || {};
    this.ac = Object.assign({
      bounce_pause_s: 0.15, swing_deg: 8, shrug_cm: 3, halflift_ratio: 0.75,
      asym_cm: 4, confirm_after_clean: 2, confirm_cooldown_s: 30,
    }, ac);
    this.bottomEnterT = null;
    this.cleanReps = 0;
    this.lastConfirmT = -99;
    this.cueCounts = {};          // 每条红线本组触发次数（用于加重版语气）
    this.escMap = exercise.escalate || {};   // 规则 → 加重版语料 key
    this.tempoText = {
      tempo1: "不赶时间，下放再慢一点",
      tempo2: "控制住离心节奏，别靠惯性",
      tempo3: "慢一点，感受目标肌肉发力",
    };
    this.priority = [...(exercise.priority || []), "RE"];   // RE 排最后：低于所有安全红线
    // —— 物理拦截（Step 2）——
    this.settle = exercise.settle || "return";   // "stand" = 必须站直才结算（深蹲/弓步类）
    // 深度门槛：必须下到「本人实测谷值」附近才算一次。
    // 只用幅度门槛时，175→121 的浅下蹲（走路/坐下/整理）也会被算成一次（实测多算 3 次）。
    const bTrough = exercise.baseline?.trough;
    this.troughRef = Number.isFinite(bTrough) ? bTrough : null;
    this.troughTol = 12;
    this.torsoBase = null;                       // 躯干像素基准
    // 走近镜头判定：不能用「开局固定基准 +25%」。实测深蹲时躯干像素本身就在 118~163
    // 之间摆动（站直时躯干在画面里更长），固定基准会把每一次站起都判成「走近」。
    // 改成对最近 4 秒取 90 分位当参考，超过参考 35% 且持续 10 帧才算真的走近。
    this.torsoTol = 1.35;
    this.approachFrames = 10;
    // 出画判定：mediapipe 对画面外的点会给 y>1 的外推值，脚被切出画面在竖屏拍摄里是常态，
    // 所以只在「膝和踝都远在画面外」时才暂停（实测 0.96 会把 76% 的正常帧全判成出画）
    this.edgeY = 1.15;
    this.edgeFrames = 8;          // 且要连续 8 帧成立
    this.legSyncDeg = 90;         // 左右膝角度差上限（过滤单腿交替）
    this.relockFrames = 25;       // 走近暂停后，若新距离稳定这么久就重建基准
    this.pausedReason = null;
    this.reset();
  }

  reset() {
    this.frames = 0;
    this.hits = {};              // ruleId -> {streak, lastSpeakT}
    this.repCount = 0;
    this.state = "IDLE";         // IDLE / BOTTOM / ASCENDING / TOP / DESCENDING
    this.repPeak = -Infinity;
    this.repTrough = Infinity;
    this.repStartT = null;
    this.driverHist = [];        // 滚动窗口，用于自适应阈值
    this.repAccum = [];          // 当前 rep 内各指标的样本
    this.repsStats = [];         // 每次 rep 的统计
    this.lastDriver = NaN;
    this.badFrames = 0;
    this.totalFrames = 0;
    this.lastCue = null;
    this.lastCueT = -99;
    this.runMax = -Infinity;
    this.runMin = Infinity;
    this.runMaxT = null;
    this.runMinT = null;
    this.lastTopT = null;
    this.phaseSeen = new Array(this.phases.length).fill(false);
    this.rejected = 0;
    // —— Step 2 物理拦截状态 ——
    this.torsoBase = null;
    this.downArmed = false;
    this.armPeak = null;
    this.armTrough = null;
    this.armPeakT = null;
    this.pausedReason = null;
    this.pausedFrames = 0;
    this.edgeCount = 0;
    this.lowStreak = 0;
    this.pendingCue = null;
    this.lastEcc = null;
    this.dirSign = 0;
    this.prevDriver = NaN;
    this.currentRepCues = [];
    this.curTorsoMax = 0;
    this.curValgusMax = 0;
    this.lastArmInfo = null;
    this.spikes = 0;
    this.recentD = [];
    this.approachCount = 0;
    this.torsoAnchor = null;
  }

  driverValue(m) {
    const v = m[this.ex.driver];
    return Number.isFinite(v) ? v : NaN;
  }

  /** 每帧调用；返回 {cue, repCount, state, note} */
  step(m, t) {
    this.totalFrames++;
    if (!m) return { cue: null, repCount: this.repCount, state: this.state, note: "no-pose" };

    // 坏帧过滤：只看「关键点可见度」，不再因为角度夸张丢帧。
    // 原来用 torso_lean > 110° 判「2D 翻转」，结果严重前倾/严重内扣这种真正该报错的大动作
    // 被当成乱码丢掉，红线永远不触发。现在只在四肢完全不可见时才判无效帧。
    const noArms = m.arms_usable === 0;
    const noLegs = m.legs_usable === 0;
    if (noArms && noLegs) {
      this.badFrames++;
      return { cue: null, repCount: this.repCount, state: this.state, note: "bad-frame" };
    }

    this.sampleBaseline(m);

    // 起势校验：全部达标前锁死计数，只播纠偏
    if (this.setupEnabled && !this.setupDone) {
      const sc = this.checkSetup(m, t);
      return { cue: sc, repCount: this.repCount, state: "SETUP", note: "setup", setupDone: false };
    }

    const cue = this.evalRules(m, t) || this.antiCheat(m, t);
    this.updateCount(m, t);
    const repCue = this.pendingCue;
    this.pendingCue = null;
    return { cue: cue || repCue, repCount: this.repCount, state: this.state, note: null };
  }

  // ---------------- 计数 ----------------
  // 约定 driver 值越大越靠近「动作顶点」（膝伸直 / 肘伸展 / 手臂举高）。
  //
  // 结算规则（防误计）：
  //   1. 幅度：本轮摆动 ≥ 该动作实测幅度的一半（挥手/呼吸抖动不算）
  //   2. 回落 85% 才算动作做完；组合动作还要两个相位都出现
  //   3. 物理拦截 A：躯干像素比开局基准大 >25%，或膝/踝接近画面底边 → 暂停计数（走近/出画）
  //   4. 物理拦截 B：左右膝角度差 >25° → 判为单腿交替（走路），不计数
  //   5. 结算时机：settle="stand" 的动作（深蹲/弓步）必须「重新站直」才 +1，坐下不起不计数
  updateCount(m, t) {
    let d = this.driverValue(m);
    if (!Number.isFinite(d)) { this.recentD = []; return; }   // 数据中断就清空，避免拿旧值当参照

    if (Number.isFinite(this.prevDriver) && Math.abs(d - this.prevDriver) > 0.8) {
      this.dirSign = Math.sign(d - this.prevDriver);
    }
    this.prevDriver = d;
    this.lastDriver = d;

    // 本 rep 累计的最大前倾 / 内扣，用于逐次明细
    // 逐次明细里也只统计合理范围内的峰值（否则 2D 误检会写出 844cm 这种数字）
    if (Number.isFinite(m.torso_lean) && m.torso_lean <= 160) {
      this.curTorsoMax = Math.max(this.curTorsoMax, m.torso_lean);
    }
    if (Number.isFinite(m.valgus_max) && m.valgus_max <= 60) {
      this.curValgusMax = Math.max(this.curValgusMax, m.valgus_max);
    }

    // ---- 物理拦截 A：走近镜头 / 出画 ----
    const torso = m.torso_px;
    // 距离基准在「第一次动作到位」时锁定：那才是他的训练站位，
    // 用开局第一帧容易被「还没走过来」的远景或中途停留钉死。
    if (Number.isFinite(torso)) this.torsoMax = Math.max(this.torsoMax || 0, torso);
    // 基准取「站直时的尺度」（到第一次动作到位为止见过的最长躯干），
    // 不能用动作底部那一帧 —— 深蹲底部躯干在画面里更短，会把站直误判成走近。
    if (this.torsoAnchor == null && this.armPeak != null && this.torsoMax) {
      this.torsoAnchor = this.torsoMax;
    }
    if (Number.isFinite(torso) && this.torsoAnchor != null) {
      if (torso > this.torsoAnchor * this.torsoTol) {
        this.approachCount++;
        if (this.approachCount >= this.approachFrames) return this.pause("approach");
      } else {
        this.approachCount = 0;
      }
    }

    // 出画：膝和踝都在画面外才判，且要连续若干帧
    const ky = Number.isFinite(m.knee_y) ? m.knee_y : null;
    const ay = Number.isFinite(m.ankle_y) ? m.ankle_y : null;
    const out = (ky != null && ky > this.edgeY) && (ay != null && ay > this.edgeY);
    this.edgeCount = out ? this.edgeCount + 1 : 0;
    if (this.edgeCount >= this.edgeFrames) return this.pause("edge");
    this.pausedReason = null;

    this.driverHist.push(d);
    if (this.driverHist.length > 90) this.driverHist.shift();

    // ---- 物理拦截 B：双腿必须同步 ----
    const kl = m.knee_L, kr = m.knee_R;
    const legSync = (Number.isFinite(kl) && Number.isFinite(kr))
      ? Math.abs(kl - kr) <= this.legSyncDeg : null;   // 看不到双腿时不强行拦截

    // 组合动作相位
    this.phases.forEach((p, i) => {
      const v = m[p.metric];
      if (Number.isFinite(v) && (p.op === ">" ? v > p.thr : v < p.thr)) this.phaseSeen[i] = true;
    });

    // 窗口过期：久没有有效数据就重开一轮，避免用一个 4 分钟前的低值当成本次谷底
    if (this.runMaxT != null && t - this.runMaxT > 6) this.resetRepWindow();
    // 已 armed 但迟迟没站直（数据中断/人走开）→ 丢弃，别在两分钟后补记一次
    if (this.downArmed && this.armInfo && t - this.armInfo.t > 8) {
      this.downArmed = false;
      this.armPeak = this.armTrough = this.armPeakT = null;
      this.rejected++;
    }

    // 本轮极值
    if (!Number.isFinite(this.runMax) || d > this.runMax) { this.runMax = d; this.runMaxT = t; }
    if (!Number.isFinite(this.runMin) || d < this.runMin) { this.runMin = d; this.runMinT = t; }

    const swing = this.runMax - this.runMin;
    const retrace = this.runMax - d;
    // 「最后一次处于顶点」的时刻：离心时长要从这里算起，
    // 不能用 runMaxT —— 人可能在顶上站了好几秒才开始下放。
    if (retrace <= 3) this.lastTopT = t;
    this.state = retrace <= swing * 0.15 ? "TOP"
      : (retrace >= swing * 0.85 ? "BOTTOM" : "DESCENDING");

    // ---- 结算 ----
    // 注意：只用「回落 ≥85%」会在刚开始下探时就成立（此时 swing 还很小）。
    // 所以要求整段摆幅至少是门槛的 1.5 倍，才认为动作真正做到了位。
    const ampOK = swing >= this.minSpan * 1.5 && retrace >= this.minSpan && retrace / swing >= 0.85;
    // 深度门槛：本次已经下到「实测谷值 +12°」以内，否则判为浅蹲/半程，不计数
    // 深度要「站住」至少 2 帧：实测单帧误检（hip 24° 这种不可能的读数）会伪造一次谷底
    const depthHit = this.troughRef == null || d <= this.troughRef + this.troughTol;
    this.lowStreak = depthHit ? this.lowStreak + 1 : 0;
    const depthOK = this.troughRef == null || this.lowStreak >= 2;
    const durOK = this.runMaxT != null && (t - this.runMaxT) >= this.minRepDur;
    const phaseOK = !this.phases.length || this.phaseSeen.every(Boolean);

    // ---- 节奏提醒（慢节奏增肌）：下放太赶 or 整次太快 → 随机一句耐心私教话术 ----
    // 阈值来自 rules.json 的 tempo：基础动作 ecc≥1.5s/整次≥2.0s，复合动作 ecc≥2.0s/整次≥3.0s
    if (!this.downArmed) {
      // 注意：不在这里要求 durOK。下放 0.5s 的「快放」正是要提醒的对象，
      // 若因时长不够就不 arming，节奏提醒永远不会触发；短动作由 finishRep 负责拒计。
      if (ampOK && depthOK && phaseOK && legSync !== false) {
        this.armPeak = this.runMax;
        this.armTrough = this.runMin;
        this.armPeakT = this.runMaxT;
        this.armInfo = { t, d, runMax: this.runMax, runMin: this.runMin, swing, lowStreak: this.lowStreak };
        this.downArmed = true;
        if (this.settle !== "stand") this.settleRep(t);      // 立即结算类动作
      } else if (phaseOK && legSync !== false
        && retrace <= 3 && swing >= this.minSpan * 0.6 && swing < this.minSpan * 1.5) {
        // 注意：必须「已经回到顶点」才判 —— 下探过程中 swing 还在长，
        // 用比例判会误命中并清空本轮窗口，直接把正常计数搞坏。
        // 幅度介于「半程」和「完整」之间、且已经折返 → 半程偷懒
        const st = this.hits.AC_halflift || (this.hits.AC_halflift = { win: [], lastSpeakT: -99, count: 0 });
        if (t - st.lastSpeakT >= 8) {
          st.lastSpeakT = t; st.count++;
          this.cueCounts.AC_halflift = (this.cueCounts.AC_halflift || 0) + 1;
          this.currentRepCues.push("AC_halflift");
          this.pendingCue = {
            ruleId: "AC_halflift", pool: "gen::halflift", name: "幅度不足",
            value: +((swing / (this.minSpan * 2)) * 100).toFixed(0), t,
          };
        }
      }
      return;
    }

    // 已进入结算等待：持续跟踪这次动作真实的峰与谷（否则幅度会被「刚下探那一刻」低估）
    this.armPeak = Math.max(this.armPeak ?? d, d);
    this.armTrough = Math.min(this.armTrough ?? d, d);

    // settle="stand"：必须回到接近最初的顶点（重新站直）才 +1
    if (this.settle === "stand") {
      const backUp = d >= this.armTrough + (this.armPeak - this.armTrough) * 0.85;
      if (backUp && legSync !== false) this.settleRep(t);
    }
  }

  // 结算并重置本轮
  settleRep(t) {
    if (this.armInfo) this.lastArmInfo = { ...this.armInfo, peakT: this.armPeakT };
    this.repPeak = Math.max(this.armPeak ?? this.runMax, this.lastDriver ?? -Infinity);
    this.repTrough = Math.min(this.armTrough ?? this.runMin, this.lastDriver ?? Infinity);
    this.repStartT = this.armPeakT != null ? this.armPeakT : this.runMaxT;
    // 节奏判定：用「峰值 → 真实谷底」的时长当离心时长，用「峰值 → 结算」当整次时长。
    // 注意不能在下降到 85% 时就判断 —— 那时 runMin 还在往下走，必然算出"刚到底"，全是误报。
    const descStart = this.lastTopT != null ? this.lastTopT : this.armPeakT;
    const eccS = (descStart != null && this.runMinT != null && this.runMinT > descStart)
      ? this.runMinT - descStart : null;
    const totalS = this.armPeakT != null ? t - this.armPeakT : null;
    this.lastEcc = eccS;
    const st = this.hits.RE || (this.hits.RE = { win: [], lastSpeakT: -99, count: 0 });
    const cd = this.cfg.re_cooldown_s ?? 6;
    const tooFastEcc = eccS != null && eccS > 0 && eccS < this.eccThr;
    const tooFastTotal = totalS != null && totalS < this.repMinS;
    this._tooFast = tooFastEcc || tooFastTotal;   // 整次都快 → 先说节奏，不说弹震
    if ((tooFastEcc || tooFastTotal) && t - st.lastSpeakT >= cd) {
      st.lastSpeakT = t;
      st.count++;
      const key = this.tempoKeys[Math.floor(Math.random() * this.tempoKeys.length)];
      this.pendingCue = {
        ruleId: "RE", audioKey: key, name: "节奏偏快",
        text: this.tempoText[key], value: tooFastEcc ? eccS : totalS, t,
      };
      this.currentRepCues.push("RE");
    }

    // 底部弹震借力：谷底（距最低点 10% 幅度以内）停留时间过短 = 在借弹力
    {
      const ampRef = (this.ex.baseline && this.ex.baseline.amplitude && this.ex.baseline.amplitude.median) || 0;
      const key = this.ex.driver;
      const trough = this.repTrough;
      const dt = this.repAccum.length > 1
        ? (t - (this.repStartT ?? t)) / Math.max(1, this.repAccum.length - 1) : 0.1;
      const near = this.repAccum.filter((x) => {
        const v = Number.isFinite(x[key]) ? x[key] : NaN;
        return Number.isFinite(v) && Number.isFinite(trough) && v <= trough + Math.max(3, ampRef * 0.10);
      }).length;
      const dwell = near * dt;
      if (!this._tooFast && ampRef > 0 && near >= 1 && dwell < this.ac.bounce_pause_s) {
        const stb = this.hits.AC_bounce || (this.hits.AC_bounce = { win: [], lastSpeakT: -99, count: 0 });
        if (t - stb.lastSpeakT >= 8) {
          stb.lastSpeakT = t; stb.count++;
          this.cueCounts.AC_bounce = (this.cueCounts.AC_bounce || 0) + 1;
          this.currentRepCues.push("AC_bounce");
          this.pendingCue = {              // 代偿优先于节奏提醒（安全 > 节奏）
            ruleId: "AC_bounce", pool: "gen::bounce", name: "底部弹震",
            value: +dwell.toFixed(2), t,
          };
        }
      }
    }

    // 半程偷懒：本次幅度明显小于本动作基线幅度
    const ampNow = (Number.isFinite(this.repPeak) && Number.isFinite(this.repTrough))
      ? this.repPeak - this.repTrough : null;
    const ampBase = this.cfg.amplitude ?? this.ex.baseline_amplitude
      ?? (this.ex.baseline && this.ex.baseline.amplitude && this.ex.baseline.amplitude.median) ?? null;
    if (ampNow != null && ampBase && ampBase > 0 && ampNow < ampBase * this.ac.halflift_ratio) {
      const st2 = this.hits.AC_halflift || (this.hits.AC_halflift = { win: [], lastSpeakT: -99, count: 0 });
      if (t - st2.lastSpeakT >= 8) {
        st2.lastSpeakT = t; st2.count++;
        this.cueCounts.AC_halflift = (this.cueCounts.AC_halflift || 0) + 1;
        this.currentRepCues.push("AC_halflift");
        this.pendingCue = {
          ruleId: "AC_halflift", pool: "gen::halflift", name: "幅度不足",
          value: +(ampNow / ampBase * 100).toFixed(0), t,
        };
      }
    }

    this.downArmed = false;
    this.armPeak = this.armTrough = this.armPeakT = null;
    this.finishRep(t);
  }

  pause(reason) {
    this.pausedFrames++;
    if (this.pausedReason !== reason) {
      this.pausedReason = reason;
      this.state = "PAUSED";
      this.resetRepWindow();
      this.downArmed = false;
      this.armPeak = this.armTrough = this.armPeakT = null;
    }
    return undefined;
  }

  resetRepWindow() {
    this.runMax = -Infinity;
    this.runMin = Infinity;
    this.runMaxT = null;
  }

  finishRep(t) {
    const dur = this.repStartT != null ? t - this.repStartT : 0;
    const phaseOK = this.phases.length === 0 || this.phaseSeen.every(Boolean);
    const durOK = dur >= this.minRepDur;
    if (!phaseOK || !durOK) {
      // 不完整的一次：不计数，但要把累计清零，避免污染下一次
      this.rejected++;
      this.repAccum = [];
      this.repPeak = -Infinity;
      this.repTrough = Infinity;
      this.repStartT = null;
      this.phaseSeen = new Array(this.phases.length).fill(false);
      this.currentRepCues = [];
      this.curTorsoMax = 0;
      this.curValgusMax = 0;
      this.resetRepWindow();
      return;
    }
    this.phaseSeen = new Array(this.phases.length).fill(false);
    this.resetRepWindow();
    this.repCount++;
    const acc = this.repAccum;
    const pick = (k) => acc.map((x) => x[k]).filter(Number.isFinite);
    const pct = (arr, p) => {
      if (!arr.length) return null;
      const a = arr.slice().sort((x, y) => x - y);
      return a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * p)))];
    };
    const tl = pick("torso_lean").filter((v) => v <= this.cfg.torso_lean_valid_max);
    const arm = this.lastArmInfo || null;
    const eccS = arm && arm.peakT != null ? +(arm.t - arm.peakT).toFixed(2) : null;
    const totalS = this.repStartT != null ? +(t - this.repStartT).toFixed(2) : null;
    const rep = {
      index: this.repCount,
      t: +t.toFixed(2),
      peak: +this.repPeak.toFixed(1),
      trough: +this.repTrough.toFixed(1),
      amplitude: +(this.repPeak - this.repTrough).toFixed(1),
      half_cycle_s: this.repStartT != null ? +(t - this.repStartT).toFixed(2) : null,
      total_s: totalS,
      ecc_s: eccS,                                  // 下放耗时
      depth: +this.repTrough.toFixed(1),            // 最深角度
      torso_max: +this.curTorsoMax.toFixed(1),      // 本次最大躯干前倾
      valgus_peak: +this.curValgusMax.toFixed(1),   // 本次膝内扣峰值
      cues: [...new Set(this.currentRepCues)],      // 本次触发过的提醒
      torso_lean_delta: tl.length >= 3 ? +(pct(tl, 0.8) - pct(tl, 0.2)).toFixed(1) : null,
      metrics: {
        elbow_mean: pct(pick("elbow_mean"), 0.5),
        arm_elev_mean: pct(pick("arm_elev_mean"), 0.5),
        knee_mean: pct(pick("knee_mean"), 0.5),
        hip_angle: pct(pick("hip_angle"), 0.5),
        torso_lean: pct(tl, 0.5),
        neck_back: pct(pick("neck_back"), 0.5),
        valgus_max: pct(pick("valgus_max"), 0.9),
        wrist_above_shoulder: pct(pick("wrist_above_shoulder"), 0.9),
        wrist_above_elbow: pct(pick("wrist_above_elbow"), 0.9),
        shoulder_tilt: pct(pick("shoulder_tilt"), 0.9),
        shoulder_line: pct(pick("shoulder_line"), 0.9),
        hip_line: pct(pick("hip_line"), 0.9),
      },
    };
    this.repsStats.push(rep);

    // 连续 N 次标准完成 → 给一句低频确认（优先级最低，绝不叠音）
    if (this.currentRepCues.length === 0 && !this.pendingCue) {
      this.cleanReps++;
      const need = this.ac.confirm_after_clean || 2;
      if (this.cleanReps >= need && t - this.lastConfirmT >= (this.ac.confirm_cooldown_s || 30)) {
        this.cleanReps = 0;
        this.lastConfirmT = t;
        this.pendingCue = { ruleId: "confirm", pool: "confirm", name: "确认", value: null, t };
      }
    } else {
      this.cleanReps = 0;
    }

    this.announceNode(rep.index, t);        // 节点报数（安全/节奏已占用则跳过）
    this.repAccum = [];
    this.currentRepCues = [];
    this.curTorsoMax = 0;
    this.curValgusMax = 0;
    this.repPeak = -Infinity;
    this.repTrough = Infinity;
  }

  /** 规则取值的合理性区间：超出=测量垃圾（不是动作夸张），只跳过这条规则的判定 */
  plausible(metric, v) {
    if (!Number.isFinite(v)) return false;
    // 相对前倾超过 90° 说明原始 torso_lean 已经进入 2D 翻转区（>110°），是坏值不是动作
    if (metric === "torso_lean_rel") return v >= -180 && v <= 90;
    if (metric === "tilt_rel") return v >= 0 && v <= 90;
    if (metric.startsWith("valgus")) return v >= 0 && v <= 60;      // 超过 60cm 的内扣是误检
    if (metric === "torso_lean") return v >= 0 && v <= 160;         // 160° 以上是 2D 翻转
    if (metric === "neck_back") return v >= 20 && v <= 185;
    if (metric.startsWith("wrist_above") || metric === "shoulder_tilt") return Math.abs(v) <= 250;
    if (metric.includes("angle") || metric.startsWith("elbow") || metric.startsWith("knee")
      || metric.startsWith("arm_elev") || metric.endsWith("_line")) return v >= -5 && v <= 185;
    return true;
  }

  // ---------------- 红线 ----------------
  evalRules(m, t) {
    this.repAccum.push(m);
    if (this.repAccum.length > 400) this.repAccum.shift();

    const fired = [];
    for (const rule of this.ex.rules) {
      // 阶段限定：如深蹲 R3 只在「起身」（driver 上升）阶段判定
      if (rule.phase === "ascent" && this.dirSign <= 0) { continue; }
      if (rule.phase === "descent" && this.dirSign >= 0) { continue; }
      const v = this.metricFor(rule.metric, m);
      const st = this.hits[rule.id] ||
        (this.hits[rule.id] = { win: [], lastSpeakT: -99, count: 0 });
      const hit = this.plausible(rule.metric, v) && (rule.op === ">" ? v > rule.thr : v < rule.thr);
      // 手机端只有十几帧，要求「连续 3 帧」会被单帧抖动清零 → 改成滑动窗口：
      // 最近 4 帧里有 2 帧超标就触发（cfg.window / cfg.window_hits）
      st.win.push(hit ? 1 : 0);
      if (st.win.length > this.cfg.window) st.win.shift();
      st.streak = st.win.reduce((a, b) => a + b, 0);
      if (hit) st.hitValue = v;                       // 记下真正超标那一帧的值
      if (st.streak >= this.cfg.window_hits) {
        fired.push({ rule, value: Number.isFinite(st.hitValue) ? st.hitValue : v, id: rule.id });
      }
      st.value = Number.isFinite(v) ? v : null;
    }
    if (!fired.length) return null;

    // 优先级：同一帧只取最高
    const order = this.priority;
    fired.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const top = fired[0];
    const st = this.hits[top.id];
    if (t - st.lastSpeakT < this.cfg.cooldown_s) return null;
    st.lastSpeakT = t;
    st.count++;

    const cue = this.ex.cues[top.id];
    // 同一条红线本组第 2 次触发 → 换「加重版」语气
    const escKey = this.escMap ? this.escMap[top.id] : null;
    const cnt = (this.cueCounts[top.id] = (this.cueCounts[top.id] || 0) + 1);
    const escalate = cnt >= 2 && !!escKey;
    this.lastCue = {
      ruleId: top.id,
      name: top.rule.name,
      text: cue ? cue.text : "",
      value: top.value,
      t,
      escalate,
      pool: escalate ? "esc::" + escKey : undefined,
    };
    this.currentRepCues.push(top.id);
    return this.lastCue;
  }

  /** rep 级指标（当前 rep 内的派生量） */
  /** 采集站姿基线（开局站直时），之后所有"相对"指标都以它为 0 点 */
  sampleBaseline(m) {
    if (this.baseReady || this.repCount > 0) return;
    const push = (arr, v, cap = 20) => {
      if (!Number.isFinite(v)) return;
      arr.push(v);
      if (arr.length > cap) arr.shift();
    };
    push(this.base.torso, m.torso_lean);
    push(this.base.shoulderLine, m.shoulder_line);
    push(this.base.valgus, m.valgus_max);
    push(this.base.torsoPx, m.torso_px);
    push(this.base.neck, m.neck_len_cm);
    if (this.base.torso.length >= 12) {
      const med = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
      this.base.torso = med(this.base.torso);
      this.base.shoulderLine = med(this.base.shoulderLine);
      this.base.valgus = med(this.base.valgus);
      this.base.torsoPx = med(this.base.torsoPx.filter((v) => Number.isFinite(v)));
      const necks = this.base.neck.filter((v) => Number.isFinite(v));
      this.baseNeck = necks.length ? med(necks) : null;
      this.baseReady = true;
    }
  }

  metricFor(name, m) {
    if (name === "torso_lean_rel") {
      if (!this.baseReady || !Number.isFinite(m.torso_lean)) return NaN;
      return m.torso_lean - this.base.torso;
    }
    if (name === "tilt_rel") {
      if (!this.baseReady || !Number.isFinite(m.shoulder_line)) return NaN;
      return Math.abs(m.shoulder_line - this.base.shoulderLine);
    }
    if (name === "valgus_rel") {
      if (!this.baseReady || !Number.isFinite(m.valgus_max)) return NaN;
      // 透视归一化：蹲到底时躯干在画面里变短（实测 -18%），cm 类指标会被放大 ~22%。
      // 用「站姿躯干像素 / 当前躯干像素」把读数折算回站姿尺度，再减掉站姿基线。
      const scale = (Number.isFinite(this.base.torsoPx) && Number.isFinite(m.torso_px)
        && m.torso_px > 0) ? this.base.torsoPx / m.torso_px : 1;
      return Math.max(0, m.valgus_max * scale - this.base.valgus);
    }
    if (name === "torso_lean_delta") {
      const tl = this.repAccum.map((x) => x.torso_lean)
        .filter((v) => Number.isFinite(v) && v <= this.cfg.torso_lean_valid_max);
      if (tl.length < 5) return NaN;
      const sorted = tl.slice().sort((a, b) => a - b);
      const p = (q) => sorted[Math.round((sorted.length - 1) * q)];
      return p(0.8) - p(0.2);
    }
    if (name === "ecc_s") {
      // 离心时长 ≈ 本 rep 已用时间（TOP→DESCENDING 段），未完成则用当前段时长
      return this.state === "DESCENDING" && this.repStartT != null
        ? Infinity : NaN;   // 由 finishRep 的 half_cycle 在组末统计，不逐帧播报
    }
    return m[name];
  }

  /** 起势校验：返回纠偏 cue 或 setup_ok */
  checkSetup(m, t) {
    if (this.setupStartT == null) this.setupStartT = t;
    if (t - this.setupStartT > this.setupTimeoutS) {
      this.setupDone = true;
      return { ruleId: "setup_ok", pool: "setup_ok", name: "起势到位（超时放行）", value: null, t };
    }
    let bad = null;
    for (const c of this.setupChecks) {
      const v = m[c.metric];
      if (!Number.isFinite(v)) { bad = c.fix; break; }
      let ok;
      if (c.op === "in") ok = v >= c.thr[0] && v <= c.thr[1];
      else if (c.op === ">") ok = v > c.thr;
      else ok = v < c.thr;
      if (!ok) { bad = c.fix; break; }
    }
    if (bad) {
      this.setupPassStreak = 0;
      if (t - this.setupFixT >= 4) {
        this.setupFixT = t;
        return { ruleId: "setup_fix", pool: "setup_fix::" + bad, name: "起势未到位", value: null, t };
      }
      return null;
    }
    this.setupPassStreak++;
    if (this.setupPassStreak >= 6) {
      this.setupDone = true;
      this.torsoBase = m.torso_px;      // 起势即锁定站姿基准
      return { ruleId: "setup_ok", pool: "setup_ok", name: "起势到位", value: null, t };
    }
    return null;
  }

  /** 全动作防借力与代偿：每帧调用，返回 cue 或 null */
  antiCheat(m, t) {
    const out = [];
    // 2) 甩腰借力：躯干角度在 0.4s 内突变
    if (Number.isFinite(m.torso_lean)) {
      if (this.prevTorso != null && this.torsoT != null) {
        const dt = t - this.torsoT;
        if (dt > 0 && dt <= 0.45) {
          const rate = Math.abs(m.torso_lean - this.prevTorso) / dt;
          if (rate > this.ac.swing_deg / 0.45 && this.downArmed) {
            out.push({ key: "swing", pool: "gen::swing", value: +rate.toFixed(1) });
          }
        }
      }
      this.prevTorso = m.torso_lean;   // 无论是否通过判定都要更新，否则永远不进入比较
      this.torsoT = t;
    }
    // 3) 耸肩代偿：肩-耳距离比站姿短
    if (this.baseReady && Number.isFinite(m.neck_len_cm) && Number.isFinite(this.baseNeck)) {
      if (this.baseNeck - m.neck_len_cm > this.ac.shrug_cm) {
        out.push({ key: "shrug", pool: "gen::shrug", value: +(this.baseNeck - m.neck_len_cm).toFixed(1) });
      }
    }
    // 4) 左右不同步
    if (Number.isFinite(m.wrist_dy) && m.wrist_dy > this.ac.asym_cm && this.downArmed) {
      out.push({ key: "asym", pool: "gen::asym", value: +m.wrist_dy.toFixed(1) });
    }
    if (!out.length) return null;

    // 同一帧多个代偿只取第一个；冷却 8 秒（低于安全红线的 15 秒，避免抢通道）
    const pick = out[0];
    const st = this.hits["AC_" + pick.key] || (this.hits["AC_" + pick.key] = { win: [], lastSpeakT: -99, count: 0 });
    if (t - st.lastSpeakT < 8) return null;
    st.lastSpeakT = t;
    st.count++;
    this.cueCounts["AC_" + pick.key] = (this.cueCounts["AC_" + pick.key] || 0) + 1;
    this.lastCueRule = "AC_" + pick.key;
    this.currentRepCues.push("AC_" + pick.key);
    return { ruleId: "AC_" + pick.key, pool: pick.pool, name: "代偿", value: pick.value, t };
  }

  /** 克制型三段式报数：过半 / 最后三个 / 倒数第二个 / 完成目标 */
  announceNode(n, t) {
    const target = this.targetReps;
    if (!target || !this.nodeText) return;
    if (this.pendingCue) return;                 // 本 rep 已触发了节奏提醒 → 不报数
    if (this.currentRepCues.length) return;      // 本 rep 已触发安全纠偏 → 不报数
    const mid = Math.ceil(target / 2);
    let key = null;
    if (n >= target) key = "node_done";
    else if (n === target - 2) key = "node2";
    else if (n === target - 3) key = "node3";
    else if (n === mid) key = "node_mid";
    if (!key) return;
    const st = this.hits[key] || (this.hits[key] = { win: [], lastSpeakT: -99, count: 0 });
    st.count++;
    st.lastSpeakT = t;
    this.pendingCue = { ruleId: key, audioKey: key, name: "节点报数", text: this.nodeText[key], value: n, t };
  }

  /** HUD 用：当前动作主红线（优先级最高那条）的实时值和窗口命中数 */
  debugRules() {
    const first = this.ex.rules.find((r) => r.id === this.priority[0]) || this.ex.rules[0];
    if (!first) return null;
    const st = this.hits[first.id];
    return {
      id: first.id, name: first.name, metric: first.metric, op: first.op, thr: first.thr,
      unit: first.unit, value: st && Number.isFinite(st.value) ? st.value : null,
      hits: st ? st.streak : 0, window: this.cfg.window, need: this.cfg.window_hits,
      count: st ? st.count : 0, paused: this.pausedReason,
    };
  }

  summary(extra = {}) {
    const cues = {};
    for (const [id, st] of Object.entries(this.hits)) {
      if (st.count > 0) {
        const nm = id === "RE" ? "离心下放过快" : (this.ex.rules.find((r) => r.id === id) || {}).name;
        cues[id] = { count: st.count, name: nm };
      }
    }
    return {
      exercise: this.ex.id,
      exercise_cn: this.ex.cn,
      reps: this.repCount,
      target: this.targetReps,
      duration_s: +(this.totalFrames * 10 / 10).toFixed(1),
      frames: this.totalFrames,
      bad_frames: this.badFrames,
      cues,
      reps_stats: this.repsStats,
      ...extra,
    };
  }
}

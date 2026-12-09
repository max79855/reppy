// 单通道语音播放器：同一时刻只允许一句在响
// 规则：实时纠错（快通道）遇到正在播放 → 直接丢弃，绝不叠音；
//       只有整组复盘（慢通道，force=true）可以打断当前语音。

export class VoicePlayer {
  constructor(opts = {}) {
    this.AudioCtor = opts.AudioCtor || (typeof Audio !== "undefined" ? Audio : null);
    this.maxMs = opts.maxMs || 15000;         // 兜底：卡住不 ended 也不会永久锁死
    this.current = null;
    this.currentSrc = null;
    this.timer = null;
    this.cache = new Map();
    this.skipped = 0;                          // 因正在播报而被丢弃的次数
    this.played = 0;
    this.queue = [];                           // 积木式复盘：连续拼接播放的队列
  }

  get busy() {
    const a = this.current;
    return !!(a && !a.paused && !a.ended);
  }

  _audio(src) {
    let a = this.cache.get(src);
    if (!a) {
      a = new this.AudioCtor(src);
      if ("preload" in a) a.preload = "auto";
      if (typeof a.setAttribute === "function") a.setAttribute("playsinline", "");
      this.cache.set(src, a);
    }
    return a;
  }

  /** 返回 true = 真的开始播；false = 因为已有语音在播而被丢弃 */
  play(src, { volume = 1, force = false } = {}) {
    if (!src || !this.AudioCtor) return false;
    if (this.busy) {
      if (!force) { this.skipped++; return false; }
      try { this.current.pause(); this.current.currentTime = 0; } catch { /* ignore */ }
      this._clearTimer();
    }

    const a = this._audio(src);
    a.volume = volume;
    try { a.currentTime = 0; } catch { /* ignore */ }

    const done = () => {
      if (this.current === a) { this.current = null; this.currentSrc = null; }
      this._clearTimer();
      // 复盘积木：一句播完自动接下一句（仍走单通道，不会叠音）
      if (this.queue.length) {
        const next = this.queue.shift();
        this.play(next, { force: true });
      }
    };
    if (typeof a.addEventListener === "function") {
      a.onended = done;
      a.onpause = done;
      a.onerror = done;
    }
    this.current = a;
    this.currentSrc = src;
    this._clearTimer();
    this.timer = setTimeout(() => { if (this.current === a) done(); }, this.maxMs);

    const p = a.play();
    if (p && typeof p.then === "function") p.catch(() => done());
    this.played++;
    return true;
  }

  /** 积木式复盘播报：按顺序连播，打断当前语音 */
  playSequence(urls = []) {
    const list = urls.filter(Boolean);
    if (!list.length) return false;
    this.queue = list.slice(1);
    return this.play(list[0], { force: true });
  }

  stop() {
    this.queue = [];
    if (this.current) {
      try { this.current.pause(); this.current.currentTime = 0; } catch { /* ignore */ }
      this.current = null;
      this.currentSrc = null;
    }
    this._clearTimer();
  }

  _clearTimer() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }

  stats() {
    return { played: this.played, skipped: this.skipped, busy: this.busy, current: this.currentSrc };
  }
}

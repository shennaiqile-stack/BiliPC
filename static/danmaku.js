// Smooth 60fps HTML5 Canvas Danmaku Engine for BiliPC (Full Mobile-style Settings)
(function (global) {
  class DanmakuEngine {
    constructor(canvas, video) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.video = video;
      this.items = [];
      this.active = [];
      this.cursor = 0;

      // Full adjustable settings (matching Bilibili mobile app)
      this.enabled = true;
      this.opacity = 0.88;
      this.fontScale = 1.0;
      this.areaRatio = 0.75;
      this.speedScale = 1.0;
      this.maxActive = 65;
      this.blockScroll = false;
      this.blockTop = false;
      this.blockBottom = false;
      this.blockColor = false;

      this.rafId = null;
      this.lastFrame = 0;

      this._onSeeked = () => this.resync();
      this._onResize = () => this.resize();
      video.addEventListener("seeked", this._onSeeked);
      window.addEventListener("resize", this._onResize);
      this.resize();
      this.start();
    }

    setVideo(newVideo) {
      if (!newVideo || newVideo === this.video) return;
      if (this.video) this.video.removeEventListener("seeked", this._onSeeked);
      this.video = newVideo;
      this.video.addEventListener("seeked", this._onSeeked);
      this.resync();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = rect.width;
      this.h = rect.height;
      this.canvas.width = Math.floor(rect.width * dpr);
      this.canvas.height = Math.floor(rect.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    load(items) {
      this.items = Array.isArray(items) ? items : [];
      this.resync();
    }

    clear() {
      this.items = [];
      this.active = [];
      this.cursor = 0;
      if (this.w && this.h) this.ctx.clearRect(0, 0, this.w, this.h);
    }

    setEnabled(flag) {
      this.enabled = Boolean(flag);
      if (!this.enabled) {
        this.active = [];
        if (this.w && this.h) this.ctx.clearRect(0, 0, this.w, this.h);
      } else {
        this.resync();
      }
    }

    setConfig(cfg = {}) {
      if (cfg.enabled !== undefined) this.setEnabled(cfg.enabled);
      if (cfg.opacity !== undefined) this.opacity = Math.min(1, Math.max(0.1, Number(cfg.opacity)));
      if (cfg.fontScale !== undefined) this.fontScale = Math.min(1.6, Math.max(0.55, Number(cfg.fontScale)));
      if (cfg.areaRatio !== undefined) this.areaRatio = Math.min(1, Math.max(0.2, Number(cfg.areaRatio)));
      if (cfg.speedScale !== undefined) this.speedScale = Math.min(2.0, Math.max(0.5, Number(cfg.speedScale)));
      if (cfg.maxActive !== undefined) this.maxActive = Number(cfg.maxActive) || 65;
      if (cfg.blockScroll !== undefined) this.blockScroll = Boolean(cfg.blockScroll);
      if (cfg.blockTop !== undefined) this.blockTop = Boolean(cfg.blockTop);
      if (cfg.blockBottom !== undefined) this.blockBottom = Boolean(cfg.blockBottom);
      if (cfg.blockColor !== undefined) this.blockColor = Boolean(cfg.blockColor);

      // Immediately filter currently visible danmaku according to shield toggles
      this.active = this.active.filter((a) => !this._isBlocked(a.mode, a.color, a.isSelf));
    }

    _isBlocked(mode, color, isSelf) {
      if (isSelf) return false;
      if (mode === 1 && this.blockScroll) return true;
      if (mode === 5 && this.blockTop) return true;
      if (mode === 4 && this.blockBottom) return true;
      if (this.blockColor && color && color.toLowerCase() !== "#ffffff") return true;
      return false;
    }

    resync() {
      this.active = [];
      const t = this.video.currentTime || 0;
      let lo = 0, hi = this.items.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (this.items[mid].time < t) lo = mid + 1;
        else hi = mid;
      }
      this.cursor = lo;
    }

    pushLocal(text, color = "#ffffff", mode = 1, isSelf = true) {
      const dm = {
        time: this.video.currentTime || 0,
        mode,
        size: 25,
        color,
        text,
        isSelf: Boolean(isSelf),
      };
      this._spawn(dm);
    }

    _spawn(dm) {
      if (!this.w || !this.h) this.resize();
      if (!this.w || !this.h) return;

      const mode = dm.mode === 4 || dm.mode === 5 ? dm.mode : 1;
      const color = dm.color || "#ffffff";
      if (this._isBlocked(mode, color, dm.isSelf)) return;
      if (!dm.isSelf && this.active.length >= this.maxActive) return;

      const fontSize = Math.max(13, Math.min(38, Math.round((dm.size || 25) * 0.84 * this.fontScale)));
      const lineH = fontSize + 8;
      const usableH = Math.max(lineH * 2, this.h * this.areaRatio);
      const maxTracks = Math.max(2, Math.floor(usableH / lineH));

      this.ctx.font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
      const textW = this.ctx.measureText(dm.text).width;

      let chosenTrack = -1;
      if (mode === 1) {
        const baseDuration = Math.max(5.5, Math.min(9.5, 7.5 + this.w / 1000));
        const baseSpeed = (this.w + textW) / baseDuration;
        for (let tr = 0; tr < maxTracks; tr++) {
          let blocked = false;
          for (const a of this.active) {
            if (a.mode === 1 && a.track === tr) {
              const tail = a.x + a.width;
              if (tail > this.w - 24) {
                blocked = true;
                break;
              }
            }
          }
          if (!blocked) {
            chosenTrack = tr;
            break;
          }
        }
        if (chosenTrack === -1) {
          if (!dm.isSelf && this.active.length > this.maxActive * 0.8) return;
          chosenTrack = Math.floor(Math.random() * maxTracks);
        }
        this.active.push({
          text: dm.text,
          color,
          mode: 1,
          fontSize,
          width: textW,
          x: this.w + 8,
          y: 12 + chosenTrack * lineH + fontSize,
          baseSpeed,
          track: chosenTrack,
          isSelf: Boolean(dm.isSelf),
        });
      } else {
        for (let tr = 0; tr < Math.min(5, maxTracks); tr++) {
          const busy = this.active.some((a) => a.mode === mode && a.track === tr);
          if (!busy) {
            chosenTrack = tr;
            break;
          }
        }
        if (chosenTrack === -1) return;
        const y =
          mode === 5
            ? 14 + chosenTrack * lineH + fontSize
            : this.h - 48 - chosenTrack * lineH;
        this.active.push({
          text: dm.text,
          color,
          mode,
          fontSize,
          width: textW,
          x: (this.w - textW) / 2,
          y,
          ttl: 3.6,
          track: chosenTrack,
          isSelf: Boolean(dm.isSelf),
        });
      }
    }

    start() {
      const tick = (ts) => {
        this.rafId = requestAnimationFrame(tick);
        const dt = this.lastFrame ? Math.min(0.08, (ts - this.lastFrame) / 1000) : 0.016;
        this.lastFrame = ts;

        if (!this.w || !this.h) this.resize();
        if (!this.w || !this.h) return;

        this.ctx.clearRect(0, 0, this.w, this.h);
        if (!this.enabled) return;

        const playing = !this.video.paused && !this.video.ended;
        const nowT = this.video.currentTime || 0;

        if (playing) {
          let spawnedThisFrame = 0;
          while (this.cursor < this.items.length && this.items[this.cursor].time <= nowT) {
            const dm = this.items[this.cursor++];
            if (nowT - dm.time <= 1.2 && spawnedThisFrame < 6) {
              this._spawn(dm);
              spawnedThisFrame++;
            }
          }
        }

        const ctx = this.ctx;
        ctx.save();
        ctx.globalAlpha = this.opacity;
        ctx.textBaseline = "alphabetic";

        const nextActive = [];
        for (const a of this.active) {
          if (playing) {
            if (a.mode === 1) {
              a.x -= a.baseSpeed * this.speedScale * dt;
              if (a.x + a.width < -12) continue;
            } else {
              a.ttl -= dt;
              if (a.ttl <= 0) continue;
            }
          }

          ctx.font = `600 ${a.fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
          ctx.lineWidth = 3;
          ctx.strokeStyle = "rgba(0, 0, 0, 0.75)";
          ctx.strokeText(a.text, a.x, a.y);
          ctx.fillStyle = a.color;
          ctx.fillText(a.text, a.x, a.y);

          if (a.isSelf) {
            ctx.strokeStyle = "#ff5d8f";
            ctx.lineWidth = 1.5;
            ctx.strokeRect(a.x - 4, a.y - a.fontSize + 2, a.width + 8, a.fontSize + 4);
          }

          nextActive.push(a);
        }
        this.active = nextActive;
        ctx.restore();
      };
      this.rafId = requestAnimationFrame(tick);
    }
  }

  global.DanmakuEngine = DanmakuEngine;
})(window);

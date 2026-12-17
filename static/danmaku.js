// High-Performance 60fps HTML5 Canvas Danmaku Engine for BiliPC
// Uses offscreen text sprites + on-demand rAF + automatic canvas hiding so
// Chromium preserves Hardware DirectComposition Video Overlay (true locked 60fps).
(function (global) {
  class DanmakuEngine {
    constructor(canvas, video) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: true });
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
      this.lastVideoTime = 0;
      this.hasDrawn = false;
      this.dpr = 1;
      this.w = 0;
      this.h = 0;

      this._onSeeked = () => {
        this.resync();
        this._ensureRunning();
      };
      this._onPlay = () => {
        this.resize();
        this._ensureRunning();
      };
      this._onTimeUpdate = () => {
        if (this.rafId === null && this.enabled && this.items.length && this.video) {
          const t = this.video.currentTime || 0;
          if (t + 0.6 < this.lastVideoTime) this.resync();
          this.lastVideoTime = t;
        }
        if (this.rafId === null && this._shouldRun()) {
          this.resize();
          this.start();
        }
      };
      this._onResize = () => this.resize();

      this._attachVideo(video);
      window.addEventListener("resize", this._onResize);
      if (typeof ResizeObserver !== "undefined") {
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(this.canvas);
      }
      this.canvas.style.visibility = "hidden";
      this.resize();
    }

    _attachVideo(video) {
      if (!video) return;
      video.addEventListener("seeked", this._onSeeked);
      video.addEventListener("play", this._onPlay);
      video.addEventListener("playing", this._onPlay);
      video.addEventListener("timeupdate", this._onTimeUpdate);
    }

    _detachVideo(video) {
      if (!video) return;
      video.removeEventListener("seeked", this._onSeeked);
      video.removeEventListener("play", this._onPlay);
      video.removeEventListener("playing", this._onPlay);
      video.removeEventListener("timeupdate", this._onTimeUpdate);
    }

    setVideo(newVideo) {
      if (!newVideo || newVideo === this.video) return;
      this._detachVideo(this.video);
      this.video = newVideo;
      this.lastVideoTime = newVideo.currentTime || 0;
      this._attachVideo(newVideo);
      this.resize();
      this.resync();
      this._ensureRunning();
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const changed =
        Math.abs(this.w - rect.width) > 0.5 ||
        Math.abs(this.h - rect.height) > 0.5 ||
        this.dpr !== dpr;
      this.dpr = dpr;
      this.w = rect.width;
      this.h = rect.height;
      const tw = Math.max(1, Math.floor(rect.width * dpr));
      const th = Math.max(1, Math.floor(rect.height * dpr));
      if (this.canvas.width !== tw || this.canvas.height !== th) {
        this.canvas.width = tw;
        this.canvas.height = th;
      }
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (changed && this.active.length > 0) {
        for (const a of this.active) {
          a.sprite = this._makeSprite(a.text, a.color, a.fontSize, a.isSelf);
          a.width = a.sprite.logicalW;
        }
      }
    }

    _clearAndHide() {
      if (this.hasDrawn && this.w && this.h) {
        this.ctx.clearRect(0, 0, this.w, this.h);
        this.hasDrawn = false;
      }
      if (this.canvas.style.visibility !== "hidden") {
        this.canvas.style.visibility = "hidden";
      }
    }

    _stopLoop() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.lastFrame = 0;
    }

    _shouldRun() {
      if (!this.enabled) return false;
      if (this.active.length > 0) return true;
      if (!this.video || this.video.paused || this.video.ended) return false;
      // timeupdate wakes us before the next cue. Don't run at the monitor's
      // refresh rate through empty stretches or after the final comment.
      const next = this.items[this.cursor];
      return !!next && next.time <= (this.video.currentTime || 0) + 0.5 * (this.video.playbackRate || 1);
    }

    _ensureRunning() {
      if (this._shouldRun()) {
        if (this.rafId === null) this.start();
      } else {
        this._stopLoop();
        if (this.active.length === 0) this._clearAndHide();
      }
    }

    load(items) {
      this.items = Array.isArray(items) ? items : [];
      this.resync();
      this._ensureRunning();
    }

    clear() {
      this.items = [];
      this.active = [];
      this.cursor = 0;
      this._stopLoop();
      this._clearAndHide();
    }

    setEnabled(flag) {
      this.enabled = Boolean(flag);
      if (!this.enabled) {
        this.active = [];
        this._stopLoop();
        this._clearAndHide();
      } else {
        this.resync();
        this._ensureRunning();
      }
    }

    setConfig(cfg = {}) {
      let needSpriteRebuild = false;
      if (cfg.enabled !== undefined) this.setEnabled(cfg.enabled);
      if (cfg.opacity !== undefined) this.opacity = Math.min(1, Math.max(0.1, Number(cfg.opacity)));
      if (cfg.fontScale !== undefined) {
        const next = Math.min(1.6, Math.max(0.55, Number(cfg.fontScale)));
        if (next !== this.fontScale) needSpriteRebuild = true;
        this.fontScale = next;
      }
      if (cfg.areaRatio !== undefined) this.areaRatio = Math.min(1, Math.max(0.2, Number(cfg.areaRatio)));
      if (cfg.speedScale !== undefined) this.speedScale = Math.min(2.0, Math.max(0.5, Number(cfg.speedScale)));
      if (cfg.maxActive !== undefined) this.maxActive = Number(cfg.maxActive) || 65;
      if (cfg.blockScroll !== undefined) this.blockScroll = Boolean(cfg.blockScroll);
      if (cfg.blockTop !== undefined) this.blockTop = Boolean(cfg.blockTop);
      if (cfg.blockBottom !== undefined) this.blockBottom = Boolean(cfg.blockBottom);
      if (cfg.blockColor !== undefined) this.blockColor = Boolean(cfg.blockColor);

      this.active = this.active.filter((a) => !this._isBlocked(a.mode, a.color, a.isSelf));
      if (needSpriteRebuild) {
        for (const a of this.active) {
          a.sprite = this._makeSprite(a.text, a.color, a.fontSize, a.isSelf);
          a.width = a.sprite.logicalW;
        }
      }
      this._ensureRunning();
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
      this._clearAndHide();
      const t = this.video ? (this.video.currentTime || 0) : 0;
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
        time: this.video ? (this.video.currentTime || 0) : 0,
        mode,
        size: 25,
        color,
        text,
        isSelf: Boolean(isSelf),
      };
      this._spawn(dm);
      this._ensureRunning();
    }

    _makeSprite(text, color, fontSize, isSelf) {
      const dpr = this.dpr || 1;
      const font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
      this.ctx.font = font;
      const textW = Math.ceil(this.ctx.measureText(text).width);
      const padX = isSelf ? 8 : 4;
      const padY = 5;
      const logicalW = textW + padX * 2;
      const logicalH = fontSize + padY * 2;

      const off = document.createElement("canvas");
      off.width = Math.max(1, Math.ceil(logicalW * dpr));
      off.height = Math.max(1, Math.ceil(logicalH * dpr));
      const octx = off.getContext("2d");
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      octx.font = font;
      octx.textBaseline = "top";
      octx.lineJoin = "round";
      octx.lineWidth = 3;
      octx.strokeStyle = "rgba(0, 0, 0, 0.78)";
      octx.strokeText(text, padX, padY);
      octx.fillStyle = color;
      octx.fillText(text, padX, padY);
      if (isSelf) {
        octx.strokeStyle = "#ff5d8f";
        octx.lineWidth = 1.5;
        octx.strokeRect(2, 2, logicalW - 4, logicalH - 4);
      }
      off.logicalW = logicalW;
      off.logicalH = logicalH;
      return off;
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

      const sprite = this._makeSprite(dm.text, color, fontSize, Boolean(dm.isSelf));
      const textW = sprite.logicalW;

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
          sprite,
          x: this.w + 8,
          y: 8 + chosenTrack * lineH,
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
            ? 10 + chosenTrack * lineH
            : this.h - 48 - chosenTrack * lineH - fontSize;
        this.active.push({
          text: dm.text,
          color,
          mode,
          fontSize,
          width: textW,
          sprite,
          x: (this.w - textW) / 2,
          y,
          ttl: 3.6,
          track: chosenTrack,
          isSelf: Boolean(dm.isSelf),
        });
      }
    }

    start() {
      if (this.rafId !== null) return;
      const tick = (ts) => {
        if (!this.enabled) {
          this.rafId = null;
          this._clearAndHide();
          return;
        }

        const dt = this.lastFrame ? Math.min(0.08, (ts - this.lastFrame) / 1000) : 0.016;
        this.lastFrame = ts;

        const playing = Boolean(this.video && !this.video.paused && !this.video.ended);
        const nowT = this.video ? (this.video.currentTime || 0) : 0;

        // Auto-resync when looping short video restarts from 0
        if (playing && nowT + 0.6 < this.lastVideoTime) {
          this.resync();
        }
        this.lastVideoTime = nowT;

        if (playing && this.items.length > 0) {
          if (!this.w || !this.h) this.resize();
          if (this.w && this.h) {
            let spawnedThisFrame = 0;
            while (this.cursor < this.items.length && this.items[this.cursor].time <= nowT) {
              const dm = this.items[this.cursor++];
              if (nowT - dm.time <= 1.2 && spawnedThisFrame < 6) {
                this._spawn(dm);
                spawnedThisFrame++;
              }
            }
          }
        }

        if (this.active.length === 0) {
          this._clearAndHide();
          if (!this._shouldRun()) {
            this.rafId = null;
            this.lastFrame = 0;
            return;
          }
          this.rafId = requestAnimationFrame(tick);
          return;
        }

        if (this.canvas.style.visibility !== "visible") {
          this.canvas.style.visibility = "visible";
        }

        const ctx = this.ctx;
        ctx.clearRect(0, 0, this.w, this.h);
        ctx.save();
        ctx.globalAlpha = this.opacity;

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
          ctx.drawImage(a.sprite, Math.round(a.x), Math.round(a.y), a.sprite.logicalW, a.sprite.logicalH);
          nextActive.push(a);
        }
        this.active = nextActive;
        ctx.restore();
        this.hasDrawn = nextActive.length > 0;

        if (nextActive.length === 0) {
          this._clearAndHide();
        }
        // When video is paused, stop the 60fps loop immediately after painting the frozen frame (saves 100% idle CPU/GPU)
        if (!playing) {
          this.rafId = null;
          this.lastFrame = 0;
          return;
        }
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }
  }

  global.DanmakuEngine = DanmakuEngine;
})(window);

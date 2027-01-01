(() => {
  const $ = (id) => document.getElementById(id);

  const PARTITIONS = [
    { rid: 0, name: "全站" },
    { rid: 1, name: "动画" },
    { rid: 4, name: "游戏" },
    { rid: 36, name: "知识" },
    { rid: 188, name: "科技" },
    { rid: 3, name: "音乐" },
    { rid: 129, name: "舞蹈" },
    { rid: 119, name: "鬼畜" },
    { rid: 211, name: "美食" },
    { rid: 160, name: "生活" },
    { rid: 217, name: "动物圈" },
    { rid: 155, name: "时尚" },
    { rid: 5, name: "娱乐" },
    { rid: 181, name: "影视" },
  ];

  const LIVE_AREAS = [
    { id: 0, name: "推荐直播" },
    { id: 13, name: "赛事" },
    { id: 2, name: "网游" },
    { id: 3, name: "手游" },
    { id: 6, name: "单机游戏" },
    { id: 1, name: "娱乐" },
    { id: 9, name: "虚拟主播" },
    { id: 5, name: "电台" },
    { id: 10, name: "生活" },
    { id: 11, name: "知识" },
  ];

  const DEFAULT_DM_CFG = {
    enabled: true,
    opacity: 88,
    fontScale: 100,
    areaRatio: 0.75,
    speedScale: 100,
    maxActive: 65,
    blockScroll: false,
    blockTop: false,
    blockBottom: false,
    blockColor: false,
  };

  function loadDmCfg() {
    try {
      const saved = JSON.parse(localStorage.getItem("bili_dm_cfg") || "null");
      return { ...DEFAULT_DM_CFG, ...(saved || {}) };
    } catch {
      return { ...DEFAULT_DM_CFG };
    }
  }

  const DEFAULT_BG_CFG = {
    preset: "default", // default | aurora | sunset | ocean | custom
    hasCustomImg: false,
    imgTs: 0,
    blur: 8,
    dim: 45,
    uiAlpha: 72,
    size: "cover",
  };

  function loadBgCfg() {
    try {
      const saved = JSON.parse(localStorage.getItem("bili_bg_cfg") || "null");
      return { ...DEFAULT_BG_CFG, ...(saved || {}) };
    } catch {
      return { ...DEFAULT_BG_CFG };
    }
  }

  const BG_PRESET_GRADIENTS = {
    aurora: "radial-gradient(circle at 18% 20%, rgba(168, 85, 247, 0.52), transparent 50%), radial-gradient(circle at 82% 28%, rgba(236, 72, 153, 0.44), transparent 50%), radial-gradient(circle at 50% 85%, rgba(14, 165, 233, 0.42), transparent 55%), linear-gradient(135deg, #0b0718 0%, #170d2c 50%, #071928 100%)",
    sunset: "radial-gradient(circle at 20% 25%, rgba(251, 146, 60, 0.48), transparent 50%), radial-gradient(circle at 80% 75%, rgba(244, 63, 94, 0.45), transparent 55%), linear-gradient(135deg, #1b090e 0%, #2d1118 55%, #160c1f 100%)",
    ocean: "radial-gradient(circle at 22% 25%, rgba(20, 184, 166, 0.42), transparent 52%), radial-gradient(circle at 82% 70%, rgba(56, 189, 248, 0.42), transparent 55%), linear-gradient(135deg, #04131c 0%, #082032 55%, #0c1229 100%)",
  };

  const state = {
    view: "feed",
    prevView: "feed",
    loggedIn: false,
    user: null,
    appVersion: "1.0.19",
    imgOrigin: "",
    updateInfo: null,
    updatePollTimer: null,
    updateBusy: false,
    quality: Number(localStorage.getItem("bili_qn") || 80),
    audioQuality: Number(localStorage.getItem("bili_aqn") || 0), // 0 = 自动最高 (Hi-Res 无损 > 杜比 > 192K)
    audioCaps: "flac", // auto-calibrated via MediaSource.isTypeSupported at startup
    hiResCodecOrder: "13,12,7", // auto-calibrated via MediaCapabilities at startup for 4K 120fps HW decode
    theme: localStorage.getItem("bili_theme") || "dark",
    fontScale: Math.min(145, Math.max(90, Number(localStorage.getItem("bili_font_scale_v2") || 110) || 110)),
    autoContrast: localStorage.getItem("bili_auto_contrast") !== "0",
    upscaleMode: localStorage.getItem("bili_upscale") || "off",
    upscaleSplit: false,
    gpuInfo: null,
    browserGpuRenderer: "",
    dm: loadDmCfg(),
    bg: loadBgCfg(),
    phoneMode: false,
    phoneTopmost: localStorage.getItem("bili_phone_topmost") === "1",
    sub: {
      enabled: localStorage.getItem("bili_sub_enabled") === "1",
      prefLan: localStorage.getItem("bili_sub_lan") || "",
      size: localStorage.getItem("bili_sub_size") || "md",
      bg: localStorage.getItem("bili_sub_bg") !== "0",
    },

    // Grid pagination & feed instant-restore cache
    feedIdx: 0,
    feedFlush: 0,
    feedCache: [],
    focusFeed: localStorage.getItem("bili_feed_layout") !== "grid",
    feedScrollTop: 0,
    liveArea: 0,
    livePage: 1,
    popularPage: 1,
    dynamicOffset: "",
    dynamicHasMore: false,
    rankingRid: 0,
    animeTab: "bangumi", // bangumi | guochuang | timeline | follows | ugc
    animeOrder: 3, // 3=追番人数, 2=播放最多, 4=最高评分, 0=更新时间
    animeFinish: -1, // -1=全部, 0=连载中, 1=已完结
    animeStatus: -1, // -1=全部, 1=免费, 2=大会员
    animePage: 1,
    animeHasMore: false,
    animeTimelineDays: [],
    animeTimelineDayIdx: -1,
    favFolders: [],
    favMediaId: "",
    favPage: 1,
    favHasMore: false,
    spaceMid: "",
    spaceTab: "videos", // videos | dynamics
    spaceDynOffset: "",
    spaceDynHasMore: false,
    spaceVideoItems: [],
    spaceVideoCursor: "",
    spaceVideoHasMore: false,
    spaceCardName: "",
    searchKeyword: "",
    searchPage: 1,
    searchType: "all",
    msgTab: "dm",
    msgActivePeer: null,

    // Live player state
    liveOpen: false,
    liveRoomId: "",
    liveQn: 10000,
    liveAnchorUid: "",
    liveFollowing: false,
    liveChatTimer: null,
    liveSeenMsgs: new Set(),
    liveHls: null,

    // Story mode state
    storyList: [],
    storyIndex: 0,
    storyDisplayId: 1,
    storyFetching: false,
    storyAutoNext: localStorage.getItem("bili_story_auto_next") !== "0",
    storyAutoMusic: localStorage.getItem("bili_story_auto_music") !== "0",
    storyMusicCurrent: null,
    storySpeeds: [1.0, 1.25, 1.5, 2.0, 0.75],
    storySpeedIdx: 0,
    storyMuted: false,
    storyWheelLock: 0,
    storyUpMid: "",
    storyFollowing: false,

    // Active video player state
    playerAid: "",
    playerBvid: "",
    playerCid: "",
    playerTitle: "",
    playerCover: "",
    playerUpName: "",
    playerUpMid: "",
    playerFollowing: false,
    playerOpen: false,
    playerIsAnime: false,
    playerSeasonId: "",
    playerEpId: "",
    playerAnimeData: null,
    playerStack: [],
    spaceReturnPlayer: null,

    // Share modal state
    shareData: null,

    // Fav modal state
    favDialog: null,

    // Watch history heartbeat timer
    historyTimer: null,

    // Login QR poll timer
    qrTimer: null,
    qrAuthCode: "",
  };

  let mainDanmaku = null;
  let storyDanmaku = null;
  let liveDanmaku = null;
  let mainUpscaler = null;
  let storyUpscaler = null;
  let liveUpscaler = null;

  function detectBrowserGpuRenderer() {
    if (state.browserGpuRenderer) return state.browserGpuRenderer;
    try {
      const c = document.createElement("canvas");
      const gl = c.getContext("webgl2") || c.getContext("webgl");
      if (gl) {
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        if (ext) {
          state.browserGpuRenderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "");
        }
      }
    } catch {}
    return state.browserGpuRenderer;
  }

  function syncRtxVsrPanelUI() {
    if (state.view !== "settings") return;
    const info = state.gpuInfo;
    const nameEl = $("rtxGpuName");
    const statusEl = $("rtxChannelStatus");
    const restartBtn = $("rtxRestartBtn");
    const dgpuSw = $("setForceDgpuSwitch");
    const hintEl = $("rtxVsrHint");
    if (!nameEl || !statusEl) return;

    if (dgpuSw && info) dgpuSw.classList.toggle("on", Boolean(info.force_dgpu));
    if (restartBtn && info) restartBtn.classList.toggle("hidden", !info.needs_restart);

    if (!info) {
      nameEl.textContent = "正在检测显卡硬件...";
      statusEl.textContent = "检测中";
      statusEl.classList.remove("warn");
      return;
    }

    const renderer = detectBrowserGpuRenderer();
    if (info.has_rtx) {
      const onNvidia = /nvidia|rtx|geforce/i.test(renderer);
      const isRtxMode = state.upscaleMode === "rtx_vsr";
      nameEl.textContent = `${info.gpu_name}${info.driver_version ? ` · 驱动 ${info.driver_version}` : ""}`;
      if (info.needs_restart) {
        statusEl.textContent = "需重启应用生效";
        statusEl.classList.add("warn");
      } else if (!onNvidia) {
        statusEl.textContent = "当前在核显 · 请开启独显直通并重启";
        statusEl.classList.add("warn");
      } else if (isRtxMode) {
        statusEl.textContent = "✓ 独显直通已激活";
        statusEl.classList.remove("warn");
      } else {
        statusEl.textContent = "RTX 就绪（当前未选 RTX 模式）";
        statusEl.classList.add("warn");
      }
      if (hintEl) {
        hintEl.textContent =
          "已在 Edge 底层启用 NVIDIA VSR 硬件覆盖层直通，且自动避让 WebGL 截帧。请确保已在 NVIDIA App →「系统 → 视频」中勾选「超分辨率」（推荐质量 3–4 档），播放 480P/720P/1080P 视频时即自动调用 RTX Tensor Core 实时超分。";
      }
    } else if (info.has_nvidia) {
      nameEl.textContent = `${info.gpu_name}${info.driver_version ? ` · 驱动 ${info.driver_version}` : ""}`;
      statusEl.textContent = "非 RTX 显卡（需 RTX 20 系及以上）";
      statusEl.classList.add("warn");
    } else {
      nameEl.textContent = renderer ? `当前渲染器：${renderer.replace(/^ANGLE\s*\(|\)$/g, "").slice(0, 48)}` : "未检测到 NVIDIA RTX 显卡";
      statusEl.textContent = "建议使用 WebGL 超分";
      statusEl.classList.add("warn");
    }
  }

  async function refreshGpuInfo() {
    const res = await apiGet("/api/gpu/info");
    if (res.code !== 0 || !res.data) return;
    state.gpuInfo = res.data;
    if (res.data.has_rtx && localStorage.getItem("bili_rtx_vsr_init") !== "1") {
      localStorage.setItem("bili_rtx_vsr_init", "1");
      if (!state.upscaleMode || state.upscaleMode === "off") {
        state.upscaleMode = "rtx_vsr";
        syncUpscalerUI();
      }
    }
    syncRtxVsrPanelUI();
  }

  function syncUpscalerUI() {
    localStorage.setItem("bili_upscale", state.upscaleMode);
    const mode = state.upscaleMode;
    const isRtxVsr = mode === "rtx_vsr";
    const webglMode = isRtxVsr ? "off" : mode;

    if ($("playerUpscaleSelect")) $("playerUpscaleSelect").value = mode;
    if ($("storyUpscaleSelect")) $("storyUpscaleSelect").value = mode;
    if ($("liveUpscaleSelect")) $("liveUpscaleSelect").value = mode;
    if ($("setUpscaleSelect")) $("setUpscaleSelect").value = mode;

    document.body.classList.toggle("rtx-vsr-active", isRtxVsr);

    // When RTX Hardware VSR is active, keep all WebGL <canvas> upscalers OFF so Edge promotes <video> to DirectComposition D3D11 hardware overlay!
    if (mainUpscaler) mainUpscaler.setMode(state.playerOpen ? webglMode : "off", false);
    if (liveUpscaler) liveUpscaler.setMode(state.liveOpen ? webglMode : "off", false);
    if (storyUpscaler) {
      storyUpscaler.setMode(state.view === "story" && !state.playerOpen && !state.liveOpen ? webglMode : "off", false);
    }

    if (isRtxVsr && state.gpuInfo && !state.gpuInfo.rtx_vsr) {
      apiPost("/api/gpu/config", { rtx_vsr: true }).then((r) => {
        if (r.code === 0 && r.data) {
          state.gpuInfo = r.data;
          syncRtxVsrPanelUI();
        }
      });
    } else {
      syncRtxVsrPanelUI();
    }
  }

  // ------------------------------------------------------------------
  // DASH Video + Audio Synchronizer & Full Quality Ladder Helper
  // ------------------------------------------------------------------
  function bindDashAudioSync(videoEl, audioEl) {
    const syncTime = () => {
      if (!audioEl.dataset.active) return;
      if (Math.abs((audioEl.currentTime || 0) - (videoEl.currentTime || 0)) > 0.18) {
        try {
          audioEl.currentTime = videoEl.currentTime || 0;
        } catch {}
      }
    };
    videoEl.addEventListener("play", () => {
      if (!audioEl.dataset.active) return;
      syncTime();
      audioEl.playbackRate = videoEl.playbackRate;
      audioEl.volume = videoEl.volume;
      audioEl.muted = videoEl.muted;
      audioEl.play().catch(() => {});
    });
    videoEl.addEventListener("pause", () => {
      if (!audioEl.dataset.active) return;
      audioEl.pause();
    });
    videoEl.addEventListener("waiting", () => {
      if (!audioEl.dataset.active) return;
      audioEl.pause();
    });
    videoEl.addEventListener("playing", () => {
      if (!audioEl.dataset.active) return;
      syncTime();
      audioEl.playbackRate = videoEl.playbackRate;
      audioEl.volume = videoEl.volume;
      audioEl.muted = videoEl.muted;
      audioEl.play().catch(() => {});
    });
    videoEl.addEventListener("seeking", syncTime);
    videoEl.addEventListener("seeked", syncTime);
    videoEl.addEventListener("timeupdate", () => {
      if (!audioEl.dataset.active || videoEl.paused) return;
      syncTime();
    });
    videoEl.addEventListener("ratechange", () => {
      if (!audioEl.dataset.active) return;
      audioEl.playbackRate = videoEl.playbackRate;
    });
    videoEl.addEventListener("volumechange", () => {
      if (!audioEl.dataset.active) return;
      audioEl.volume = videoEl.volume;
      audioEl.muted = videoEl.muted;
    });
    videoEl.addEventListener("ended", () => {
      if (!audioEl.dataset.active) return;
      audioEl.pause();
    });
  }

  const dashPlayers = new WeakMap();

  function destroyDashPlayer(videoEl) {
    const dp = dashPlayers.get(videoEl);
    if (dp) {
      try {
        dp.attachSource(null);
      } catch {}
      try {
        dp.reset();
      } catch {}
      dashPlayers.delete(videoEl);
    }
  }

  async function detectHardware4k120Codecs() {
    const mseOk = (mime) => {
      try {
        return typeof MediaSource !== "undefined" && MediaSource.isTypeSupported(mime);
      } catch {
        return false;
      }
    };
    const probe = async (mime) => {
      if (!mseOk(mime)) return { supported: false, powerEfficient: false };
      if (!navigator.mediaCapabilities?.decodingInfo) {
        return { supported: true, powerEfficient: false };
      }
      try {
        const res = await navigator.mediaCapabilities.decodingInfo({
          type: "media-source",
          video: {
            contentType: mime,
            width: 3840,
            height: 2160,
            bitrate: 15000000,
            framerate: 120,
          },
        });
        return { supported: Boolean(res.supported), powerEfficient: Boolean(res.powerEfficient) };
      } catch {
        return { supported: true, powerEfficient: false };
      }
    };

    const [av1, hevc1, hevc2, avc] = await Promise.all([
      probe('video/mp4; codecs="av01.0.14M.08.0.110.01.01.01.0"'),
      probe('video/mp4; codecs="hev1.1.6.L156.90"'),
      probe('video/mp4; codecs="hvc1.1.6.L156.90"'),
      probe('video/mp4; codecs="avc1.640034"'),
    ]);
    const hevc = {
      supported: hevc1.supported || hevc2.supported,
      powerEfficient: hevc1.powerEfficient || hevc2.powerEfficient,
    };

    // Prioritize hardware-accelerated 4K 120fps codecs (HEVC/AV1 use half the bitrate of AVC & avoid H.264 Level 6.0 limits)
    const cands = [
      { id: 12, ...hevc, prio: 0 },
      { id: 13, ...av1, prio: 1 },
      { id: 7, ...avc, prio: 2 },
    ].filter((c) => c.supported);

    cands.sort((a, b) => {
      if (a.powerEfficient !== b.powerEfficient) return a.powerEfficient ? -1 : 1;
      return a.prio - b.prio;
    });
    const order = cands.map((c) => c.id);
    if (!order.includes(7)) order.push(7);
    state.hiResCodecOrder = order.join(",");
    const aCaps = [];
    if (mseOk('audio/mp4; codecs="flac"')) aCaps.push("flac");
    if (mseOk('audio/mp4; codecs="ec-3"')) aCaps.push("ec-3");
    state.audioCaps = aCaps.join(",");
  }

  function buildPlayUrl(aid, cid, qn, extra = "", aqnOverride = null, epId = "") {
    const codecsParam = state.hiResCodecOrder ? `&codecs=${encodeURIComponent(state.hiResCodecOrder)}` : "";
    const aqnVal = aqnOverride !== null ? aqnOverride : state.audioQuality;
    const aqnParam = aqnVal ? `&aqn=${encodeURIComponent(aqnVal)}` : "";
    const capsParam = state.audioCaps ? `&audio_caps=${encodeURIComponent(state.audioCaps)}` : "";
    const epParam = epId ? `&ep_id=${encodeURIComponent(epId)}` : "";
    return `/api/playurl?aid=${encodeURIComponent(aid || "")}&cid=${encodeURIComponent(cid || "")}&qn=${encodeURIComponent(qn)}${epParam}${codecsParam}${aqnParam}${capsParam}${extra}`;
  }

  let mediaGenSeq = 0;

  function dashBufferSettings(playData, standby) {
    const hiSpec = Number(playData?.quality || 0) >= 120 || Number(playData?.fps || 0) >= 90;
    const target = standby ? 4 : hiSpec ? 32 : 26;
    return {
      fastSwitchEnabled: true,
      bufferTimeAtTopQuality: target,
      // dash.js otherwise switches to a 60 second target for long videos.
      bufferTimeAtTopQualityLongForm: standby ? 4 : 60,
      stableBufferTime: standby ? 4 : hiSpec ? 26 : 22,
      bufferToKeep: standby ? 4 : 20,
      bufferPruningInterval: standby ? 10 : 20,
      stallThreshold: 0.3,
    };
  }

  function setMediaSource(videoEl, audioEl, playData, resumeTime = 0, autoplay = true, isStandby = false, excludedCodecs = [], urlRefreshed = false) {
    if (storyRace?.primary === videoEl) cancelStoryRace();
    const myGen = String(++mediaGenSeq);
    videoEl.dataset.mediaGen = myGen;
    if (isStandby) videoEl.autoplay = false;
    delete videoEl.dataset.framePrimed;
    delete videoEl.dataset.priming;
    videoEl._playMeta = playData || null;
    videoEl._playFetchedAt = Number(playData?._fetchedAt || Date.now());
    destroyDashPlayer(videoEl);
    if (audioEl) {
      delete audioEl.dataset.active;
      audioEl.pause();
      audioEl.removeAttribute("src");
      audioEl.load();
    }

    const mpdUrl = playData?.mpd_url || "";
    const rawMp4Src = playData?.proxy_url || playData?.url || "";
    const directUrl = rawMp4Src ? (rawMp4Src.startsWith("/proxy/") ? rawMp4Src : proxyVideo(rawMp4Src)) : "";

    if (playData?.mode === "dash" && mpdUrl && window.dashjs) {
      const player = window.dashjs.MediaPlayer().create();
      player.updateSettings({
        debug: { logLevel: 0 },
        streaming: {
          buffer: dashBufferSettings(playData, isStandby),
          gaps: {
            jumpGaps: true,
            jumpLargeGaps: true,
            smallGapLimit: 1.5,
            threshold: 0.3,
          },
          retryAttempts: {
            MPD: 2,
            MediaSegment: 4,
            InitializationSegment: 3,
            BitstreamSwitchingSegment: 2,
            IndexSegment: 3,
          },
          retryIntervals: {
            MPD: 400,
            MediaSegment: 350,
            InitializationSegment: 350,
            BitstreamSwitchingSegment: 350,
            IndexSegment: 350,
          },
        },
      });
      let fellBack = false;
      player.on(window.dashjs.MediaPlayer.events.ERROR, async () => {
        if (fellBack || !playData.aid || videoEl.dataset.mediaGen !== myGen) return;
        fellBack = true;
        // CRITICAL: check LIVE standby identity (a promoted standby/prev slot is now activeStoryVideo!)
        const currentlyStandby = videoEl === standbyStoryVideo || videoEl === prevStoryVideo;
        if (currentlyStandby) {
          // Don't burn connections retrying standby errors; discard cleanly
          destroyDashPlayer(videoEl);
          if (videoEl === standbyStoryVideo) {
            standbyStoryAid = "";
            standbyStoryQn = 0;
            standbyStoryFetchedAt = 0;
          } else if (videoEl === prevStoryVideo) {
            prevStoryAid = "";
            prevStoryQn = 0;
            prevStoryFetchedAt = 0;
          }
          return;
        }
        const wasPlaying = !videoEl.paused || autoplay;
        const curPos = Math.max(resumeTime, videoEl.currentTime || 0);
        destroyDashPlayer(videoEl);

        // First: if CDN URL may have expired during long pause/idle, refresh /api/playurl with SAME quality & codec!
        const ageMs = Date.now() - (videoEl._playFetchedAt || 0);
        if (!urlRefreshed && (ageMs > 5 * 60 * 1000 || (excludedCodecs || []).length === 0)) {
          const freshRes = await apiGet(buildPlayUrl(playData.aid, playData.cid, state.quality, "", null, playData.ep_id || ""));
          if (videoEl.dataset.mediaGen !== myGen) return;
          if (freshRes.code === 0 && freshRes.data?.mode === "dash" && freshRes.data?.mpd_url) {
            freshRes.data._fetchedAt = Date.now();
            if (videoEl === $("mainVideo")) {
              populateQualitySelect($("playerQualitySelect"), freshRes.data);
              populateAudioSelect($("playerAudioSelect"), freshRes.data);
            } else if (videoEl === activeStoryVideo) {
              populateQualitySelect($("storyQualitySelect"), freshRes.data);
              populateAudioSelect($("storyAudioSelect"), freshRes.data);
            }
            setMediaSource(videoEl, audioEl, freshRes.data, curPos, wasPlaying, false, excludedCodecs, true);
            return;
          }
        }

        // If Hi-Res FLAC or Dolby Atmos failed in MSE, retry SAME video quality with 192K AAC first!
        const curAqn = Number(playData.audio_quality || 0);
        if ((curAqn === 30251 || curAqn === 30250) && !videoEl.dataset.audioRetried) {
          videoEl.dataset.audioRetried = "1";
          const aRetry = await apiGet(buildPlayUrl(playData.aid, playData.cid, state.quality, "", 30280, playData.ep_id || ""));
          if (videoEl.dataset.mediaGen !== myGen) return;
          if (aRetry.code === 0 && aRetry.data?.mode === "dash" && aRetry.data?.mpd_url) {
            aRetry.data._fetchedAt = Date.now();
            if (videoEl === $("mainVideo")) {
              populateQualitySelect($("playerQualitySelect"), aRetry.data);
              populateAudioSelect($("playerAudioSelect"), aRetry.data);
            } else if (videoEl === activeStoryVideo) {
              populateQualitySelect($("storyQualitySelect"), aRetry.data);
              populateAudioSelect($("storyAudioSelect"), aRetry.data);
            }
            setMediaSource(videoEl, audioEl, aRetry.data, curPos, wasPlaying, false, excludedCodecs, true);
            return;
          }
        }
        // Smart codec/CDN failover: try alternate codecs (e.g. AV1 -> HEVC -> AVC) at the SAME 4K 120fps quality before downgrading!
        const nextExcluded = Array.isArray(excludedCodecs) ? [...excludedCodecs] : [];
        if (playData.codecid && !nextExcluded.includes(playData.codecid)) {
          nextExcluded.push(playData.codecid);
        }
        if (nextExcluded.length <= 2) {
          const exParam = nextExcluded.length ? `&exclude_codecs=${encodeURIComponent(nextExcluded.join(","))}` : "";
          const retryRes = await apiGet(buildPlayUrl(playData.aid, playData.cid, state.quality, exParam, null, playData.ep_id || ""));
          if (videoEl.dataset.mediaGen !== myGen) return;
          if (retryRes.code === 0 && retryRes.data?.mode === "dash" && retryRes.data?.mpd_url) {
            retryRes.data._fetchedAt = Date.now();
            if (videoEl === $("mainVideo")) {
              populateQualitySelect($("playerQualitySelect"), retryRes.data);
              populateAudioSelect($("playerAudioSelect"), retryRes.data);
            } else if (videoEl === activeStoryVideo) {
              populateQualitySelect($("storyQualitySelect"), retryRes.data);
              populateAudioSelect($("storyAudioSelect"), retryRes.data);
            }
            setMediaSource(videoEl, audioEl, retryRes.data, curPos, wasPlaying, false, nextExcluded, true);
            return;
          }
        }
        const epFb = playData.ep_id ? `&ep_id=${encodeURIComponent(playData.ep_id)}` : "";
        const fb = await apiGet(`/api/playurl?aid=${playData.aid}&cid=${playData.cid || ""}${epFb}&qn=80&force_mp4=1`);
        if (videoEl.dataset.mediaGen !== myGen) return;
        if (fb.code === 0 && fb.data?.url) {
          fb.data._fetchedAt = Date.now();
          if (videoEl === $("mainVideo")) populateQualitySelect($("playerQualitySelect"), fb.data);
          else if (videoEl === activeStoryVideo) populateQualitySelect($("storyQualitySelect"), fb.data);
          setMediaSource(videoEl, audioEl, fb.data, curPos, wasPlaying, false, [7, 12, 13], true);
        }
      });
      const srcWithTime = resumeTime > 0.3 ? `${mpdUrl}#t=${Math.floor(resumeTime)}` : mpdUrl;
      player.initialize(videoEl, srcWithTime, autoplay);
      dashPlayers.set(videoEl, player);
      return;
    }

    // Progressive MP4 fallback
    videoEl.src = directUrl;
    if (resumeTime > 0.3) {
      const onMeta = () => {
        videoEl.removeEventListener("loadedmetadata", onMeta);
        if (videoEl.dataset.mediaGen !== myGen) return;
        try {
          videoEl.currentTime = Math.min(resumeTime, Math.max(0, (videoEl.duration || resumeTime) - 0.5));
        } catch {}
        if (autoplay) videoEl.play().catch(() => {});
      };
      videoEl.addEventListener("loadedmetadata", onMeta);
    } else if (autoplay) {
      videoEl.play().catch(() => {});
    }
  }

  function clearMediaSource(videoEl, audioEl) {
    // Invalidate metadata listeners and in-flight DASH fallback requests before teardown.
    delete videoEl.dataset.mediaGen;
    delete videoEl.dataset.framePrimed;
    delete videoEl.dataset.priming;
    videoEl._playMeta = null;
    destroyDashPlayer(videoEl);
    videoEl.pause();
    videoEl.removeAttribute("src");
    videoEl.load();
    if (audioEl) {
      delete audioEl.dataset.active;
      audioEl.pause();
      audioEl.removeAttribute("src");
      audioEl.load();
    }
  }

  const QN_LABELS = {
    127: "8K 超高清",
    126: "杜比视界",
    125: "HDR 真彩",
    120: "4K 超清",
    116: "1080P 60帧",
    112: "1080P 高码率",
    80: "1080P 高清",
    64: "720P 高清",
    32: "480P 清晰",
    16: "360P 流畅",
  };

  function populateQualitySelect(selectEl, playData) {
    if (!selectEl || !playData) return;
    const acceptQ = playData.accept_quality || [];
    const acceptD = playData.accept_description || [];
    const availSet = new Set((playData.available_qualities || []).map(Number));
    const qFpsMap = playData.quality_fps || {};
    const currentQ = Number(playData.quality || state.quality);

    if (acceptQ.length === 0) {
      selectEl.innerHTML = `<option value="${currentQ}">${QN_LABELS[currentQ] || currentQ + "P"}</option>`;
      return;
    }

    selectEl.innerHTML = acceptQ
      .map((q, idx) => {
        const qNum = Number(q);
        let label = acceptD[idx] || QN_LABELS[qNum] || `${qNum}P`;
        const tierFps = Number(qFpsMap[String(qNum)] || 0);
        if (tierFps >= 120 && !label.includes("120")) {
          label = `${label} 120帧`;
        } else if (tierFps >= 60 && qNum >= 120 && !label.includes("60")) {
          label = `${label} 60帧`;
        }
        const unlocked = availSet.size === 0 || availSet.has(qNum);
        const suffix = unlocked ? "" : (state.loggedIn ? " (大会员)" : " (需登录)");
        return `<option value="${qNum}" ${qNum === currentQ ? "selected" : ""}>${escapeHtml(label + suffix)}</option>`;
      })
      .join("");
    selectEl.value = String(currentQ);
  }

  function fmtAudioBitrate(bw) {
    const n = Number(bw || 0);
    if (!n) return "";
    if (n >= 1000000) return `${(n / 1000000).toFixed(2)}Mbps`;
    return `${Math.round(n / 1000)}kbps`;
  }

  function populateAudioSelect(selectEl, playData) {
    if (!selectEl) return;
    const audios = Array.isArray(playData?.available_audios) ? playData.available_audios : [];
    const curId = Number(playData?.audio_quality || 0);
    selectEl.classList.remove("is-hires", "is-dolby");

    if (!audios.length) {
      selectEl.innerHTML = `<option value="0">标准音质</option>`;
      selectEl.value = "0";
      selectEl.title = "当前为标准音质";
      return;
    }

    selectEl.innerHTML = audios
      .map((a) => {
        const bwTxt = fmtAudioBitrate(a.bandwidth);
        const text = a.is_hires || a.is_dolby ? `${a.label}${bwTxt ? ` (${bwTxt})` : ""}` : a.label;
        return `<option value="${a.id}" ${Number(a.id) === curId ? "selected" : ""}>${escapeHtml(text)}</option>`;
      })
      .join("");
    selectEl.value = String(curId || audios[0].id);

    const active = audios.find((a) => Number(a.id) === curId) || audios[0];
    if (active?.is_hires) selectEl.classList.add("is-hires");
    else if (active?.is_dolby) selectEl.classList.add("is-dolby");
    const bw = fmtAudioBitrate(active?.bandwidth);
    selectEl.title = `当前音质: ${active?.label || "标准"}${bw ? ` · ${bw}` : ""}${active?.codecs ? ` (${active.codecs})` : ""}`;
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------
  function proxyImg(url, thumb = "") {
    if (!url) return "";
    let fixed = url.startsWith("//") ? "https:" + url : url.replace(/^http:\/\//, "https://");
    if (thumb && fixed.includes("hdslb.com") && !fixed.includes("@")) {
      fixed += thumb;
    }
    return `${state.imgOrigin || ""}/proxy/img?url=${encodeURIComponent(fixed)}`;
  }

  function proxyVideo(url) {
    return `/proxy/video?url=${encodeURIComponent(url)}`;
  }

  async function apiGet(path) {
    try {
      const res = await fetch(path);
      return await res.json();
    } catch (e) {
      return { code: -999, message: "本地服务连接异常，请稍后重试" };
    }
  }

  async function apiPost(path, body) {
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
      });
      return await res.json();
    } catch (e) {
      return { code: -999, message: "本地服务连接异常，请稍后重试" };
    }
  }

  function reportHistoryNow(aid, cid, progress = 0) {
    if (!state.loggedIn || !aid || !cid) return;
    apiPost("/api/history/report", {
      aid: String(aid),
      cid: String(cid),
      progress: Math.max(0, Math.floor(progress || 0)),
    }).catch(() => {});
  }

  function startHistoryHeartbeat(getContext) {
    stopHistoryHeartbeat();
    const ctx0 = getContext();
    if (ctx0) reportHistoryNow(ctx0.aid, ctx0.cid, ctx0.progress || 1);
    state.historyTimer = setInterval(() => {
      const ctx = getContext();
      if (ctx && !ctx.paused) {
        reportHistoryNow(ctx.aid, ctx.cid, ctx.progress);
      }
    }, 15000);
  }

  function stopHistoryHeartbeat() {
    if (state.historyTimer) {
      clearInterval(state.historyTimer);
      state.historyTimer = null;
    }
  }

  const FULLSCREEN_OVERLAY_IDS = [
    "favModal",
    "shareModal",
    "imageViewerModal",
    "dmSettingsPanel",
    "emotePickerPopover",
    "loginModal",
    "toastContainer",
  ];

  let appFullscreenEl = null;

  function notifyAppFullscreenChange() {
    syncFullscreenOverlays();
    document.dispatchEvent(new CustomEvent("appfullscreenchange"));
    const doResizeAll = () => {
      if (mainDanmaku) mainDanmaku.resize();
      if (storyDanmaku) storyDanmaku.resize();
      if (liveDanmaku) liveDanmaku.resize();
      if (mainUpscaler) mainUpscaler.resize();
      if (storyUpscaler) storyUpscaler.resize();
      if (liveUpscaler) liveUpscaler.resize();
    };
    setTimeout(doResizeAll, 60);
    setTimeout(doResizeAll, 260);
  }

  async function enterAppFullscreen(el) {
    if (!el) return;
    if (state.phoneMode) {
      await exitPhoneStoryMode(true);
    }
    if (appFullscreenEl && appFullscreenEl !== el) {
      appFullscreenEl.classList.remove("app-fullscreen");
    }
    appFullscreenEl = el;
    el.classList.add("app-fullscreen");
    document.body.classList.add("is-app-fullscreen");
    notifyAppFullscreenChange();
    const res = await apiPost("/api/window/fullscreen", { enabled: true }).catch(() => null);
    if (!res || res.code !== 0 || !res.data?.supported) {
      // Fallback only if not on Windows native host
      el.requestFullscreen?.().catch(() => {});
    }
    notifyAppFullscreenChange();
  }

  async function exitAppFullscreen() {
    const hadAppFs = Boolean(appFullscreenEl);
    if (appFullscreenEl) {
      appFullscreenEl.classList.remove("app-fullscreen");
      appFullscreenEl = null;
    }
    document.body.classList.remove("is-app-fullscreen");
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    if (hadAppFs) {
      await apiPost("/api/window/fullscreen", { enabled: false }).catch(() => {});
      notifyAppFullscreenChange();
    }
  }

  function syncPhoneModeUI() {
    setStoryInfoOpen(false);
    document.body.classList.toggle("is-phone-mode", state.phoneMode);
    $("storyPhoneModeBtn")?.classList.toggle("active-ctrl", state.phoneMode);
    $("phoneTopmostBtn")?.classList.toggle("active", state.phoneTopmost);
    const drawerOpen = !$("storyCommentDrawer")?.classList.contains("hidden");
    $("phoneDrawerScrim")?.classList.toggle("hidden", !drawerOpen);
    if (state.phoneMode) setStoryClean(false);
    const doResize = () => {
      if (storyDanmaku) storyDanmaku.resize();
      if (storyUpscaler) storyUpscaler.resize();
    };
    setTimeout(doResize, 80);
    setTimeout(doResize, 260);
  }

  async function enterPhoneStoryMode() {
    if (appFullscreenEl || document.fullscreenElement) {
      await exitAppFullscreen();
    }
    if (state.playerOpen) closePlayer();
    if (state.liveOpen) closeLivePlayer();
    if (state.view !== "story") {
      switchView("story");
    }
    state.phoneMode = true;
    $("storySettingsPopover")?.classList.add("hidden");
    syncPhoneModeUI();
    syncStoryVideoOrientation();
    const res = await apiPost("/api/window/phone_mode", {
      enabled: true,
      always_on_top: state.phoneTopmost,
    }).catch(() => null);
    if (res && res.code === 0 && res.data) {
      state.phoneTopmost = Boolean(res.data.topmost);
      syncPhoneModeUI();
    }
  }

  async function exitPhoneStoryMode(silent = false) {
    if (!state.phoneMode) return;
    state.phoneMode = false;
    $("storySettingsPopover")?.classList.add("hidden");
    syncPhoneModeUI();
    await apiPost("/api/window/phone_mode", { enabled: false }).catch(() => {});
    syncPhoneModeUI();
    if (!silent) toast("已退出小屏模式");
  }

  function togglePhoneStoryMode() {
    if (state.phoneMode) exitPhoneStoryMode();
    else enterPhoneStoryMode();
  }

  async function togglePhoneTopmost() {
    state.phoneTopmost = !state.phoneTopmost;
    localStorage.setItem("bili_phone_topmost", state.phoneTopmost ? "1" : "0");
    syncPhoneModeUI();
    const res = await apiPost("/api/window/topmost", { enabled: state.phoneTopmost }).catch(() => null);
    if (res && res.code === 0) {
      toast(state.phoneTopmost ? "小屏已置顶" : "已取消窗口置顶");
    }
  }

  function syncStoryVideoOrientation(videoEl = null) {
    const wrap = $("storyVideoWrap");
    if (!wrap) return;
    const v = videoEl || getStoryVideo();
    let isVert = false;
    if (v && v.videoWidth > 0 && v.videoHeight > 0) {
      isVert = v.videoHeight > v.videoWidth * 1.1;
    } else if (!videoEl || v === activeStoryVideo) {
      const cur = state.storyList[state.storyIndex];
      const dim = cur?.dimension;
      if (dim && dim.width > 0 && dim.height > 0) {
        isVert = dim.height > dim.width * 1.1;
      } else {
        isVert = true;
      }
    }
    if (v) v.classList.toggle("is-vertical-video", isVert);
    if (!videoEl || v === activeStoryVideo) {
      wrap.classList.toggle("is-vertical-video", isVert);
      const stage = $("storyStage");
      const dim = state.storyList[state.storyIndex]?.dimension;
      const aspect = v?.videoWidth / v?.videoHeight || dim?.width / dim?.height || 9 / 16;
      stage.classList.toggle("portrait-stage", isVert && aspect <= .75);
      stage.style.setProperty?.("--story-aspect", String(aspect));
    }
  }

  // ------------------------------------------------------------------
  // Multilingual Subtitles Engine (Single & Dual-Language CC / AI Subtitles)
  // ------------------------------------------------------------------
  const subtitleCache = new Map();
  const subPlayers = {
    main: { seq: 0, aid: "", cid: "", tracks: [], primaryId: "", secondaryId: "", primaryCues: [], secondaryCues: [], lastPIdx: -2, lastSIdx: -2 },
    story: { seq: 0, aid: "", cid: "", tracks: [], primaryId: "", secondaryId: "", primaryCues: [], secondaryCues: [], lastPIdx: -2, lastSIdx: -2 },
  };

  function saveSubPrefs() {
    localStorage.setItem("bili_sub_enabled", state.sub.enabled ? "1" : "0");
    localStorage.setItem("bili_sub_lan", state.sub.prefLan || "");
    localStorage.setItem("bili_sub_size", state.sub.size || "md");
    localStorage.setItem("bili_sub_bg", state.sub.bg ? "1" : "0");
  }

  function applySubtitleStylePrefs() {
    const szCls = `sub-sz-${state.sub.size || "md"}`;
    for (const ovId of ["mainSubtitleOverlay", "storySubtitleOverlay"]) {
      const ov = $(ovId);
      if (!ov) continue;
      ov.classList.remove("sub-sz-sm", "sub-sz-md", "sub-sz-lg");
      ov.classList.add(szCls);
      ov.classList.toggle("sub-no-bg", !state.sub.bg);
    }
    document.querySelectorAll("#mainSubSizeGroup .sub-size-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.size === (state.sub.size || "md"));
    });
    const bgBtn = $("mainSubBgToggle");
    if (bgBtn) {
      bgBtn.classList.toggle("active-ctrl", state.sub.bg);
      bgBtn.textContent = state.sub.bg ? "开启" : "关闭";
    }
  }

  function findCueIndex(cues, t) {
    if (!cues || !cues.length) return -1;
    let lo = 0;
    let hi = cues.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].from <= t) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (ans >= 0 && t <= cues[ans].to) return ans;
    return -1;
  }

  function clearSubtitleDisplay(which) {
    const ov = $(which === "main" ? "mainSubtitleOverlay" : "storySubtitleOverlay");
    const pEl = $(which === "main" ? "mainSubPrimary" : "storySubPrimary");
    const sEl = $(which === "main" ? "mainSubSecondary" : "storySubSecondary");
    if (pEl) pEl.textContent = "";
    if (sEl) {
      sEl.textContent = "";
      sEl.classList.add("hidden");
    }
    if (ov) ov.classList.add("hidden");
    subPlayers[which].lastPIdx = -2;
    subPlayers[which].lastSIdx = -2;
  }

  function renderSubtitleAt(which, currentTime) {
    const sp = subPlayers[which];
    if (!sp || !sp.primaryId || !sp.primaryCues.length) {
      if (sp && sp.lastPIdx !== -2) clearSubtitleDisplay(which);
      return;
    }
    const pIdx = findCueIndex(sp.primaryCues, currentTime);
    const sIdx = sp.secondaryId && sp.secondaryCues.length ? findCueIndex(sp.secondaryCues, currentTime) : -1;
    if (pIdx === sp.lastPIdx && sIdx === sp.lastSIdx) return;
    sp.lastPIdx = pIdx;
    sp.lastSIdx = sIdx;

    const ov = $(which === "main" ? "mainSubtitleOverlay" : "storySubtitleOverlay");
    const pEl = $(which === "main" ? "mainSubPrimary" : "storySubPrimary");
    const sEl = $(which === "main" ? "mainSubSecondary" : "storySubSecondary");
    if (!ov || !pEl || !sEl) return;

    const pText = pIdx >= 0 ? sp.primaryCues[pIdx].content : "";
    const sText = sIdx >= 0 ? sp.secondaryCues[sIdx].content : "";

    if (!pText && !sText) {
      ov.classList.add("hidden");
      return;
    }
    if (pText) {
      pEl.textContent = pText;
      pEl.classList.remove("hidden");
    } else {
      pEl.textContent = "";
      pEl.classList.add("hidden");
    }
    if (sText) {
      sEl.textContent = sText;
      sEl.classList.remove("hidden");
    } else {
      sEl.textContent = "";
      sEl.classList.add("hidden");
    }
    ov.classList.remove("hidden");
  }

  async function fetchSubtitleCues(url) {
    if (!url) return [];
    if (subtitleCache.has(url)) return subtitleCache.get(url);
    const res = await apiGet(`/api/subtitle/content?url=${encodeURIComponent(url)}`);
    const body = res.code === 0 && Array.isArray(res.data?.body) ? res.data.body : [];
    if (body.length) {
      subtitleCache.set(url, body);
      if (subtitleCache.size > 40) {
        const firstKey = subtitleCache.keys().next().value;
        subtitleCache.delete(firstKey);
      }
    }
    return body;
  }

  function formatSubLabel(track) {
    if (!track) return "";
    return track.is_ai && !track.lan_doc.includes("AI") && !track.lan_doc.includes("自动")
      ? `${track.lan_doc} (AI)`
      : track.lan_doc;
  }

  function syncSubtitleControls(which) {
    const sp = subPlayers[which];
    const hasTracks = sp.tracks.length > 0;
    const activePrimary = sp.tracks.find((t) => t.id === sp.primaryId) || null;

    if (which === "main") {
      const btn = $("mainSubtitleBtn");
      if (btn) {
        btn.classList.toggle("active", Boolean(activePrimary));
        btn.classList.toggle("no-sub", !hasTracks);
        if (activePrimary) {
          const shortName = activePrimary.lan_doc.replace(/（.*?）|\(.*?\)/g, "").slice(0, 4) || "开";
          btn.textContent = sp.secondaryId ? `双语` : `字幕 ${shortName}`;
        } else {
          btn.textContent = hasTracks ? "字幕" : "无字幕";
        }
      }
      const listEl = $("mainSubTrackList");
      if (listEl) {
        if (!hasTracks) {
          listEl.innerHTML = `<div class="sub-empty-tip">${state.loggedIn ? "当前视频暂无可用字幕" : "当前暂无字幕（登录后可获取 AI 多语字幕）"}</div>`;
        } else {
          const items = [
            `<button class="sub-track-item ${!sp.primaryId ? "active" : ""}" data-sub-id=""><span>关闭字幕</span></button>`,
            ...sp.tracks.map(
              (t) =>
                `<button class="sub-track-item ${sp.primaryId === t.id ? "active" : ""}" data-sub-id="${escapeHtml(t.id)}"><span>${escapeHtml(t.lan_doc)}</span>${t.is_ai ? '<span class="sub-track-tag">AI</span>' : '<span class="sub-track-tag">官方</span>'}</button>`
            ),
          ];
          listEl.innerHTML = items.join("");
          listEl.querySelectorAll(".sub-track-item").forEach((el) => {
            el.onclick = () => selectSubtitleTrack("main", el.dataset.subId || "", true);
          });
        }
      }
      const secRow = $("mainSubSecondRow");
      const secSel = $("mainSubSecondSelect");
      if (secRow && secSel) {
        secRow.classList.toggle("hidden", sp.tracks.length < 2);
        secSel.innerHTML =
          `<option value="">关闭</option>` +
          sp.tracks
            .filter((t) => t.id !== sp.primaryId)
            .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(formatSubLabel(t))}</option>`)
            .join("");
        secSel.value = sp.secondaryId || "";
      }
    } else {
      const sel = $("storySubtitleSelect");
      if (sel) {
        if (!hasTracks) {
          sel.innerHTML = `<option value="">无可用字幕</option>`;
          sel.value = "";
        } else {
          sel.innerHTML =
            `<option value="">关闭</option>` +
            sp.tracks
              .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(formatSubLabel(t))}</option>`)
              .join("");
          sel.value = sp.primaryId || "";
        }
      }
      const secRow = $("storySubSecondRow");
      const secSel = $("storySubtitleSubSelect");
      if (secRow && secSel) {
        secRow.classList.toggle("hidden", sp.tracks.length < 2);
        secSel.innerHTML =
          `<option value="">关闭</option>` +
          sp.tracks
            .filter((t) => t.id !== sp.primaryId)
            .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(formatSubLabel(t))}</option>`)
            .join("");
        secSel.value = sp.secondaryId || "";
      }
      const pBtn = $("phoneSubtitleBtn");
      if (pBtn) {
        pBtn.classList.toggle("active", Boolean(activePrimary));
        pBtn.classList.toggle("no-sub", !hasTracks);
        pBtn.title = hasTracks
          ? (activePrimary ? `字幕已开：${formatSubLabel(activePrimary)} (点击开关)` : "点击开启多语字幕 (C)")
          : "当前视频暂无可用字幕";
      }
    }
  }

  async function selectSubtitleTrack(which, trackId, savePref = false) {
    const sp = subPlayers[which];
    if (!sp) return;
    const seq = sp.seq;
    sp.primaryId = trackId || "";
    if (sp.secondaryId === sp.primaryId) {
      sp.secondaryId = "";
      sp.secondaryCues = [];
    }
    if (!sp.primaryId) {
      sp.primaryCues = [];
      sp.secondaryId = "";
      sp.secondaryCues = [];
      clearSubtitleDisplay(which);
      if (savePref) {
        state.sub.enabled = false;
        saveSubPrefs();
      }
      syncSubtitleControls(which);
      return;
    }
    const track = sp.tracks.find((t) => t.id === sp.primaryId);
    if (!track) return;
    if (savePref) {
      state.sub.enabled = true;
      state.sub.prefLan = track.lan || "";
      saveSubPrefs();
    }
    syncSubtitleControls(which);
    const cues = await fetchSubtitleCues(track.url);
    if (sp.seq !== seq || sp.primaryId !== track.id) return;
    sp.primaryCues = cues;
    sp.lastPIdx = -2;
    const v = which === "main" ? $("mainVideo") : getStoryVideo();
    if (v) renderSubtitleAt(which, v.currentTime || 0);
  }

  async function selectSecondarySubtitleTrack(which, trackId) {
    const sp = subPlayers[which];
    if (!sp) return;
    const seq = sp.seq;
    sp.secondaryId = trackId || "";
    if (!sp.secondaryId) {
      sp.secondaryCues = [];
      sp.lastSIdx = -2;
      const v = which === "main" ? $("mainVideo") : getStoryVideo();
      if (v) renderSubtitleAt(which, v.currentTime || 0);
      syncSubtitleControls(which);
      return;
    }
    if (!sp.primaryId && sp.tracks.length) {
      const firstOther = sp.tracks.find((t) => t.id !== sp.secondaryId) || sp.tracks[0];
      await selectSubtitleTrack(which, firstOther.id, true);
    }
    const track = sp.tracks.find((t) => t.id === sp.secondaryId);
    if (!track) return;
    syncSubtitleControls(which);
    const cues = await fetchSubtitleCues(track.url);
    if (sp.seq !== seq || sp.secondaryId !== track.id) return;
    sp.secondaryCues = cues;
    sp.lastSIdx = -2;
    const v = which === "main" ? $("mainVideo") : getStoryVideo();
    if (v) renderSubtitleAt(which, v.currentTime || 0);
  }

  function toggleSubtitleQuick(which) {
    const sp = subPlayers[which];
    if (!sp || !sp.tracks.length) {
      toast(state.loggedIn ? "当前视频暂无可用字幕" : "当前暂无字幕，扫码登录后可获取更多 AI 多语字幕");
      return;
    }
    if (sp.primaryId) {
      selectSubtitleTrack(which, "", true);
      toast("字幕已关闭");
    } else {
      const pref = pickPreferredSubtitle(sp.tracks);
      selectSubtitleTrack(which, pref.id, true);
      toast(`已开启字幕：${formatSubLabel(pref)}`);
    }
  }

  function pickPreferredSubtitle(tracks) {
    if (!tracks || !tracks.length) return null;
    const pref = (state.sub.prefLan || "").toLowerCase();
    if (pref) {
      const exact = tracks.find((t) => t.lan.toLowerCase() === pref);
      if (exact) return exact;
      const base = pref.replace(/^ai-/, "").split("-")[0];
      const near = tracks.find((t) => t.lan.toLowerCase().includes(base));
      if (near) return near;
    }
    return tracks[0];
  }

  async function loadSubtitlesFor(which, aid, cid, isStillCurrent = null) {
    const sp = subPlayers[which];
    if (!sp) return;
    const mySeq = ++sp.seq;
    sp.aid = String(aid || "");
    sp.cid = String(cid || "");
    sp.tracks = [];
    sp.primaryId = "";
    sp.secondaryId = "";
    sp.primaryCues = [];
    sp.secondaryCues = [];
    clearSubtitleDisplay(which);
    syncSubtitleControls(which);

    if (!aid || !cid) return;
    const res = await apiGet(`/api/subtitles?aid=${encodeURIComponent(aid)}&cid=${encodeURIComponent(cid)}`);
    if (sp.seq !== mySeq) return;
    if (isStillCurrent && !isStillCurrent()) return;
    if (which === "main" && (!state.playerOpen || String(state.playerCid) !== String(cid))) return;

    const tracks = res.code === 0 && Array.isArray(res.data?.tracks) ? res.data.tracks : [];
    sp.tracks = tracks;
    syncSubtitleControls(which);
    if (tracks.length && state.sub.enabled) {
      const best = pickPreferredSubtitle(tracks);
      if (best) {
        await selectSubtitleTrack(which, best.id, false);
      }
    }
  }

  function toggleStageFullscreen(el) {
    if (!el) return;
    if (appFullscreenEl || document.fullscreenElement) {
      exitAppFullscreen();
    } else {
      enterAppFullscreen(el);
    }
  }

  function syncFullscreenOverlays() {
    const host = document.fullscreenElement || document.body;
    for (const id of FULLSCREEN_OVERLAY_IDS) {
      const el = $(id);
      if (el && el.parentElement !== host) {
        host.appendChild(el);
      }
    }
  }

  function toast(msg) {
    syncFullscreenOverlays();
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    $("toastContainer").appendChild(el);
    setTimeout(() => {
      el.classList.add("leaving");
      setTimeout(() => el.remove(), 260);
    }, 2400);
  }

  function fmtNum(n) {
    const v = Number(n || 0);
    if (Number.isNaN(v)) return String(n || "");
    if (v >= 10000) return (v / 10000).toFixed(1) + "万";
    return String(v);
  }

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? "0" : ""}${r}`;
  }

  function fmtVideoPubDate(ts, fallbackText = "") {
    const sec = Number(ts || 0);
    if (!sec) {
      const fb = String(fallbackText || "").trim();
      return { short: fb, full: fb };
    }
    const d = new Date(sec * 1000);
    if (Number.isNaN(d.getTime())) {
      const fb = String(fallbackText || "").trim();
      return { short: fb, full: fb };
    }
    const pad = (n) => String(n).padStart(2, "0");
    const y = d.getFullYear();
    const mo = pad(d.getMonth() + 1);
    const da = pad(d.getDate());
    const hh = pad(d.getHours());
    const mm = pad(d.getMinutes());
    const full = `${y}-${mo}-${da} ${hh}:${mm}`;
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - d.getTime()) / 1000);
    let short = "";
    if (diffSec < 60 && diffSec >= -60) short = "刚刚";
    else if (diffSec > 0 && diffSec < 3600) short = `${Math.floor(diffSec / 60)}分钟前`;
    else if (diffSec > 0 && diffSec < 86400) short = `${Math.floor(diffSec / 3600)}小时前`;
    else if (diffSec > 0 && diffSec < 86400 * 7) short = `${Math.floor(diffSec / 86400)}天前`;
    else if (y === now.getFullYear()) short = `${mo}-${da}`;
    else short = `${y}-${mo}-${da}`;
    return { short, full };
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function syncDanmakuUI() {
    const dm = state.dm;
    localStorage.setItem("bili_dm_cfg", JSON.stringify(dm));
    const engineCfg = {
      enabled: dm.enabled,
      opacity: dm.opacity / 100,
      fontScale: dm.fontScale / 100,
      areaRatio: dm.areaRatio,
      speedScale: dm.speedScale / 100,
      maxActive: dm.maxActive,
      blockScroll: dm.blockScroll,
      blockTop: dm.blockTop,
      blockBottom: dm.blockBottom,
      blockColor: dm.blockColor,
    };
    if (mainDanmaku) mainDanmaku.setConfig(engineCfg);
    if (storyDanmaku) storyDanmaku.setConfig(engineCfg);
    if (liveDanmaku) liveDanmaku.setConfig(engineCfg);

    $("mainDanmakuToggle").classList.toggle("active", dm.enabled);
    $("mainDanmakuToggle").textContent = dm.enabled ? "弹幕 开" : "弹幕 关";
    if ($("liveDanmakuToggle")) {
      $("liveDanmakuToggle").classList.toggle("active", dm.enabled);
      $("liveDanmakuToggle").textContent = dm.enabled ? "弹幕 开" : "弹幕 关";
    }
    $("storyDanmakuBtn").classList.toggle("active-ctrl", dm.enabled);
    $("storyDanmakuBtn").setAttribute("aria-pressed", String(dm.enabled));
    $("phoneDanmakuBtn")?.classList.toggle("active", dm.enabled);

    // Sync settings panel controls
    $("dmOpacityRange").value = String(dm.opacity);
    $("dmOpacityVal").textContent = `${dm.opacity}%`;
    $("dmFontRange").value = String(dm.fontScale);
    $("dmFontVal").textContent = `${dm.fontScale}%`;
    $("dmSpeedRange").value = String(dm.speedScale);
    $("dmSpeedVal").textContent = `${(dm.speedScale / 100).toFixed(1)}x`;

    document.querySelectorAll(".dm-shield-btn").forEach((btn) => {
      btn.classList.toggle("blocked", Boolean(dm[btn.dataset.shield]));
    });
    document.querySelectorAll("#dmAreaGroup .dm-seg-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.area) === Number(dm.areaRatio));
    });
    document.querySelectorAll("#dmDensityGroup .dm-seg-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.max) === Number(dm.maxActive));
    });
  }

  function toggleDmSettingsPanel(anchorEl) {
    const panel = $("dmSettingsPanel");
    if (!panel.classList.contains("hidden") && panel._anchor === anchorEl) {
      panel.classList.add("hidden");
      panel._anchor = null;
      return;
    }
    panel._anchor = anchorEl;
    panel.classList.remove("hidden");
    const rect = anchorEl.getBoundingClientRect();
    const pw = panel.offsetWidth || 312;
    const ph = panel.offsetHeight || 360;
    const left = Math.min(window.innerWidth - pw - 14, Math.max(14, rect.left + rect.width / 2 - pw / 2));
    // Prefer opening above anchor if near bottom of screen, otherwise below
    let top = rect.top - ph - 10;
    if (top < 14) top = Math.min(window.innerHeight - ph - 14, rect.bottom + 10);
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }

  // ------------------------------------------------------------------
  // Theme, Font Scale, Auto Home Text Contrast & User Status
  // ------------------------------------------------------------------
  let bgSampleCache = { key: "", meanLum: 0.12, stdLum: 0.05 };
  let autoContrastSeq = 0;

  function applyFontScale() {
    const clamped = Math.min(145, Math.max(90, Math.round(Number(state.fontScale) || 110)));
    state.fontScale = clamped;
    document.documentElement.style.setProperty("--ui-font-scale", String((clamped / 100).toFixed(3)));
    localStorage.setItem("bili_font_scale_v2", String(clamped));
    const range = $("setFontScaleRange");
    const valEl = $("setFontScaleVal");
    if (range) range.value = String(clamped);
    if (valEl) valEl.textContent = `${clamped}%`;
    document.querySelectorAll("#setFontPresets .settings-preset-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.scale) === clamped);
    });
  }

  function applyAutoHomeContrast() {
    const root = document.documentElement;
    const statusEl = $("setAutoContrastStatus");
    const sw = $("setAutoContrastSwitch");
    localStorage.setItem("bili_auto_contrast", state.autoContrast ? "1" : "0");
    if (sw) sw.classList.toggle("on", state.autoContrast);

    if (!state.autoContrast) {
      root.removeAttribute("data-auto-contrast");
      if (statusEl) statusEl.textContent = "已关闭 · 使用主题默认文字与卡片配色";
      return;
    }

    const bg = state.bg || DEFAULT_BG_CFG;
    const isLight = state.theme === "light";
    const dimAlpha = Math.min(1, Math.max(0, Number(bg.dim || 0) / 100));
    const blurAmt = Math.max(0, Number(bg.blur || 0));

    const applyFromStats = (meanLum, stdLum, sourceLabel) => {
      const scrimLum = isLight ? 0.95 : 0.03;
      const effLum = meanLum * (1 - dimAlpha) + scrimLum * dimAlpha;
      const effBusy = stdLum * (1 - dimAlpha) * (1 - Math.min(0.65, blurAmt / 36));
      let mode = "";
      let desc = "";

      if (bg.preset === "default") {
        mode = "";
        desc = isLight
          ? "浅色默认外观 · 当前对比度良好"
          : "深色默认外观 · 当前对比度良好";
      } else if (!isLight) {
        if (effLum > 0.28 || effBusy > 0.14) {
          mode = "high-dark";
          desc = `${sourceLabel}偏亮或画面较复杂（亮度 ${Math.round(effLum * 100)}%）· 已自动强力增强首页文字与卡片对比度`;
        } else {
          mode = "boost-dark";
          desc = `${sourceLabel}已启用（亮度 ${Math.round(effLum * 100)}%）· 已自动微调深色文字清晰度`;
        }
      } else {
        if (effLum < 0.68 || effBusy > 0.14) {
          mode = "high-light";
          desc = `${sourceLabel}偏暗或画面较复杂（亮度 ${Math.round(effLum * 100)}%）· 已自动强力增强浅色文字与卡片对比度`;
        } else {
          mode = "boost-light";
          desc = `${sourceLabel}已启用（亮度 ${Math.round(effLum * 100)}%）· 已自动微调浅色可读性`;
        }
      }

      if (mode) root.setAttribute("data-auto-contrast", mode);
      else root.removeAttribute("data-auto-contrast");
      if (statusEl) statusEl.textContent = desc;
    };

    if (bg.preset === "custom" && bg.hasCustomImg) {
      const cacheKey = `custom:${bg.imgTs || 1}`;
      if (bgSampleCache.key === cacheKey) {
        applyFromStats(bgSampleCache.meanLum, bgSampleCache.stdLum, "自定义壁纸");
        return;
      }
      const seq = ++autoContrastSeq;
      const img = new Image();
      img.onload = () => {
        if (seq !== autoContrastSeq || !state.autoContrast) return;
        try {
          const c = document.createElement("canvas");
          c.width = 32;
          c.height = 32;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, 32, 32);
          const data = ctx.getImageData(0, 0, 32, 32).data;
          let sum = 0;
          let sumSq = 0;
          const n = 32 * 32;
          for (let i = 0; i < data.length; i += 4) {
            const lum = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
            sum += lum;
            sumSq += lum * lum;
          }
          const mean = sum / n;
          const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
          bgSampleCache = { key: cacheKey, meanLum: mean, stdLum: std };
          applyFromStats(mean, std, "自定义壁纸");
        } catch {
          applyFromStats(0.45, 0.18, "自定义壁纸");
        }
      };
      img.onerror = () => {
        if (seq !== autoContrastSeq || !state.autoContrast) return;
        applyFromStats(0.35, 0.15, "自定义壁纸");
      };
      img.src = `/api/bg/image?t=${bg.imgTs || 1}`;
      return;
    }

    if (bg.preset === "aurora" || bg.preset === "sunset" || bg.preset === "ocean") {
      applyFromStats(0.24, 0.14, "渐变壁纸");
    } else {
      applyFromStats(isLight ? 0.94 : 0.05, 0.02, "默认主题");
    }
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    const tBtn = $("themeToggleBtn");
    if (tBtn) {
      tBtn.title = state.theme === "dark" ? "切换到浅色" : "切换到深色";
      tBtn.setAttribute("aria-label", tBtn.title);
    }
    document.querySelectorAll("#setThemeSeg .settings-seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.themeVal === state.theme);
    });
    localStorage.setItem("bili_theme", state.theme);
    applyBgUI();
  }

  function applyBgUI() {
    const bg = state.bg;
    localStorage.setItem("bili_bg_cfg", JSON.stringify(bg));
    const layer = $("customBgLayer");
    const scrim = $("customBgScrim");
    const root = document.documentElement;
    const isLight = state.theme === "light";

    const hasVisualBg = bg.preset !== "default";
    if (bg.preset === "custom" && bg.hasCustomImg) {
      layer.style.backgroundImage = `url("/api/bg/image?t=${bg.imgTs || 1}")`;
      layer.style.backgroundSize = bg.size || "cover";
      layer.style.filter = `blur(${bg.blur}px)`;
      layer.style.opacity = "1";
    } else if (BG_PRESET_GRADIENTS[bg.preset]) {
      layer.style.backgroundImage = BG_PRESET_GRADIENTS[bg.preset];
      layer.style.backgroundSize = "cover";
      layer.style.filter = `blur(${Math.min(bg.blur, 18)}px)`;
      layer.style.opacity = "1";
    } else {
      layer.style.backgroundImage = "none";
      layer.style.opacity = "0";
    }

    if (hasVisualBg) {
      const dimAlpha = (bg.dim / 100).toFixed(2);
      scrim.style.background = isLight
        ? `rgba(245, 246, 249, ${dimAlpha})`
        : `rgba(8, 9, 13, ${dimAlpha})`;
      const uiA = (bg.uiAlpha / 100).toFixed(2);
      root.style.setProperty(
        "--bg-elev",
        isLight ? `rgba(255, 255, 255, ${uiA})` : `rgba(14, 16, 23, ${uiA})`
      );
    } else {
      scrim.style.background = "transparent";
      root.style.removeProperty("--bg-elev");
    }

    // Sync background modal controls
    $("bgBlurRange").value = String(bg.blur);
    $("bgBlurVal").textContent = `${bg.blur}px`;
    $("bgDimRange").value = String(bg.dim);
    $("bgDimVal").textContent = `${bg.dim}%`;
    $("bgUiAlphaRange").value = String(bg.uiAlpha);
    $("bgUiAlphaVal").textContent = `${bg.uiAlpha}%`;

    // Sync inline Settings page background controls
    const sBlur = $("setBgBlurRange");
    const sBlurV = $("setBgBlurVal");
    const sDim = $("setBgDimRange");
    const sDimV = $("setBgDimVal");
    if (sBlur) sBlur.value = String(bg.blur);
    if (sBlurV) sBlurV.textContent = `${bg.blur}px`;
    if (sDim) sDim.value = String(bg.dim);
    if (sDimV) sDimV.textContent = `${bg.dim}%`;

    document.querySelectorAll("#bgPresetGrid .bg-preset-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.preset === bg.preset);
    });
    document.querySelectorAll("#bgSizeGroup .dm-seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.size === bg.size);
    });
    applyAutoHomeContrast();
    syncRtxVsrPanelUI();
  }

  async function refreshStatus() {
    const res = await apiGet("/api/status");
    if (res.code !== 0) return;
    state.loggedIn = Boolean(res.data.logged_in);
    state.user = res.data.user || null;
    setMessageAccount(state.loggedIn ? String(res.data.mid || state.user?.mid || "") : null);
    if (res.data.img_origin) state.imgOrigin = res.data.img_origin;
    if (res.data.version) {
      state.appVersion = res.data.version;
      const verEl = $("appVersionLabel");
      if (verEl) verEl.textContent = `v${state.appVersion}`;
    }

    if (state.loggedIn && state.user) {
      $("userName").textContent = state.user.uname || "B站用户";
      $("userDesc").textContent = `LV${state.user.level || 0}${state.user.vip ? " · 大会员" : ""} · 硬币 ${state.user.coins ?? 0}`;
      $("userAvatar").innerHTML = state.user.face
        ? `<img src="${proxyImg(state.user.face)}" alt="" />`
        : (state.user.uname || "B").slice(0, 1);
      $("logoutBtn").style.display = "grid";
    } else {
      $("userName").textContent = "点击扫码登录";
      $("userDesc").textContent = "登录享高清画质与互动";
      $("userAvatar").textContent = "B";
      $("logoutBtn").style.display = "none";
    }
  }

  // ------------------------------------------------------------------
  // Navigation & Views
  // ------------------------------------------------------------------
  const VIEW_TITLES = {
    feed: "首页推荐",
    story: "短视频",
    live: "直播",
    anime: "动漫分区",
    dynamic: "关注动态",
    popular: "全站热门",
    ranking: "分区排行",
    favorites: "我的收藏",
    messages: "消息中心",
    watch_later: "稍后再看",
    history: "历史记录",
    downloads: "下载管理",
    settings: "设置",
    search: "搜索结果",
    space: "UP 主空间",
  };

  function triggerAnim(el, cls) {
    if (!el) return;
    el.classList.remove("view-enter", "title-enter", "panel-fade-in", "story-slide-up", "story-slide-down");
    void el.offsetWidth;
    el.classList.add(cls);
  }

  function switchView(view, opts = {}) {
    if (appFullscreenEl || document.fullscreenElement) {
      exitAppFullscreen();
    }
    if (view !== "story" && state.phoneMode) {
      exitPhoneStoryMode(true);
    }
    if (state.view === "feed" && view !== "feed") {
      state.feedScrollTop = $("gridView").scrollTop || 0;
    }
    activeGridRequest = null;
    setFeedBusy(false);
    state.view = view;
    $("feedLayoutBtn").classList.toggle("hidden", view !== "feed");
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });
    const titleEl = $("viewTitle");
    titleEl.textContent =
      view === "search" ? `搜索: ${state.searchKeyword}` : (VIEW_TITLES[view] || "BiliPC");
    triggerAnim(titleEl, "title-enter");

    const isStory = view === "story";
    if (!isStory && $("storyStage").classList.contains("clean-stage")) setStoryClean(false);
    if (!isStory) setStoryInfoOpen(false);
    const isMessages = view === "messages";
    const isSettings = view === "settings";
    const isDownloads = view === "downloads";
    document.querySelector(".topbar")?.classList.toggle("hidden", isStory);
    $("refreshBtn")?.classList.toggle("hidden", view !== "feed");
    $("gridView").classList.toggle("hidden", isStory || isMessages || isSettings || isDownloads);
    $("storyView").classList.toggle("hidden", !isStory);
    $("messagesView").classList.toggle("hidden", !isMessages);
    $("settingsView")?.classList.toggle("hidden", !isSettings);
    $("downloadsView")?.classList.toggle("hidden", !isDownloads);
    $("subBar").classList.add("hidden");
    $("animeFilterBar")?.classList.add("hidden");
    $("spaceBanner").classList.add("hidden");
    $("spaceFavBar")?.classList.add("hidden");
    $("videoGrid")?.classList.remove("anime-poster-grid", "anime-timeline-grid");
    if (view !== "space") resetSpaceHeaderDock(false);
    if (!isStory) {
      triggerAnim(isMessages ? $("messagesView") : (isSettings ? $("settingsView") : (isDownloads ? $("downloadsView") : $("gridView"))), "view-enter");
    }
    if (view !== "feed") $("gridView").scrollTop = 0;
    if (isSettings) {
      pauseStoryVideo();
      syncUpscalerUI();
      syncSettingsPageUI();
      refreshBlocklistSettingsUI();
      return;
    }
    if (isDownloads) {
      pauseStoryVideo();
      syncUpscalerUI();
      refreshDownloadsView();
      return;
    }

    if (isStory) {
      if (state.storyList.length === 0 || opts.forceReload) {
        $("storyFirstFrameCover").hidden = true;
        clearStandbyStoryVideo(true);
        clearMediaSource(getStoryVideo(), $("storyAudio"));
        resetIdleStorySlots();
        if (storyUpscaler) storyUpscaler.setSuspended(false);
        state.storyList = [];
        state.storyIndex = 0;
        state.storyDisplayId = 1;
        loadStoryBatch(opts.seedAid || "0", true, opts.seedItem || null);
      } else {
        const sv = getStoryVideo();
        if (sv && (sv.src || dashPlayers.has(sv))) {
          sv.play().catch(() => {});
          if (storyDanmaku) {
            requestAnimationFrame(() => {
              storyDanmaku.resize();
              storyDanmaku._ensureRunning?.();
            });
          }
        } else {
          playCurrentStory();
        }
      }
      syncUpscalerUI();
    } else if (isMessages) {
      pauseStoryVideo();
      syncUpscalerUI();
      loadMessagesView();
    } else {
      pauseStoryVideo();
      syncUpscalerUI();
      if (view === "feed") {
        if (!opts.forceReload && state.feedCache.length > 0) {
          $("loadMoreWrap").classList.remove("hidden");
          $("loadMoreBtn").textContent = "加载更多";
          renderCards(state.feedCache, false);
          requestAnimationFrame(() => {
            if (state.view === "feed") $("gridView").scrollTop = state.feedScrollTop || 0;
          });
        } else {
          $("gridView").scrollTop = 0;
          loadFeed(true, opts.loginEvent);
        }
      }
      else if (view === "live") loadLiveView();
      else if (view === "anime") loadAnimeView();
      else if (view === "dynamic") loadDynamic(true);
      else if (view === "popular") loadPopular(true);
      else if (view === "ranking") loadRankingView();
      else if (view === "favorites") loadFavoritesView();
      else if (view === "watch_later") loadSimpleList("/api/watch_later");
      else if (view === "history") loadSimpleList("/api/history");
      else if (view === "search") loadSearch(true);
      else if (view === "space") loadUpSpace(opts.mid || state.spaceMid);
    }
  }

  function openUpSpace(mid) {
    if (!mid) return;
    if (appFullscreenEl || document.fullscreenElement) exitAppFullscreen();
    if (state.view !== "space") state.prevView = state.view;
    if (state.playerOpen && state.playerAid) {
      state.spaceReturnPlayer = {
        isAnime: state.playerIsAnime,
        seasonId: state.playerSeasonId,
        epId: state.playerEpId,
        aid: state.playerAid,
        bvid: state.playerBvid || "",
        cid: state.playerCid || "",
        time: Math.floor($("mainVideo")?.currentTime || 0),
        stack: [...state.playerStack],
      };
      closePlayer();
    } else if (state.view !== "space") {
      state.spaceReturnPlayer = null;
    }
    if (state.liveOpen) closeLivePlayer();
    state.spaceMid = String(mid);
    switchView("space", { mid: state.spaceMid });
  }

  // ------------------------------------------------------------------
  // Grid Views
  // ------------------------------------------------------------------
  // Resets supersede pending loads. Only the latest request may render or unlock pagination.
  let activeGridRequest = null;
  function startGridRequest() {
    const request = Symbol();
    activeGridRequest = request;
    return function finish() {
      if (activeGridRequest !== request) return false;
      activeGridRequest = null;
      return true;
    };
  }

  function showGridError(message, reset, retry) {
    if (!reset) {
      toast(message);
      return;
    }
    $("loadMoreWrap").classList.add("hidden");
    const grid = $("videoGrid");
    grid.innerHTML = `<div class="empty-tip grid-error" role="status">
      <span>${escapeHtml(message)}</span>
      <button type="button" class="secondary-btn grid-retry">刷新重试</button>
    </div>`;
    grid.querySelector(".grid-retry").onclick = () => retry(true);
  }

  function syncFeedLayout() {
    const btn = $("feedLayoutBtn");
    $("videoGrid").classList.toggle("focus-feed", state.focusFeed);
    btn.classList.toggle("is-focus", state.focusFeed);
    btn.title = state.focusFeed ? "切换到网格视图" : "切换到焦点视图";
    btn.setAttribute("aria-label", btn.title);
  }

  function renderCards(items, append = false) {
    const grid = $("videoGrid");
    if (!append) grid.innerHTML = "";
    if (!items || items.length === 0) {
      if (!append) {
        grid.innerHTML = `<div class="empty-tip" style="grid-column: 1 / -1;">暂无内容</div>`;
      }
      return;
    }

    const lead = !append && state.view === "feed"
      ? items.find(item => item.aid && item.cover && !item.is_vertical && item.goto !== "live")
      : null;
    const frag = document.createDocumentFragment();
    for (const item of items) {
      if (item.goto === "live" && item.room_id) {
        const card = document.createElement("article");
        card.className = "video-card";
        card.innerHTML = `
          <div class="thumb-wrap">
            <img src="${proxyImg(item.cover, "@512w_320h_1c.webp")}" loading="lazy" alt="" />
            <span class="thumb-badge live">LIVE</span>
            <div class="thumb-overlay">
              <div class="thumb-stats">
                ${item.online_text ? `<span>${escapeHtml(item.online_text)} 人气</span>` : ""}
              </div>
              <span class="thumb-dur">${escapeHtml(item.area_name || "直播")}</span>
            </div>
          </div>
          <div class="card-body">
            <div class="card-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
            <div class="card-footer">
              <div class="card-up">
                <span class="card-up-name ${item.uid ? "clickable" : ""}" title="${item.uid ? "点击进入主播空间" : ""}">主播 ${escapeHtml(item.uname || item.up_name || "未知")}</span>
              </div>
            </div>
          </div>
        `;
        card.addEventListener("click", (e) => {
          if (e.target.closest(".card-up-name") && item.uid) {
            e.stopPropagation();
            openUpSpace(item.uid);
            return;
          }
          openLivePlayer(item.room_id);
        });
        frag.appendChild(card);
        continue;
      }

      const card = document.createElement("article");
      const featured = item === lead;
      const cover = proxyImg(item.cover, featured ? "@960w_540h_1c.webp" : "@512w_288h_1c.webp");
      card.className = featured ? "video-card feed-lead" : "video-card";
      card.dataset.aid = item.aid;
      if (item.up_id) card.dataset.upMid = String(item.up_id);

      const badgeHtml = item.is_vertical
        ? `<span class="thumb-badge">竖屏短视频</span>`
        : "";
      const rcmdHtml = item.rcmd_reason
        ? `<span class="rcmd-tag">${escapeHtml(item.rcmd_reason)}</span>`
        : "";
      const pubInfo = fmtVideoPubDate(item.pubdate, item.pub_text);
      const pubHtml = pubInfo.short
        ? `<span class="card-pub-time" title="${escapeHtml(pubInfo.full ? `发布于 ${pubInfo.full}` : pubInfo.short)}">· ${escapeHtml(pubInfo.short)}</span>`
        : "";

      card.innerHTML = `
        <div class="thumb-wrap">
          <img src="${cover}" ${featured ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" alt="" />
          ${badgeHtml}
          <div class="thumb-overlay">
            <div class="thumb-stats">
              ${item.views ? `<span title="播放量"><svg viewBox="0 0 20 16" aria-hidden="true"><rect x="1.5" y="1.5" width="17" height="13" rx="3"/><path d="M8.6 5.2 13 8l-4.4 2.8Z" fill="currentColor" stroke="none"/></svg>${escapeHtml(item.views)}</span>` : ""}
              ${item.danmaku ? `<span title="弹幕"><svg viewBox="0 0 20 16" aria-hidden="true"><rect x="1.5" y="1.5" width="17" height="13" rx="3"/><path d="M5 6h6m3 0h1M5 10h1m3 0h6"/></svg>${escapeHtml(item.danmaku)}</span>` : ""}
            </div>
            ${item.duration ? `<span class="thumb-dur">${escapeHtml(item.duration)}</span>` : ""}
          </div>
        </div>
        ${featured ? `<img class="lead-ambient" src="${cover}" decoding="async" alt="" />` : ""}
        <div class="card-body">
          ${featured ? `<div class="lead-kicker"><svg width="17" height="17" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M8 2Q9 9 16 10Q9 11 8 18Q7 11 0 10Q7 9 8 2M16 0Q16.6 3.4 20 4Q16.6 4.6 16 8Q15.4 4.6 12 4Q15.4 3.4 16 0"/></svg>焦点推荐</div>` : ""}
          <div class="card-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
          <div class="card-footer">
            <div class="card-up">
              <span class="card-up-name ${item.up_id ? "clickable" : ""}" title="${item.up_id ? "点击进入 UP 主空间" : ""}"><span class="up-mark">UP</span>${escapeHtml(item.up_name || "未知")}</span>
              ${pubHtml}
              ${rcmdHtml}
            </div>
            <button class="more-btn" type="button" title="更多操作" aria-label="更多操作"><svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="9" r="1.4"/><circle cx="9" cy="9" r="1.4"/><circle cx="14.5" cy="9" r="1.4"/></svg></button>
          </div>
          ${featured ? `<div class="lead-actions">
            <button class="lead-play" type="button"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.5 2.9q0-1.9 1.7-1l9 5.1q1.6 1 0 2l-9 5.1q-1.7.9-1.7-1Z"/></svg>立即播放</button>
            <button class="lead-later" type="button" title="添加至稍后再看"><svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="M10 5.5V10l3 1.8"/></svg>稍后再看</button>
          </div>` : ""}
        </div>
      `;

      if (featured) {
        card.querySelector(".lead-later").addEventListener("click", async e => {
          e.stopPropagation();
          const button = e.currentTarget;
          button.disabled = true;
          try {
            if (await addWatchLater(item.aid)) button.textContent = "已加入稍后再看";
            else button.disabled = false;
          } catch {
            button.disabled = false;
            toast("添加失败，请重试");
          }
        });
      }
      card.addEventListener("click", (e) => {
        if (e.target.closest(".more-btn")) return;
        if (e.target.closest(".card-up-name") && item.up_id) {
          openUpSpace(item.up_id);
          return;
        }
        if (item.is_vertical) {
          switchView("story", {
            forceReload: true,
            seedAid: item.aid,
            seedItem: {
              aid: item.aid,
              cid: item.cid || "",
              goto: "vertical_av",
              title: item.title,
              desc: "",
              cover: item.cover,
              pubdate: item.pubdate || 0,
              owner: { mid: item.up_id || 0, name: item.up_name || "UP主", face: "" },
              stat: { view: item.views || 0, like: 0, reply: 0, favorite: 0, share: 0 },
            },
          });
        } else {
          openPlayer(item.aid, item.bvid || "", item.cid || "");
        }
      });

      card.querySelector(".more-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        showDislikePopover(e.currentTarget, item, card);
      });

      frag.appendChild(card);
    }
    grid.appendChild(frag);
  }

  const feedIds = new Set();
  function setFeedBusy(busy) {
    const btn = $("refreshBtn");
    btn.disabled = busy;
    btn.setAttribute("aria-busy", String(busy));
    $("videoGrid").setAttribute("aria-busy", String(busy));
  }

  async function loadFeed(reset = false, loginEvent = 2) {
    if (activeGridRequest) return;
    const finish = startGridRequest();
    const hasCards = state.feedCache.length > 0;
    setFeedBusy(true);
    $("loadMoreBtn").textContent = "加载中...";
    $("loadMoreWrap").classList.toggle("hidden", !hasCards);

    const flush = state.feedFlush + (reset ? 1 : 0);
    if (!hasCards) {
      $("videoGrid").innerHTML = '<div class="feed-skeleton" aria-hidden="true"></div>'.repeat(12);
    }

    const res = await apiGet(
      `/api/feed?idx=${reset ? 0 : state.feedIdx}&pull=${reset ? "true" : "false"}&flush=${flush}&login_event=${loginEvent}`
    );
    if (!finish()) return;
    setFeedBusy(false);
    $("loadMoreBtn").textContent = "加载更多";

    if (res.code !== 0 || !Array.isArray(res.data?.items)) {
      const message = res.message || "暂时无法获取推荐";
      if (hasCards) toast(`${reset ? "刷新" : "加载更多"}失败，${message}`);
      else showGridError(message, true, () => loadFeed(true, loginEvent));
      return;
    }
    if (reset && hasCards && !res.data.items.length) {
      toast("暂时没有新推荐，已保留当前列表");
      return;
    }
    if (reset || !hasCards) feedIds.clear();
    const items = res.data.items.filter((item) => {
      const id = String(item.aid || "");
      if (!id) return true;
      if (feedIds.has(id)) return false;
      feedIds.add(id);
      return true;
    });
    state.feedFlush = flush;
    state.feedIdx = res.data.next_idx ?? (reset ? 0 : state.feedIdx);
    if (reset) {
      state.feedCache = items;
      state.feedScrollTop = 0;
      $("gridView").scrollTop = 0;
    } else {
      state.feedCache.push(...items);
    }
    $("loadMoreWrap").classList.remove("hidden");
    renderCards(items, !reset && hasCards);
  }

  async function loadDynamic(reset = false) {
    if (!reset && activeGridRequest) return;
    if (!reset && !state.dynamicHasMore) return;
    const finish = startGridRequest();
    $("loadMoreWrap").classList.remove("hidden");
    $("loadMoreBtn").textContent = "加载中...";

    if (reset) {
      state.dynamicOffset = "";
      state.dynamicHasMore = false;
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载关注 UP 主动态...</div>`;
    }

    const res = await apiGet(`/api/dynamic?offset=${encodeURIComponent(state.dynamicOffset)}`);
    if (!finish()) return;
    if (res.code !== 0) {
      $("loadMoreWrap").classList.add("hidden");
      if (reset) {
        $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">${escapeHtml(res.message || "加载失败")}</div>`;
      }
      return;
    }
    state.dynamicOffset = res.data.offset || "";
    state.dynamicHasMore = Boolean(res.data.has_more);
    $("loadMoreWrap").classList.toggle("hidden", !state.dynamicHasMore);
    $("loadMoreBtn").textContent = "加载更多动态";
    renderCards(res.data.items || [], !reset);
  }

  async function loadPopular(reset = false) {
    if (!reset && activeGridRequest) return;
    const finish = startGridRequest();
    $("loadMoreWrap").classList.remove("hidden");
    if (reset) {
      state.popularPage = 1;
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">加载热门榜单中...</div>`;
    }
    const res = await apiGet(`/api/popular?pn=${state.popularPage}`);
    if (!finish()) return;
    $("loadMoreBtn").textContent = "加载更多";
    if (res.code !== 0) {
      showGridError(`热门加载失败: ${res.message || res.code}`, reset, loadPopular);
      return;
    }
    renderCards(res.data.items || [], !reset);
    state.popularPage += 1;
  }

  async function loadRankingView() {
    const bar = $("subBar");
    bar.classList.remove("hidden");
    bar.innerHTML = PARTITIONS.map(
      (p) =>
        `<button class="sub-pill ${p.rid === state.rankingRid ? "active" : ""}" data-rid="${p.rid}">${p.name}</button>`
    ).join("");
    bar.querySelectorAll(".sub-pill").forEach((btn) => {
      btn.onclick = () => {
        state.rankingRid = Number(btn.dataset.rid);
        bar.querySelectorAll(".sub-pill").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        fetchRanking(state.rankingRid);
      };
    });
    fetchRanking(state.rankingRid);
  }

  async function fetchRanking(rid) {
    const finish = startGridRequest();
    $("loadMoreWrap").classList.add("hidden");
    $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载排行榜...</div>`;
    const res = await apiGet(`/api/ranking?rid=${rid}`);
    if (!finish()) return;
    if (res.code !== 0) {
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">${escapeHtml(res.message || "加载失败")}</div>`;
      return;
    }
    renderCards(res.data.items || [], false);
  }

  // ------------------------------------------------------------------
  // Anime Partition View (番剧 / 国创 / 新番时间表 / 我的追番 / 动画区)
  // ------------------------------------------------------------------
  const ANIME_TABS = [
    { id: "bangumi", name: "番剧" },
    { id: "guochuang", name: "国创" },
    { id: "timeline", name: "新番时间表" },
    { id: "follows", name: "我的追番" },
    { id: "ugc", name: "动画区视频" },
  ];

  const ANIME_ORDERS = [
    { id: 3, name: "追番最多" },
    { id: 2, name: "播放最多" },
    { id: 4, name: "最高评分" },
    { id: 0, name: "最新更新" },
  ];

  const ANIME_FINISH_OPTS = [
    { id: -1, name: "全部进度" },
    { id: 0, name: "连载中" },
    { id: 1, name: "已完结" },
  ];

  const ANIME_STATUS_OPTS = [
    { id: -1, name: "全部权限" },
    { id: 1, name: "免费看" },
    { id: 2, name: "大会员" },
  ];

  const WEEKDAY_NAMES = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];

  function loadAnimeView() {
    const bar = $("subBar");
    bar.classList.remove("hidden");
    bar.innerHTML = ANIME_TABS.map(
      (t) => `<button class="sub-pill ${t.id === state.animeTab ? "active" : ""}" data-atab="${t.id}">${t.name}</button>`
    ).join("");
    bar.querySelectorAll(".sub-pill").forEach((btn) => {
      btn.onclick = () => {
        state.animeTab = btn.dataset.atab;
        bar.querySelectorAll(".sub-pill").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        loadAnimeCurrentTab(true);
      };
    });
    loadAnimeCurrentTab(true);
  }

  function loadAnimeCurrentTab(reset = true) {
    if (reset) activeGridRequest = null;
    const filterBar = $("animeFilterBar");
    const grid = $("videoGrid");
    grid.classList.remove("anime-poster-grid", "anime-timeline-grid");
    if (filterBar) {
      filterBar.classList.add("hidden");
      filterBar.innerHTML = "";
    }

    if (state.animeTab === "bangumi" || state.animeTab === "guochuang") {
      grid.classList.add("anime-poster-grid");
      renderAnimeIndexFilterBar();
      loadAnimeIndex(reset);
    } else if (state.animeTab === "timeline") {
      grid.classList.add("anime-timeline-grid");
      loadAnimeTimeline();
    } else if (state.animeTab === "follows") {
      grid.classList.add("anime-poster-grid");
      loadAnimeFollows(reset);
    } else if (state.animeTab === "ugc") {
      fetchRanking(1);
    }
  }

  function renderAnimeIndexFilterBar() {
    const bar = $("animeFilterBar");
    if (!bar) return;
    bar.classList.remove("hidden");
    bar.innerHTML = `
      <div class="anime-filter-group">
        ${ANIME_ORDERS.map(
          (o) => `<button class="anime-chip ${o.id === state.animeOrder ? "active" : ""}" data-aorder="${o.id}">${o.name}</button>`
        ).join("")}
      </div>
      <div class="anime-filter-sep"></div>
      <div class="anime-filter-group">
        ${ANIME_FINISH_OPTS.map(
          (f) => `<button class="anime-chip ${f.id === state.animeFinish ? "active" : ""}" data-afinish="${f.id}">${f.name}</button>`
        ).join("")}
      </div>
      <div class="anime-filter-sep"></div>
      <div class="anime-filter-group">
        ${ANIME_STATUS_OPTS.map(
          (s) => `<button class="anime-chip ${s.id === state.animeStatus ? "active" : ""}" data-astatus="${s.id}">${s.name}</button>`
        ).join("")}
      </div>
    `;
    bar.querySelectorAll("[data-aorder]").forEach((btn) => {
      btn.onclick = () => {
        state.animeOrder = Number(btn.dataset.aorder);
        renderAnimeIndexFilterBar();
        loadAnimeIndex(true);
      };
    });
    bar.querySelectorAll("[data-afinish]").forEach((btn) => {
      btn.onclick = () => {
        state.animeFinish = Number(btn.dataset.afinish);
        renderAnimeIndexFilterBar();
        loadAnimeIndex(true);
      };
    });
    bar.querySelectorAll("[data-astatus]").forEach((btn) => {
      btn.onclick = () => {
        state.animeStatus = Number(btn.dataset.astatus);
        renderAnimeIndexFilterBar();
        loadAnimeIndex(true);
      };
    });
  }

  function renderAnimePosterCards(items, append = false) {
    const grid = $("videoGrid");
    if (!append) grid.innerHTML = "";
    if (!items.length && !append) {
      grid.innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">暂无符合条件的动漫作品</div>`;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const card = document.createElement("article");
      card.className = "anime-card";
      const badgeCls = item.badge === "大会员" ? "vip" : item.badge ? "special" : "";
      const subText = item.order_text || item.subtitle || "";
      card.innerHTML = `
        <div class="anime-poster-wrap">
          <img class="anime-poster" src="${proxyImg(item.cover)}" loading="lazy" alt="" />
          ${item.badge ? `<span class="anime-badge ${badgeCls}">${escapeHtml(item.badge)}</span>` : ""}
          <div class="anime-poster-overlay">
            <span class="anime-ep-badge">${escapeHtml(item.index_show || "")}</span>
            ${item.score ? `<span class="anime-score">${escapeHtml(item.score)}分</span>` : ""}
          </div>
        </div>
        <div class="anime-card-body">
          <div class="anime-card-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
          <div class="anime-card-sub" title="${escapeHtml(subText)}">${escapeHtml(subText || "点击立即观看")}</div>
        </div>
      `;
      card.addEventListener("click", () => openAnimePlayer(item.season_id, item.ep_id || ""));
      frag.appendChild(card);
    }
    grid.appendChild(frag);
  }

  async function loadAnimeIndex(reset = false) {
    if (!reset && activeGridRequest) return;
    if (!reset && !state.animeHasMore) return;
    const finish = startGridRequest();
    const seasonType = state.animeTab === "guochuang" ? 4 : 1;
    if (reset) {
      state.animePage = 1;
      state.animeHasMore = false;
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载${seasonType === 4 ? "国创" : "番剧"}...</div>`;
    }
    $("loadMoreWrap").classList.remove("hidden");
    $("loadMoreBtn").textContent = "加载中...";

    const url = `/api/anime/index?season_type=${seasonType}&order=${state.animeOrder}&is_finish=${state.animeFinish}&season_status=${state.animeStatus}&page=${state.animePage}`;
    const res = await apiGet(url);
    if (!finish()) return;
    if (state.view !== "anime" || (state.animeTab !== "bangumi" && state.animeTab !== "guochuang")) return;
    if (res.code !== 0) {
      if (reset) $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">${escapeHtml(res.message || "加载失败")}</div>`;
      $("loadMoreWrap").classList.add("hidden");
      return;
    }
    const items = res.data?.items || [];
    state.animeHasMore = Boolean(res.data?.has_next);
    state.animePage += 1;
    renderAnimePosterCards(items, !reset);
    $("loadMoreWrap").classList.toggle("hidden", !state.animeHasMore);
    $("loadMoreBtn").textContent = "加载更多动漫";
  }

  async function loadAnimeTimeline() {
    const finish = startGridRequest();
    $("loadMoreWrap").classList.add("hidden");
    $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载新番更新时间表...</div>`;
    const res = await apiGet("/api/anime/timeline?types=0");
    if (!finish() || state.view !== "anime" || state.animeTab !== "timeline") return;
    if (res.code !== 0 || !res.data?.days?.length) {
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">${escapeHtml(res.message || "暂无新番时间表数据")}</div>`;
      return;
    }
    state.animeTimelineDays = res.data.days;
    const todayIdx = state.animeTimelineDays.findIndex((d) => d.is_today);
    state.animeTimelineDayIdx = todayIdx >= 0 ? todayIdx : 0;
    renderAnimeTimelineBar();
    renderAnimeTimelineDay(state.animeTimelineDayIdx);
  }

  function renderAnimeTimelineBar() {
    const bar = $("animeFilterBar");
    if (!bar) return;
    bar.classList.remove("hidden");
    bar.innerHTML = `<div class="anime-filter-group anime-week-group">${state.animeTimelineDays
      .map((d, idx) => {
        const wd = WEEKDAY_NAMES[d.day_of_week] || d.date;
        const label = d.is_today ? `今天 · ${wd}` : `${wd} ${d.date}`;
        return `<button class="anime-chip ${idx === state.animeTimelineDayIdx ? "active" : ""}" data-tday="${idx}">${escapeHtml(label)} <span class="anime-chip-cnt">${(d.episodes || []).length}</span></button>`;
      })
      .join("")}</div>`;
    bar.querySelectorAll("[data-tday]").forEach((btn) => {
      btn.onclick = () => {
        state.animeTimelineDayIdx = Number(btn.dataset.tday);
        renderAnimeTimelineBar();
        renderAnimeTimelineDay(state.animeTimelineDayIdx);
      };
    });
  }

  function renderAnimeTimelineDay(dayIdx) {
    const grid = $("videoGrid");
    const day = state.animeTimelineDays[dayIdx];
    const eps = day?.episodes || [];
    if (!eps.length) {
      grid.innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">当天暂无更新番剧</div>`;
      return;
    }
    grid.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const ep of eps) {
      const card = document.createElement("article");
      card.className = "timeline-card";
      const statusLabel = ep.delay
        ? (ep.delay_reason || "停更/延迟")
        : ep.published
          ? `已更新 · ${ep.pub_index || ""}`
          : `预计 ${ep.pub_time || ""} 更新`;
      card.innerHTML = `
        <div class="timeline-thumb-wrap">
          <img src="${proxyImg(ep.cover || ep.ep_cover)}" loading="lazy" alt="" />
          <span class="timeline-kind ${ep.kind === "国创" ? "gc" : ""}">${escapeHtml(ep.kind || "番剧")}</span>
        </div>
        <div class="timeline-info">
          <div class="timeline-time">${escapeHtml(ep.pub_time || "")}</div>
          <div class="timeline-title" title="${escapeHtml(ep.title)}">${escapeHtml(ep.title)}</div>
          <div class="timeline-ep ${ep.published ? "done" : ""}">${escapeHtml(statusLabel)}</div>
        </div>
      `;
      card.addEventListener("click", () => openAnimePlayer(ep.season_id, ep.ep_id || ""));
      frag.appendChild(card);
    }
    grid.appendChild(frag);
  }

  async function loadAnimeFollows(reset = false) {
    if (!reset && activeGridRequest) return;
    if (!reset && !state.animeHasMore) return;
    if (!state.loggedIn) {
      $("loadMoreWrap").classList.add("hidden");
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">请先点击左下角扫码登录，即可同步你的 B 站追番列表</div>`;
      return;
    }
    const finish = startGridRequest();
    if (reset) {
      state.animePage = 1;
      state.animeHasMore = false;
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载我的追番...</div>`;
    }
    $("loadMoreWrap").classList.remove("hidden");
    $("loadMoreBtn").textContent = "加载中...";

    const res = await apiGet(`/api/anime/follows?pn=${state.animePage}`);
    if (!finish()) return;
    if (state.view !== "anime" || state.animeTab !== "follows") return;
    if (res.code !== 0) {
      if (reset) $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">${escapeHtml(res.message || "加载追番失败")}</div>`;
      $("loadMoreWrap").classList.add("hidden");
      return;
    }
    const items = res.data?.items || [];
    state.animeHasMore = Boolean(res.data?.has_next);
    state.animePage += 1;
    renderAnimePosterCards(items, !reset);
    $("loadMoreWrap").classList.toggle("hidden", !state.animeHasMore);
    $("loadMoreBtn").textContent = "加载更多追番";
  }

  // ------------------------------------------------------------------
  // Live Streaming View & Live Player Modal
  // ------------------------------------------------------------------
  function loadLiveView() {
    const bar = $("subBar");
    bar.classList.remove("hidden");
    bar.innerHTML = LIVE_AREAS.map(
      (a) =>
        `<button class="sub-pill ${a.id === state.liveArea ? "active" : ""}" data-area="${a.id}">${a.name}</button>`
    ).join("");
    bar.querySelectorAll(".sub-pill").forEach((btn) => {
      btn.onclick = () => {
        state.liveArea = Number(btn.dataset.area);
        bar.querySelectorAll(".sub-pill").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        loadLiveRooms(true);
      };
    });
    loadLiveRooms(true);
  }

  async function loadLiveRooms(reset = false) {
    if (!reset && activeGridRequest) return;
    const finish = startGridRequest();
    $("loadMoreWrap").classList.remove("hidden");
    $("loadMoreBtn").textContent = "加载中...";

    if (reset) {
      state.livePage = 1;
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载直播间...</div>`;
    }

    const res = await apiGet(`/api/live/rooms?page=${state.livePage}&area=${state.liveArea}`);
    if (!finish()) return;
    $("loadMoreBtn").textContent = "加载更多直播";

    if (res.code !== 0) {
      showGridError(`直播加载失败: ${res.message || res.code}`, reset, loadLiveRooms);
      return;
    }

    const items = res.data.items || [];
    const grid = $("videoGrid");
    if (reset) grid.innerHTML = "";
    if (items.length === 0 && reset) {
      grid.innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">暂无直播间</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const rm of items) {
      const card = document.createElement("article");
      card.className = "video-card";
      card.innerHTML = `
        <div class="thumb-wrap">
          <img src="${proxyImg(rm.cover, "@512w_320h_1c.webp")}" loading="lazy" alt="" />
          <span class="thumb-badge live">LIVE</span>
          <div class="thumb-overlay">
            <div class="thumb-stats">
              <span>${escapeHtml(rm.online_text)} 人气</span>
            </div>
            <span class="thumb-dur">${escapeHtml(rm.area_name)}</span>
          </div>
        </div>
        <div class="card-body">
          <div class="card-title" title="${escapeHtml(rm.title)}">${escapeHtml(rm.title)}</div>
          <div class="card-footer">
            <div class="card-up">
              <span class="card-up-name clickable" title="点击进入主播空间">${escapeHtml(rm.uname)}</span>
            </div>
          </div>
        </div>
      `;
      card.addEventListener("click", (e) => {
        if (e.target.closest(".card-up-name") && rm.uid) {
          openUpSpace(rm.uid);
          return;
        }
        openLivePlayer(rm.room_id);
      });
      frag.appendChild(card);
    }
    grid.appendChild(frag);
    state.livePage += 1;
  }

  // Room IDs alone cannot distinguish retries or quality changes in the same room.
  let liveSession = 0;
  let scheduleRequest = 0;

  async function openLivePlayer(roomId, qn = state.liveQn) {
    pauseStoryVideo();
    if (state.playerOpen) closePlayer();
    stopLivePlayback();
    const session = liveSession;

    state.liveOpen = true;
    state.liveRoomId = String(roomId);
    state.liveQn = Number(qn || 10000);
    state.liveAnchorUid = "";
    state.liveFollowing = false;
    state.liveSeenMsgs = new Set();
    state.liveChatHistory = [];
    state.liveMeta = { title: "", area_name: "", parent_area_name: "" };
    state.liveSeasons = [];
    if (liveDanmaku) liveDanmaku.clear();

    $("liveOverlay").classList.remove("hidden");
    syncUpscalerUI();
    $("liveLoading").classList.remove("hidden");
    $("liveTitle").textContent = "正在连接直播间...";
    $("liveUpName").textContent = "";
    $("liveUpAvatar").removeAttribute("src");
    $("liveStats").textContent = "";
    $("liveRoomIdLabel").textContent = `房间 ${roomId}`;
    $("liveChatList").innerHTML = `<div class="empty-tip">等待实时弹幕...</div>`;
    $("liveFollowBtn").classList.remove("following");
    $("liveFollowBtn").textContent = "+ 关注";
    $("liveScheduleToggleBtn")?.classList.add("hidden");
    $("liveScheduleToggleBtn")?.classList.remove("active");
    $("liveScheduleSection")?.classList.add("hidden");
    if ($("liveScheduleTrack")) $("liveScheduleTrack").innerHTML = "";

    const res = await apiGet(`/api/live/play?room_id=${encodeURIComponent(roomId)}&qn=${state.liveQn}`);
    if (session !== liveSession) return;
    if (res.code !== 0 || !res.data) {
      $("liveLoading").classList.add("hidden");
      $("liveTitle").textContent = "直播间加载失败";
      toast(`直播间加载失败: ${res.message || res.code}`);
      return;
    }

    const d = res.data;
    state.liveRoomId = d.room_id;
    state.liveAnchorUid = String(d.uid || "");
    state.liveMeta = {
      title: d.title || "",
      area_name: d.area_name || "",
      parent_area_name: d.parent_area_name || "",
    };
    $("liveTitle").textContent = d.title || "直播间";
    $("liveRoomIdLabel").textContent = `房间 ${d.room_id}`;
    $("liveUpName").textContent = d.uname || "主播";
    $("liveUpAvatar").src = proxyImg(d.face || "");
    $("liveStats").textContent = `人气 ${fmtNum(d.online)} · ${d.area_name || "直播"}`;

    // Populate Live Quality selector
    const qSel = $("liveQualitySelect");
    const qList = d.qualities || [];
    if (qSel && qList.length) {
      qSel.innerHTML = qList
        .map(
          (q) =>
            `<option value="${q.qn}" ${Number(q.qn) === Number(d.current_qn) ? "selected" : ""}>${escapeHtml(q.desc)}</option>`
        )
        .join("");
      qSel.value = String(d.current_qn || state.liveQn);
    }

    // Load tournament schedule below player (official rooms + co-stream/unofficial casters)
    loadLiveSchedule(d.room_id, 0);

    if (d.live_status !== 1 || !d.hls_url) {
      $("liveLoading").classList.add("hidden");
      toast("主播当前未开播或暂无可用流");
      return;
    }

    const proxyHlsUrl = `/proxy/hls?url=${encodeURIComponent(d.hls_url)}`;
    const video = $("liveVideo");
    if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ lowLatencyMode: true, maxBufferLength: 15 });
      state.liveHls = hls;
      hls.loadSource(proxyHlsUrl);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (session !== liveSession) return;
        video.play().catch(() => {});
      });
      hls.on(window.Hls.Events.ERROR, (_ev, data) => {
        if (session !== liveSession) return;
        if (data.fatal) {
          if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        }
      });
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = proxyHlsUrl;
      video.play().catch(() => {});
    } else {
      $("liveLoading").classList.add("hidden");
      toast("当前环境不支持 HLS 直播播放");
    }

    // Start polling live chat & pushing new messages to Live Danmaku canvas
    pollLiveChat(true);
    state.liveChatTimer = setInterval(() => pollLiveChat(false), 1500);
  }

  async function pollLiveChat(isInitial = false) {
    if (!state.liveOpen || !state.liveRoomId) return;
    const session = liveSession;
    const res = await apiGet(`/api/live/chat?room_id=${encodeURIComponent(state.liveRoomId)}`);
    if (session !== liveSession || res.code !== 0) return;
    const msgs = res.data?.messages || [];
    const listEl = $("liveChatList");
    if (msgs.length === 0) return;

    const freshMsgs = [];
    for (const m of msgs) {
      const key = `${m.timeline}|${m.nickname}|${m.text}`;
      if (!state.liveSeenMsgs.has(key)) {
        state.liveSeenMsgs.add(key);
        freshMsgs.push(m);
      }
    }
    if (state.liveSeenMsgs.size > 500) {
      state.liveSeenMsgs = new Set([...state.liveSeenMsgs].slice(-250));
    }
    if (!freshMsgs.length) return;

    // Push newly arrived live chat messages onto the Live Danmaku overlay (on initial load, only latest 4)
    if (liveDanmaku && state.dm.enabled) {
      const toPush = isInitial ? freshMsgs.slice(-4) : freshMsgs.slice(-12);
      toPush.forEach((m, i) => {
        setTimeout(() => {
          if (session === liveSession && liveDanmaku) liveDanmaku.pushLocal(m.text, "#ffffff", 1, false);
        }, i * 220);
      });
    }

    // Accumulate chat history so the right sidebar fills up naturally instead of capping at 10 rows
    const nearBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 64;
    if (!state.liveChatHistory.length) {
      listEl.innerHTML = "";
    }
    state.liveChatHistory.push(...freshMsgs);

    const frag = document.createDocumentFragment();
    for (const m of freshMsgs) {
      const row = document.createElement("div");
      row.className = "live-msg";
      row.innerHTML = `<span class="live-msg-user">${escapeHtml(m.nickname)}:</span>${escapeHtml(m.text)}`;
      frag.appendChild(row);
    }
    listEl.appendChild(frag);

    while (state.liveChatHistory.length > 200) {
      state.liveChatHistory.shift();
      if (listEl.firstElementChild) listEl.firstElementChild.remove();
    }

    if (isInitial || nearBottom) {
      listEl.scrollTop = listEl.scrollHeight;
    }
  }

  function stopLivePlayback() {
    liveSession++;
    scheduleRequest++;
    if (state.liveChatTimer) {
      clearInterval(state.liveChatTimer);
      state.liveChatTimer = null;
    }
    if (state.liveHls) {
      try {
        state.liveHls.destroy();
      } catch {}
      state.liveHls = null;
    }
    const v = $("liveVideo");
    if (v) {
      v.pause();
      v.removeAttribute("src");
      v.load();
    }
  }

  async function loadLiveSchedule(roomId, explicitSeasonId = 0) {
    const sec = $("liveScheduleSection");
    const track = $("liveScheduleTrack");
    const toggleBtn = $("liveScheduleToggleBtn");
    const seasonSel = $("liveScheduleSeasonSelect");
    if (!sec || !track || !roomId) return;

    const meta = state.liveMeta || {};
    const qs = new URLSearchParams({
      room_id: String(roomId),
      title: meta.title || "",
      area_name: meta.area_name || "",
      parent_area_name: meta.parent_area_name || "",
    });
    if (explicitSeasonId) qs.set("season_id", String(explicitSeasonId));

    const request = ++scheduleRequest;
    const res = await apiGet(`/api/live/schedule?${qs.toString()}`);
    if (request !== scheduleRequest || !state.liveOpen || String(state.liveRoomId) !== String(roomId)) return;
    if (res.code !== 0 || !res.data) return;

    const seasons = res.data.seasons || [];
    state.liveSeasons = seasons;

    // Show manual toggle button whenever there are active esports seasons available
    if (toggleBtn) {
      toggleBtn.classList.toggle("hidden", seasons.length === 0);
    }

    if (seasonSel && seasons.length > 1) {
      seasonSel.innerHTML = seasons
        .map(
          (s) =>
            `<option value="${s.id}" ${Number(s.id) === Number(res.data.season_id) ? "selected" : ""}>${s.has_live ? "● " : ""}${escapeHtml(s.title)}</option>`
        )
        .join("");
      seasonSel.classList.remove("hidden");
    } else if (seasonSel) {
      seasonSel.classList.add("hidden");
    }

    const matches = res.data.matches || [];
    if (!matches.length) {
      sec.classList.add("hidden");
      toggleBtn?.classList.remove("active");
      track.innerHTML = "";
      return;
    }

    $("liveScheduleTitle").textContent = res.data.season_title || "赛事赛程";
    $("liveScheduleSub").textContent = `共 ${matches.length} 场`;

    const renderTeam = (name, logo) => {
      const safeName = escapeHtml(name || "待定");
      const imgHtml = logo
        ? `<img class="sch-team-logo" src="${proxyImg(logo)}" alt="" loading="lazy" />`
        : `<div class="sch-team-logo-fallback">${safeName.slice(0, 2)}</div>`;
      return `<div class="sch-team">${imgHtml}<div class="sch-team-name" title="${safeName}">${safeName}</div></div>`;
    };

    track.innerHTML = matches
      .map((m, idx) => {
        const isLive = m.status === "live";
        const isEnded = m.status === "ended";
        const showScore = isLive || isEnded;
        const centerScore = showScore
          ? `<div class="sch-score-row"><span class="sch-score-box">${m.home_score}</span><span>:</span><span class="sch-score-box">${m.away_score}</span></div>`
          : `<div class="sch-vs-text">VS</div>`;

        let btnHtml = "";
        if (isLive) {
          btnHtml = `<button class="sch-action-btn live" data-idx="${idx}"><span class="sch-live-bars"><i></i><i></i><i></i></span>看直播</button>`;
        } else if (isEnded) {
          if (m.bvid || m.aid) {
            btnHtml = `<button class="sch-action-btn replay" data-idx="${idx}">回放</button>`;
          } else {
            btnHtml = `<button class="sch-action-btn" disabled>已结束</button>`;
          }
        } else {
          btnHtml = `<button class="sch-action-btn" disabled>未开始</button>`;
        }

        return `
          <div class="schedule-card ${isLive ? "is-live" : ""}" data-idx="${idx}">
            <div class="sch-stage">${escapeHtml(m.stage || "赛事")}</div>
            <div class="sch-body">
              <div class="sch-teams-row">
                ${renderTeam(m.home_name, m.home_logo)}
                <div class="sch-center">
                  ${centerScore}
                  <div class="sch-time">${escapeHtml(m.time_text || "")}</div>
                </div>
                ${renderTeam(m.away_name, m.away_logo)}
              </div>
              ${btnHtml}
            </div>
          </div>
        `;
      })
      .join("");

    track.querySelectorAll(".sch-action-btn").forEach((btn) => {
      if (btn.disabled) return;
      btn.addEventListener("click", () => {
        const m = matches[Number(btn.dataset.idx)];
        if (!m) return;
        if (m.status === "live") {
          if (m.live_room && String(m.live_room) !== String(state.liveRoomId)) {
            openLivePlayer(m.live_room);
          } else {
            toast("正在观看当前赛事直播");
          }
        } else if (m.bvid || m.aid) {
          closeLivePlayer();
          openPlayer(m.aid || "", m.bvid || "", "");
        }
      });
    });

    sec.classList.remove("hidden");
    toggleBtn?.classList.add("active");

    // Auto-scroll to the live match or the match closest to current time
    const nowSec = Date.now() / 1000;
    let targetIdx = matches.findIndex((m) => m.status === "live");
    if (targetIdx < 0) {
      let bestDiff = Infinity;
      matches.forEach((m, i) => {
        const diff = Math.abs((m.stime || 0) - nowSec);
        if (diff < bestDiff) {
          bestDiff = diff;
          targetIdx = i;
        }
      });
    }
    if (targetIdx > 0) {
      requestAnimationFrame(() => {
        if (request !== scheduleRequest) return;
        const card = track.querySelector(`.schedule-card[data-idx="${targetIdx}"]`);
        if (card) {
          const left = card.offsetLeft - (track.clientWidth - card.clientWidth) / 2;
          track.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
        }
      });
    }
  }

  function closeLivePlayer() {
    if (appFullscreenEl === $("liveVideoStage") || document.fullscreenElement) exitAppFullscreen();
    state.liveOpen = false;
    stopLivePlayback();
    $("liveOverlay").classList.add("hidden");
    $("liveScheduleSection")?.classList.add("hidden");
    syncUpscalerUI();
  }

  async function loadFavoritesView() {
    const finish = startGridRequest();
    $("loadMoreWrap").classList.add("hidden");
    $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载收藏夹...</div>`;
    const res = await apiGet("/api/fav/folders");
    if (!finish()) return;
    if (res.code !== 0) {
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">${escapeHtml(res.message || "请先扫码登录查看收藏夹")}</div>`;
      return;
    }
    const folders = res.data.folders || [];
    state.favFolders = folders;
    if (folders.length === 0) {
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">暂无收藏夹</div>`;
      return;
    }
    if (!state.favMediaId || !folders.some((f) => String(f.id) === String(state.favMediaId))) {
      state.favMediaId = String(folders[0].id);
    }
    const bar = $("subBar");
    bar.classList.remove("hidden");
    bar.innerHTML = folders
      .map(
        (f) =>
          `<button class="sub-pill ${String(f.id) === String(state.favMediaId) ? "active" : ""}" data-fid="${f.id}">${escapeHtml(f.title)} (${f.media_count})</button>`
      )
      .join("");
    bar.querySelectorAll(".sub-pill").forEach((btn) => {
      btn.onclick = () => {
        state.favMediaId = btn.dataset.fid;
        bar.querySelectorAll(".sub-pill").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        loadFavList(true);
      };
    });
    loadFavList(true);
  }

  async function loadFavList(reset = false) {
    if (!reset && activeGridRequest) return;
    if (!reset && !state.favHasMore) return;
    const finish = startGridRequest();
    if (reset) {
      state.favPage = 1;
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载收藏内容...</div>`;
    }
    const res = await apiGet(`/api/fav/list?media_id=${state.favMediaId}&pn=${state.favPage}`);
    if (!finish()) return;
    if (res.code !== 0) {
      showGridError(res.message || "加载收藏夹失败", reset, loadFavList);
      return;
    }
    state.favHasMore = Boolean(res.data.has_more);
    $("loadMoreWrap").classList.toggle("hidden", !state.favHasMore);
    $("loadMoreBtn").textContent = "加载更多收藏";
    renderCards(res.data.items || [], !reset);
    state.favPage += 1;
  }

  let spaceCollapsed = false;
  let spaceLastScrollTop = 0;
  let spaceToggleLockUntil = 0;

  function setSpaceCollapsed(collapsed) {
    const dock = $("spaceHeaderDock");
    if (!dock) return;
    const next = Boolean(collapsed);
    if (spaceCollapsed === next && dock.classList.contains("is-collapsed") === next) return;
    spaceCollapsed = next;
    spaceToggleLockUntil = performance.now() + 420;
    dock.classList.toggle("is-collapsed", next);
  }

  function measureSpaceHeaderDock() {
    const dock = $("spaceHeaderDock");
    const sub = $("subBar");
    const banner = $("spaceBanner");
    if (!dock || !dock.classList.contains("is-space-dock")) return;
    const fullW = Math.max(240, dock.clientWidth || 0);
    const backBtn = $("spaceBackBtn");
    const backW = backBtn ? backBtn.offsetWidth : 74;
    // Compact capsule holds ONLY: left pad (12) + backBtn + gap (10) + 38px avatar + right pad (12) + borders (4)
    const minW = Math.ceil(12 + backW + 10 + 38 + 12 + 4);
    dock.style.setProperty("--banner-full-w", `${fullW}px`);
    dock.style.setProperty("--banner-min-w", `${minW}px`);

    let subTotal = 0;
    if (sub && !sub.classList.contains("hidden")) {
      const subStyle = getComputedStyle(sub);
      subTotal = (sub.offsetHeight || 36) + (parseFloat(subStyle.marginBottom) || 20);
      dock.style.setProperty("--subbar-shift", `${-Math.round(subTotal)}px`);
    }
    // Lock dock explicit height at true expanded height (including bottom spacing) so cards never tuck underneath
    if (!spaceCollapsed && banner && !banner.classList.contains("hidden")) {
      dock.classList.add("no-anim");
      dock.style.removeProperty("--dock-h");
      void dock.offsetHeight;
      const bannerStyle = getComputedStyle(banner);
      const bannerTotal = (banner.offsetHeight || 110) + (parseFloat(bannerStyle.marginBottom) || 24);
      const dockPadTop = parseFloat(getComputedStyle(dock).paddingTop) || 10;
      const exactH = Math.ceil(Math.max(dock.offsetHeight, dockPadTop + subTotal + bannerTotal));
      if (exactH > 0) dock.style.setProperty("--dock-h", `${exactH}px`);
      requestAnimationFrame(() => dock.classList.remove("no-anim"));
    }
  }

  function resetSpaceHeaderDock(active) {
    const dock = $("spaceHeaderDock");
    if (!dock) return;
    spaceCollapsed = false;
    spaceLastScrollTop = 0;
    spaceToggleLockUntil = 0;
    dock.style.removeProperty("--dock-h");
    dock.classList.toggle("is-space-dock", Boolean(active));
    dock.classList.remove("is-collapsed");
  }

  async function loadUpSpace(mid) {
    const finish = startGridRequest();
    resetSpaceHeaderDock(false);
    $("loadMoreWrap").classList.add("hidden");
    $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载 UP 主空间...</div>`;
    const res = await apiGet(`/api/space?mid=${encodeURIComponent(mid)}`);
    if (!finish()) return;
    if (res.code !== 0 || !res.data) {
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">${escapeHtml(res.message || "加载空间失败")}</div>`;
      return;
    }
    const c = res.data.card;
    $("viewTitle").textContent = `UP 主空间 · ${c.name}`;
    const banner = $("spaceBanner");
    banner.classList.remove("hidden");
    banner.innerHTML = `
      <button class="ghost-btn space-back-btn" id="spaceBackBtn" title="返回上一页">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
        <span>返回</span>
      </button>
      <img class="space-avatar" id="spaceAvatarBtn" src="${proxyImg(c.face)}" alt="" title="点击回到顶部" />
      <div class="space-info">
        <div class="space-name-row">
          <span class="space-name">${escapeHtml(c.name)}</span>
          <span class="comment-lv">LV${c.level || 0}</span>
        </div>
        <div class="space-sign">${escapeHtml(c.sign || "这个人很懒，什么都没有写")}</div>
        <div class="space-stats">
          <span>粉丝 ${fmtNum(c.fans)}</span>
          <span>关注 ${fmtNum(c.attention)}</span>
          <span>获赞 ${fmtNum(c.likes)}</span>
          <span>投稿 ${res.data.total || 0}</span>
          ${c.location ? `<span class="space-location"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6-5.33-6-10a6 6 0 1 1 12 0c0 4.67-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/></svg>${escapeHtml(c.location)}</span>` : ""}
        </div>
      </div>
      <button class="follow-btn ${c.following ? "following" : ""}" id="spaceFollowBtn">
        ${c.following ? "已关注" : "+ 关注"}
      </button>
    `;
    $("spaceBackBtn").onclick = () => {
      if (state.spaceReturnPlayer) {
        const ret = state.spaceReturnPlayer;
        state.spaceReturnPlayer = null;
        switchView(state.prevView || "feed");
        state.playerStack = Array.isArray(ret.stack) ? ret.stack : [];
        restorePlayer(ret);
      } else {
        switchView(state.prevView || "feed");
      }
    };
    $("spaceAvatarBtn").onclick = () => {
      if (spaceCollapsed || $("gridView").scrollTop > 10) {
        $("gridView").scrollTo({ top: 0, behavior: "smooth" });
        setSpaceCollapsed(false);
      }
    };
    let isFollowing = Boolean(c.following);
    $("spaceFollowBtn").onclick = async () => {
      const act = isFollowing ? 2 : 1;
      const r = await apiPost("/api/relation/modify", { fid: c.mid, act });
      if (r.code === 0) {
        isFollowing = !isFollowing;
        $("spaceFollowBtn").classList.toggle("following", isFollowing);
        $("spaceFollowBtn").textContent = isFollowing ? "已关注" : "+ 关注";
        toast(isFollowing ? "关注成功" : "已取消关注");
      } else {
        toast(r.message || "请先扫码登录");
      }
    };
    state.spaceVideoItems = res.data.items || [];
    state.spaceVideoCursor = res.data.next_aid || "";
    state.spaceVideoHasMore = Boolean(res.data.has_more);
    state.spaceCardName = c.name || "UP主";
    state.spaceTab = "videos";
    state.spaceDynOffset = "";
    state.spaceDynHasMore = false;
    state.spaceFavFolders = null;
    state.spaceFavMediaId = "";
    state.spaceFavFolderType = 0;
    state.spaceFavPage = 1;
    state.spaceFavHasMore = false;
    $("spaceFavBar")?.classList.add("hidden");

    const bar = $("subBar");
    bar.classList.remove("hidden");
    bar.innerHTML = `
      <button class="sub-pill active" data-stab="videos">投稿视频 (${res.data.total || state.spaceVideoItems.length})</button>
      <button class="sub-pill" data-stab="dynamics">TA 的动态</button>
      <button class="sub-pill" data-stab="favorites">TA 的收藏</button>
    `;
    bar.querySelectorAll(".sub-pill").forEach((btn) => {
      btn.onclick = () => {
        const tab = btn.dataset.stab;
        if (tab === state.spaceTab) return;
        activeGridRequest = null;
        state.spaceTab = tab;
        bar.querySelectorAll(".sub-pill").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        $("spaceFavBar")?.classList.toggle("hidden", tab !== "favorites");
        if (tab === "videos") {
          $("loadMoreWrap").classList.toggle("hidden", !state.spaceVideoHasMore);
          $("loadMoreBtn").textContent = "加载更多投稿";
          renderCards(state.spaceVideoItems, false);
        } else if (tab === "dynamics") {
          loadSpaceDynamics(true);
        } else if (tab === "favorites") {
          loadSpaceFavorites();
        }
        $("gridView").scrollTop = 0;
        spaceLastScrollTop = 0;
        setSpaceCollapsed(false);
      };
    });

    resetSpaceHeaderDock(true);
    requestAnimationFrame(() => measureSpaceHeaderDock());
    setTimeout(() => {
      if (state.view === "space") measureSpaceHeaderDock();
    }, 180);
    $("loadMoreWrap").classList.toggle("hidden", !state.spaceVideoHasMore);
    $("loadMoreBtn").textContent = "加载更多投稿";
    renderCards(state.spaceVideoItems, false);
  }

  async function loadMoreSpaceVideos() {
    if (activeGridRequest || !state.spaceVideoHasMore || !state.spaceMid) return;
    const finish = startGridRequest();
    $("loadMoreWrap").classList.remove("hidden");
    $("loadMoreBtn").textContent = "加载中...";

    const res = await apiGet(
      `/api/space/videos?mid=${encodeURIComponent(state.spaceMid)}&aid=${encodeURIComponent(state.spaceVideoCursor)}&up_name=${encodeURIComponent(state.spaceCardName || "")}`
    );
    if (!finish()) return;
    if (state.view !== "space" || state.spaceTab !== "videos") return;

    if (res.code !== 0 || !res.data) {
      $("loadMoreBtn").textContent = "加载更多投稿";
      return;
    }

    const existing = new Set(state.spaceVideoItems.map((v) => String(v.aid)));
    const incoming = (res.data.items || []).filter((v) => !existing.has(String(v.aid)));
    if (incoming.length > 0) {
      state.spaceVideoItems.push(...incoming);
      renderCards(incoming, true);
    }
    const nextCursor = res.data.next_aid || "";
    const stuck = !nextCursor || nextCursor === state.spaceVideoCursor;
    state.spaceVideoCursor = nextCursor;
    state.spaceVideoHasMore = Boolean(res.data.has_more) && !stuck;
    $("loadMoreWrap").classList.toggle("hidden", !state.spaceVideoHasMore);
    $("loadMoreBtn").textContent = "加载更多投稿";
  }

  async function loadSpaceFavorites() {
    if (!state.spaceMid) return;
    const favBar = $("spaceFavBar");
    const finish = startGridRequest();
    $("loadMoreWrap").classList.add("hidden");
    $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载 TA 的公开收藏夹...</div>`;

    let folders = state.spaceFavFolders;
    if (!Array.isArray(folders)) {
      const res = await apiGet(`/api/fav/folders?up_mid=${encodeURIComponent(state.spaceMid)}`);
      if (!finish() || state.view !== "space" || state.spaceTab !== "favorites") return;
      if (res.code !== 0) {
        if (favBar) favBar.classList.add("hidden");
        $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">${escapeHtml(res.message || "该 UP 主未公开收藏夹")}</div>`;
        return;
      }
      folders = (res.data?.folders || []).filter((f) => !f.is_private || String(state.spaceMid) === String(state.user?.mid || ""));
      state.spaceFavFolders = folders;
    } else if (!finish()) {
      return;
    }

    if (!folders.length) {
      if (favBar) favBar.classList.add("hidden");
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">该 UP 主未公开收藏夹（或暂无公开收藏）</div>`;
      return;
    }

    if (!state.spaceFavMediaId || !folders.some((f) => String(f.id) === String(state.spaceFavMediaId))) {
      state.spaceFavMediaId = String(folders[0].id);
      state.spaceFavFolderType = Number(folders[0].folder_type || 0);
    }

    if (favBar) {
      favBar.innerHTML = folders
        .map((f) => {
          const isAct = String(f.id) === String(state.spaceFavMediaId) && Number(f.folder_type || 0) === Number(state.spaceFavFolderType || 0);
          const kindBadge = f.kind === "season"
            ? `<span class="space-fav-kind">合集</span>`
            : (f.kind === "collected" ? `<span class="space-fav-kind">订阅</span>` : "");
          return `<button type="button" class="space-fav-pill ${isAct ? "active" : ""}" data-fid="${f.id}" data-ftype="${Number(f.folder_type || 0)}">${kindBadge}<span>${escapeHtml(f.title)}</span><span>(${Number(f.media_count || 0)})</span></button>`;
        })
        .join("");
      favBar.classList.remove("hidden");
      favBar.querySelectorAll(".space-fav-pill").forEach((btn) => {
        btn.onclick = () => {
          state.spaceFavMediaId = btn.dataset.fid;
          state.spaceFavFolderType = Number(btn.dataset.ftype || 0);
          favBar.querySelectorAll(".space-fav-pill").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          loadSpaceFavVideos(true);
        };
      });
    }
    loadSpaceFavVideos(true);
  }

  async function loadSpaceFavVideos(reset = false) {
    if (!state.spaceFavMediaId) return;
    if (!reset && (activeGridRequest || !state.spaceFavHasMore)) return;
    const finish = startGridRequest();
    if (reset) {
      state.spaceFavPage = 1;
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载收藏夹内容...</div>`;
    } else {
      $("loadMoreBtn").textContent = "加载中...";
    }
    const res = await apiGet(
      `/api/fav/list?media_id=${encodeURIComponent(state.spaceFavMediaId)}&pn=${state.spaceFavPage}&folder_type=${state.spaceFavFolderType || 0}`
    );
    if (!finish() || state.view !== "space" || state.spaceTab !== "favorites") return;
    if (res.code !== 0) {
      showGridError(res.message || "该收藏夹未公开或加载失败", reset, loadSpaceFavVideos);
      return;
    }
    const items = res.data?.items || [];
    state.spaceFavHasMore = Boolean(res.data?.has_more);
    $("loadMoreWrap").classList.toggle("hidden", !state.spaceFavHasMore);
    $("loadMoreBtn").textContent = "加载更多收藏";
    if (reset && !items.length) {
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">该收藏夹暂无公开视频</div>`;
    } else {
      renderCards(items, !reset);
    }
    state.spaceFavPage += 1;
  }

  function renderDynBodyHtml(d) {
    const textHtml = d.text ? `<div class="dyn-text">${escapeHtml(d.text)}</div>` : "";
    let imgsHtml = "";
    if (d.images && d.images.length) {
      imgsHtml = `<div class="dyn-imgs ${d.images.length === 1 ? "single" : ""}">${d.images
        .map((src) => `<img src="${proxyImg(src)}" loading="lazy" alt="" data-full="${proxyImg(src)}" />`)
        .join("")}</div>`;
    }
    let videoHtml = "";
    if (d.video && d.video.aid) {
      const v = d.video;
      videoHtml = `
        <div class="dyn-video" data-aid="${v.aid}" data-bvid="${v.bvid || ""}">
          <div class="dyn-video-thumb">
            <img src="${proxyImg(v.cover)}" loading="lazy" alt="" />
            ${v.duration ? `<span class="dyn-video-dur">${escapeHtml(v.duration)}</span>` : ""}
          </div>
          <div class="dyn-video-info">
            <div class="dyn-video-title">${escapeHtml(v.title)}</div>
            <div class="dyn-video-meta">▶ ${escapeHtml(v.views || "0")} · 弹幕 ${escapeHtml(v.danmaku || "0")}</div>
          </div>
        </div>
      `;
    }
    return textHtml + imgsHtml + videoHtml;
  }

  async function loadSpaceDynamics(reset = false) {
    if (!reset && activeGridRequest) return;
    if (!reset && !state.spaceDynHasMore) return;
    const finish = startGridRequest();
    $("loadMoreWrap").classList.remove("hidden");
    $("loadMoreBtn").textContent = "加载中...";

    if (reset) {
      state.spaceDynOffset = "";
      state.spaceDynHasMore = false;
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载 UP 主动态...</div>`;
    }

    const res = await apiGet(
      `/api/space/dynamic?mid=${encodeURIComponent(state.spaceMid)}&offset=${encodeURIComponent(state.spaceDynOffset)}`
    );
    if (!finish()) return;

    if (res.code !== 0) {
      $("loadMoreWrap").classList.add("hidden");
      if (reset) {
        $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">${escapeHtml(res.message || "动态加载失败")}</div>`;
      }
      return;
    }

    const items = res.data.items || [];
    state.spaceDynOffset = res.data.offset || "";
    state.spaceDynHasMore = Boolean(res.data.has_more);
    $("loadMoreWrap").classList.toggle("hidden", !state.spaceDynHasMore);
    $("loadMoreBtn").textContent = "加载更多动态";

    let listEl = $("videoGrid").querySelector(".dyn-list");
    if (reset || !listEl) {
      $("videoGrid").innerHTML = "";
      if (items.length === 0) {
        $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">暂无动态</div>`;
        return;
      }
      listEl = document.createElement("div");
      listEl.className = "dyn-list";
      $("videoGrid").appendChild(listEl);
    }

    for (const d of items) {
      const card = document.createElement("article");
      card.className = "dyn-card";
      const origHtml = d.orig
        ? `<div class="dyn-orig">
             <div class="dyn-time">@${escapeHtml(d.orig.author?.name || "原动态")} · ${escapeHtml(d.orig.author?.pub_time || "")}</div>
             ${renderDynBodyHtml(d.orig)}
           </div>`
        : "";

      card.innerHTML = `
        <div class="dyn-head">
          <img class="dyn-avatar" src="${proxyImg(d.author?.face || "")}" alt="" />
          <div>
            <div class="dyn-author">${escapeHtml(d.author?.name || "UP主")}</div>
            <div class="dyn-time">${escapeHtml(d.author?.pub_time || "")} ${escapeHtml(d.author?.pub_action || "")}</div>
          </div>
        </div>
        ${renderDynBodyHtml(d)}
        ${origHtml}
        <div class="dyn-stats">
          <span>转发 ${fmtNum(d.stat?.forward)}</span>
          <span>评论 ${fmtNum(d.stat?.comment)}</span>
          <span>点赞 ${fmtNum(d.stat?.like)}</span>
        </div>
      `;

      card.querySelectorAll(".dyn-video").forEach((vEl) => {
        vEl.addEventListener("click", () => openPlayer(vEl.dataset.aid, vEl.dataset.bvid || "", ""));
      });
      listEl.appendChild(card);
    }
  }

  async function loadSearch(reset = false) {
    if (!reset && activeGridRequest) return;
    const finish = startGridRequest();
    $("loadMoreWrap").classList.remove("hidden");

    const bar = $("subBar");
    bar.classList.remove("hidden");
    const searchTabs = [
      { id: "all", name: "综合" },
      { id: "live", name: "直播" },
      { id: "video", name: "视频" },
    ];
    bar.innerHTML = searchTabs
      .map(
        (t) =>
          `<button class="sub-pill ${t.id === state.searchType ? "active" : ""}" data-stype="${t.id}">${t.name}</button>`
      )
      .join("");
    bar.querySelectorAll(".sub-pill").forEach((btn) => {
      btn.onclick = () => {
        if (state.searchType === btn.dataset.stype) return;
        state.searchType = btn.dataset.stype;
        loadSearch(true);
      };
    });

    if (reset) {
      state.searchPage = 1;
      $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在搜索...</div>`;
    }
    const res = await apiGet(
      `/api/search?keyword=${encodeURIComponent(state.searchKeyword)}&page=${state.searchPage}&type=${encodeURIComponent(state.searchType)}`
    );
    if (!finish()) return;
    $("loadMoreBtn").textContent = "加载更多";
    if (res.code !== 0) {
      showGridError(`搜索失败: ${res.message || res.code}`, reset, loadSearch);
      return;
    }
    renderCards(res.data.items || [], !reset);
    state.searchPage += 1;
  }

  async function loadSimpleList(endpoint) {
    const finish = startGridRequest();
    $("loadMoreWrap").classList.add("hidden");
    $("videoGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">加载中...</div>`;
    const res = await apiGet(endpoint);
    if (!finish()) return;
    if (res.code !== 0) {
      showGridError(res.message || "加载失败", true, () => loadSimpleList(endpoint));
      return;
    }
    renderCards(res.data.items || [], false);
  }

  // ------------------------------------------------------------------
  // Algorithm Dislike / Feedback Popover
  // ------------------------------------------------------------------
  function hidePopover() {
    $("dislikePopover").classList.add("hidden");
  }

  async function addWatchLater(aid) {
    const res = await apiPost("/api/watch_later/add", { aid });
    toast(res.code === 0 ? "已添加到稍后再看" : (res.message || "操作失败"));
    return res.code === 0;
  }

  function showDislikePopover(anchorEl, item, cardEl) {
    const pop = $("dislikePopover");
    pop.innerHTML = "";

    const addWatchBtn = document.createElement("button");
    addWatchBtn.className = "popover-item";
    addWatchBtn.textContent = "🕒 添加至稍后再看";
    addWatchBtn.onclick = async () => {
      hidePopover();
      await addWatchLater(item.aid);
    };
    pop.appendChild(addWatchBtn);

    const shareCardBtn = document.createElement("button");
    shareCardBtn.className = "popover-item";
    shareCardBtn.textContent = "分享视频";
    shareCardBtn.onclick = () => {
      hidePopover();
      openShareModal({
        type: "video",
        aid: item.aid,
        bvid: item.bvid || "",
        title: item.title,
        cover: item.cover,
        upName: item.up_name || "",
      });
    };
    pop.appendChild(shareCardBtn);

    const dlCardBtn = document.createElement("button");
    dlCardBtn.className = "popover-item";
    dlCardBtn.textContent = "⬇ 下载视频";
    dlCardBtn.onclick = () => {
      hidePopover();
      openDownloadModal({
        aid: item.aid,
        cid: item.cid || "",
        bvid: item.bvid || "",
        ep_id: "",
        title: item.title || "视频",
        cover: item.cover || "",
        up_name: item.up_name || "UP主",
      });
    };
    pop.appendChild(dlCardBtn);

    const openStoryBtn = document.createElement("button");
    openStoryBtn.className = "popover-item";
    openStoryBtn.textContent = "📱 在短视频模式打开";
    openStoryBtn.onclick = () => {
      hidePopover();
      switchView("story", {
        forceReload: true,
        seedAid: item.aid,
        seedItem: {
          aid: item.aid,
          cid: item.cid || "",
          goto: "vertical_av",
          title: item.title,
          desc: "",
          cover: item.cover,
          owner: { mid: item.up_id || 0, name: item.up_name || "UP主", face: "" },
          stat: { view: item.views || 0, like: 0, reply: 0, favorite: 0, share: 0 },
        },
      });
    };
    pop.appendChild(openStoryBtn);

    if (item.up_id) {
      const upBtn = document.createElement("button");
      upBtn.className = "popover-item";
      upBtn.textContent = `👤 查看 UP 主: ${item.up_name || ""}`;
      upBtn.onclick = () => {
        hidePopover();
        openUpSpace(item.up_id);
      };
      pop.appendChild(upBtn);
    }

    const reasons = item.dislike_reasons && item.dislike_reasons.length
      ? item.dislike_reasons
      : [
          { id: 1, name: "不感兴趣（屏蔽此视频）", toast: "已屏蔽该视频，将减少类似推荐" },
          ...(item.up_id ? [{ id: 4, name: `屏蔽 UP 主: ${item.up_name || "此作者"}`, toast: `已屏蔽 UP 主 ${item.up_name || ""}` }] : []),
        ];

    const title = document.createElement("div");
    title.className = "popover-title";
    title.textContent = "屏蔽 / 不感兴趣";
    pop.appendChild(title);

    for (const r of reasons) {
      const btn = document.createElement("button");
      btn.className = "popover-item";
      const isUpBlock = Number(r.id) === 4 && Boolean(item.up_id);
      btn.textContent = isUpBlock ? `🚫 ${r.name}` : `👎 ${r.name}`;
      btn.onclick = async () => {
        hidePopover();
        if (isUpBlock) {
          removeCardsByUpMid(item.up_id);
          await apiPost("/api/blocklist/add", {
            type: "up",
            mid: String(item.up_id),
            name: item.up_name || "",
            aid: item.aid,
            goto: item.goto || "av",
            reason_id: 4,
            rid: item.tid || 0,
          });
          toast(r.toast || `已屏蔽 UP 主「${item.up_name || item.up_id}」`);
        } else {
          const res = await apiPost("/api/blocklist/add", {
            type: "video",
            aid: item.aid,
            title: item.title || "",
            up_name: item.up_name || "",
            goto: item.goto || "av",
            reason_id: r.id || 1,
            mid: item.up_id || 0,
            rid: item.tid || 0,
          });
          if (res.code !== 0) return toast(res.message || "屏蔽失败，请重试");
          removeCardsByAid(item.aid);
          toast(r.toast || "已标记不感兴趣并屏蔽此视频");
        }
      };
      pop.appendChild(btn);
    }

    if (item.up_id && !reasons.some((r) => Number(r.id) === 4)) {
      const blkUpBtn = document.createElement("button");
      blkUpBtn.className = "popover-item";
      blkUpBtn.textContent = `🚫 屏蔽 UP 主: ${item.up_name || "此作者"}`;
      blkUpBtn.onclick = async () => {
        hidePopover();
        removeCardsByUpMid(item.up_id);
        await apiPost("/api/blocklist/add", {
          type: "up",
          mid: String(item.up_id),
          name: item.up_name || "",
          aid: item.aid,
          goto: item.goto || "av",
          reason_id: 4,
        });
        toast(`已屏蔽 UP 主「${item.up_name || item.up_id}」，可在设置中管理`);
      };
      pop.appendChild(blkUpBtn);
    }

    if (item.tname) {
      const blkZoneBtn = document.createElement("button");
      blkZoneBtn.className = "popover-item";
      blkZoneBtn.textContent = `🏷️ 屏蔽分区: ${item.tname}`;
      blkZoneBtn.onclick = async () => {
        hidePopover();
        if (cardEl) {
          cardEl.classList.add("removing");
          setTimeout(() => cardEl.remove(), 220);
        }
        await apiPost("/api/blocklist/add", { type: "tag", tag: item.tname });
        toast(`已屏蔽标签/分区「${item.tname}」，可在设置中管理`);
      };
      pop.appendChild(blkZoneBtn);
    }

    const rect = anchorEl.getBoundingClientRect();
    pop.classList.remove("hidden");
    const popW = 248;
    const left = Math.min(window.innerWidth - popW - 12, Math.max(12, rect.right - popW));
    const top = Math.min(window.innerHeight - pop.offsetHeight - 12, Math.max(12, rect.bottom + 6));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function removeCardsByAid(aid) {
    const target = String(aid || "");
    if (!target) return;
    state.feedCache = state.feedCache.filter(item => String(item.aid) !== target);
    document.querySelectorAll(`.video-card[data-aid="${CSS.escape(target)}"]`).forEach(card => {
      card.classList.add("removing");
      setTimeout(() => card.remove(), 220);
    });
  }

  function removeCardsByUpMid(mid) {
    const target = String(mid || "");
    if (!target) return;
    document.querySelectorAll(`.video-card[data-up-mid="${CSS.escape(target)}"]`).forEach((el) => {
      el.classList.add("removing");
      setTimeout(() => el.remove(), 220);
    });
    if (Array.isArray(state.feedCache) && state.feedCache.length) {
      state.feedCache = state.feedCache.filter((it) => String(it.up_id || "") !== target);
    }
  }

  function showBlockActionPopover(anchorEl, opts) {
    const pop = $("dislikePopover");
    pop.innerHTML = "";
    const titleEl = document.createElement("div");
    titleEl.className = "popover-title";
    titleEl.textContent = "不感兴趣 / 屏蔽内容";
    pop.appendChild(titleEl);

    const addItem = (label, onClick) => {
      const btn = document.createElement("button");
      btn.className = "popover-item";
      btn.textContent = label;
      btn.onclick = async () => {
        hidePopover();
        await onClick();
      };
      pop.appendChild(btn);
    };

    if (opts.aid) {
      addItem("👎 不感兴趣（屏蔽此视频）", async () => {
        const res = await apiPost("/api/blocklist/add", {
          type: "video",
          aid: String(opts.aid),
          title: opts.title || "",
          up_name: opts.upName || "",
          goto: opts.goto || "av",
          mid: opts.upMid || 0,
          reason_id: 1,
        });
        if (res.code !== 0) return toast(res.message || "屏蔽失败，请重试");
        removeCardsByAid(opts.aid);
        toast("已屏蔽此视频，后续不再推荐");
        if (typeof opts.onBlockedVideo === "function") opts.onBlockedVideo();
      });
    }

    if (opts.upMid) {
      addItem(`🚫 屏蔽 UP 主: ${opts.upName || opts.upMid}`, async () => {
        removeCardsByUpMid(opts.upMid);
        await apiPost("/api/blocklist/add", {
          type: "up",
          mid: String(opts.upMid),
          name: opts.upName || "",
          aid: String(opts.aid || ""),
          goto: opts.goto || "av",
          reason_id: 4,
        });
        toast(`已屏蔽 UP 主「${opts.upName || opts.upMid}」，可在设置中解除`);
        if (typeof opts.onBlockedUp === "function") opts.onBlockedUp(String(opts.upMid));
      });
    }

    const tags = (opts.tags || []).slice(0, 4);
    if (tags.length) {
      const tHead = document.createElement("div");
      tHead.className = "popover-title";
      tHead.textContent = "屏蔽此视频标签";
      pop.appendChild(tHead);
      for (const tg of tags) {
        const name = typeof tg === "string" ? tg : tg.tag_name;
        if (!name) continue;
        addItem(`🏷️ 屏蔽标签: #${name}`, async () => {
          await apiPost("/api/blocklist/add", { type: "tag", tag: name });
          toast(`已屏蔽标签「#${name}」，可在设置中管理`);
          if (typeof opts.onBlockedTag === "function") opts.onBlockedTag(name);
        });
      }
    }

    const rect = anchorEl.getBoundingClientRect();
    pop.classList.remove("hidden");
    const popW = 248;
    const left = Math.min(window.innerWidth - popW - 12, Math.max(12, rect.right - popW));
    const preferTop = rect.bottom + pop.offsetHeight + 12 <= window.innerHeight
      ? rect.bottom + 6
      : Math.max(12, rect.top - pop.offsetHeight - 8);
    pop.style.left = `${left}px`;
    pop.style.top = `${preferTop}px`;
  }

  function searchByVideoTag(tagName) {
    const kw = String(tagName || "").trim();
    if (!kw) return;
    if (state.playerOpen) closePlayer();
    state.searchKeyword = kw;
    const inp = $("searchInput");
    if (inp) inp.value = kw;
    switchView("search");
  }

  function renderPlayerTags(tags, tname = "") {
    const bar = $("playerTagsBar");
    if (!bar) return;
    state.playerTags = Array.isArray(tags) ? tags : [];
    const list = [];
    if (tname) list.push({ name: tname, isZone: true });
    const seen = new Set(tname ? [tname] : []);
    for (const t of state.playerTags) {
      const n = String(t?.tag_name || t || "").trim();
      if (!n || seen.has(n)) continue;
      seen.add(n);
      list.push({ name: n, isZone: false });
    }
    if (!list.length) {
      bar.innerHTML = "";
      bar.classList.add("hidden");
      return;
    }
    bar.innerHTML = "";
    for (const item of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `video-tag-chip${item.isZone ? " zone-chip" : ""}`;
      btn.textContent = item.isZone ? item.name : `# ${item.name}`;
      btn.title = `左键搜索「${item.name}」 · 右键屏蔽该标签`;
      btn.addEventListener("click", () => searchByVideoTag(item.name));
      btn.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        showBlockActionPopover(btn, { tags: [item.name] });
      });
      bar.appendChild(btn);
    }
    bar.classList.remove("hidden");
  }

  const storyTagsCache = new Map();
  async function loadStoryVideoTags(aid, playSeq) {
    const box = $("storyTags");
    if (!box) return;
    box.innerHTML = "";
    box.classList.add("hidden");
    state.storyTags = [];
    if (!aid) return;
    let tags = storyTagsCache.get(String(aid));
    if (!tags) {
      const res = await apiGet(`/api/video/tags?aid=${encodeURIComponent(aid)}`);
      if (playSeq !== storyPlaySeq || state.view !== "story" || String(state.storyList[state.storyIndex]?.aid || "") !== String(aid)) return;
      tags = (res.code === 0 && Array.isArray(res.data?.tags)) ? res.data.tags : [];
      if (tags.length) storyTagsCache.set(String(aid), tags);
    }
    if (playSeq !== storyPlaySeq || state.view !== "story") return;
    state.storyTags = tags;
    if (!tags.length) return;
    box.innerHTML = "";
    for (const t of tags.slice(0, 5)) {
      const name = String(t.tag_name || "").trim();
      if (!name) continue;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "dy-tag-chip";
      chip.textContent = `#${name}`;
      chip.title = `搜索 #${name} · 右键屏蔽`;
      chip.addEventListener("click", (e) => {
        e.stopPropagation();
        searchByVideoTag(name);
      });
      chip.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        showBlockActionPopover(chip, {
          tags: [name],
          onBlockedTag: () => stepStory(1),
        });
      });
      box.appendChild(chip);
    }
    box.classList.remove("hidden");
  }

  // ------------------------------------------------------------------
  // Favorite Folder Picker Modal
  // ------------------------------------------------------------------
  async function openFavModal(aid, onSaved) {
    if (!state.loggedIn) {
      toast("请先扫码登录再收藏视频");
      openLoginModal();
      return;
    }
    const dialog = { aid, onSaved, initialIds: null };
    state.favDialog = dialog;
    $("confirmFavBtn").disabled = true;
    $("favModal").classList.remove("hidden");
    $("favFolderList").innerHTML = `<div class="empty-tip">加载收藏夹中...</div>`;

    const res = await apiGet(`/api/fav/folders?aid=${encodeURIComponent(aid)}`);
    if (state.favDialog !== dialog) return;
    if (res.code !== 0) {
      $("favFolderList").innerHTML = `<div class="empty-tip">${escapeHtml(res.message || "加载失败")}</div>`;
      return;
    }
    const folders = res.data.folders || [];
    dialog.initialIds = new Set(
      folders.filter((f) => f.fav_state === 1).map((f) => String(f.id))
    );
    $("favFolderList").innerHTML = folders
      .map(
        (f) => `
        <label class="fav-folder-row">
          <span class="fav-folder-left">
            <input type="checkbox" value="${f.id}" ${f.fav_state === 1 ? "checked" : ""} />
            <span>${escapeHtml(f.title)}</span>
          </span>
          <span class="muted">${f.media_count} 个视频</span>
        </label>
      `
      )
      .join("");
    $("confirmFavBtn").disabled = false;
  }

  async function saveFavModal() {
    const dialog = state.favDialog;
    const button = $("confirmFavBtn");
    if (!dialog?.initialIds || button.disabled) return;
    const checked = new Set(
      Array.from($("favFolderList").querySelectorAll("input:checked")).map((i) => i.value)
    );
    const addIds = [...checked].filter((id) => !dialog.initialIds.has(id)).join(",");
    const delIds = [...dialog.initialIds].filter((id) => !checked.has(id)).join(",");
    if (!addIds && !delIds) return closeFavModal();
    button.disabled = true;
    const res = await apiPost("/api/fav/deal", {
      aid: dialog.aid,
      add_media_ids: addIds,
      del_media_ids: delIds,
    });
    if (state.favDialog !== dialog) return;
    if (res.code !== 0) {
      button.disabled = false;
      toast(res.message || "收藏操作失败");
      return;
    }
    toast(checked.size > 0 ? "收藏夹已更新" : "已取消收藏");
    dialog.onSaved?.(checked.size > 0);
    closeFavModal();
  }

  function closeFavModal() {
    state.favDialog = null;
    $("favModal").classList.add("hidden");
  }

  // ------------------------------------------------------------------
  // Mobile-style Share Sheet Modal
  // ------------------------------------------------------------------
  async function copyText(text, okMsg = "已复制到剪贴板") {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast(okMsg);
    }
  }

  function openShareModal(info) {
    const isLive = info.type === "live";
    const idLabel = isLive
      ? `房间 ${info.roomId}`
      : (info.bvid || `av${info.aid}`);
    const shareUrl = isLive
      ? `https://live.bilibili.com/${info.roomId}`
      : `https://www.bilibili.com/video/${info.bvid || "av" + info.aid}`;

    state.shareData = {
      ...info,
      idLabel,
      shareUrl,
    };

    $("shareThumb").src = proxyImg(info.cover || "");
    $("shareTitle").textContent = info.title || "B站内容";
    $("shareSub").textContent = `${info.upName || "UP主"} · ${idLabel}`;
    $("shareCopyIdLabel").textContent = isLive ? "复制房间号" : "复制 BV 号";
    $("shareDynBox").classList.toggle("hidden", isLive);
    $("shareDynInput").value = "";
    $("shareQrWrap").classList.add("hidden");
    $("shareQrBox").innerHTML = window.renderQRCodeSVG(shareUrl, 168);
    $("shareModal").classList.remove("hidden");
  }

  function closeShareModal() {
    $("shareModal").classList.add("hidden");
  }

  // ------------------------------------------------------------------
  // HD Image Lightbox Viewer + Copy & Unified Glass Save
  // ------------------------------------------------------------------
  let currentViewerImgUrl = "";

  function openImageViewer(fullUrl) {
    if (!fullUrl) return;
    currentViewerImgUrl = fullUrl;
    $("imageViewerImg").src = fullUrl;
    const copyBtn = $("copyViewerImgBtn");
    if (copyBtn) {
      const lower = decodeURIComponent(fullUrl).toLowerCase();
      copyBtn.textContent = lower.includes(".gif") ? "复制动图 (GIF)" : "复制图片";
    }
    $("imageViewerModal").classList.remove("hidden");
  }

  function closeImageViewer() {
    $("imageViewerModal").classList.add("hidden");
    $("imageViewerImg").removeAttribute("src");
  }

  function showImageSavedCard(thumbUrl, filename, filePath) {
    syncFullscreenOverlays();
    const host = document.fullscreenElement || document.body;
    host.querySelectorAll(".save-toast-card").forEach((el) => el.remove());
    const card = document.createElement("div");
    card.className = "save-toast-card";
    card.innerHTML = `
      <img class="save-toast-thumb" src="${escapeHtml(thumbUrl)}" alt="" />
      <div class="save-toast-body">
        <div class="save-toast-title">图片已保存到下载目录</div>
        <div class="save-toast-name" title="${escapeHtml(filePath)}">${escapeHtml(filename)}</div>
        <div class="save-toast-actions">
          <button type="button" class="save-toast-btn" data-act="open">打开图片</button>
          <button type="button" class="save-toast-btn" data-act="reveal">打开位置</button>
        </div>
      </div>
    `;
    card.querySelectorAll(".save-toast-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        apiPost("/api/file/reveal", { path: filePath, action: btn.dataset.act }).catch(() => {});
      });
    });
    host.appendChild(card);
    setTimeout(() => {
      card.classList.add("leaving");
      setTimeout(() => card.remove(), 270);
    }, 5500);
  }

  async function saveViewerImageLocally() {
    const url = currentViewerImgUrl || $("imageViewerImg")?.src || "";
    if (!url) return;
    const btn = $("saveViewerImgBtn");
    const oldText = btn ? btn.textContent : "保存图片";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "保存中...";
    }
    const res = await apiPost("/api/image/save", { url });
    if (btn) {
      btn.disabled = false;
      btn.textContent = oldText;
    }
    if (res.code === 0 && res.data) {
      showImageSavedCard(url, res.data.filename, res.data.path);
    } else {
      toast(res.message || "保存图片失败");
    }
  }

  async function copyViewerImageToClipboard() {
    const img = $("imageViewerImg");
    const url = currentViewerImgUrl || img?.src || "";
    if (!url) {
      toast("图片正在加载中，请稍候再试");
      return;
    }
    const btn = $("copyViewerImgBtn");
    const oldText = btn ? btn.textContent : "复制图片";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "复制中...";
    }
    try {
      // Use native Windows clipboard backend first so animated GIFs & animated WebPs stay animated when pasted into QQ/WeChat/browsers!
      const res = await apiPost("/api/image/copy", { url });
      if (res.code === 0 && res.data) {
        if (res.data.is_animated) {
          toast("GIF 动图已复制，可在 QQ / 微信 / 浏览器直接 Ctrl+V 发送");
        } else {
          toast("图片已复制到剪贴板，可直接 Ctrl+V 粘贴");
        }
        return;
      }
      // Fallback to browser Clipboard API for static PNG if native clipboard is unavailable
      if (!img || !img.complete || !img.naturalWidth) throw new Error(res.message || "not ready");
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("toBlob failed");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      toast("图片已复制到剪贴板，可直接 Ctrl+V 粘贴");
    } catch {
      toast("复制图片失败，可点击「保存图片」下载");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = oldText;
      }
    }
  }

  // ------------------------------------------------------------------
  // Short Video (Douyin-PC Style + 3-Slot Ring Buffer Pre-Decoding: Prev / Active / Next)
  // ------------------------------------------------------------------
  const storyPreloadCache = new Map();
  const STORY_URL_TTL_MS = 20 * 60 * 1000; // Refresh cached Bilibili CDN signed URLs after 20 min idle
  let activeStoryVideo = null;
  let standbyStoryVideo = null;
  let standbyStoryAid = "";
  let standbyStoryQn = 0;
  let standbyStoryFetchedAt = 0;
  let prevStoryVideo = null;
  let prevStoryAid = "";
  let prevStoryQn = 0;
  let prevStoryFetchedAt = 0;
  let storyIdleReleaseTimer = null;
  let storyResumeWatchdog = null;
  let storyPausedAt = 0;

  function isStoryEntryFresh(entry) {
    if (!entry || !entry.fetchedAt) return false;
    return (Date.now() - entry.fetchedAt) < STORY_URL_TTL_MS;
  }

  function purgeStaleStoryCaches() {
    for (const [aid, entry] of storyPreloadCache.entries()) {
      if (entry.fetchedAt && !isStoryEntryFresh(entry)) {
        if (entry.bufferVideo) {
          entry.bufferVideo.pause();
          entry.bufferVideo.removeAttribute("src");
          entry.bufferVideo.load();
          entry.bufferVideo = null;
        }
        storyPreloadCache.delete(aid);
      }
    }
    if (standbyStoryAid && (!standbyStoryFetchedAt || (Date.now() - standbyStoryFetchedAt) >= STORY_URL_TTL_MS)) {
      clearStandbyStoryVideo(false);
    }
    if (prevStoryAid && (!prevStoryFetchedAt || (Date.now() - prevStoryFetchedAt) >= STORY_URL_TTL_MS)) {
      clearPrevStoryVideo();
    }
  }

  async function refreshActiveStoryStream(resumePos = null) {
    const item = state.storyList[state.storyIndex];
    const v = getStoryVideo();
    if (!item || !v || state.view !== "story") return;
    if (v.dataset.refreshingStream === "1") return;
    v.dataset.refreshingStream = "1";
    const targetAid = item.aid;
    const pos = resumePos !== null ? resumePos : (v.currentTime || 0);
    $("storyLoading")?.classList.remove("hidden");
    try {
      const playRes = await apiGet(buildPlayUrl(item.aid, item.cid, state.quality));
      if (state.view !== "story" || state.storyList[state.storyIndex]?.aid !== targetAid) return;
      if (playRes.code === 0 && playRes.data?.url) {
        playRes.data._fetchedAt = Date.now();
        const entry = storyPreloadCache.get(item.aid) || {};
        entry.playData = playRes.data;
        entry.playUrl = proxyVideo(playRes.data.url);
        entry.audioUrl = playRes.data.audio_url ? proxyVideo(playRes.data.audio_url) : "";
        entry.cid = playRes.data.cid || item.cid;
        entry.fetchedAt = Date.now();
        storyPreloadCache.set(item.aid, entry);
        populateQualitySelect($("storyQualitySelect"), playRes.data);
        populateAudioSelect($("storyAudioSelect"), playRes.data);
        setMediaSource(v, $("storyAudio"), playRes.data, pos, true, false, [], true);
        if (storyDanmaku) {
          storyDanmaku.setVideo(v);
          storyDanmaku.resize();
        }
      } else {
        $("storyLoading")?.classList.add("hidden");
      }
    } finally {
      delete v.dataset.refreshingStream;
    }
  }

  function clearStoryResumeWatchdog() {
    if (storyResumeWatchdog) {
      clearTimeout(storyResumeWatchdog);
      storyResumeWatchdog = null;
    }
  }

  function armStoryResumeWatchdog(v) {
    clearStoryResumeWatchdog();
    if (!v || v !== activeStoryVideo || state.view !== "story") return;
    const startT = v.currentTime || 0;
    const startGen = v.dataset.mediaGen;
    storyResumeWatchdog = setTimeout(() => {
      storyResumeWatchdog = null;
      if (state.view !== "story" || v !== activeStoryVideo || v.paused || v.ended) return;
      if (v.dataset.mediaGen !== startGen) return;
      const curT = v.currentTime || 0;
      const stalled = Math.abs(curT - startT) < 0.08 && (v.readyState < 3 || v.networkState === 3 || v.error);
      const staleAge = (Date.now() - (v._playFetchedAt || 0)) >= STORY_URL_TTL_MS;
      if (stalled || (Math.abs(curT - startT) < 0.08 && staleAge)) {
        refreshActiveStoryStream(curT);
      }
    }, 3200);
  }

  function getStoryVideo() {
    if (!activeStoryVideo) {
      activeStoryVideo = $("storyVideo");
      standbyStoryVideo = $("storyVideoAlt");
      prevStoryVideo = $("storyVideoPrev");
    }
    return activeStoryVideo;
  }

  function clearPrevStoryVideo() {
    prevStoryAid = "";
    prevStoryQn = 0;
    prevStoryFetchedAt = 0;
    if (prevStoryVideo) {
      prevStoryVideo.classList.remove("swipe-slot-active", "slot-animating");
      prevStoryVideo.style.transform = "translate3d(0, 0, 0)";
      clearMediaSource(prevStoryVideo, null);
    }
  }

  function clearStandbyStoryVideo(includePrev = false) {
    standbyStoryAid = "";
    standbyStoryQn = 0;
    standbyStoryFetchedAt = 0;
    if (standbyStoryVideo) {
      standbyStoryVideo.classList.remove("swipe-slot-active", "slot-animating");
      standbyStoryVideo.style.transform = "translate3d(0, 0, 0)";
      clearMediaSource(standbyStoryVideo, null);
    }
    if (includePrev) {
      clearPrevStoryVideo();
    }
  }

  function primeStandbyVideoFrame(v) {
    if (!v || v === activeStoryVideo || state.view !== "story") return;
    if (v.dataset.framePrimed === "1" || v.dataset.priming === "1") return;
    const gen = v.dataset.mediaGen;
    if (!gen) return;
    v.dataset.priming = "1";
    v.muted = true;
    const finishPrime = () => {
      delete v.dataset.priming;
      if (v.dataset.mediaGen !== gen) return;
      v.dataset.framePrimed = "1";
      syncStoryVideoOrientation(v);
      if (v !== activeStoryVideo && !v.classList.contains("swipe-slot-active")) {
        try {
          const dp = dashPlayers.get(v);
          if (dp) dp.pause();
          v.pause();
        } catch {}
      }
    };
    if (typeof v.requestVideoFrameCallback === "function") {
      v.requestVideoFrameCallback(() => finishPrime());
    } else {
      setTimeout(finishPrime, 60);
    }
    try {
      const dp = dashPlayers.get(v);
      if (dp) dp.play();
      const p = v.play();
      if (p && p.catch) p.catch(() => finishPrime());
    } catch {
      finishPrime();
    }
  }

  function parkStoryVideo(v) {
    if (!v) return;
    v.muted = true;
    v.classList.add("story-video-standby");
    v.classList.remove("swipe-slot-active", "slot-animating");
    v.style.transform = "translate3d(0, 0, 0)";
    v.dataset.framePrimed = "1";
    try {
      const dp = dashPlayers.get(v);
      if (dp) {
        dp.pause();
        dp.updateSettings({
          streaming: {
            scheduling: { scheduleWhilePaused: false },
            buffer: dashBufferSettings(v._playMeta, true),
          },
        });
      }
    } catch {}
    // Keep warm decoded GPU frame untouched (NEVER seek raw currentTime=0 on paused DASH or Chromium blanks the texture!)
    try { v.pause(); } catch {}
  }

  function warmStandbyStoryVideo(item, playData, selected = false) {
    if (!item || !item.aid || !playData || state.view !== "story") return;
    getStoryVideo();
    if (!standbyStoryVideo) return;
    if (!selected && !storyHasHeadroom(4)) return;
    if (hasStandbyStream(item)) return;
    standbyStoryAid = item.aid;
    standbyStoryQn = state.quality;
    standbyStoryFetchedAt = Number(playData._fetchedAt || Date.now());
    standbyStoryVideo.muted = true;
    standbyStoryVideo.loop = !state.storyAutoNext;
    standbyStoryVideo.removeAttribute("poster");
    setMediaSource(standbyStoryVideo, null, playData, 0, false, true);
    if (!selected && playData.mode === "dash") {
      const slot = standbyStoryVideo;
      const gen = slot.dataset.mediaGen;
      // Only warm an MP4 backup prefix if standby truly stalls (>2.2s) AND the playing clip has generous buffer (>=8s).
      const stalled = () => slot === standbyStoryVideo && slot.dataset.mediaGen === gen &&
        state.view === "story" && state.storyList[state.storyIndex + 1] === item &&
        !slot.error && slot.readyState < 2 && storyHasHeadroom(8);
      setTimeout(async () => {
        const entry = storyPreloadCache.get(item.aid);
        if (!stalled() || entry?.playData !== playData) return;
        const backup = await lookupStoryBackup(item, entry);
        if (backup && stalled() && entry === storyPreloadCache.get(item.aid)) {
          apiPost("/api/prefetch", { mpd_key: backup.mpd_key || "", video_url: backup.url, buffered: true });
        }
      }, 2200);
    }
  }

  function warmPrevStoryVideo(item, playData) {
    if (!item || !item.aid || !playData || state.view !== "story") return;
    getStoryVideo();
    if (!prevStoryVideo) return;
    if (hasPrevStream(item)) return;
    prevStoryAid = item.aid;
    prevStoryQn = state.quality;
    prevStoryFetchedAt = Number(playData._fetchedAt || Date.now());
    prevStoryVideo.muted = true;
    prevStoryVideo.loop = !state.storyAutoNext;
    prevStoryVideo.removeAttribute("poster");
    setMediaSource(prevStoryVideo, null, playData, 0, false, true);
  }

  function cleanupOldPreloads() {
    const keepAids = new Set();
    for (let i = Math.max(0, state.storyIndex - 2); i <= Math.min(state.storyList.length - 1, state.storyIndex + 3); i++) {
      keepAids.add(state.storyList[i].aid);
    }
    for (const [aid, entry] of storyPreloadCache.entries()) {
      if (!keepAids.has(aid)) {
        if (entry.bufferVideo) {
          entry.bufferVideo.pause();
          entry.bufferVideo.removeAttribute("src");
          entry.bufferVideo.load();
          entry.bufferVideo = null;
        }
        storyPreloadCache.delete(aid);
      }
    }
  }

  // Only count the contiguous range containing the playhead. A seek can leave
  // unrelated buffered ranges ahead, and 2x playback consumes them twice as fast.
  function storyHasHeadroom(seconds) {
    const v = activeStoryVideo;
    if (!v || v.paused || v.seeking || v.ended || v.readyState < 3 || storySwipeAnimating) return false;
    const t = v.currentTime;
    const ranges = v.buffered;
    for (let i = 0; i < (ranges?.length || 0); i++) {
      const end = ranges.end(i);
      if (ranges.start(i) <= t + 0.1 && t <= end) {
        return end - t >= seconds * (v.playbackRate || 1) || end >= v.duration - 0.05;
      }
    }
    return false;
  }

  // A timeupdate retries deferred work without polling while paused or stalled.
  const storyBackground = new Map();
  function deferStoryWork(key, seconds, run) {
    if (state.view !== "story") return;
    storyBackground.set(key, { seq: storyPlaySeq, seconds, run });
    flushStoryWork();
  }

  function flushStoryWork() {
    if (state.view !== "story") return;
    for (const [key, job] of storyBackground) {
      if (job.seq !== storyPlaySeq) {
        storyBackground.delete(key);
      } else if (storyHasHeadroom(job.seconds)) {
        storyBackground.delete(key);
        job.run();
      }
    }
  }

  function warmStoryNeighbor(item, entry) {
    const offset = state.storyList[state.storyIndex + 1]?.aid === item.aid ? 1 : 2;
    if (state.storyList[state.storyIndex + offset]?.aid !== item.aid) return;
    // Wait until the foreground video has solid buffer headroom (4s for next slot, 8s for +2 prefix)
    // so background transfers never saturate Chromium's 6 HTTP/1.1 sockets or cause mid-playback stalls.
    deferStoryWork("warm" + offset, offset === 1 ? 4 : 8, () => {
      if (storyPreloadCache.get(item.aid) !== entry || !isStoryEntryFresh(entry) ||
          state.storyList[state.storyIndex + offset]?.aid !== item.aid) return;
      if (offset === 1) {
        warmStandbyStoryVideo(item, entry.playData);
      } else if (!entry.prefetched) {
        entry.prefetched = true;
        apiPost("/api/prefetch", {
          buffered: true,
          mpd_key: entry.playData.mpd_key || "",
          video_url: entry.playData.url || "",
          audio_url: entry.playData.audio_url || "",
        }).catch(() => {});
      }
    });
  }

  function preloadStoryItem(item, warmVideoBuffer = false) {
    if (!item || !item.aid) return;
    let entry = storyPreloadCache.get(item.aid);
    if (entry && entry.fetchedAt && !isStoryEntryFresh(entry)) {
      storyPreloadCache.delete(item.aid);
      entry = null;
    }
    if (!entry) {
      entry = {
        promise: null,
        warm: warmVideoBuffer,
        playUrl: "",
        audioUrl: "",
        playData: null,
        cid: item.cid || "",
        fetchedAt: 0,
        commentsRes: null,
        danmakuItems: null,
        bufferVideo: null,
      };
      storyPreloadCache.set(item.aid, entry);

      // Preload exact blurred backdrop & avatar thumbnails so side letterbox margins refresh instantaneously on swipe
      if (item.cover) {
        const img = new Image();
        img.src = proxyImg(item.cover, "@480w.webp");
      }
      if (item.owner?.face) {
        const img2 = new Image();
        img2.src = proxyImg(item.owner.face, "@96w_96h_1c.webp");
      }

      entry.promise = (async () => {
        const playRes = await apiGet(buildPlayUrl(item.aid, item.cid, state.quality));
        if (storyPreloadCache.get(item.aid) !== entry) return;
        if (playRes.code === 0 && playRes.data?.url) {
          const nowTs = Date.now();
          playRes.data._fetchedAt = nowTs;
          entry.playData = playRes.data;
          entry.playUrl = proxyVideo(playRes.data.url);
          entry.audioUrl = playRes.data.audio_url ? proxyVideo(playRes.data.audio_url) : "";
          entry.cid = playRes.data.cid || item.cid;
          entry.fetchedAt = nowTs;
          item.cid = entry.cid;

          if (entry.warm) warmStoryNeighbor(item, entry);
        } else {
          storyPreloadCache.delete(item.aid);
        }
      })();
    } else if (warmVideoBuffer) {
      entry.warm = true;
      if (entry.playData?.url) warmStoryNeighbor(item, entry);
    }
  }

  let preloadTimers = [];

  function preloadUpcomingStories() {
    cleanupOldPreloads();
    preloadTimers.forEach((t) => clearTimeout(t));
    preloadTimers = [];

    const seq = storyPlaySeq;
    const prepare = (offset) => {
      if (seq !== storyPlaySeq || state.view !== "story") return;
      // Look up the next URL early once playback is underway; warmStoryNeighbor still
      // gates the actual media transfer on >=4s / >=8s of contiguous foreground buffer.
      deferStoryWork("prepare" + offset, offset === 1 ? 1.0 : 8, () => {
        const item = state.storyList[state.storyIndex + offset];
        if (item) preloadStoryItem(item, true);
      });
    };
    prepare(1);
    // Keep a small prefix one slot beyond the decoder once the active clip is well-buffered.
    preloadTimers.push(setTimeout(() => prepare(2), 600));
    // Keep queue well-stocked (at least 8 upcoming videos, even during rapid scrolling)
    ensureStoryQueueStocked();
  }

  function ensureStoryQueueStocked() {
    if (state.view !== "story" || state.storyList.length === 0 || state.storyFetching) return;
    const remainingAhead = state.storyList.length - 1 - state.storyIndex;
    if (remainingAhead <= 8) {
      const lastAid = state.storyList[state.storyList.length - 1]?.aid || "0";
      loadStoryBatch(lastAid, false);
    }
  }

  function setStoryInfoOpen(open) {
    const panel = $("storyInfoPanel");
    panel.classList.toggle("is-open", open);
    $("storyInfoBtn").setAttribute("aria-expanded", String(open));
    if (open) {
      panel.scrollTop = 0;
      $("storySettingsPopover").classList.add("hidden");
      $("storyMusicPopover").classList.add("hidden");
    }
  }

  function setStoryClean(clean) {
    $("storyStage").classList.toggle("clean-stage", clean);
    $("storyCleanBtn").setAttribute("aria-pressed", String(clean));
    $("storyCleanBtn").title = clean ? "退出清屏 (H)" : "清屏 (H)";
    $("storyCleanLabel").textContent = clean ? "退出清屏" : "清屏";
    if (clean) {
      setStoryInfoOpen(false);
      $("storySettingsPopover").classList.add("hidden");
      $("storyMusicPopover").classList.add("hidden");
    }
    if (storyDanmaku) storyDanmaku.resize();
    if (storyUpscaler) storyUpscaler.resize(true);
  }

  function showStoryError(title, reason, retry) {
    $("storyLoading").classList.add("hidden");
    $("storyPauseOverlay").classList.add("hidden");
    $("storyErrorTitle").textContent = title;
    $("storyErrorReason").textContent = reason || "请检查网络连接后重试";
    $("storyRetryBtn").onclick = retry;
    $("storyError").classList.remove("hidden");
    syncStoryPlayButton(false);
  }

  function clearStoryError() {
    $("storyError").classList.add("hidden");
    $("storyRetryBtn").onclick = null;
  }

  function syncStoryPlayButton(playing) {
    const button = $("storyPlayPauseBtn");
    const label = playing ? "暂停" : "播放";
    button.classList.toggle("playing", playing);
    button.setAttribute("aria-label", label);
    button.title = label + " (Space)";
  }

  function syncStoryProgress(time, duration) {
    const valid = Number.isFinite(duration) && duration > 0;
    const seek = $("storySeek");
    const position = valid ? Math.max(0, Math.min(time / duration, 1)) : 0;
    const text = `${fmtTime(time)} / ${fmtTime(valid ? duration : 0)}`;
    seek.disabled = !valid;
    seek.value = Math.round(position * 1000);
    seek.setAttribute("aria-valuetext", text);
    $("storyProgressBar").style.width = `${position * 100}%`;
    $("storyTime").textContent = text;
  }

  let storyBatchSeq = 0;

  async function loadStoryBatch(seedAid = "0", playFirst = false, seedItem = null) {
    if (state.storyFetching && !playFirst) return;
    const myBatchSeq = ++storyBatchSeq;
    const immediateSeed = Boolean(playFirst && seedItem && seedItem.aid);

    // playCurrentStory also tries to replenish the queue. Reserve this batch first.
    state.storyFetching = true;
    let res;
    try {
      if (immediateSeed) {
        state.storyList = [seedItem];
        state.storyIndex = 0;
        playCurrentStory();
        // Give the selected clip's /api/playurl request a head start.
        await new Promise((r) => setTimeout(r, 140));
        if (myBatchSeq !== storyBatchSeq || state.view !== "story") return;
      } else if (playFirst) {
        clearStoryError();
        $("storyStage").classList.add("empty-stage");
        $("storyBackdrop").style.backgroundImage = "";
        updateStoryCounter();
        $("storyLoading").classList.remove("hidden");
      }
      res = await apiGet(
        `/api/story?aid=${encodeURIComponent(seedAid)}&display_id=${state.storyDisplayId}&pull=1`
      );
    } finally {
      if (myBatchSeq === storyBatchSeq) state.storyFetching = false;
    }
    if (myBatchSeq !== storyBatchSeq || state.view !== "story") return;
    state.storyDisplayId += 1;

    if (res.code !== 0) {
      if (!state.storyList.length && playFirst) {
        showStoryError("短视频加载失败", res.message, () => loadStoryBatch(seedAid, true));
      } else if (!immediateSeed) {
        $("storyLoading").classList.add("hidden");
        toast(`短视频流加载失败: ${res.message || res.code}`);
      }
      return;
    }

    const rawIncoming = res.data.items || [];
    if (immediateSeed && state.storyList[0]?.aid === seedItem.aid) {
      // Enrich seedItem with full metadata (avatar, fans, desc, like/reply/fav/share) if returned by Story API
      const matched = rawIncoming.find((s) => s.aid === seedItem.aid);
      if (matched) {
        const cur0 = state.storyList[0];
        cur0.desc = matched.desc || cur0.desc;
        cur0.cid = cur0.cid || matched.cid || "";
        if (matched.owner) {
          cur0.owner = {
            mid: matched.owner.mid || cur0.owner?.mid || 0,
            name: matched.owner.name || cur0.owner?.name || "UP主",
            face: matched.owner.face || cur0.owner?.face || "",
            fans: matched.owner.fans || cur0.owner?.fans || 0,
          };
        }
        if (matched.stat) cur0.stat = matched.stat;
        if (state.view === "story" && state.storyIndex === 0) {
          if (cur0.owner?.face) $("storyUpAvatar").src = proxyImg(cur0.owner.face, "@96w_96h_1c.webp");
          $("storyUpName").textContent = `@${cur0.owner?.name || "UP主"}`;
          $("storyBriefAuthor").textContent = $("storyUpName").textContent;
          $("storyUpSub").textContent = cur0.owner?.fans
            ? `粉丝 ${fmtNum(cur0.owner.fans)} · 播放 ${fmtNum(cur0.stat?.view)}`
            : `播放 ${fmtNum(cur0.stat?.view)}`;
          const cleanDesc = (cur0.desc || "").trim();
          $("storyDesc").textContent = cleanDesc === "-" ? "" : cleanDesc;
          $("storyLikeNum").textContent = fmtNum(cur0.stat?.like || 0);
          $("storyReplyNum").textContent = fmtNum(cur0.stat?.reply || 0);
          $("storyFavNum").textContent = cur0.stat?.favorite ? fmtNum(cur0.stat.favorite) : "收藏";
          $("storyShareNum").textContent = cur0.stat?.share ? fmtNum(cur0.stat.share) : "分享";
        }
      }
    }

    const existingAids = new Set(state.storyList.map((s) => s.aid));
    const incoming = rawIncoming.filter((s) => !existingAids.has(s.aid));
    state.storyList.push(...incoming);
    updateStoryCounter();
    updateStoryNeighborPreviews();

    if (playFirst && !immediateSeed && state.storyList.length > 0) {
      state.storyIndex = 0;
      playCurrentStory();
    } else if (state.storyList.length === 0) {
      showStoryError("暂无短视频", "稍后再试，或返回首页查看其他视频", () => loadStoryBatch(seedAid, true));
    } else if (incoming.length > 0) {
      // Preloading also requests more items. Stop if the server returned only repeats.
      preloadUpcomingStories();
    }
  }

  function updateStoryCounter() {
    $("storyCounter").textContent = `${state.storyList.length ? state.storyIndex + 1 : 0} / ${state.storyList.length}`;
  }

  function pauseStoryVideo() {
    stopStoryStartup();
    cancelStoryRace();
    finishStoryTiming(storyTiming, true);
    const v = getStoryVideo();
    const a = $("storyAudio");
    if (v && !v.paused) v.pause();
    if (standbyStoryVideo && !standbyStoryVideo.paused) standbyStoryVideo.pause();
    if (prevStoryVideo && !prevStoryVideo.paused) prevStoryVideo.pause();
    if (a && !a.paused) a.pause();
    cancelStoryMusicRecognition();
    $("storyMusicPopover")?.classList.add("hidden");
  }

  let storyPlaySeq = 0;
  let storyWatchdogTimer = null;
  let storyStartup = null;

  function stopStoryStartup() {
    if (!storyStartup) return;
    clearTimeout(storyStartup.first);
    clearTimeout(storyStartup.retry);
    storyStartup = null;
  }

  let rescueSlot = null;
  let storyRace = null;
  let manuallyPausedSeq = -1;

  function pauseStoryByUser(video) {
    manuallyPausedSeq = storyPlaySeq;
    stopStoryStartup();
    cancelStoryRace();
    video.pause();
  }

  // The URL can be prepared while the card is sliding in. Only spend
  // bandwidth on a second stream if the selected DASH still has no frame.
  function lookupStoryBackup(item, entry) {
    if (!entry.backupRequest) {
      const query = buildPlayUrl(item.aid, entry.cid || item.cid, Math.min(80, state.quality), "&force_mp4=1");
      entry.backupRequest = apiGet(query).then(res => {
        if (res.code === 0 && res.data?.url && res.data.mode === "mp4") return res.data;
        entry.backupRequest = null;
        return null;
      });
    }
    return entry.backupRequest;
  }

  function cancelStoryRace() {
    const race = storyRace;
    if (!race) return;
    storyRace = null;
    clearTimeout(race.timeout);
    if (race.frameId != null) rescueSlot.cancelVideoFrameCallback?.(race.frameId);
    rescueSlot.removeEventListener("loadeddata", race.present);
    rescueSlot.removeEventListener("error", race.fail);
    clearMediaSource(rescueSlot, null);
  }

  async function raceStoryStart(video, item, entry, seq, gen, startup) {
    const current = () => startup === storyStartup && state.view === "story" && !storySwipeAnimating && !video.seeking &&
      manuallyPausedSeq !== seq && seq === storyPlaySeq && video === activeStoryVideo && video.dataset.mediaGen === gen &&
      state.storyList[state.storyIndex] === item && !state.playerOpen && !state.liveOpen &&
      !(video.currentTime > 0 || video.readyState >= 2);
    if (!current() || storyRace) return;
    const backup = await lookupStoryBackup(item, entry);
    if (!backup || !current() || storyRace) return;
    const slot = rescueSlot ||= $("storyVideoRescue");
    const race = storyRace = { primary: video };
    race.fail = () => {
      if (storyRace === race) cancelStoryRace();
    };
    race.present = () => {
      if (storyRace !== race) return;
      if (!current() || slot.readyState < 2) return race.fail();
      stopStoryStartup();
      // Commit only a decoded frame. The primary keeps playing until this point.
      storyRace = null;
      clearTimeout(race.timeout);
      slot.removeEventListener("loadeddata", race.present);
      slot.removeEventListener("error", race.fail);
      activeStoryVideo = slot;
      rescueSlot = video;
      video.muted = true;
      video.classList.add("story-video-standby");
      slot.classList.remove("story-video-standby");
      slot.dataset.framePrimed = "1";
      slot.loop = !state.storyAutoNext;
      slot.muted = state.storyMuted;
      slot.playbackRate = state.storySpeeds[state.storySpeedIdx];
      clearMediaSource(video, null);
      clearStoryResumeWatchdog();
      if (storyDanmaku) storyDanmaku.setVideo(slot);
      if (storyUpscaler) storyUpscaler.setVideo(slot);
      syncStoryVideoOrientation(slot);
      populateQualitySelect($("storyQualitySelect"), backup);
      populateAudioSelect($("storyAudioSelect"), backup);
      $("storyFirstFrameCover").hidden = true;
      $("storyLoading").classList.add("hidden");
      $("storyPauseOverlay")?.classList.add("hidden");
      syncStoryPlayButton(true);
      syncStoryVinylSpin(true);
      if (storyTiming) storyTiming.fallback = true;
      finishStoryTiming(storyTiming);
      if (slot.paused) slot.play().catch(() => {});
      flushStoryWork();
    };
    slot.muted = true;
    slot.loop = false;
    slot.style.transform = "translate3d(0, 0, 0)";
    slot.addEventListener("error", race.fail);
    race.timeout = setTimeout(race.fail, 5000);
    setMediaSource(slot, null, backup, 0, false, true);
    if (typeof slot.requestVideoFrameCallback === "function") {
      race.frameId = slot.requestVideoFrameCallback(race.present);
    } else {
      slot.addEventListener("loadeddata", race.present);
    }
    slot.play().catch(race.fail);
  }

  let storyTiming = null;

  // Keep only anonymous durations in the local server's in-memory ring.
  function finishStoryTiming(sample, skipped = false) {
    if (!sample || sample !== storyTiming) return;
    storyTiming = null;
    const now = performance.now();
    apiPost("/api/story/timings", {
      ready: sample.ready, dash: sample.dash, fallback: sample.fallback, skipped,
      urlMs: sample.urlMs ?? -1,
      frameMs: skipped ? -1 : Math.round(now - sample.start),
      waitMs: skipped ? -1 : Math.round(Math.max(0, now - sample.landed)),
    });
  }

  function useGuestDash(video) {
    const alt = video?._playMeta?.dash_fallback;
    if (!alt?.mpd_url || video !== activeStoryVideo || video.readyState >= 1 ||
        state.view !== "story" || storySwipeAnimating || state.storyList[state.storyIndex]?.aid !== alt.aid ||
        !window.dashjs || state.loggedIn || video.currentTime > 0) return false;
    if (storyTiming) storyTiming.fallback = true;
    populateQualitySelect($("storyQualitySelect"), alt);
    setMediaSource(video, $("storyAudio"), alt, 0, true, false, [], true);
    return true;
  }

  let storyStatusTimer = null;
  let storyPendingCommentAid = "";

  function showStoryCover(item) {
    const img = $("storyFirstFrameCover");
    if (!item?.cover) {
      img.hidden = true;
      return;
    }
    img.classList.remove("slot-animating");
    img.style.transform = "";
    img.src = proxyImg(item.cover, "@480w.webp");
    img.hidden = false;
  }

  function revealStoryFrame(video, seq) {
    const img = $("storyFirstFrameCover");
    if (img.hidden) return;
    const reveal = () => {
      if (seq !== storyPlaySeq || video !== activeStoryVideo || video.readyState < 2) return;
      img.hidden = true;
    };
    if (typeof video.requestVideoFrameCallback === "function") {
      video.requestVideoFrameCallback(reveal);
    } else if (video.readyState >= 2) {
      requestAnimationFrame(reveal);
    }
  }

  async function playCurrentStory(alreadyPromoted = false) {
    const item = state.storyList[state.storyIndex];
    if (!item) return;
    setStoryInfoOpen(false);
    clearStoryError();
    $("storyStage").classList.remove("empty-stage");
    $("storyTags").classList.add("hidden");
    state.storyTags = [];
    cancelStoryRace();
    const mySeq = ++storyPlaySeq;
    stopStoryStartup();
    const sample = storyTiming;
    if (sample) sample.landed = performance.now();
    storyBackground.clear();
    if (storyWatchdogTimer) {
      clearTimeout(storyWatchdogTimer);
      storyWatchdogTimer = null;
    }
    if (storyStatusTimer) {
      clearTimeout(storyStatusTimer);
      storyStatusTimer = null;
    }
    cancelStoryMusicRecognition();
    $("storyMusicPopover")?.classList.add("hidden");
    preloadTimers.forEach((t) => clearTimeout(t));
    preloadTimers = [];

    updateStoryCounter();
    updateStoryNeighborPreviews();
    syncStoryProgress(0, 0);
    if (storyDanmaku) storyDanmaku.clear();
    $("storyBackdrop").style.backgroundImage = item.cover ? `url("${proxyImg(item.cover, "@480w.webp")}")` : "";
    ensureStoryQueueStocked();
    $("storyUpAvatar").src = proxyImg(item.owner?.face || item.cover, "@96w_96h_1c.webp");
    $("storyUpName").textContent = `@${item.owner?.name || "UP主"}`;
    const storyPub = fmtVideoPubDate(item.pubdate);
    const storySubParts = [];
    if (item.owner?.fans) storySubParts.push(`粉丝 ${fmtNum(item.owner.fans)}`);
    storySubParts.push(`播放 ${fmtNum(item.stat?.view)}`);
    if (storyPub.short) storySubParts.push(storyPub.short);
    $("storyUpSub").textContent = storySubParts.join(" · ");
    $("storyUpSub").title = storyPub.full ? `发布于 ${storyPub.full}` : "";
    $("storyTitle").textContent = item.title || "无标题";
    $("storyTitle").title = item.title || "";
    $("storyBriefAuthor").textContent = $("storyUpName").textContent;
    $("storyBriefTitle").textContent = $("storyTitle").textContent;
    const cleanDesc = (item.desc || "").trim();
    $("storyDesc").textContent = cleanDesc === "-" ? "" : cleanDesc;
    $("storyLikeNum").textContent = fmtNum(item.stat?.like || 0);
    $("storyReplyNum").textContent = fmtNum(item.stat?.reply || 0);
    $("storyFavNum").textContent = item.stat?.favorite ? fmtNum(item.stat.favorite) : "收藏";
    $("storyShareNum").textContent = item.stat?.share ? fmtNum(item.stat.share) : "分享";
    state.storyUpMid = String(item.owner?.mid || "");
    storyReactions = {};
    renderStoryReactions(storyReactions);

    // Purge expired CDN URLs before evaluating standby/cache hits (prevents post-idle 403 freeze!)
    purgeStaleStoryCaches();
    clearStoryResumeWatchdog();
    if (storyIdleReleaseTimer) {
      clearTimeout(storyIdleReleaseTimer);
      storyIdleReleaseTimer = null;
    }

    // A poster covers the slide if the first frame is still in flight. Keep
    // that decoder and its network request instead of starting the same stream twice.
    const reuseNext = !alreadyPromoted && hasStandbyStream(item);
    const reusePrev = !alreadyPromoted && !reuseNext && hasPrevStream(item);
    const reuseStream = alreadyPromoted || reuseNext || reusePrev;
    const preDecodedHit = alreadyPromoted || isStandbyReadyFor(item) || isPrevReadyFor(item);
    if (preDecodedHit) $("storyFirstFrameCover").hidden = true;
    else showStoryCover(item);


    // If neither standby nor prev matched, tear down any stale or still-downloading neighbor slots (keep already-parked decoded neighbors!)
    if (!reuseStream) {
      const expectedNextAid = state.storyList[state.storyIndex + 1]?.aid || "";
      if (!standbyStoryAid || standbyStoryAid !== expectedNextAid || !standbyStoryVideo || standbyStoryVideo.readyState < 2) {
        clearStandbyStoryVideo(false);
      }
      const expectedPrevAid = state.storyList[state.storyIndex - 1]?.aid || "";
      if (prevStoryAid && (prevStoryAid !== expectedPrevAid || !prevStoryVideo || prevStoryVideo.readyState < 2)) {
        clearPrevStoryVideo();
      }
    }

    // Ensure current item metadata is loaded (instant if already in preload cache and fresh!)
    let entry = storyPreloadCache.get(item.aid);
    if (entry && entry.fetchedAt && !isStoryEntryFresh(entry)) {
      storyPreloadCache.delete(item.aid);
      entry = null;
    }
    if (!entry) {
      if (!preDecodedHit) $("storyLoading").classList.remove("hidden");
      preloadStoryItem(item, false);
      entry = storyPreloadCache.get(item.aid);
    } else if (!entry.playUrl && !preDecodedHit) {
      $("storyLoading").classList.remove("hidden");
    }

    if (entry.promise) await entry.promise;
    if (mySeq !== storyPlaySeq || state.view !== "story" || state.storyList[state.storyIndex]?.aid !== item.aid) return;

    if (sample) {
      sample.urlMs ??= Math.round(performance.now() - sample.start);
      sample.dash = entry.playData?.mode === "dash";
    }
    // Defer fetching comments while drawer is closed so comment avatars/emotes never contend with video startup
    const drawerHidden = $("storyCommentDrawer")?.classList.contains("hidden");
    if (entry.commentsRes && entry.commentsRes.code === 0) {
      storyPendingCommentAid = "";
      $("storyCommentCount").textContent = `共 ${fmtNum(entry.commentsRes.data.total)} 条`;
      renderCommentsInto($("storyCommentList"), entry.commentsRes.data.replies || [], item.aid, "story", entry.commentsRes.data.up_mid || state.storyUpMid);
    } else if (!drawerHidden) {
      storyPendingCommentAid = "";
      loadStoryComments(item.aid);
    } else {
      storyPendingCommentAid = item.aid;
      $("storyCommentList").innerHTML = `<div class="empty-tip">打开评论区加载评论</div>`;
      $("storyCommentCount").textContent = "";
    }

    if (!entry.playUrl) {
      hideFallbackStoryCards();
      showStoryError("暂时无法播放", "可以重试，或向下滚动看下一条", () => playCurrentStory());
      return;
    }

    if (entry.playData) {
      populateQualitySelect($("storyQualitySelect"), entry.playData);
      populateAudioSelect($("storyAudioSelect"), entry.playData);
    }

    let video = getStoryVideo();
    if (reuseStream) {
      if (!alreadyPromoted) {
        // Promote the existing media element without detaching its source.
        const oldActive = activeStoryVideo;
        if (reusePrev) {
          activeStoryVideo = prevStoryVideo;
          prevStoryVideo = oldActive;
          prevStoryAid = "";
          prevStoryQn = 0;
          prevStoryFetchedAt = 0;
          clearMediaSource(prevStoryVideo, null);
          prevStoryVideo.classList.add("story-video-standby");
          prevStoryVideo.classList.remove("swipe-slot-active", "slot-animating");
          prevStoryVideo.style.transform = "translate3d(0, 0, 0)";
        } else {
          activeStoryVideo = standbyStoryVideo;
          standbyStoryVideo = oldActive;
          standbyStoryAid = "";
          standbyStoryQn = 0;
          standbyStoryFetchedAt = 0;
          clearMediaSource(standbyStoryVideo, null);
          standbyStoryVideo.classList.add("story-video-standby");
          standbyStoryVideo.classList.remove("swipe-slot-active", "slot-animating");
          standbyStoryVideo.style.transform = "translate3d(0, 0, 0)";
        }
        activeStoryVideo.classList.remove("story-video-standby", "swipe-slot-active", "slot-animating");
        activeStoryVideo.style.transform = "translate3d(0, 0, 0)";
      }

      video = activeStoryVideo;
      hideFallbackStoryCards();
      const promotedDp = dashPlayers.get(video);
      if (promotedDp) {
        try {
          promotedDp.updateSettings({
            streaming: {
              scheduling: { scheduleWhilePaused: true },
              buffer: dashBufferSettings(video._playMeta, false),
            },
          });
        } catch {}
      }
      if (storyDanmaku) {
        storyDanmaku.setVideo(video);
        storyDanmaku.resize();
      }
      if (storyUpscaler) {
        storyUpscaler.setVideo(video);
        storyUpscaler.setSuspended(false);
      }
      video.loop = !state.storyAutoNext;
      video.muted = state.storyMuted;
      video.playbackRate = state.storySpeeds[state.storySpeedIdx];
      $("storyLoading").classList.toggle("hidden", video.readyState >= 2);
      if (video.ended || (video.duration > 1 && video.duration - video.currentTime < 0.25)) {
        try {
          if (promotedDp) promotedDp.seek(0);
          else video.currentTime = 0;
        } catch {}
      }
      if (promotedDp) {
        try { promotedDp.play(); } catch {}
      }
      video.play().catch(() => {});
    } else {
      if (storyDanmaku) {
        storyDanmaku.setVideo(video);
        storyDanmaku.resize();
      }
      if (storyUpscaler) {
        storyUpscaler.setVideo(video);
        storyUpscaler.setSuspended(false);
      }
      video.removeAttribute("poster");
      video.loop = !state.storyAutoNext;
      video.muted = state.storyMuted;
      video.playbackRate = state.storySpeeds[state.storySpeedIdx];
      setMediaSource(video, $("storyAudio"), entry.playData || { mode: "mp4", url: entry.playUrl }, 0, true, false);
    }

    if (!preDecodedHit) revealStoryFrame(video, mySeq);
    if (sample && sample === storyTiming) {
      if (preDecodedHit) finishStoryTiming(sample);
      else if (typeof video.requestVideoFrameCallback === "function") {
        video.requestVideoFrameCallback(() => {
          if (mySeq === storyPlaySeq && video === activeStoryVideo) {
            if (storyStartup?.video === video) stopStoryStartup();
            if (storyRace?.primary === video) cancelStoryRace();
            finishStoryTiming(sample);
          }
        });
      }
    }

    // Load danmaku AFTER binding storyDanmaku to the active video slot (with sequence guard against stale swipes)
    if (entry.danmakuItems) {
      if (storyDanmaku) storyDanmaku.load(entry.danmakuItems);
    } else if (entry.cid) {
      loadDanmakuInto(entry.cid, storyDanmaku, null, () => mySeq === storyPlaySeq && state.view === "story");
    }
    $("storyPauseOverlay")?.classList.add("hidden");
    syncStoryVideoOrientation(video);
    syncStoryPlayButton(!video.paused);
    if (video.readyState >= 2) syncStoryProgress(video.currentTime, video.duration);
    if (entry.cid || item.cid) {
      loadSubtitlesFor("story", item.aid, entry.cid || item.cid, () => mySeq === storyPlaySeq && state.view === "story");
    }

    // Limit startup recovery to this source, never interrupt a stream that
    // has already presented a frame or was changed by the user.
    // Give healthy multi-mirror DASH 650ms to render its first frame before racing a fallback MP4
    // (120ms caused frequent downgrades to throttled single-host 720P MP4 streams).
    const startupGen = video.dataset.mediaGen;
    if (!preDecodedHit && entry.playData?.mode === "dash") {
      // Give healthy multi-mirror DASH 650ms before racing a fallback MP4, and recheck once at 1400ms
      // if a transient seek or failed URL lookup skipped the first attempt.
      const startup = storyStartup = { video };
      const check = () => raceStoryStart(video, item, entry, mySeq, startupGen, startup);
      startup.first = setTimeout(check, 650);
      startup.retry = setTimeout(check, 1400);
    } else if (!preDecodedHit && entry.playData?.dash_fallback) {
      storyWatchdogTimer = setTimeout(() => {
        if (mySeq === storyPlaySeq && video.dataset.mediaGen === startupGen) useGuestDash(video);
      }, 2000);
    }

    // Give the current video priority over the next decoder and prefix fetch.
    preloadUpcomingStories();
    storyStatusTimer = setTimeout(() => {
      storyStatusTimer = null;
      if (mySeq !== storyPlaySeq || state.view !== "story") return;
      loadStoryUserStatus(item.aid, state.storyUpMid);
    }, preDecodedHit ? 80 : 380);

    // Trigger automatic music recognition (Bilibili official BGM -> Shazam acoustic fingerprint)
    initStoryMusicForItem(item, entry, mySeq);
    // Load video tags asynchronously without blocking playback startup
    setTimeout(() => {
      if (mySeq === storyPlaySeq && state.view === "story") loadStoryVideoTags(item.aid, mySeq);
    }, 450);

    startHistoryHeartbeat(() => {
      const cur = state.storyList[state.storyIndex];
      const curV = getStoryVideo();
      if (state.view !== "story" || !cur || !cur.cid || !curV) return null;
      return { aid: cur.aid, cid: cur.cid, progress: curV.currentTime, paused: curV.paused };
    });
  }

  // A fresh object belongs to each playback, even when swiping back to the same video.
  let storyReactions = {};

  function currentStoryReaction(item, reactions) {
    return state.view === "story" && reactions === storyReactions && state.storyList[state.storyIndex] === item;
  }

  async function loadStoryUserStatus(aid, upMid) {
    if (!state.loggedIn) return;
    const item = state.storyList[state.storyIndex];
    const reactions = storyReactions;
    const res = await apiGet(`/api/video/status?aid=${aid}&up_mid=${upMid}`);
    if (res.code !== 0 || !state.loggedIn || item?.aid !== aid || !currentStoryReaction(item, reactions)) return;
    // An action may already have succeeded while the initial status was loading.
    for (const [key, value] of Object.entries(res.data || {})) {
      if (!(key in reactions)) reactions[key] = value;
    }
    renderStoryReactions(reactions);
  }

  function renderStoryReactions(d) {
    $("storyLikeBtn").classList.toggle("liked", Boolean(d.liked));
    $("storyCoinBtn").classList.toggle("liked", (d.coins || 0) > 0);
    $("storyFavBtn").classList.toggle("liked", Boolean(d.favoured));
    state.storyFollowing = Boolean(d.following);
    $("storyFollowBtn").classList.toggle("following", state.storyFollowing);
    $("storyFollowBtn").textContent = state.storyFollowing ? "✓" : "+";
    $("storyFollowBtn").title = state.storyFollowing ? "取消关注" : "关注 UP 主";
    $("storyFollowBtn").setAttribute("aria-label", $("storyFollowBtn").title);
  }

  // ------------------------------------------------------------------
  // Short-Video Automatic Music Recognition (Bilibili BGM + Acoustic Shazam)
  // ------------------------------------------------------------------
  const storyMusicCache = new Map();
  const storyBgmChecked = new Set();
  let storyMusicAbort = null;
  let storyMusicTimer = null;
  let storyMusicSeq = 0;

  function cancelStoryMusicRecognition() {
    storyMusicSeq++;
    storyBackground.delete("music");
    if (storyMusicTimer) {
      clearTimeout(storyMusicTimer);
      storyMusicTimer = null;
    }
    if (storyMusicAbort) {
      try { storyMusicAbort.abort(); } catch {}
      storyMusicAbort = null;
    }
  }

  function syncStoryVinylSpin(isPlaying) {
    $("storyMusicDiscBtn")?.classList.toggle("spinning", Boolean(isPlaying));
  }

  function renderStoryMusicUI(mode, info = null, fallbackCover = "") {
    const pill = $("storyMusicPill");
    const icon = $("storyMusicIcon");
    const wave = $("storyMusicWave");
    const text = $("storyMusicText");
    const tag = $("storyMusicTag");
    const vinylBtn = $("storyMusicDiscBtn");
    const vinylImg = $("storyVinylCover");
    const vinylLbl = $("storyVinylLabel");

    if (vinylImg) {
      const cov = info?.cover || fallbackCover || "";
      vinylImg.src = cov ? proxyImg(cov, "@120w_120h_1c.webp") : "";
    }

    if (mode === "scanning") {
      state.storyMusicCurrent = null;
      pill?.classList.remove("hidden", "found");
      pill?.classList.add("scanning");
      icon?.classList.add("hidden");
      wave?.classList.remove("hidden");
      if (text) text.textContent = info?.statusText || "正在识别背景音乐...";
      tag?.classList.add("hidden");
      vinylBtn?.classList.add("scanning");
      if (vinylLbl) vinylLbl.textContent = "识曲中";
    } else if (mode === "found" && info?.title) {
      state.storyMusicCurrent = info;
      const label = info.artist ? `${info.title} - ${info.artist}` : info.title;
      pill?.classList.remove("hidden", "scanning");
      pill?.classList.add("found");
      icon?.classList.remove("hidden");
      wave?.classList.add("hidden");
      if (text) text.textContent = label;
      if (tag) {
        tag.textContent = info.source === "shazam" ? "声纹识曲" : "B站原声";
        tag.classList.remove("hidden");
      }
      vinylBtn?.classList.remove("scanning");
      if (vinylLbl) vinylLbl.textContent = "音乐";
    } else {
      state.storyMusicCurrent = null;
      pill?.classList.add("hidden");
      pill?.classList.remove("scanning", "found");
      icon?.classList.remove("hidden");
      wave?.classList.add("hidden");
      tag?.classList.add("hidden");
      vinylBtn?.classList.remove("scanning");
      if (vinylLbl) vinylLbl.textContent = "识曲";
    }

    if (!$("storyMusicPopover")?.classList.contains("hidden")) {
      populateStoryMusicPopover(mode, info);
    }
  }

  function populateStoryMusicPopover(mode = null, info = null) {
    const cur = info !== null ? info : state.storyMusicCurrent;
    const isScanning = mode === "scanning" || $("storyMusicPill")?.classList.contains("scanning");
    const coverImg = $("storyMusicPopCover");
    const fallback = $("storyMusicPopFallback");
    const titleEl = $("storyMusicPopTitle");
    const artistEl = $("storyMusicPopArtist");
    const albumEl = $("storyMusicPopAlbum");
    const copyBtn = $("storyMusicCopyBtn");
    const searchBtn = $("storyMusicSearchBtn");
    const mvBtn = $("storyMusicMvBtn");
    const retryBtn = $("storyMusicRetryBtn");

    if (isScanning) {
      if (titleEl) titleEl.textContent = info?.statusText || "正在提取音频声纹...";
      if (artistEl) artistEl.textContent = "请稍候片刻，正在匹配曲库";
      albumEl?.classList.add("hidden");
      if (coverImg) { coverImg.src = ""; coverImg.classList.add("hidden"); }
      fallback?.classList.remove("hidden");
      copyBtn?.classList.add("hidden");
      searchBtn?.classList.add("hidden");
      mvBtn?.classList.add("hidden");
      if (retryBtn) retryBtn.disabled = true;
      return;
    }

    if (retryBtn) retryBtn.disabled = false;

    if (cur && cur.found && cur.title) {
      if (titleEl) titleEl.textContent = cur.title;
      if (artistEl) artistEl.textContent = cur.artist || "未知歌手 / 创作者";
      const extraParts = [];
      if (cur.album) extraParts.push(`专辑：${cur.album}`);
      if (cur.genre) extraParts.push(cur.genre);
      if (cur.music_relation) extraParts.push(`${fmtNum(cur.music_relation)} 个同款视频`);
      if (extraParts.length && albumEl) {
        albumEl.textContent = extraParts.join(" · ");
        albumEl.classList.remove("hidden");
      } else {
        albumEl?.classList.add("hidden");
      }
      if (cur.cover && coverImg) {
        coverImg.src = proxyImg(cur.cover, "@200w_200h_1c.webp");
        coverImg.classList.remove("hidden");
        fallback?.classList.add("hidden");
      } else {
        if (coverImg) { coverImg.src = ""; coverImg.classList.add("hidden"); }
        fallback?.classList.remove("hidden");
      }
      copyBtn?.classList.remove("hidden");
      searchBtn?.classList.remove("hidden");
      const hasMv = Boolean(cur.mv_bvid || cur.mv_aid);
      mvBtn?.classList.toggle("hidden", !hasMv);
    } else {
      if (titleEl) titleEl.textContent = cur?.errorHint ? "暂时无法完成识曲" : "暂未识别到背景音乐";
      if (artistEl) artistEl.textContent = cur?.errorHint || "可能为纯人声/音效，或可点击下方按当前片段重新识曲";
      albumEl?.classList.add("hidden");
      if (coverImg) { coverImg.src = ""; coverImg.classList.add("hidden"); }
      fallback?.classList.remove("hidden");
      copyBtn?.classList.add("hidden");
      searchBtn?.classList.add("hidden");
      mvBtn?.classList.add("hidden");
    }
  }

  function initStoryMusicForItem(item, entry, playSeq) {
    const fallbackCov = item.owner?.face || item.cover || "";
    const cached = storyMusicCache.get(item.aid);
    if (cached) {
      if (cached.found) renderStoryMusicUI("found", cached, fallbackCov);
      else renderStoryMusicUI("none", null, fallbackCov);
      return;
    }
    if (!state.storyAutoMusic) {
      renderStoryMusicUI("none", null, fallbackCov);
      return;
    }
    renderStoryMusicUI("none", null, fallbackCov);
    storyMusicTimer = setTimeout(() => {
      storyMusicTimer = null;
      if (playSeq !== storyPlaySeq || state.view !== "story") return;
      deferStoryWork("music", 6, () => runStoryMusicRecognition(item, entry, playSeq, false, -1));
    }, 1800);
  }

  async function runStoryMusicRecognition(item, entry, playSeq, forceAcoustic = false, targetTimeSec = -1) {
    if (!item || !item.aid) return;
    cancelStoryMusicRecognition();
    const myMusicSeq = ++storyMusicSeq;
    const ctrl = new AbortController();
    storyMusicAbort = ctrl;
    const fallbackCov = item.owner?.face || item.cover || "";
    const cid = entry?.cid || item.cid || "";

    const isStale = () =>
      myMusicSeq !== storyMusicSeq ||
      playSeq !== storyPlaySeq ||
      state.view !== "story" ||
      state.storyList[state.storyIndex]?.aid !== item.aid;

    renderStoryMusicUI("scanning", { statusText: forceAcoustic ? "正在识别当前片段..." : "正在识别背景音乐..." }, fallbackCov);

    // Stage 1: Instant Bilibili official BGM detection (unlimited, zero Shazam quota!)
    // Also run on manual click if we haven't checked Bilibili official BGM for this video yet.
    if (!forceAcoustic || !storyBgmChecked.has(item.aid)) {
      try {
        const bgmRes = await apiGet(`/api/story/music?aid=${encodeURIComponent(item.aid)}&cid=${encodeURIComponent(cid)}`);
        if (isStale()) return;
        if (bgmRes.code === 0) {
          storyBgmChecked.add(item.aid);
          if (bgmRes.data?.found && bgmRes.data?.title) {
            storyMusicCache.set(item.aid, bgmRes.data);
            renderStoryMusicUI("found", bgmRes.data, fallbackCov);
            if (forceAcoustic) {
              toast(`识别成功：《${bgmRes.data.title}》`);
            }
            return;
          }
        }
      } catch {}
      if (!forceAcoustic) {
        await new Promise((r) => setTimeout(r, 320));
        if (isStale()) return;
      }
    }

    // Recheck after the metadata round trip, before downloading audio.
    if (!forceAcoustic && !storyHasHeadroom(6)) {
      deferStoryWork("music", 6, () => runStoryMusicRecognition(item, entry, playSeq, false, -1));
      return;
    }

    // Stage 2: Browser-native Acoustic Fingerprinting (Shazam)
    if (!window.BiliMusicRecognizer) {
      renderStoryMusicUI("none", null, fallbackCov);
      return;
    }
    renderStoryMusicUI("scanning", { statusText: forceAcoustic ? "声纹识别当前片段..." : "声纹听歌识曲中..." }, fallbackCov);

    let sig = null;
    let liveMuted = false;
    let decodeFailed = false;
    try {
      const pd = entry?.playData || getStoryVideo()?._playMeta || null;
      const audioUrls = [];
      if (pd?.mode === "dash" && pd?.mpd_key) {
        // Dedicated Web-Audio-decodable AAC track (avoids Dolby EC-3 & huge Hi-Res FLAC!)
        audioUrls.push(`/proxy/dash/${encodeURIComponent(pd.mpd_key)}/recog.m4s`);
        audioUrls.push(`/proxy/dash/${encodeURIComponent(pd.mpd_key)}/audio.m4s`);
      } else if (pd?.audio_url) {
        audioUrls.push(`/proxy/video?url=${encodeURIComponent(pd.audio_url)}`);
      } else if (entry?.playUrl) {
        audioUrls.push(entry.playUrl.startsWith("/proxy/") ? entry.playUrl : `/proxy/video?url=${encodeURIComponent(entry.playUrl)}`);
      }

      const fpOpts = { maxAlts: forceAcoustic ? 1 : 0 };
      for (const aUrl of audioUrls) {
        if (isStale()) return;
        try {
          const resSig = await window.BiliMusicRecognizer.fingerprintFromUrl(aUrl, targetTimeSec, ctrl.signal, fpOpts);
          if (resSig && resSig.outOfRange) {
            // Current playback position is beyond fetched prefix -> jump straight to live capture!
            sig = null;
            break;
          }
          if (resSig && resSig.uri) {
            sig = resSig;
            break;
          }
        } catch {
          decodeFailed = true;
        }
      }
      if (isStale()) return;

      // Fallback: live stream capture from the playing video element (with anti-aliased 16kHz resampling)
      if (!sig) {
        const vEl = getStoryVideo();
        if (vEl && !vEl.paused) {
          const liveSig = await window.BiliMusicRecognizer.fingerprintFromLiveVideo(vEl, 5200, ctrl.signal);
          if (liveSig && liveSig.muted) {
            liveMuted = true;
          } else if (liveSig && liveSig.uri) {
            sig = liveSig;
            decodeFailed = false;
          }
        }
      }
    } catch {
      decodeFailed = true;
      sig = null;
    }

    if (isStale()) return;
    if (!sig || !sig.uri) {
      // Never poison cache on transient decode failure or muted video
      if (!forceAcoustic && !decodeFailed && !liveMuted) {
        storyMusicCache.set(item.aid, { found: false });
      }
      renderStoryMusicUI("none", liveMuted ? { errorHint: "视频已静音，取消静音后可实时识曲" } : null, fallbackCov);
      if (forceAcoustic) {
        toast(liveMuted ? "视频已静音，取消静音后再试实时识曲" : "未能提取到有效音频片段");
      }
      return;
    }

    const candidates = [sig];
    if (Array.isArray(sig.alts)) {
      for (const a of sig.alts) {
        if (a && a.uri) candidates.push(a);
      }
    }

    let rateLimitedMsg = "";
    let networkErrMsg = "";
    for (const cand of candidates) {
      if (isStale()) return;
      try {
        const recRes = await apiPost("/api/music/recognize", {
          uri: cand.uri,
          samplems: cand.samplems || 6000,
          aid: item.aid,
          cid,
          manual: Boolean(forceAcoustic),
        });
        if (isStale()) return;
        if (recRes.code === -429) {
          rateLimitedMsg = recRes.message || "识曲请求较频繁，请稍后重试";
          break;
        }
        if (recRes.code !== 0) {
          networkErrMsg = recRes.message || "识曲服务暂时不可用";
          break;
        }
        if (recRes.data?.found && recRes.data?.title) {
          storyMusicCache.set(item.aid, recRes.data);
          renderStoryMusicUI("found", recRes.data, fallbackCov);
          if (forceAcoustic) {
            toast(`识别成功：《${recRes.data.title}》`);
          }
          return;
        }
      } catch {
        networkErrMsg = "识曲请求失败";
        break;
      }
    }

    if (isStale()) return;
    // Only cache { found: false } on a genuine clean HTTP 200 miss (NEVER on 429 or network error!)
    if (!forceAcoustic && !rateLimitedMsg && !networkErrMsg) {
      storyMusicCache.set(item.aid, { found: false });
    }
    const errHint = rateLimitedMsg || networkErrMsg || "";
    renderStoryMusicUI("none", errHint ? { errorHint: errHint } : null, fallbackCov);
    if (forceAcoustic) {
      if (rateLimitedMsg) {
        toast(rateLimitedMsg);
      } else if (networkErrMsg) {
        toast(networkErrMsg);
      } else {
        toast("当前片段未匹配到曲库歌曲");
      }
    }
  }

  async function loadStoryComments(aid) {
    const listEl = $("storyCommentList");
    listEl.innerHTML = `<div class="empty-tip">加载评论中...</div>`;
    $("storyCommentCount").textContent = "";
    const res = await apiGet(`/api/comments?aid=${aid}&sort=2`);
    if (state.storyList[state.storyIndex]?.aid !== aid) return;
    if (res.code !== 0) {
      listEl.innerHTML = `<div class="empty-tip">评论暂不可用</div>`;
      return;
    }
    $("storyCommentCount").textContent = `共 ${fmtNum(res.data.total)} 条`;
    renderCommentsInto(listEl, res.data.replies || [], aid, "story", res.data.up_mid || state.storyUpMid);
  }

  let storySwipeAnimating = false;
  let storyDragOffsetY = 0;

  function hasStandbyStream(item) {
    return Boolean(
      item &&
      standbyStoryVideo &&
      standbyStoryAid === item.aid &&
      standbyStoryQn === state.quality &&
      standbyStoryFetchedAt &&
      (Date.now() - standbyStoryFetchedAt) < STORY_URL_TTL_MS &&
      !standbyStoryVideo.error &&
      standbyStoryVideo.dataset.mediaGen &&
      (dashPlayers.has(standbyStoryVideo) || standbyStoryVideo.src)
    );
  }

  function hasStoryFrame(v) {
    return v.readyState >= 2 && v.videoWidth > 0 &&
      (v.dataset.framePrimed === "1" || typeof v.requestVideoFrameCallback !== "function");
  }

  function isStandbyReadyFor(item) {
    return hasStandbyStream(item) && hasStoryFrame(standbyStoryVideo);
  }

  function hasPrevStream(item) {
    return Boolean(
      item &&
      prevStoryVideo &&
      prevStoryAid === item.aid &&
      prevStoryQn === state.quality &&
      prevStoryFetchedAt &&
      (Date.now() - prevStoryFetchedAt) < STORY_URL_TTL_MS &&
      !prevStoryVideo.error &&
      prevStoryVideo.dataset.mediaGen &&
      (dashPlayers.has(prevStoryVideo) || prevStoryVideo.src)
    );
  }

  function isPrevReadyFor(item) {
    return hasPrevStream(item) && hasStoryFrame(prevStoryVideo);
  }

  function hideFallbackStoryCards() {
    for (const id of ["storyPrevPreview", "storyNextPreview"]) {
      const card = $(id);
      if (!card) continue;
      card.classList.remove("slot-animating");
      card.style.visibility = "hidden";
      card.style.transform = id === "storyPrevPreview" ? "translate3d(0, -100%, 0)" : "translate3d(0, 100%, 0)";
    }
  }

  function resetIdleStorySlots() {
    getStoryVideo();
    for (const v of [standbyStoryVideo, prevStoryVideo]) {
      if (!v || v === activeStoryVideo) continue;
      v.classList.add("story-video-standby");
      v.classList.remove("swipe-slot-active", "slot-animating");
      v.style.transform = "translate3d(0, 0, 0)";
    }
    if (activeStoryVideo) {
      activeStoryVideo.classList.remove("story-video-standby", "swipe-slot-active", "slot-animating");
      activeStoryVideo.style.transform = "translate3d(0, 0, 0)";
    }
    hideFallbackStoryCards();
  }

  function updateStoryNeighborPreviews() {
    const fillCard = (prefix, item) => {
      const img = $(`story${prefix}Cover`);
      const up = $(`story${prefix}Up`);
      const title = $(`story${prefix}Title`);
      if (img) {
        img.hidden = !item?.cover;
        if (item?.cover) {
          const src = proxyImg(item.cover, "@480w.webp");
          if (img.getAttribute("src") !== src) img.src = src;
        } else img.removeAttribute("src");
      }
      if (up) up.textContent = item ? `@${item.owner?.name || item.up_name || "UP主"}` : "";
      if (title) title.textContent = item ? (item.title || "") : "";
    };
    fillCard("Prev", state.storyList[state.storyIndex - 1] || null);
    fillCard("Next", state.storyList[state.storyIndex + 1] || null);
  }

  function stepStory(delta, fromDrag = false) {
    if (state.storyList.length === 0 || storySwipeAnimating) return;
    const next = state.storyIndex + delta;
    if (next < 0) {
      toast("已经是第一条短视频了");
      return;
    }
    if (next >= state.storyList.length) {
      const lastAid = state.storyList[state.storyList.length - 1]?.aid || "0";
      loadStoryBatch(lastAid, false);
      toast("正在加载更多短视频...");
      return;
    }

    const track = $("storySwipeTrack");
    if (!track) {
      state.storyIndex = next;
      playCurrentStory();
      return;
    }

    getStoryVideo();
    const curItem = state.storyList[state.storyIndex] || null;
    const nextItem = state.storyList[next];
    const stageH = track.clientHeight || window.innerHeight;
    const startDy = fromDrag ? storyDragOffsetY : 0;
    storyDragOffsetY = 0;

    // Immediately keep infinite queue stocked even during rapid scrolling
    if ((state.storyList.length - 1 - next) <= 8) {
      const lastAid = state.storyList[state.storyList.length - 1]?.aid || "0";
      if (!state.storyFetching) loadStoryBatch(lastAid, false);
    }

    // Suspend WebGL upscaler BEFORE moving video slots so frozen canvas never overlaps or flashes
    if (storyUpscaler) storyUpscaler.setSuspended(true);
    // Refresh blurred side backdrop IMMEDIATELY at swipe start using preloaded @480w.webp
    if (nextItem?.cover) {
      $("storyBackdrop").style.backgroundImage = `url("${proxyImg(nextItem.cover, "@480w.webp")}")`;
    }

    const useLiveNext = delta > 0 && isStandbyReadyFor(nextItem);
    const useLivePrev = delta < 0 && isPrevReadyFor(nextItem);
    const incomingVideo = useLiveNext ? standbyStoryVideo : (useLivePrev ? prevStoryVideo : null);
    const incomingCard = !incomingVideo ? $(delta > 0 ? "storyNextPreview" : "storyPrevPreview") : null;
    stopStoryStartup();
    cancelStoryRace();
    finishStoryTiming(storyTiming, true);
    if (typeof window.performance !== "undefined") {
      storyTiming = { start: performance.now(), ready: !!incomingVideo,
        urlMs: storyPreloadCache.get(nextItem.aid)?.playData ? 0 : undefined };
    }
    const outgoingVideo = activeStoryVideo;
    const outgoingCover = $("storyFirstFrameCover");

    let finished = false;
    const swipeSeq = storyPlaySeq;
    cancelStoryMusicRecognition();
    if (!incomingVideo && nextItem) {
      preloadStoryItem(nextItem, false);
      updateStoryNeighborPreviews();
      // A committed swipe is foreground work. Start loading the selected
      // stream during the transition even if the old clip is stalled.
      const entry = storyPreloadCache.get(nextItem.aid);
      const startSelected = () => {
        if (finished || swipeSeq !== storyPlaySeq || state.view !== "story" ||
            state.storyList[next] !== nextItem || storyPreloadCache.get(nextItem.aid) !== entry ||
            !entry?.playData?.url || !isStoryEntryFresh(entry)) return;
        if (storyTiming) storyTiming.urlMs ??= Math.round(performance.now() - storyTiming.start);
        if (delta > 0) warmStandbyStoryVideo(nextItem, entry.playData, true);
        else warmPrevStoryVideo(nextItem, entry.playData);
      };
      if (entry?.playData) startSelected();
      else entry?.promise?.then(startSelected);
    }

    // Start the next lookup while the selected item slides into view. Do
    // not start another decoder or a prefix transfer until the buffer is safe.
    if (delta > 0 && nextItem && state.storyList[next + 1]) {
      const ahead = state.storyList[next + 1];
      const selected = storyPreloadCache.get(nextItem.aid);
      if (selected?.playData?.url && !storyPreloadCache.has(ahead.aid))
        preloadStoryItem(ahead, false);
    }

    // Enforce strict non-overlapping layer state: hide unused slot & unused fallback cards BEFORE animating
    for (const v of [standbyStoryVideo, prevStoryVideo]) {
      if (!v || v === incomingVideo || v === outgoingVideo) continue;
      v.classList.add("story-video-standby");
      v.classList.remove("swipe-slot-active", "slot-animating");
      v.style.transform = "translate3d(0, 0, 0)";
    }
    hideFallbackStoryCards();

    const initIncomingY = delta > 0 ? stageH : -stageH;
    const targetOutgoingY = delta > 0 ? -stageH : stageH;

    // Position outgoing & incoming layers at their exact starting coordinates WITHOUT transition first
    outgoingVideo.classList.remove("slot-animating", "story-video-standby", "swipe-slot-active");
    outgoingVideo.style.transform = `translate3d(0, ${startDy}px, 0)`;
    if (!outgoingCover.hidden) outgoingCover.style.transform = outgoingVideo.style.transform;
    outgoingVideo.muted = true; // clean audio handoff without overlap

    const incomingLayer = incomingVideo || incomingCard;
    if (incomingVideo) {
      syncStoryVideoOrientation(incomingVideo);
      incomingVideo.classList.remove("slot-animating");
      incomingVideo.classList.add("swipe-slot-active");
      incomingVideo.style.transform = `translate3d(0, ${initIncomingY + startDy}px, 0)`;
      // Start live playback (muted) right as it slides in so live frames are ALREADY running on arrival!
      const inDp = dashPlayers.get(incomingVideo);
      if (inDp) {
        try {
          inDp.updateSettings({
            streaming: {
              scheduling: { scheduleWhilePaused: true },
              buffer: dashBufferSettings(incomingVideo._playMeta, false),
            },
          });
          if (incomingVideo.ended || (incomingVideo.duration > 1 && incomingVideo.duration - incomingVideo.currentTime < 0.25)) {
            inDp.seek(0);
          }
          inDp.play();
        } catch {}
      } else if (incomingVideo.ended) {
        try { incomingVideo.currentTime = 0; } catch {}
      }
      incomingVideo.muted = true;
      incomingVideo.loop = !state.storyAutoNext;
      incomingVideo.playbackRate = state.storySpeeds[state.storySpeedIdx];
      incomingVideo.play().catch(() => {});
    } else if (incomingCard) {
      incomingCard.classList.remove("slot-animating");
      incomingCard.style.visibility = "visible";
      incomingCard.style.transform = `translate3d(0, ${initIncomingY + startDy}px, 0)`;
    }

    // Commit starting coordinates in 1 synchronous reflow, then launch GPU-composited slide straight to final resting position (0,0,0)
    void track.offsetHeight;

    storySwipeAnimating = true;
    outgoingVideo.classList.add("slot-animating");
    outgoingVideo.style.transform = `translate3d(0, ${targetOutgoingY}px, 0)`;
    if (!outgoingCover.hidden) {
      outgoingCover.classList.add("slot-animating");
      outgoingCover.style.transform = outgoingVideo.style.transform;
    }
    if (incomingLayer) {
      incomingLayer.classList.add("slot-animating");
      incomingLayer.style.transform = "translate3d(0, 0, 0)";
    }

    const canParkOutgoing = () => Boolean(
      curItem &&
      outgoingVideo &&
      outgoingVideo.readyState >= 2 &&
      outgoingVideo.videoWidth > 0 &&
      !$("storyAudio")?.dataset?.active &&
      (dashPlayers.has(outgoingVideo) || outgoingVideo.src)
    );

    const finishTransition = () => {
      if (finished) return;
      finished = true;
      if (incomingLayer) {
        incomingLayer.removeEventListener("transitionend", onEnd);
        incomingLayer.classList.remove("slot-animating");
      }
      outgoingVideo.classList.remove("slot-animating");
      outgoingCover.classList.remove("slot-animating");
      outgoingCover.style.transform = "";
      if (state.view !== "story" || swipeSeq !== storyPlaySeq || state.storyList[next] !== nextItem) {
        storySwipeAnimating = false;
        if (incomingVideo && incomingVideo !== activeStoryVideo) incomingVideo.pause();
        outgoingVideo.muted = state.storyMuted;
        resetIdleStorySlots();
        if (storyUpscaler) storyUpscaler.setSuspended(false);
        return;
      }

      const keepOut = canParkOutgoing();
      const outFetchedAt = Number(outgoingVideo._playFetchedAt || Date.now());

      if (useLiveNext && incomingVideo === standbyStoryVideo) {
        // Incoming video is ALREADY at translate3d(0,0,0), opacity:1, position:absolute, playing — ZERO move, ZERO flash!
        const recycledSlot = prevStoryVideo;
        activeStoryVideo = standbyStoryVideo;
        prevStoryVideo = outgoingVideo;
        standbyStoryVideo = recycledSlot;

        standbyStoryAid = "";
        standbyStoryQn = 0;
        standbyStoryFetchedAt = 0;

        activeStoryVideo.classList.remove("story-video-standby", "swipe-slot-active", "slot-animating");
        activeStoryVideo.style.transform = "translate3d(0, 0, 0)";

        if (keepOut) {
          prevStoryAid = curItem.aid;
          prevStoryQn = state.quality;
          prevStoryFetchedAt = outFetchedAt;
          parkStoryVideo(prevStoryVideo);
        } else {
          const stalePrev = prevStoryVideo;
          prevStoryAid = "";
          prevStoryQn = 0;
          prevStoryFetchedAt = 0;
          setTimeout(() => {
            if (stalePrev && stalePrev !== activeStoryVideo && !prevStoryAid) clearMediaSource(stalePrev, null);
          }, 50);
        }
        const staleStandby = standbyStoryVideo;
        setTimeout(() => {
          if (staleStandby && staleStandby !== activeStoryVideo && !standbyStoryAid) {
            staleStandby.classList.remove("swipe-slot-active", "slot-animating");
            staleStandby.style.transform = "translate3d(0, 0, 0)";
            clearMediaSource(staleStandby, null);
          }
        }, 50);

        activeStoryVideo.muted = state.storyMuted;
        $("storyPauseOverlay")?.classList.add("hidden");
        syncStoryVideoOrientation(activeStoryVideo);

        state.storyIndex = next;
        storySwipeAnimating = false;
        playCurrentStory(true);
      } else if (useLivePrev && incomingVideo === prevStoryVideo) {
        // Incoming prev video is ALREADY at translate3d(0,0,0), opacity:1, position:absolute, playing — ZERO move, ZERO flash!
        const recycledSlot = standbyStoryVideo;
        activeStoryVideo = prevStoryVideo;
        standbyStoryVideo = outgoingVideo;
        prevStoryVideo = recycledSlot;

        prevStoryAid = "";
        prevStoryQn = 0;
        prevStoryFetchedAt = 0;

        activeStoryVideo.classList.remove("story-video-standby", "swipe-slot-active", "slot-animating");
        activeStoryVideo.style.transform = "translate3d(0, 0, 0)";

        if (keepOut) {
          standbyStoryAid = curItem.aid;
          standbyStoryQn = state.quality;
          standbyStoryFetchedAt = outFetchedAt;
          parkStoryVideo(standbyStoryVideo);
        } else {
          const staleStandby = standbyStoryVideo;
          standbyStoryAid = "";
          standbyStoryQn = 0;
          standbyStoryFetchedAt = 0;
          setTimeout(() => {
            if (staleStandby && staleStandby !== activeStoryVideo && !standbyStoryAid) clearMediaSource(staleStandby, null);
          }, 50);
        }
        const stalePrev = prevStoryVideo;
        setTimeout(() => {
          if (stalePrev && stalePrev !== activeStoryVideo && !prevStoryAid) {
            stalePrev.classList.remove("swipe-slot-active", "slot-animating");
            stalePrev.style.transform = "translate3d(0, 0, 0)";
            clearMediaSource(stalePrev, null);
          }
        }, 50);

        activeStoryVideo.muted = state.storyMuted;
        $("storyPauseOverlay")?.classList.add("hidden");
        syncStoryVideoOrientation(activeStoryVideo);

        state.storyIndex = next;
        storySwipeAnimating = false;
        playCurrentStory(true);
      } else {
        // playCurrentStory transfers the preview to the first-frame overlay.
        if (keepOut && delta > 0 && prevStoryVideo) {
          const freshSlot = prevStoryVideo;
          clearMediaSource(freshSlot, $("storyAudio"));
          prevStoryVideo = outgoingVideo;
          prevStoryAid = curItem.aid;
          prevStoryQn = state.quality;
          prevStoryFetchedAt = outFetchedAt;
          parkStoryVideo(prevStoryVideo);
          activeStoryVideo = freshSlot;
        } else if (keepOut && delta < 0 && standbyStoryVideo) {
          const freshSlot = standbyStoryVideo;
          clearMediaSource(freshSlot, $("storyAudio"));
          standbyStoryVideo = outgoingVideo;
          standbyStoryAid = curItem.aid;
          standbyStoryQn = state.quality;
          standbyStoryFetchedAt = outFetchedAt;
          parkStoryVideo(standbyStoryVideo);
          activeStoryVideo = freshSlot;
        } else {
          clearMediaSource(outgoingVideo, $("storyAudio"));
          activeStoryVideo = outgoingVideo;
        }
        activeStoryVideo.classList.remove("story-video-standby", "swipe-slot-active", "slot-animating");
        activeStoryVideo.style.transform = "translate3d(0, 0, 0)";
        hideFallbackStoryCards();
        state.storyIndex = next;
        storySwipeAnimating = false;
        playCurrentStory(false);
      }
    };

    const onEnd = (ev) => {
      if (ev.target === incomingLayer && ev.propertyName === "transform") {
        finishTransition();
      }
    };
    if (incomingLayer) incomingLayer.addEventListener("transitionend", onEnd);
    // Allow the 200 ms CSS transition to finish even if a frame is late.
    setTimeout(finishTransition, 300);
  }

  async function loadDanmakuInto(cid, engine, countEl = null, isStillCurrent = null) {
    if (!cid || !engine) return;
    const res = await apiGet(`/api/danmaku?cid=${encodeURIComponent(cid)}`);
    if (typeof isStillCurrent === "function" && !isStillCurrent()) return;
    if (res.code === 0 && res.data) {
      engine.load(res.data.items || []);
      if (countEl) countEl.textContent = `${res.data.total || 0} 条弹幕`;
    } else if (countEl) {
      countEl.textContent = "0 条弹幕";
    }
  }

  // ------------------------------------------------------------------
  // Comments Renderer (with Expand All Sub-Replies + Reply to Comment)
  // ------------------------------------------------------------------
  const replyTargets = { main: null, story: null };

  function setReplyTarget(scope, target) {
    replyTargets[scope] = target;
    const input = scope === "story" ? $("storyCommentInput") : $("mainCommentInput");
    if (!input) return;
    if (target) {
      input.placeholder = `回复 @${target.uname} (清空或按 Esc 取消)...`;
      input.focus();
    } else {
      input.placeholder = "发一条友善的评论...";
    }
  }

  function formatCommentText(message, emotes) {
    const raw = String(message || "");
    if (!emotes || Object.keys(emotes).length === 0) {
      return escapeHtml(raw);
    }
    // Split on [emote_name] tokens and replace known Bilibili emotes with inline images
    return raw.replace(/\[[^\[\]]+\]/g, (token) => {
      const em = emotes[token];
      if (!em || !em.url) return escapeHtml(token);
      const cls = em.size >= 2 ? "bili-emote size-2" : "bili-emote size-1";
      return `<img class="${cls}" src="${proxyImg(em.url)}" alt="${escapeHtml(token)}" title="${escapeHtml(token)}" loading="lazy" />`;
    }).replace(/(?<!<[^>]*)&(?![a-z#0-9]+;)/gi, "&amp;");
  }

  function renderRichCommentHtml(message, emotes) {
    const raw = String(message || "")
      .replace(/&#39;|&#x27;|&apos;/gi, "'")
      .replace(/&quot;/gi, '"');
    const formatPlain = (txt) => {
      const safe = escapeHtml(txt);
      // Softly tint leading "回复 @xxx :" mention so reply target stands out cleanly
      return safe.replace(/^(回复\s+@[^\s:：]+)(\s*[:：])/, '<span class="reply-at-mention">$1</span>$2');
    };
    if (!emotes || Object.keys(emotes).length === 0) return formatPlain(raw);
    const parts = raw.split(/(\[[^\[\]]+\])/g);
    return parts
      .map((part, idx) => {
        const em = emotes[part];
        if (em && em.url) {
          const cls = em.size >= 2 ? "bili-emote size-2" : "bili-emote size-1";
          return `<img class="${cls}" src="${proxyImg(em.url)}" alt="${escapeHtml(part)}" title="${escapeHtml(part)}" loading="lazy" />`;
        }
        return idx === 0 ? formatPlain(part) : escapeHtml(part);
      })
      .join("");
  }

  function fmtCommentTime(ts) {
    const sec = Number(ts || 0);
    if (!sec) return { label: "", full: "" };
    const d = new Date(sec * 1000);
    if (Number.isNaN(d.getTime())) return { label: "", full: "" };
    const pad = (n) => String(n).padStart(2, "0");
    const y = d.getFullYear();
    const mo = pad(d.getMonth() + 1);
    const da = pad(d.getDate());
    const hh = pad(d.getHours());
    const mm = pad(d.getMinutes());
    const full = `${y}-${mo}-${da} ${hh}:${mm}`;
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - d.getTime()) / 1000);
    let label = "";
    if (diffSec < 60) label = "刚刚";
    else if (diffSec < 3600) label = `${Math.floor(diffSec / 60)} 分钟前`;
    else if (diffSec < 86400) label = `${Math.floor(diffSec / 3600)} 小时前`;
    else if (diffSec < 86400 * 7) label = `${Math.floor(diffSec / 86400)} 天前`;
    else if (y === now.getFullYear()) label = `${mo}-${da} ${hh}:${mm}`;
    else label = `${y}-${mo}-${da} ${hh}:${mm}`;
    return { label, full };
  }

  const commentTransCache = new Map();

  function looksForeignComment(text) {
    const cleaned = String(text || "")
      .replace(/\[[^\[\]\n]{1,28}\]/g, " ")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/\bBV[0-9A-Za-z]{10}\b/gi, " ")
      .replace(/\bav\d+\b/gi, " ")
      .replace(/@[^\s:：,，]+/g, " ")
      .trim();
    if (!cleaned) return false;
    // Kana, Hangul, Cyrillic, Arabic, Thai, Greek, etc.
    if (/[\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f\u0370-\u03ff]/.test(cleaned)) {
      return true;
    }
    const cjkCount = (cleaned.match(/[\u4e00-\u9fff]/g) || []).length;
    const latinWords = cleaned.match(/[A-Za-z]{2,}/g) || [];
    const latinChars = latinWords.join("").length;
    return latinChars >= 6 && latinChars > cjkCount * 1.5;
  }

  async function translateCommentElement(btn, rawMessage, textContainer) {
    if (!btn || !textContainer) return;
    const existing = textContainer.parentElement?.querySelector(":scope > .comment-trans-box");
    if (existing) {
      const hidden = existing.classList.toggle("hidden");
      btn.textContent = hidden ? "译 翻译" : "收起译文";
      return;
    }
    const text = String(rawMessage || "").trim();
    if (!text) return;
    const isForeign = looksForeignComment(text);
    const target = isForeign ? "zh-CN" : "en";
    const key = `${target}::${text}`;

    const showBox = (translated) => {
      const box = document.createElement("div");
      box.className = "comment-trans-box";
      box.innerHTML = `<span class="comment-trans-label">${target === "zh-CN" ? "译文" : "EN"}</span>${escapeHtml(translated)}`;
      textContainer.insertAdjacentElement("afterend", box);
      btn.textContent = "收起译文";
    };

    if (commentTransCache.has(key)) {
      showBox(commentTransCache.get(key));
      return;
    }

    const oldTxt = btn.textContent;
    btn.disabled = true;
    btn.textContent = "翻译中...";
    try {
      const res = await apiPost("/api/translate", { text, target });
      if (res.code === 0 && res.data?.translated) {
        commentTransCache.set(key, res.data.translated);
        showBox(res.data.translated);
      } else {
        btn.textContent = oldTxt;
        toast(res.message || "翻译失败，请稍后重试");
      }
    } catch {
      btn.textContent = oldTxt;
      toast("翻译请求失败");
    } finally {
      btn.disabled = false;
    }
  }

  async function translateAllForeignIn(containerEl, triggerBtn) {
    if (!containerEl) return;
    const btns = Array.from(containerEl.querySelectorAll(".comment-translate-btn.is-foreign")).filter((b) => {
      const body = b.closest(".comment-body, .sub-reply-body");
      return body && !body.querySelector(":scope > .comment-trans-box");
    });
    if (!btns.length) {
      toast("当前评论区暂无未翻译的外语评论");
      return;
    }
    const batch = btns.slice(0, 20);
    const texts = batch.map((b) => b.dataset.rawMsg || "");
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.querySelector("span").textContent = "翻译中...";
    }
    try {
      const res = await apiPost("/api/translate", { texts, target: "zh-CN" });
      if (res.code === 0 && Array.isArray(res.data?.items)) {
        let okCount = 0;
        res.data.items.forEach((it, idx) => {
          const b = batch[idx];
          if (!it?.ok || !it.translated || !b) return;
          const body = b.closest(".comment-body, .sub-reply-body");
          const txtEl = body?.querySelector(":scope > .comment-text, :scope > .sub-reply-text");
          if (!txtEl || body.querySelector(":scope > .comment-trans-box")) return;
          commentTransCache.set(`zh-CN::${texts[idx]}`, it.translated);
          const box = document.createElement("div");
          box.className = "comment-trans-box";
          box.innerHTML = `<span class="comment-trans-label">译文</span>${escapeHtml(it.translated)}`;
          txtEl.insertAdjacentElement("afterend", box);
          b.textContent = "收起译文";
          okCount += 1;
        });
        toast(okCount > 0 ? `已翻译 ${okCount} 条外语评论` : "未获得有效译文");
      } else {
        toast(res.message || "批量翻译失败");
      }
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.querySelector("span").textContent = "翻译外语";
      }
    }
  }

  function renderCommentsInto(container, replies, aid = "", scope = "main", upMid = "") {
    if (!replies || replies.length === 0) {
      container.innerHTML = `<div class="empty-tip">暂无热门评论</div>`;
      return;
    }
    const resolvedUpMid = String(upMid || (scope === "story" ? state.storyUpMid : state.playerUpMid) || "");
    const isUp = (mid) => Boolean(resolvedUpMid && mid && String(mid) === resolvedUpMid);
    const renderMedalHtml = (m) => {
      if (!m || !m.name) return "";
      const c1 = escapeHtml(m.color || "#5c968e");
      const c2 = escapeHtml(m.color_end || m.color || "#5c968e");
      const cb = escapeHtml(m.color_border || m.color || "#5c968e");
      return `<span class="comment-medal" style="--medal-start:${c1};--medal-end:${c2};--medal-border:${cb}" title="${escapeHtml(m.name)} Lv.${Number(m.level || 0)}"><span class="comment-medal-name">${escapeHtml(m.name)}</span><span class="comment-medal-lv">${Number(m.level || 0)}</span></span>`;
    };
    const renderCardBgHtml = (cb) => {
      if (!cb || !cb.image) return "";
      const numHtml =
        cb.is_fan && cb.num_desc
          ? `<span class="comment-cardbg-num" style="color:${escapeHtml(cb.color || "#b8c7d8")}">${cb.num_prefix ? `<span class="comment-cardbg-prefix">${escapeHtml(cb.num_prefix)}</span>` : ""}<span>${escapeHtml(cb.num_desc)}</span></span>`
          : "";
      return `<div class="comment-cardbg" title="${escapeHtml(cb.name || "")}"><img class="comment-cardbg-img" src="${proxyImg(cb.image)}" loading="lazy" alt="" />${numHtml}</div>`;
    };
    container.innerHTML = "";
    const frag = document.createDocumentFragment();

    for (const r of replies) {
      const hasCardBg = Boolean(r.cardbg && r.cardbg.image);
      const itemEl = document.createElement("div");
      itemEl.className = `comment-item${r.is_located ? " located" : ""}${hasCardBg ? " has-cardbg" : ""}`;
      if (r.rpid) itemEl.dataset.rpid = String(r.rpid);

      const buildSubReplyInner = (sr) => {
        const st = fmtCommentTime(sr.ctime);
        const srMid = escapeHtml(sr.mid || "");
        const avHtml = sr.avatar
          ? `<img class="sub-reply-avatar${srMid ? " clickable" : ""}" data-mid="${srMid}" src="${proxyImg(sr.avatar, "@64w_64h_1c.webp")}" loading="lazy" alt=""${srMid ? ' title="点击进入 TA 的主页"' : ""} />`
          : `<span class="sub-reply-avatar sub-reply-avatar-fallback${srMid ? " clickable" : ""}" data-mid="${srMid}">${escapeHtml((sr.uname || "?").slice(0, 1))}</span>`;
        const likeTxt = Number(sr.like || 0) > 0 ? `<span class="sub-reply-like">赞 ${fmtNum(sr.like)}</span>` : "";
        const upTag = isUp(sr.mid) ? `<span class="comment-up-tag">UP</span>` : "";
        const srMedalHtml = renderMedalHtml(sr.medal);
        const srForeign = looksForeignComment(sr.message);
        return `
          ${avHtml}
          <div class="sub-reply-body">
            <div class="sub-reply-head">
              <span class="comment-sub-user${srMid ? " clickable" : ""}" data-mid="${srMid}"${srMid ? ' title="点击进入 TA 的主页"' : ""}>${escapeHtml(sr.uname)}</span>
              ${upTag}
              ${srMedalHtml}
            </div>
            <div class="sub-reply-text">${renderRichCommentHtml(sr.message, sr.emotes)}</div>
            <div class="sub-reply-meta">
              ${st.label ? `<span class="comment-time" title="${escapeHtml(st.full)}">${escapeHtml(st.label)}</span>` : ""}
              ${sr.location ? `<span class="comment-loc">${escapeHtml(sr.location)}</span>` : ""}
              ${likeTxt}
              ${sr.rpid ? `<button class="comment-reply-btn sub-reply-trigger">回复</button>` : ""}
              <button type="button" class="comment-translate-btn${srForeign ? " is-foreign" : ""}" data-raw-msg="${escapeHtml(sr.message || "")}" title="${srForeign ? "翻译成中文" : "翻译此条回复"}">译 翻译</button>
            </div>
          </div>
        `;
      };

      const subs = r.sub_replies || [];
      const subHtml = subs
        .map(
          (sr) =>
            `<div class="sub-reply-row${sr.is_target ? " located-target" : ""}" data-srpid="${escapeHtml(sr.rpid || "")}" data-suname="${escapeHtml(sr.uname || "")}">${buildSubReplyInner(sr)}</div>`
        )
        .join("");

      const picsHtml =
        r.pictures && r.pictures.length
          ? `<div class="comment-pics">${r.pictures
              .map((p) => {
                const isGif = String(p || "").toLowerCase().split("?", 1)[0].endsWith(".gif");
                const thumb = isGif ? proxyImg(p) : proxyImg(p, "@240w_240h_1c.webp");
                return `<img src="${thumb}" data-full="${proxyImg(p)}" loading="lazy" alt="" />`;
              })
              .join("")}</div>`
          : "";

      const rcount = Number(r.rcount || 0);
      const needExpand = aid && r.rpid && rcount > subs.length;
      const rt = fmtCommentTime(r.ctime);
      const rMid = escapeHtml(r.mid || "");
      const rootUpTag = isUp(r.mid) ? `<span class="comment-up-tag">UP</span>` : "";
      const rootMedalHtml = renderMedalHtml(r.medal);
      const rootCardBgHtml = renderCardBgHtml(r.cardbg);
      const rootForeign = looksForeignComment(r.message);

      itemEl.innerHTML = `
        ${rootCardBgHtml}
        <img class="comment-avatar${rMid ? " clickable" : ""}" data-mid="${rMid}" src="${proxyImg(r.avatar)}" loading="lazy" alt=""${rMid ? ' title="点击进入 TA 的主页"' : ""} />
        <div class="comment-body">
          <div class="comment-head">
            <span class="comment-user${rMid ? " clickable" : ""}" data-mid="${rMid}"${rMid ? ' title="点击进入 TA 的主页"' : ""}>${escapeHtml(r.uname)}</span>
            ${rootUpTag}
            <span class="comment-lv">LV${r.level || 0}</span>
            ${rootMedalHtml}
            ${r.is_located ? `<span class="comment-located-tag">消息定位</span>` : ""}
          </div>
          <div class="comment-text">${renderRichCommentHtml(r.message, r.emotes)}</div>
          ${picsHtml}
          <div class="comment-meta">
            ${rt.label ? `<span class="comment-time" title="${escapeHtml(rt.full)}">${escapeHtml(rt.label)}</span>` : ""}
            ${r.location ? `<span class="comment-loc">${escapeHtml(r.location)}</span>` : ""}
            <span>赞 ${fmtNum(r.like)}</span>
            ${r.rpid ? `<button class="comment-reply-btn root-reply-trigger">回复</button>` : ""}
            <button type="button" class="comment-translate-btn${rootForeign ? " is-foreign" : ""}" data-raw-msg="${escapeHtml(r.message || "")}" title="${rootForeign ? "翻译成中文" : "翻译此条评论"}">译 翻译</button>
          </div>
          <div class="sub-replies ${subs.length || needExpand ? "" : "hidden"}">
            <div class="sub-replies-list">${subHtml}</div>
            ${needExpand ? `<button class="comment-expand-btn">展开全部 ${rcount} 条回复</button>` : ""}
          </div>
        </div>
      `;

      const bindTranslateButtons = (rootNode) => {
        rootNode.querySelectorAll(".comment-translate-btn").forEach((tBtn) => {
          if (tBtn.dataset.boundTrans) return;
          tBtn.dataset.boundTrans = "1";
          tBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const body = tBtn.closest(".comment-body, .sub-reply-body");
            const txtEl = body?.querySelector(":scope > .comment-text, :scope > .sub-reply-text");
            translateCommentElement(tBtn, tBtn.dataset.rawMsg || "", txtEl);
          });
        });
      };
      bindTranslateButtons(itemEl);

      itemEl.querySelectorAll("[data-mid]").forEach((uEl) => {
        const midVal = uEl.dataset.mid;
        if (!midVal) return;
        uEl.addEventListener("click", (ev) => {
          ev.stopPropagation();
          openUpSpace(midVal);
        });
      });

      const replyBtn = itemEl.querySelector(".root-reply-trigger");
      if (replyBtn) {
        replyBtn.addEventListener("click", () => {
          setReplyTarget(scope, { root: String(r.rpid), parent: String(r.rpid), uname: r.uname });
        });
      }
      itemEl.querySelectorAll(".sub-reply-trigger").forEach((sBtn) => {
        sBtn.addEventListener("click", () => {
          const row = sBtn.closest(".sub-reply-row");
          setReplyTarget(scope, {
            root: String(r.rpid),
            parent: String(row?.dataset.srpid || r.rpid),
            uname: row?.dataset.suname || r.uname,
          });
        });
      });

      const expandBtn = itemEl.querySelector(".comment-expand-btn");
      if (expandBtn) {
        let pn = 1;
        expandBtn.addEventListener("click", async () => {
          expandBtn.textContent = "加载中...";
          const res = await apiGet(
            `/api/comments/replies?aid=${encodeURIComponent(aid)}&root=${encodeURIComponent(r.rpid)}&pn=${pn}`
          );
          if (res.code !== 0 || !res.data) {
            expandBtn.textContent = "加载失败，点击重试";
            return;
          }
          const listBox = itemEl.querySelector(".sub-replies-list");
          if (pn === 1) listBox.innerHTML = "";
          for (const sr of res.data.replies || []) {
            const row = document.createElement("div");
            row.className = "sub-reply-row";
            row.dataset.srpid = String(sr.rpid || "");
            row.dataset.suname = sr.uname || "";
            row.innerHTML = buildSubReplyInner(sr);
            row.querySelectorAll("[data-mid]").forEach((uEl) => {
              const midVal = uEl.dataset.mid;
              if (!midVal) return;
              uEl.addEventListener("click", (ev) => {
                ev.stopPropagation();
                openUpSpace(midVal);
              });
            });
            row.querySelector(".comment-reply-btn")?.addEventListener("click", () => {
              setReplyTarget(scope, {
                root: String(r.rpid),
                parent: String(sr.rpid || r.rpid),
                uname: sr.uname,
              });
            });
            bindTranslateButtons(row);
            listBox.appendChild(row);
          }
          pn += 1;
          if (res.data.has_more) {
            expandBtn.textContent = "查看更多回复";
          } else {
            expandBtn.remove();
          }
        });
      }

      frag.appendChild(itemEl);
    }
    container.appendChild(frag);
  }

  // ------------------------------------------------------------------
  // Widescreen Video Player Modal
  // ------------------------------------------------------------------
  const narrowPlayer = window.matchMedia?.("(max-width: 1099px)");
  let widePanelOpen = true;
  function setPlayerPanel(open) {
    const toggle = $("playerPanelToggle");
    const label = open ? "收起侧栏" : (state.playerIsAnime ? "选集与评论" : "推荐与评论");
    $("playerSidePanel").classList.toggle("hidden", !open);
    $("playerPanelShade").classList.toggle("hidden", !open || !narrowPlayer?.matches);
    $("playerPanelLabel").textContent = label;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", label);
    if (open && state.playerIsAnime) {
      $("playerRelatedPanel").querySelector("[data-epid].active")?.scrollIntoView?.({block: "nearest"});
    }
  }

  function setPlayerRightTab(tab) {
    const isComments = tab === "comments";
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.ptab === (isComments ? "comments" : "related"));
    });
    $("playerCommentsWrap")?.classList.toggle("hidden", !isComments);
    $("playerRelatedPanel")?.classList.toggle("hidden", isComments);
  }

  function setPlayerRelatedTabLabel(label) {
    const btn = document.querySelector('.tab-btn[data-ptab="related"]');
    if (btn) btn.textContent = label || "相关推荐";
  }

  let playerSession = 0;
  let mainStreamRequest = 0;
  let mainMetadataRequest = 0;
  let steinRequest = 0;
  let playingMain = null;

  function clearPlayerError() {
    $("playerError").classList.add("hidden");
    $("playerRetryBtn").onclick = null;
  }

  function showPlayerError(title, reason, retry) {
    $("playerLoading").classList.add("hidden");
    $("playerErrorTitle").textContent = title;
    $("playerErrorReason").textContent = reason || "请检查网络连接后重试";
    $("playerRetryBtn").onclick = retry;
    $("playerError").classList.remove("hidden");
    if ($("playerOverlay").classList.contains("awaiting-detail")) {
      $("playerTitle").textContent = title;
      $("mainDanmakuCount").textContent = "";
      $("playerCommentsPanel").innerHTML = '<div class="empty-tip">暂无评论信息</div>';
      $("playerRelatedPanel").innerHTML = '<div class="empty-tip">暂无相关内容</div>';
    }
  }

  function stopMainPlayback() {
    clearPlayerError();
    mainStreamRequest++;
    mainMetadataRequest++;
    const video = $("mainVideo");
    if (playingMain) {
      reportHistoryNow(playingMain.aid, playingMain.cid, video.currentTime || 0);
      playingMain = null;
    }
    stopHistoryHeartbeat();
    clearMediaSource(video, $("mainAudio"));
    if (mainDanmaku) mainDanmaku.clear();
    subPlayers.main.seq++;
    clearSubtitleDisplay("main");
  }

  function syncPlayerBackBtn() {
    const btn = $("closePlayerBtn");
    if (!btn) return;
    const prev = state.playerStack[state.playerStack.length - 1];
    if (prev) {
      btn.textContent = "← 返回上一视频";
      btn.title = prev.title ? `返回：${prev.title}` : "返回上一个视频";
    } else {
      btn.textContent = "← 返回";
      btn.title = "关闭播放器返回上一页 (Esc)";
    }
  }

  function restorePlayer(prev) {
    const options = { fromBack: true, resumeTime: prev.time || 0 };
    if (prev.isAnime && (prev.seasonId || prev.epId)) {
      return openAnimePlayer(prev.seasonId || "", prev.epId || "", options);
    }
    return openPlayer(prev.aid, prev.bvid || "", prev.cid || "", true, null, options);
  }

  function handlePlayerBack() {
    if (!state.playerOpen) return;
    if (state.playerStack.length > 0) {
      return restorePlayer(state.playerStack.pop());
    }
    closePlayer();
  }

  async function openPlayer(aid, bvid = "", cid = "", forceWidescreen = false, locateComment = null, navOpts = {}) {
    const session = ++playerSession;
    if (state.phoneMode) {
      await exitPhoneStoryMode(true);
      if (session !== playerSession) return;
    }
    pauseStoryVideo();

    // Push current video to back stack when jumping from one video to another (e.g. clicking Related Videos)
    const fromBack = Boolean(navOpts?.fromBack);
    const resumeTime = Number(navOpts?.resumeTime || 0);
    if (state.playerOpen && (state.playerAid || state.playerSeasonId) && !fromBack) {
      const sameVideo =
        !state.playerIsAnime &&
        ((aid && String(aid) === String(state.playerAid)) ||
          (bvid && state.playerBvid && String(bvid) === String(state.playerBvid)));
      if (!sameVideo) {
        const curSec = Math.floor($("mainVideo")?.currentTime || 0);
        state.playerStack.push({
          isAnime: state.playerIsAnime,
          seasonId: state.playerSeasonId || "",
          epId: state.playerEpId || "",
          aid: state.playerAid,
          bvid: state.playerBvid || "",
          cid: state.playerCid || "",
          title: $("playerTitle")?.textContent || "",
          time: curSec,
        });
        if (state.playerStack.length > 20) state.playerStack.shift();
      }
    } else if (!state.playerOpen && !fromBack) {
      state.playerStack = [];
    }

    stopMainPlayback();
    resetSteinState();
    state.playerOpen = true;
    state.playerIsAnime = false;
    state.playerSeasonId = "";
    state.playerEpId = "";
    state.playerAnimeData = null;
    setPlayerRelatedTabLabel("相关推荐");
    state.playerAid = aid;
    state.playerBvid = bvid;
    state.playerCid = cid;
    state.playerUpMid = "";
    state.playerFollowing = false;
    syncPlayerBackBtn();
    setPlayerPanel(Boolean(locateComment?.rootRpid) || (!narrowPlayer?.matches && widePanelOpen));
    if (locateComment && locateComment.rootRpid) {
      forceWidescreen = true;
      setPlayerRightTab("comments");
    } else {
      setPlayerRightTab("related");
    }

    $("playerOverlay").classList.remove("hidden");
    syncUpscalerUI();
    $("playerLoading").classList.remove("hidden");
    $("playerOverlay").classList.add("awaiting-detail");
    $("playerTitle").textContent = "加载视频信息中...";
    $("playerDesc").textContent = "";
    renderPlayerTags([], "");
    $("mainDanmakuCount").textContent = "加载弹幕...";
    $("playerCommentsPanel").innerHTML = `<div class="empty-tip">加载评论中...</div>`;
    $("playerRelatedPanel").innerHTML = `<div class="empty-tip">加载相关推荐...</div>`;
    $("playerParts").classList.add("hidden");
    $("playerLikeBtn").classList.remove("liked");
    $("playerCoinBtn").classList.remove("liked");
    $("playerFavBtn").classList.remove("liked");
    $("playerFollowBtn").classList.remove("following");
    $("playerFollowBtn").textContent = "+ 关注";

    const query = bvid ? `bvid=${encodeURIComponent(bvid)}` : `aid=${encodeURIComponent(aid)}`;
    const detailRes = await apiGet(`/api/video?${query}&brief=1`);
    if (session !== playerSession) return;

    if (detailRes.code !== 0 || !detailRes.data) {
      showPlayerError("视频信息加载失败", detailRes.message, () =>
        openPlayer(aid, bvid, cid, forceWidescreen, locateComment, { ...navOpts, fromBack: true }));
      return;
    }

    $("playerOverlay").classList.remove("awaiting-detail");
    const d = detailRes.data;
    // Auto-route vertical videos (height > width) to Vertical/Short Video mode unless explicitly forced widescreen
    const dim = d.dimension || {};
    const vertical = dim.height && dim.width && Number(dim.height) > Number(dim.width);
    if (!forceWidescreen && vertical) {
      closePlayer();
      switchView("story", {
        forceReload: true,
        seedAid: d.aid,
        seedItem: {
          aid: d.aid,
          bvid: d.bvid || "",
          cid: cid || d.cid || "",
          goto: "vertical_av",
          title: d.title,
          desc: d.desc || "",
          cover: d.pic || "",
          pubdate: d.pubdate || 0,
          owner: d.owner || { mid: 0, name: "UP主", face: "" },
          stat: d.stat || {},
        },
      });
      return;
    }
    state.playerAid = d.aid;
    state.playerBvid = d.bvid;
    state.playerCid = cid || d.cid;
    state.playerTitle = d.title || "";
    state.playerCover = d.pic || "";
    state.playerUpName = d.owner?.name || "UP主";
    state.playerUpMid = String(d.owner?.mid || "");

    $("playerTitle").textContent = d.title;
    $("playerUpAvatar").src = proxyImg(d.owner?.face || d.pic);
    $("playerUpName").textContent = d.owner?.name || "UP主";
    const videoPub = fmtVideoPubDate(d.pubdate);
    const statParts = [`播放 ${fmtNum(d.stat?.view)}`];
    if (videoPub.full) statParts.push(`发布于 ${videoPub.full}`);
    if (d.pub_location) {
      const locTxt = d.pub_location.startsWith("IP属地") ? d.pub_location : `IP属地：${d.pub_location}`;
      statParts.push(locTxt);
    }
    $("playerStats").textContent = statParts.join(" · ");
    $("playerLikeNum").textContent = fmtNum(d.stat?.like || 0);
    if ($("playerCoinNum")) $("playerCoinNum").textContent = fmtNum(d.stat?.coin || 0);
    if ($("playerFavNum")) $("playerFavNum").textContent = fmtNum(d.stat?.favorite || 0);
    const descText = (d.desc || "").trim();
    const descEl = $("playerDesc");
    const descToggle = $("playerDescToggle");
    descEl.textContent = descText || "暂无简介";
    descEl.classList.add("collapsed");
    const isLongDesc = descText.length > 90 || descText.split("\n").length > 2;
    descToggle.classList.toggle("hidden", !isLongDesc);
    descToggle.textContent = "展开简介";
    renderPlayerTags(d.tags || [], d.tname || "");

    const partsEl = $("playerParts");
    if (d.pages && d.pages.length > 1) {
      partsEl.classList.remove("hidden");
      partsEl.innerHTML = d.pages
        .map(
          (p) =>
            `<button class="part-btn ${p.cid === state.playerCid ? "active" : ""}" data-cid="${p.cid}">P${p.page} ${escapeHtml(p.part)}</button>`
        )
        .join("");
      partsEl.querySelectorAll(".part-btn").forEach((btn) => {
        btn.onclick = () => {
          partsEl.querySelectorAll(".part-btn").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          state.playerCid = btn.dataset.cid;
          loadMainVideoStream(state.playerAid, state.playerCid);
        };
      });
    }

    if (d.is_interactive && d.graph_version) {
      initSteinVideo(d.aid, state.playerCid, d.graph_version);
    } else {
      loadMainVideoStream(d.aid, state.playerCid, resumeTime, true);
    }
    loadMainComments(d.aid, locateComment);
    loadMainUserStatus(d.aid, state.playerUpMid);

    // Leave local HTTP connections available for DASH audio/video until the first
    // frame. A stalled or unavailable stream must still show the sidebar.
    const video = $("mainVideo");
    const loadExtras = () => {
      clearTimeout(fallback);
      video.removeEventListener("loadeddata", loadExtras);
      if (session !== playerSession) return;
      const aid = encodeURIComponent(d.aid);
      apiGet(`/api/video/tags?aid=${aid}`).then((res) => {
        if (session === playerSession && res.code === 0) renderPlayerTags(res.data?.tags, d.tname);
      });
      if (vertical) {
        renderRelatedVideos([]);
        return;
      }
      apiGet(`/api/video/related?aid=${aid}`).then((res) => {
        if (session === playerSession) renderRelatedVideos(res.data?.related || []);
      });
    };
    const fallback = setTimeout(loadExtras, 1000);
    video.addEventListener("loadeddata", loadExtras, { once: true });
  }

  function renderRelatedVideos(items) {
    const relEl = $("playerRelatedPanel");
    relEl.scrollTop = 0;
    if (!items.length) {
      relEl.innerHTML = `<div class="empty-tip">暂无相关推荐</div>`;
      return;
    }
    relEl.innerHTML = items
      .map((r) => {
        const rPub = fmtVideoPubDate(r.pubdate);
        const rMeta = `${escapeHtml(r.up_name)} · ▶ ${fmtNum(r.views)}${rPub.short ? ` · ${escapeHtml(rPub.short)}` : ""}`;
        return `
        <div class="related-card" data-aid="${r.aid}" data-bvid="${r.bvid}" data-cid="${r.cid}">
          <img src="${proxyImg(r.cover, "@320w_180h_1c.webp")}" loading="lazy" decoding="async" alt="" />
          <div class="related-info">
            <div class="related-title">${escapeHtml(r.title)}</div>
            <div class="related-meta" title="${escapeHtml(rPub.full ? `发布于 ${rPub.full}` : "")}">${rMeta}</div>
          </div>
        </div>
      `;
      })
      .join("");
    relEl.querySelectorAll(".related-card").forEach((el) => {
      el.onclick = () => openPlayer(el.dataset.aid, el.dataset.bvid, el.dataset.cid, true);
    });
  }

  async function openAnimePlayer(seasonId, epId = "", navOpts = {}) {
    const session = ++playerSession;
    if (state.phoneMode) {
      await exitPhoneStoryMode(true);
      if (session !== playerSession) return;
    }
    pauseStoryVideo();

    const fromBack = Boolean(navOpts?.fromBack);
    const resumeTime = Number(navOpts?.resumeTime || 0);
    if (state.playerOpen && (state.playerAid || state.playerSeasonId) && !fromBack) {
      const sameSeason = state.playerIsAnime && seasonId && String(seasonId) === String(state.playerSeasonId);
      if (!sameSeason) {
        const curSec = Math.floor($("mainVideo")?.currentTime || 0);
        state.playerStack.push({
          isAnime: state.playerIsAnime,
          seasonId: state.playerSeasonId || "",
          epId: state.playerEpId || "",
          aid: state.playerAid,
          bvid: state.playerBvid || "",
          cid: state.playerCid || "",
          title: $("playerTitle")?.textContent || "",
          time: curSec,
        });
        if (state.playerStack.length > 20) state.playerStack.shift();
      }
    } else if (!state.playerOpen && !fromBack) {
      state.playerStack = [];
    }

    stopMainPlayback();
    resetSteinState();
    state.playerOpen = true;
    state.playerIsAnime = true;
    state.playerSeasonId = String(seasonId || "");
    state.playerEpId = String(epId || "");
    state.playerAnimeData = null;
    state.playerAid = "";
    state.playerBvid = "";
    state.playerCid = "";
    state.playerUpMid = "";
    state.playerFollowing = false;
    syncPlayerBackBtn();
    setPlayerRelatedTabLabel("选集");
    setPlayerRightTab("related");
    setPlayerPanel(!narrowPlayer?.matches && widePanelOpen);

    $("playerOverlay").classList.remove("hidden");
    syncUpscalerUI();
    $("playerLoading").classList.remove("hidden");
    $("playerOverlay").classList.add("awaiting-detail");
    $("playerTitle").textContent = "正在加载番剧信息...";
    $("playerDesc").textContent = "";
    $("mainDanmakuCount").textContent = "加载弹幕...";
    $("playerCommentsPanel").innerHTML = `<div class="empty-tip">加载评论中...</div>`;
    $("playerRelatedPanel").innerHTML = `<div class="empty-tip">加载选集列表中...</div>`;
    $("playerParts").classList.add("hidden");
    $("playerLikeBtn").classList.remove("liked");
    $("playerCoinBtn").classList.remove("liked");
    $("playerFavBtn").classList.remove("liked");
    $("playerFollowBtn").classList.remove("following");
    $("playerFollowBtn").textContent = "♥ 追番";

    const qs = epId && !seasonId
      ? `ep_id=${encodeURIComponent(epId)}`
      : `season_id=${encodeURIComponent(seasonId)}`;
    const res = await apiGet(`/api/anime/season?${qs}`);
    if (session !== playerSession || !state.playerOpen || !state.playerIsAnime) return;
    if (res.code !== 0 || !res.data) {
      showPlayerError("番剧信息加载失败", res.message, () =>
        openAnimePlayer(seasonId, epId, { ...navOpts, fromBack: true }));
      return;
    }

    $("playerOverlay").classList.remove("awaiting-detail");
    const d = res.data;
    state.playerAnimeData = d;
    state.playerSeasonId = d.season_id || state.playerSeasonId;
    state.playerCover = d.cover || "";
    state.playerUpName = d.up_info?.name || "哔哩哔哩番剧";
    state.playerUpMid = d.up_info?.mid || "";
    state.playerFollowing = Boolean(d.followed);

    $("playerUpAvatar").src = proxyImg(d.up_info?.face || d.cover);
    const metaTags = [...(d.styles || []).slice(0, 3)].join(" · ");
    const scorePart = d.score ? `★ ${d.score}分` : "";
    $("playerUpName").textContent = [d.up_info?.name || "哔哩哔哩番剧", scorePart].filter(Boolean).join("  ");
    $("playerStats").textContent = [
      `播放 ${fmtNum(d.stat?.view)}`,
      d.stat?.follow_text || `${fmtNum(d.stat?.favorite)}追番`,
      metaTags,
    ]
      .filter(Boolean)
      .join(" · ");
    $("playerLikeNum").textContent = fmtNum(d.stat?.like || 0);
    if ($("playerCoinNum")) $("playerCoinNum").textContent = fmtNum(d.stat?.coin || 0);
    if ($("playerFavNum")) $("playerFavNum").textContent = fmtNum(d.stat?.favorite || 0);
    $("playerFollowBtn").classList.toggle("following", state.playerFollowing);
    $("playerFollowBtn").textContent = state.playerFollowing ? "已追番" : "♥ 追番";

    const descText = (d.evaluate || "").trim();
    const descEl = $("playerDesc");
    const descToggle = $("playerDescToggle");
    descEl.textContent = descText || "暂无简介";
    descEl.classList.add("collapsed");
    const isLongDesc = descText.length > 90 || descText.split("\n").length > 2;
    descToggle.classList.toggle("hidden", !isLongDesc);
    descToggle.textContent = "展开简介";
    renderPlayerTags(d.styles || d.tags || [], d.season_type_name || d.tname || "");

    const eps = d.episodes || [];
    setPlayerRelatedTabLabel(`选集 (${eps.length})`);
    if (!eps.length) {
      $("playerLoading").classList.add("hidden");
      $("playerTitle").textContent = d.title || "番剧";
      $("playerRelatedPanel").innerHTML = `<div class="empty-tip">暂无可播放正片剧集</div>`;
      return;
    }

    let targetEp = null;
    if (epId) targetEp = eps.find((e) => String(e.ep_id) === String(epId));
    if (!targetEp && d.last_ep_id) targetEp = eps.find((e) => String(e.ep_id) === String(d.last_ep_id));
    if (!targetEp) targetEp = eps[0];

    const initResume = fromBack || resumeTime > 0 ? resumeTime : (d.last_ep_id && String(targetEp.ep_id) === String(d.last_ep_id) ? Number(d.last_time || 0) : 0);
    renderAnimeEpisodesPanel(d, targetEp.ep_id);
    playAnimeEpisode(targetEp, initResume);
  }

  function renderAnimeEpisodesPanel(seasonData, activeEpId) {
    const relEl = $("playerRelatedPanel");
    if (!relEl) return;
    const seasons = seasonData.seasons || [];
    const eps = seasonData.episodes || [];
    const isCompact = eps.length > 24;

    const seasonHtml =
      seasons.length > 1
        ? `<div class="anime-season-pills">${seasons
            .map(
              (s) =>
                `<button class="anime-season-pill ${String(s.season_id) === String(seasonData.season_id) ? "active" : ""}" data-sid="${escapeHtml(s.season_id)}">${escapeHtml(s.season_title || "正片")}</button>`
            )
            .join("")}</div>`
        : "";

    const epListHtml = isCompact
      ? `<div class="anime-ep-grid">${eps
          .map((ep) => {
            const isAct = String(ep.ep_id) === String(activeEpId);
            const tip = ep.show_title || ep.title;
            return `<button class="anime-ep-cell ${isAct ? "active" : ""}" data-epid="${escapeHtml(ep.ep_id)}" title="${escapeHtml(tip)}">
              <span>${escapeHtml(ep.title || ep.show_title)}</span>
              ${ep.badge ? `<em class="anime-ep-tag">${escapeHtml(ep.badge)}</em>` : ""}
            </button>`;
          })
          .join("")}</div>`
      : `<div class="anime-ep-list">${eps
          .map((ep) => {
            const isAct = String(ep.ep_id) === String(activeEpId);
            return `<div class="anime-ep-row ${isAct ? "active" : ""}" data-epid="${escapeHtml(ep.ep_id)}">
              <div class="anime-ep-row-num">${escapeHtml(ep.title || "")}</div>
              <div class="anime-ep-row-main">
                <div class="anime-ep-row-title">${escapeHtml(ep.long_title || ep.show_title || `第${ep.title}话`)}</div>
                ${ep.badge ? `<span class="anime-ep-row-badge">${escapeHtml(ep.badge)}</span>` : ""}
              </div>
            </div>`;
          })
          .join("")}</div>`;

    relEl.innerHTML = `${seasonHtml}${epListHtml}`;

    relEl.querySelectorAll(".anime-season-pill").forEach((btn) => {
      btn.onclick = () => {
        if (String(btn.dataset.sid) === String(seasonData.season_id)) return;
        openAnimePlayer(btn.dataset.sid, "");
      };
    });

    relEl.querySelectorAll("[data-epid]").forEach((el) => {
      el.onclick = () => {
        const ep = eps.find((item) => String(item.ep_id) === String(el.dataset.epid));
        if (!ep) return;
        relEl.querySelectorAll("[data-epid]").forEach((x) => x.classList.remove("active"));
        el.classList.add("active");
        playAnimeEpisode(ep, 0);
        if (narrowPlayer?.matches) setPlayerPanel(false);
      };
    });

    requestAnimationFrame(() => {
      const actEl = relEl.querySelector("[data-epid].active");
      if (actEl) actEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }

  function playAnimeEpisode(ep, resumeTime = 0) {
    if (!ep || !state.playerOpen || !state.playerIsAnime) return;
    playerSession++;
    const d = state.playerAnimeData;
    state.playerEpId = String(ep.ep_id || "");
    state.playerAid = String(ep.aid || "");
    state.playerBvid = ep.bvid || "";
    state.playerCid = String(ep.cid || "");
    const epLabel = ep.show_title || (ep.title ? `第${ep.title}话` : "");
    state.playerTitle = d ? `${d.title} ${epLabel}`.trim() : epLabel;
    $("playerTitle").textContent = state.playerTitle;
    $("playerCommentsPanel").innerHTML = state.playerAid
      ? '<div class="empty-tip">加载评论中...</div>'
      : '<div class="empty-tip">评论暂不可用</div>';
    if (state.playerAid) loadMainComments(state.playerAid);
    loadMainVideoStream(state.playerAid, state.playerCid, resumeTime, true, state.playerEpId);
  }

  function tryPlayNextAnimeEpisode() {
    if (!state.playerOpen || !state.playerIsAnime || !state.playerAnimeData) return false;
    const eps = state.playerAnimeData.episodes || [];
    const idx = eps.findIndex((e) => String(e.ep_id) === String(state.playerEpId));
    if (idx < 0 || idx + 1 >= eps.length) return false;
    const nextEp = eps[idx + 1];
    toast(`即将自动播放：${nextEp.show_title || nextEp.title}`);
    renderAnimeEpisodesPanel(state.playerAnimeData, nextEp.ep_id);
    playAnimeEpisode(nextEp, 0);
    return true;
  }

  // ------------------------------------------------------------------
  // Interactive Video (Bilibili Stein Gate Engine)
  // ------------------------------------------------------------------
  const stein = {
    active: false,
    aid: "",
    graphVersion: 0,
    edgeId: 0,
    nodeTitle: "",
    isLeaf: false,
    questions: [],
    dimension: { width: 1920, height: 1080 },
    storyList: [],
    vars: {},
    varMeta: [],
    overlayShown: false,
    activeChoices: [],
    countdownTimer: null,
  };

  function clearSteinCountdown() {
    if (stein.countdownTimer) {
      clearInterval(stein.countdownTimer);
      stein.countdownTimer = null;
    }
  }

  function resetSteinState() {
    steinRequest++;
    clearSteinCountdown();
    stein.active = false;
    stein.aid = "";
    stein.graphVersion = 0;
    stein.edgeId = 0;
    stein.nodeTitle = "";
    stein.isLeaf = false;
    stein.questions = [];
    stein.storyList = [];
    stein.vars = {};
    stein.varMeta = [];
    stein.overlayShown = false;
    stein.activeChoices = [];
    $("steinOverlay")?.classList.add("hidden");
    $("steinVarsHud")?.classList.add("hidden");
    $("steinStoryBar")?.classList.add("hidden");
  }

  function evalSteinExprValue(expr) {
    let s = String(expr || "").trim();
    if (!s) return 0;
    s = s.replace(/\$([A-Za-z0-9_]+)/g, (_, k) => String(Number(stein.vars[k] ?? 0)));
    if (!/^[0-9eE.+\-*/()\s]+$/.test(s)) return 0;
    try {
      const val = Function(`"use strict"; return (${s});`)();
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  }

  function evalSteinCondition(cond) {
    let s = String(cond || "").trim();
    if (!s) return true;
    s = s.replace(/\$([A-Za-z0-9_]+)/g, (_, k) => String(Number(stein.vars[k] ?? 0)));
    if (!/^[0-9eE.+\-*/%<>=!&|()\s]+$/.test(s)) return true;
    try {
      return Boolean(Function(`"use strict"; return (${s});`)());
    } catch {
      return true;
    }
  }

  function applySteinAction(actionStr) {
    const raw = String(actionStr || "").trim();
    if (!raw) return;
    for (const stmt of raw.split(";")) {
      const m = stmt.trim().match(/^\$([A-Za-z0-9_]+)\s*=\s*(.+)$/);
      if (!m) continue;
      stein.vars[m[1]] = evalSteinExprValue(m[2]);
    }
    renderSteinHud();
  }

  function renderSteinHud() {
    const hud = $("steinVarsHud");
    if (!hud) return;
    if (!stein.active) {
      hud.classList.add("hidden");
      return;
    }
    const pills = [];
    pills.push(`<span class="stein-hud-pill node-pill">互动剧情${stein.nodeTitle ? ` · ${escapeHtml(stein.nodeTitle)}` : ""}</span>`);
    for (const vm of stein.varMeta) {
      if (!vm.is_show) continue;
      const val = stein.vars[vm.id_v2] ?? stein.vars[vm.id] ?? 0;
      const fmtVal = Number.isInteger(val) ? String(val) : Number(val).toFixed(1).replace(/\.0$/, "");
      pills.push(`<span class="stein-hud-pill">${escapeHtml(vm.name || vm.id_v2)}: ${fmtVal}</span>`);
    }
    hud.innerHTML = pills.join("");
    hud.classList.remove("hidden");
  }

  function renderSteinStoryBar() {
    const bar = $("steinStoryBar");
    if (!bar) return;
    if (!stein.active || !stein.storyList.length) {
      bar.classList.add("hidden");
      return;
    }
    bar.innerHTML = `
      <span class="stein-story-label">剧情节点</span>
      ${stein.storyList
        .map(
          (n, idx) =>
            `<button class="stein-node-btn ${n.is_current || n.edge_id === stein.edgeId ? "active" : ""}" data-eid="${n.edge_id}" data-cid="${n.cid}">${idx + 1}. ${escapeHtml(n.title || "节点")}</button>`
        )
        .join("")}
      <button class="ghost-btn stein-restart-btn" id="steinRestartBtn" title="从头重新体验">从头开始</button>
    `;
    bar.classList.remove("hidden");
    bar.querySelectorAll(".stein-node-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const eid = Number(btn.dataset.eid || 0);
        const cid = btn.dataset.cid || "";
        if (!eid) return;
        loadSteinEdge(eid, cid);
      });
    });
    $("steinRestartBtn")?.addEventListener("click", () => {
      stein.vars = {};
      stein.varMeta = [];
      loadSteinEdge(1, "");
    });
  }

  async function initSteinVideo(aid, initialCid, graphVersion) {
    resetSteinState();
    stein.active = true;
    stein.aid = String(aid);
    stein.graphVersion = Number(graphVersion);
    await loadSteinEdge("", initialCid);
  }

  async function loadSteinEdge(edgeId, targetCid = "") {
    const request = ++steinRequest;
    mainStreamRequest++;
    mainMetadataRequest++;
    clearSteinCountdown();
    stein.overlayShown = false;
    stein.activeChoices = [];
    $("steinOverlay")?.classList.add("hidden");

    const res = await apiGet(
      `/api/stein/edgeinfo?aid=${encodeURIComponent(stein.aid)}&graph_version=${encodeURIComponent(stein.graphVersion)}&edge_id=${encodeURIComponent(edgeId || "")}`
    );
    if (request !== steinRequest || !state.playerOpen || !stein.active) return;
    if (res.code !== 0 || !res.data) {
      toast(res.message || "加载互动剧情失败");
      if (targetCid) {
        state.playerCid = targetCid;
        loadMainVideoStream(stein.aid, targetCid);
      }
      return;
    }

    const d = res.data;
    stein.edgeId = Number(d.edge_id || edgeId || 1);
    stein.nodeTitle = d.title || "";
    stein.isLeaf = Boolean(d.is_leaf);
    stein.questions = Array.isArray(d.questions) ? d.questions : [];
    stein.dimension = d.dimension || { width: 1920, height: 1080 };
    stein.storyList = Array.isArray(d.story_list) ? d.story_list : [];

    for (const hv of d.hidden_vars || []) {
      const k2 = String(hv.id_v2 || "");
      const k1 = String(hv.id || "");
      const isRand = Number(hv.type) === 2;
      const initVal = isRand ? Math.floor(Math.random() * 100) + 1 : Number(hv.value || 0);
      if (k2 && (stein.vars[k2] === undefined || !hv.skip_overwrite)) {
        if (stein.vars[k2] === undefined) stein.vars[k2] = initVal;
      }
      if (k1 && stein.vars[k1] === undefined) stein.vars[k1] = initVal;
      if (k2 && !stein.varMeta.some((m) => m.id_v2 === k2)) {
        stein.varMeta.push({ id_v2: k2, id: k1, name: hv.name || k2, is_show: Boolean(hv.is_show) });
      }
    }

    renderSteinHud();
    renderSteinStoryBar();

    let playCid = targetCid;
    if (!playCid) {
      const curNode = stein.storyList.find((n) => n.is_current) || stein.storyList[stein.storyList.length - 1];
      if (curNode?.cid) playCid = String(curNode.cid);
    }
    if (!playCid) playCid = state.playerCid;
    state.playerCid = playCid;
    loadMainVideoStream(stein.aid, playCid);
  }

  function selectSteinChoice(choice) {
    if (!stein.active || !choice) return;
    clearSteinCountdown();
    stein.overlayShown = false;
    stein.activeChoices = [];
    $("steinOverlay")?.classList.add("hidden");
    if (choice.native_action) applySteinAction(choice.native_action);
    loadSteinEdge(choice.id, String(choice.cid || ""));
  }

  function showSteinChoices(q) {
    if (!stein.active || stein.overlayShown) return;
    const rawChoices = Array.isArray(q.choices) ? q.choices : [];
    const visibleChoices = rawChoices.filter((c) => evalSteinCondition(c.condition));
    if (!visibleChoices.length) {
      showSteinEnding();
      return;
    }

    stein.overlayShown = true;
    stein.activeChoices = visibleChoices;
    const ov = $("steinOverlay");
    const v = $("mainVideo");
    const isHotspot = Number(q.type) === 2 && visibleChoices.some((c) => c.x || c.y);

    if (q.pause_video && v && !v.paused && Number(q.duration || -1) <= 0) {
      v.pause();
    }

    if (isHotspot) {
      ov.className = "stein-overlay hotspot-mode";
      const dw = Number(stein.dimension?.width || 1920) || 1920;
      const dh = Number(stein.dimension?.height || 1080) || 1080;
      ov.innerHTML = visibleChoices
        .map((c, idx) => {
          const leftPct = Math.max(8, Math.min(92, (Number(c.x || dw / 2) / dw) * 100));
          const topPct = Math.max(10, Math.min(86, (Number(c.y || dh / 2) / dh) * 100));
          return `<button class="stein-hotspot-btn" data-cidx="${idx}" style="left:${leftPct}%;top:${topPct}%;">${escapeHtml(c.option || `选项 ${idx + 1}`)}</button>`;
        })
        .join("");
      ov.querySelectorAll(".stein-hotspot-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          selectSteinChoice(visibleChoices[Number(btn.dataset.cidx)]);
        });
      });
    } else {
      ov.className = "stein-overlay";
      const hasTimer = Number(q.duration || -1) > 0;
      ov.innerHTML = `
        <div class="stein-card">
          ${q.title ? `<div class="stein-question-title">${escapeHtml(q.title)}</div>` : `<div class="stein-question-title">请选择你的剧情分支</div>`}
          ${hasTimer ? `<div class="stein-countdown-track"><div class="stein-countdown-bar" id="steinCountdownBar" style="width:100%"></div></div>` : ""}
          <div class="stein-choices">
            ${visibleChoices
              .map(
                (c, idx) => `
              <button class="stein-choice-btn ${c.is_default ? "default-choice" : ""}" data-cidx="${idx}">
                <span class="stein-choice-key">${idx + 1}</span>
                <span>${escapeHtml(c.option || `选项 ${idx + 1}`)}</span>
              </button>`
              )
              .join("")}
          </div>
        </div>
      `;
      ov.querySelectorAll(".stein-choice-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          selectSteinChoice(visibleChoices[Number(btn.dataset.cidx)]);
        });
      });

      if (hasTimer) {
        const totalMs = Number(q.duration);
        const startedAt = performance.now();
        clearSteinCountdown();
        stein.countdownTimer = setInterval(() => {
          const leftRatio = Math.max(0, 1 - (performance.now() - startedAt) / totalMs);
          const bar = $("steinCountdownBar");
          if (bar) bar.style.width = `${(leftRatio * 100).toFixed(1)}%`;
          if (leftRatio <= 0) {
            clearSteinCountdown();
            if (!q.pause_video && stein.overlayShown) {
              const defChoice = visibleChoices.find((c) => c.is_default) || visibleChoices[0];
              selectSteinChoice(defChoice);
            }
          }
        }, 80);
      }
    }
    ov.classList.remove("hidden");
  }

  function showSteinEnding() {
    if (!stein.active || stein.overlayShown) return;
    stein.overlayShown = true;
    stein.activeChoices = [];
    const ov = $("steinOverlay");
    ov.className = "stein-overlay";
    const prevNode = stein.storyList.length >= 2 ? stein.storyList[stein.storyList.length - 2] : null;
    ov.innerHTML = `
      <div class="stein-card">
        <div class="stein-question-title">已达成结局${stein.nodeTitle ? `：${escapeHtml(stein.nodeTitle)}` : ""}</div>
        <div class="stein-choices">
          ${prevNode ? `<button class="stein-choice-btn" id="steinBackPrevBtn"><span class="stein-choice-key">↺</span><span>返回上一节点重选 (${escapeHtml(prevNode.title)})</span></button>` : ""}
          <button class="stein-choice-btn default-choice" id="steinReplayAllBtn"><span class="stein-choice-key">↻</span><span>从头重新体验互动剧情</span></button>
        </div>
      </div>
    `;
    ov.classList.remove("hidden");
    $("steinBackPrevBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (prevNode) loadSteinEdge(prevNode.edge_id, prevNode.cid);
    });
    $("steinReplayAllBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      stein.vars = {};
      stein.varMeta = [];
      loadSteinEdge(1, "");
    });
  }

  function checkSteinTrigger(isEnded = false) {
    if (!stein.active || !state.playerOpen || stein.overlayShown) return;
    const v = $("mainVideo");
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;

    if (stein.isLeaf || !stein.questions.length) {
      if (isEnded) showSteinEnding();
      return;
    }

    const q = stein.questions[0];
    const durMs = Number(q.duration || -1);
    const remainSec = v.duration - (v.currentTime || 0);
    if (durMs > 0) {
      if (remainSec <= durMs / 1000 + 0.15 || isEnded) {
        showSteinChoices(q);
      }
    } else if (isEnded || remainSec <= 0.35) {
      showSteinChoices(q);
    }
  }

  async function loadMainUserStatus(aid, upMid) {
    if (!state.loggedIn) return;
    const session = playerSession;
    const res = await apiGet(`/api/video/status?aid=${aid}&up_mid=${upMid}`);
    if (session !== playerSession || res.code !== 0 || !state.playerOpen || state.playerAid !== aid) return;
    const d = res.data;
    $("playerLikeBtn").classList.toggle("liked", Boolean(d.liked));
    $("playerCoinBtn").classList.toggle("liked", (d.coins || 0) > 0);
    $("playerFavBtn").classList.toggle("liked", Boolean(d.favoured));
    state.playerFollowing = Boolean(d.following);
    $("playerFollowBtn").classList.toggle("following", state.playerFollowing);
    $("playerFollowBtn").textContent = state.playerFollowing ? "已关注" : "+ 关注";
  }

  async function loadMainVideoStream(aid, cid, resumeTime = 0, reloadMeta = null, epId = "") {
    const activeEpId = epId || (state.playerIsAnime ? state.playerEpId : "");
    if (playingMain && (String(playingMain.aid) !== String(aid) || String(playingMain.cid) !== String(cid))) {
      stopMainPlayback();
    }
    const request = ++mainStreamRequest;
    clearPlayerError();
    $("playerLoading").classList.remove("hidden");
    const stream = apiGet(buildPlayUrl(aid, cid, state.quality, "", null, activeEpId));
    const shouldReloadMeta = reloadMeta !== null ? Boolean(reloadMeta) : resumeTime === 0;
    if (shouldReloadMeta) {
      if (mainDanmaku) mainDanmaku.clear();
      // A quality-only switch can reuse the same pending subtitles and danmaku.
      const metadata = ++mainMetadataRequest;
      const isCurrent = () => metadata === mainMetadataRequest && state.playerOpen;
      loadDanmakuInto(cid, mainDanmaku, $("mainDanmakuCount"), isCurrent);
      loadSubtitlesFor("main", aid, cid, isCurrent);
    }

    const res = await stream;
    if (request !== mainStreamRequest || !state.playerOpen ||
        (activeEpId && String(state.playerEpId) !== String(activeEpId)) ||
        String(state.playerAid) !== String(aid) || String(state.playerCid) !== String(cid)) return;
    if (res.code !== 0 || !res.data?.url) {
      if (playingMain) {
        $("playerLoading").classList.add("hidden");
        toast(res.message || "切换失败，继续使用当前播放源");
      } else {
        showPlayerError("暂时无法播放", res.message, () =>
          loadMainVideoStream(aid, cid, resumeTime, false, activeEpId));
      }
      return;
    }
    if (res.data.is_preview) {
      toast("当前为试看模式（大会员可看完整正片）");
    }
    populateQualitySelect($("playerQualitySelect"), res.data);
    populateAudioSelect($("playerAudioSelect"), res.data);
    const v = $("mainVideo");
    delete v.dataset.audioRetried;
    v.playbackRate = Number($("playerSpeedSelect").value || 1);
    setMediaSource(v, $("mainAudio"), res.data, resumeTime, true);
    playingMain = { aid, cid };
    startHistoryHeartbeat(() => {
      if (!state.playerOpen || !playingMain) return null;
      return { aid, cid, progress: v.currentTime || resumeTime, paused: v.paused };
    });
  }

  async function loadMainComments(aid, locateComment = null) {
    const session = playerSession;
    const reqs = [apiGet(`/api/comments?aid=${aid}&sort=2`)];
    if (locateComment && locateComment.rootRpid) {
      reqs.push(
        apiGet(
          `/api/comment/locate?aid=${encodeURIComponent(aid)}&root=${encodeURIComponent(locateComment.rootRpid)}&target=${encodeURIComponent(locateComment.targetRpid || "")}`
        )
      );
    }
    const [res, locRes] = await Promise.all(reqs);
    if (session !== playerSession || !state.playerOpen || state.playerAid !== aid) return;
    if (res.code !== 0 && (!locRes || locRes.code !== 0)) {
      $("playerCommentsPanel").innerHTML = `<div class="empty-tip">评论暂不可用</div>`;
      return;
    }
    let list = res.code === 0 ? (res.data?.replies || []) : [];
    const locatedReply = locRes && locRes.code === 0 ? locRes.data?.reply : null;
    if (locatedReply) {
      list = [locatedReply, ...list.filter((r) => String(r.rpid) !== String(locatedReply.rpid))];
    }
    const panel = $("playerCommentsPanel");
    renderCommentsInto(panel, list, aid, "main", res.data?.up_mid || state.playerUpMid);
    if (locatedReply) {
      requestAnimationFrame(() => {
        const targetEl = panel.querySelector(".sub-reply-row.located-target") || panel.querySelector(".comment-item.located");
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      });
    }
  }

  function closePlayer() {
    if (appFullscreenEl === $("mainVideoStage") || document.fullscreenElement) exitAppFullscreen();
    playerSession++;
    resetSteinState();
    stopMainPlayback();
    state.playerOpen = false;
    state.playerIsAnime = false;
    state.playerSeasonId = "";
    state.playerEpId = "";
    state.playerAnimeData = null;
    setPlayerRelatedTabLabel("相关推荐");
    state.playerStack = [];
    syncPlayerBackBtn();
    $("mainSubtitlePopover")?.classList.add("hidden");
    $("playerOverlay").classList.add("hidden");
    syncUpscalerUI();
    if (state.view === "story") {
      const sv = getStoryVideo();
      if (sv && (sv.src || dashPlayers.has(sv))) sv.play().catch(() => {});
    }
  }

  // ------------------------------------------------------------------
  // TV/App QR Login Modal
  // ------------------------------------------------------------------
  let qrGeneration = 0;
  function stopQrPoll() {
    ++qrGeneration;
    clearTimeout(state.qrTimer);
    state.qrTimer = null;
    state.qrAuthCode = "";
  }

  async function openLoginModal() {
    $("loginModal").classList.remove("hidden");
    await generateQr();
  }

  function closeLoginModal() {
    stopQrPoll();
    $("loginModal").classList.add("hidden");
  }

  async function generateQr() {
    stopQrPoll();
    const generation = qrGeneration;
    $("qrBox").innerHTML = `<div class="spinner"></div>`;
    $("qrStatus").textContent = "正在生成登录二维码...";

    const res = await apiGet("/api/auth/qr");
    if (generation !== qrGeneration) return;
    if (res.code !== 0 || !res.data?.url || !res.data.auth_code) {
      $("qrStatus").textContent = `获取二维码失败: ${res.message || res.code}`;
      return;
    }

    state.qrAuthCode = res.data.auth_code;
    $("qrBox").innerHTML = window.renderQRCodeSVG(res.data.url, 216);
    $("qrStatus").textContent = "请使用手机哔哩哔哩 App 扫码登录";

    const pollQr = async () => {
      const poll = await apiGet(`/api/auth/poll?auth_code=${encodeURIComponent(state.qrAuthCode)}`);
      if (generation !== qrGeneration) return;
      if (poll.code === 0) {
        $("qrStatus").textContent = "登录成功，正在同步推荐...";
        await refreshStatus();
        if (generation !== qrGeneration) return;
        // Clear any guest-mode preloaded short videos & feed cursors
        for (const entry of storyPreloadCache.values()) {
          if (entry.bufferVideo) {
            entry.bufferVideo.pause();
            entry.bufferVideo.removeAttribute("src");
            entry.bufferVideo.load();
          }
        }
        storyPreloadCache.clear();
        state.storyList = [];
        state.storyIndex = 0;
        state.storyDisplayId = 1;
        if (state.view === "feed") activeGridRequest = null;
        state.feedIdx = 0;
        state.feedFlush = 0;
        state.feedCache = [];

        toast("登录成功");
        state.qrTimer = setTimeout(() => {
          closeLoginModal();
          switchView("feed", { forceReload: true, loginEvent: 1 });
        }, 450);
        return;
      } else if (poll.code === 86039) {
        $("qrStatus").textContent = "请使用手机哔哩哔哩 App 扫码";
      } else if (poll.code === 86090) {
        $("qrStatus").textContent = "已扫码，请在手机端点击确认登录";
      } else if (poll.code === 86038) {
        stopQrPoll();
        $("qrStatus").textContent = "二维码已过期，请点击下方刷新";
        return;
      }
      state.qrTimer = setTimeout(pollQr, 2000);
    };
    state.qrTimer = setTimeout(pollQr, 2000);
  }

  // ------------------------------------------------------------------
  // Event Wiring
  // ------------------------------------------------------------------
  function initEvents() {
    bindDashAudioSync($("mainVideo"), $("mainAudio"));
    bindDashAudioSync($("storyVideo"), $("storyAudio"));
    mainDanmaku = new window.DanmakuEngine($("mainDanmakuCanvas"), $("mainVideo"));
    storyDanmaku = new window.DanmakuEngine($("storyDanmakuCanvas"), $("storyVideo"));
    liveDanmaku = new window.DanmakuEngine($("liveDanmakuCanvas"), $("liveVideo"));
    mainUpscaler = new window.VideoUpscaler($("mainUpscaleCanvas"), $("mainVideo"));
    storyUpscaler = new window.VideoUpscaler($("storyUpscaleCanvas"), $("storyVideo"));
    liveUpscaler = new window.VideoUpscaler($("liveUpscaleCanvas"), $("liveVideo"));
    syncDanmakuUI();
    syncUpscalerUI();

    const onUpscaleChange = (e) => {
      state.upscaleMode = e.target.value;
      syncUpscalerUI();
      const names = { rtx_vsr: "RTX 硬件 AI 超分", off: "已关闭", cas_std: "WebGL 标准", cas_high: "WebGL 强力", anime: "WebGL 动漫" };
      toast(`AI 超分: ${names[state.upscaleMode] || state.upscaleMode}`);
    };
    $("playerUpscaleSelect").addEventListener("change", onUpscaleChange);
    $("storyUpscaleSelect").addEventListener("change", onUpscaleChange);
    $("liveUpscaleSelect").addEventListener("change", onUpscaleChange);

    const smallWindow = window.matchMedia("(max-width: 1050px)");
    const sidebar = $("appSidebar");
    const navToggle = $("navToggle");
    const setCompactNav = (compact) => {
      sidebar.classList.toggle("compact", compact);
      navToggle.setAttribute("aria-expanded", String(!compact));
      navToggle.title = compact ? "展开导航" : "收起导航";
      navToggle.setAttribute("aria-label", navToggle.title);
      sidebar.querySelectorAll(".nav-item").forEach((btn) => {
        const label = btn.querySelector(".nav-label").textContent;
        btn.setAttribute("aria-label", label);
        btn.dataset.tooltip = compact ? label : "";
      });
      if (state.view === "space") measureSpaceHeaderDock();
    };
    const fitNav = () => setCompactNav(smallWindow.matches || localStorage.getItem("bili_compact_nav") === "1");
    fitNav();
    smallWindow.addEventListener("change", fitNav);
    $("navShade").addEventListener("click", () => setCompactNav(true));
    navToggle.addEventListener("click", () => {
      const compact = !sidebar.classList.contains("compact");
      if (!smallWindow.matches) localStorage.setItem("bili_compact_nav", compact ? "1" : "0");
      setCompactNav(compact);
    });
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (smallWindow.matches) setCompactNav(true);
        state.spaceReturnPlayer = null;
        switchView(btn.dataset.view);
      });
    });

    window.addEventListener("resize", () => {
      if (state.view === "space") measureSpaceHeaderDock();
    });

    $("userCard").addEventListener("click", (e) => {
      if (e.target.closest("#logoutBtn")) return;
      if (!state.loggedIn) openLoginModal();
      else if (state.user?.mid) openUpSpace(state.user.mid);
    });

    $("logoutBtn").addEventListener("click", async (e) => {
      e.stopPropagation();
      await apiPost("/api/auth/logout");
      if (state.view === "feed") activeGridRequest = null;
      state.feedCache = [];
      state.feedIdx = 0;
      state.feedFlush = 0;
      await refreshStatus();
      toast("已退出登录");
      if (state.view === "feed") loadFeed(true);
    });

    syncFeedLayout();
    $("feedLayoutBtn").addEventListener("click", () => {
      state.focusFeed = !state.focusFeed;
      localStorage.setItem("bili_feed_layout", state.focusFeed ? "focus" : "grid");
      syncFeedLayout();
    });
    $("themeToggleBtn")?.addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
    });

    // Background settings modal controls
    $("bgSettingsBtn")?.addEventListener("click", () => {
      applyBgUI();
      $("bgSettingsModal").classList.remove("hidden");
    });
    const closeBgModal = () => $("bgSettingsModal").classList.add("hidden");
    $("closeBgModal").addEventListener("click", closeBgModal);
    $("bgDoneBtn").addEventListener("click", closeBgModal);
    $("bgSettingsModal").addEventListener("click", (e) => {
      if (e.target === $("bgSettingsModal")) closeBgModal();
    });

    document.querySelectorAll("#bgPresetGrid .bg-preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.bg.preset = btn.dataset.preset;
        applyBgUI();
      });
    });

    $("bgUploadBtn").addEventListener("click", () => $("bgFileInput").click());
    $("bgFileInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 20 * 1024 * 1024) {
        toast("图片过大，请选择 20MB 以内的图片");
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        toast("正在应用背景图...");
        const res = await apiPost("/api/bg/upload", { data_url: reader.result });
        if (res.code === 0) {
          state.bg.preset = "custom";
          state.bg.hasCustomImg = true;
          state.bg.imgTs = Date.now();
          applyBgUI();
          toast("自定义背景已保存");
        } else {
          toast(res.message || "背景图上传失败");
        }
      };
      reader.readAsDataURL(file);
      e.target.value = "";
    });

    $("bgClearImgBtn").addEventListener("click", async () => {
      await apiPost("/api/bg/clear");
      state.bg.hasCustomImg = false;
      if (state.bg.preset === "custom") state.bg.preset = "default";
      applyBgUI();
      toast("已清除自定义背景图");
    });

    $("bgBlurRange").addEventListener("input", (e) => {
      state.bg.blur = Number(e.target.value);
      applyBgUI();
    });
    $("bgDimRange").addEventListener("input", (e) => {
      state.bg.dim = Number(e.target.value);
      applyBgUI();
    });
    $("bgUiAlphaRange").addEventListener("input", (e) => {
      state.bg.uiAlpha = Number(e.target.value);
      applyBgUI();
    });
    document.querySelectorAll("#bgSizeGroup .dm-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.bg.size = btn.dataset.size;
        applyBgUI();
      });
    });
    $("bgResetBtn").addEventListener("click", async () => {
      await apiPost("/api/bg/clear");
      state.bg = { ...DEFAULT_BG_CFG };
      applyBgUI();
      toast("背景外观已恢复默认");
    });

    // Real-time stream & rendered FPS hover tooltip on quality selectors (zero UI clutter)
    const fpsSnapshots = new WeakMap();
    setInterval(() => {
      const checkPair = (videoEl, selectEl) => {
        if (!videoEl || !selectEl || videoEl.paused || videoEl.readyState < 2) return;
        const q = typeof videoEl.getVideoPlaybackQuality === "function" ? videoEl.getVideoPlaybackQuality() : null;
        if (!q) return;
        const now = performance.now();
        const prev = fpsSnapshots.get(videoEl);
        fpsSnapshots.set(videoEl, { t: now, total: q.totalVideoFrames, dropped: q.droppedVideoFrames });
        if (!prev || now - prev.t < 400 || q.totalVideoFrames < prev.total) return;
        const dt = (now - prev.t) / 1000;
        const liveFps = ((q.totalVideoFrames - prev.total) / dt).toFixed(1);
        const meta = videoEl._playMeta || {};
        const resStr = videoEl.videoWidth ? `${videoEl.videoWidth}×${videoEl.videoHeight}` : "";
        const streamFps = meta.fps ? ` · 源 ${Math.round(meta.fps)}fps` : "";
        const codecStr = meta.codecs ? ` · ${String(meta.codecs).split(".")[0]}` : "";
        selectEl.title = `清晰度 (${resStr}${streamFps}${codecStr} | 实时渲染 ${liveFps} fps · 丢帧 ${q.droppedVideoFrames})`;
      };
      if (state.playerOpen) checkPair($("mainVideo"), $("playerQualitySelect"));
      else if (state.view === "story") checkPair(getStoryVideo(), $("storyQualitySelect"));
    }, 1000);

    // In-player quality selectors (Widescreen Player & Short Video)
    $("playerQualitySelect").addEventListener("change", (e) => {
      const qn = Number(e.target.value);
      state.quality = qn;
      localStorage.setItem("bili_qn", String(qn));
      const curTime = $("mainVideo").currentTime || 0;
      toast(`正在切换画质: ${e.target.selectedOptions[0].textContent}`);
      if (state.playerAid && state.playerCid) {
        loadMainVideoStream(state.playerAid, state.playerCid, curTime, false, state.playerIsAnime ? state.playerEpId : "");
      }
    });

    $("storyQualitySelect").addEventListener("change", async (e) => {
      const qn = Number(e.target.value);
      state.quality = qn;
      localStorage.setItem("bili_qn", String(qn));
      const item = state.storyList[state.storyIndex];
      if (!item) return;
      const curTime = getStoryVideo().currentTime || 0;
      $("storyLoading").classList.remove("hidden");
      toast(`正在切换画质: ${e.target.selectedOptions[0].textContent}`);
      const playRes = await apiGet(buildPlayUrl(item.aid, item.cid, qn));
      if (state.view !== "story" || state.storyList[state.storyIndex]?.aid !== item.aid) return;
      if (playRes.code !== 0 || !playRes.data?.url) {
        $("storyLoading").classList.add("hidden");
        toast("切换画质失败");
        return;
      }
      populateQualitySelect($("storyQualitySelect"), playRes.data);
      populateAudioSelect($("storyAudioSelect"), playRes.data);
      delete getStoryVideo().dataset.audioRetried;
      setMediaSource(getStoryVideo(), $("storyAudio"), playRes.data, curTime, true);
      // Clear cached upcoming streams so future preloads use the new preferred quality
      clearStandbyStoryVideo(true);
      storyPreloadCache.clear();
      preloadUpcomingStories();
    });

    // High-Quality Audio selectors (Hi-Res 无损 / 杜比全景声 / 192K / 132K / 64K)
    $("playerAudioSelect")?.addEventListener("change", (e) => {
      const aqn = Number(e.target.value || 0);
      // Selecting the top available track saves 0 (auto highest) if it's Hi-Res/Dolby so future videos auto-pick Hi-Res too
      state.audioQuality = aqn === 30251 ? 0 : aqn;
      localStorage.setItem("bili_aqn", String(state.audioQuality));
      const curTime = $("mainVideo").currentTime || 0;
      toast(`正在切换音质: ${e.target.selectedOptions[0]?.textContent || ""}`);
      if (state.playerAid && state.playerCid) {
        loadMainVideoStream(state.playerAid, state.playerCid, curTime, false, state.playerIsAnime ? state.playerEpId : "");
      }
    });

    $("storyAudioSelect")?.addEventListener("change", async (e) => {
      const aqn = Number(e.target.value || 0);
      state.audioQuality = aqn === 30251 ? 0 : aqn;
      localStorage.setItem("bili_aqn", String(state.audioQuality));
      const item = state.storyList[state.storyIndex];
      if (!item) return;
      const curTime = getStoryVideo().currentTime || 0;
      $("storyLoading").classList.remove("hidden");
      toast(`正在切换音质: ${e.target.selectedOptions[0]?.textContent || ""}`);
      const playRes = await apiGet(buildPlayUrl(item.aid, item.cid, state.quality, "", aqn));
      if (state.view !== "story" || state.storyList[state.storyIndex]?.aid !== item.aid) return;
      if (playRes.code !== 0 || !playRes.data?.url) {
        $("storyLoading").classList.add("hidden");
        toast("切换音质失败");
        return;
      }
      populateQualitySelect($("storyQualitySelect"), playRes.data);
      populateAudioSelect($("storyAudioSelect"), playRes.data);
      delete getStoryVideo().dataset.audioRetried;
      setMediaSource(getStoryVideo(), $("storyAudio"), playRes.data, curTime, true);
      clearStandbyStoryVideo(true);
      storyPreloadCache.clear();
      preloadUpcomingStories();
    });

    $("refreshBtn").addEventListener("click", () => {
      if (state.view === "feed") loadFeed(true);
      else if (state.view === "story") switchView("story", { forceReload: true });
      else if (state.view === "live") loadLiveRooms(true);
      else if (state.view === "anime") loadAnimeCurrentTab(true);
      else if (state.view === "dynamic") loadDynamic(true);
      else if (state.view === "popular") loadPopular(true);
      else if (state.view === "ranking") fetchRanking(state.rankingRid);
      else if (state.view === "favorites") loadFavoritesView();
      else if (state.view === "search") loadSearch(true);
      else if (state.view === "watch_later") loadSimpleList("/api/watch_later");
      else if (state.view === "history") loadSimpleList("/api/history");
      else if (state.view === "space") loadUpSpace(state.spaceMid);
    });

    $("loadMoreBtn").addEventListener("click", () => {
      if (state.view === "feed") loadFeed(false);
      else if (state.view === "live") loadLiveRooms(false);
      else if (state.view === "anime") {
        if (state.animeTab === "bangumi" || state.animeTab === "guochuang") loadAnimeIndex(false);
        else if (state.animeTab === "follows") loadAnimeFollows(false);
      }
      else if (state.view === "dynamic") loadDynamic(false);
      else if (state.view === "popular") loadPopular(false);
      else if (state.view === "favorites") loadFavList(false);
      else if (state.view === "search") loadSearch(false);
      else if (state.view === "space" && state.spaceTab === "videos") loadMoreSpaceVideos();
      else if (state.view === "space" && state.spaceTab === "dynamics") loadSpaceDynamics(false);
      else if (state.view === "space" && state.spaceTab === "favorites") loadSpaceFavVideos(false);
    });

    $("gridView").addEventListener("scroll", () => {
      const el = $("gridView");
      if (state.view === "space") {
        const st = el.scrollTop || 0;
        const delta = st - spaceLastScrollTop;
        spaceLastScrollTop = st;
        const canScroll = (el.scrollHeight - el.clientHeight) > 120;
        if (st <= 12 || !canScroll) {
          setSpaceCollapsed(false);
        } else if (performance.now() >= spaceToggleLockUntil) {
          if (delta > 8 && st > 36) {
            setSpaceCollapsed(true);
          } else if (delta < -10) {
            setSpaceCollapsed(false);
          }
        }
      }
      if (!$("loadMoreWrap").classList.contains("hidden") && el.scrollTop + el.clientHeight >= el.scrollHeight - 280) {
        if (state.view === "feed") loadFeed(false);
        else if (state.view === "live") loadLiveRooms(false);
        else if (state.view === "anime") {
          if (state.animeTab === "bangumi" || state.animeTab === "guochuang") loadAnimeIndex(false);
          else if (state.animeTab === "follows") loadAnimeFollows(false);
        }
        else if (state.view === "dynamic") loadDynamic(false);
        else if (state.view === "popular") loadPopular(false);
        else if (state.view === "favorites") loadFavList(false);
        else if (state.view === "search") loadSearch(false);
        else if (state.view === "space" && state.spaceTab === "videos") loadMoreSpaceVideos();
        else if (state.view === "space" && state.spaceTab === "dynamics") loadSpaceDynamics(false);
        else if (state.view === "space" && state.spaceTab === "favorites") loadSpaceFavVideos(false);
      }
    }, { passive: true });

    // Home Feed Pull-Down-to-Refresh (supports both mouse/touch drag-down and top wheel/trackpad overscroll)
    (() => {
      const gridEl = $("gridView");
      const pullEl = $("feedPullRefresh");
      const pullTextEl = $("feedPullText");
      if (!gridEl || !pullEl || !pullTextEl) return;

      let pullPid = null;
      let startX = 0;
      let startY = 0;
      let isPulling = false;
      let pullDist = 0;
      let isRefreshing = false;
      let wheelAccum = 0;
      let wheelResetTimer = null;
      let lastRefreshTs = 0;
      let suppressClickUntil = 0;

      const PULL_TRIGGER = 56;
      const WHEEL_TRIGGER = 170;

      const canPullFeed = () =>
        state.view === "feed" &&
        !activeGridRequest &&
        !isRefreshing &&
        !state.playerOpen &&
        !state.liveOpen &&
        (gridEl.scrollTop || 0) <= 1;

      const resetPullUI = () => {
        gridEl.classList.remove("is-pulling");
        pullEl.classList.remove("pulling", "ready", "refreshing");
        pullEl.style.height = "";
        pullEl.style.opacity = "";
        pullEl.style.marginBottom = "";
        pullTextEl.textContent = "下拉刷新推荐";
      };

      const triggerPullRefresh = async () => {
        const now = Date.now();
        if (isRefreshing || now - lastRefreshTs < 1200) {
          resetPullUI();
          return;
        }
        isRefreshing = true;
        lastRefreshTs = now;
        wheelAccum = 0;
        if (wheelResetTimer) {
          clearTimeout(wheelResetTimer);
          wheelResetTimer = null;
        }
        pullEl.classList.remove("pulling", "ready");
        pullEl.style.height = "";
        pullEl.style.opacity = "";
        pullEl.style.marginBottom = "";
        pullEl.classList.add("refreshing");
        pullTextEl.textContent = "正在刷新推荐...";
        try {
          await loadFeed(true);
        } finally {
          setTimeout(() => {
            isRefreshing = false;
            resetPullUI();
          }, 220);
        }
      };

      gridEl.addEventListener("pointerdown", (e) => {
        if (!canPullFeed()) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (e.target?.closest?.("button, input, select, a, .card-more-btn, .card-menu")) return;
        pullPid = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        isPulling = false;
        pullDist = 0;
      });

      window.addEventListener("pointermove", (e) => {
        if (pullPid === null || e.pointerId !== pullPid) return;
        if (!canPullFeed()) {
          pullPid = null;
          if (isPulling) {
            isPulling = false;
            resetPullUI();
          }
          return;
        }
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!isPulling) {
          if (dy > 12 && dy > Math.abs(dx) * 1.25) {
            isPulling = true;
            gridEl.classList.add("is-pulling");
            pullEl.classList.add("pulling");
          } else if (dy < -8) {
            pullPid = null;
            return;
          } else {
            return;
          }
        }
        e.preventDefault();
        // Smooth rubber-band damping
        pullDist = Math.min(76, Math.max(0, (dy - 10) * 0.48));
        pullEl.style.height = `${pullDist}px`;
        pullEl.style.opacity = String(Math.min(1, pullDist / 38));
        pullEl.style.marginBottom = pullDist > 8 ? "6px" : "0";
        const ready = pullDist >= PULL_TRIGGER;
        pullEl.classList.toggle("ready", ready);
        pullTextEl.textContent = ready ? "松手立即换一批" : "下拉刷新推荐";
      });

      const endPullDrag = (e) => {
        if (pullPid === null || (e && e.pointerId !== pullPid)) return;
        pullPid = null;
        if (!isPulling) return;
        isPulling = false;
        gridEl.classList.remove("is-pulling");
        suppressClickUntil = Date.now() + 260;
        if (pullDist >= PULL_TRIGGER && canPullFeed()) {
          triggerPullRefresh();
        } else {
          resetPullUI();
        }
      };

      window.addEventListener("pointerup", endPullDrag);
      window.addEventListener("pointercancel", endPullDrag);

      gridEl.addEventListener(
        "click",
        (e) => {
          if (Date.now() < suppressClickUntil) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        },
        true
      );

      // Prevent native browser ghost image dragging across the app (fixes pull-to-refresh & swipe on thumbnails)
      document.addEventListener("dragstart", (e) => {
        if (e.target && (e.target.tagName === "IMG" || e.target.closest?.("img, .video-card, .anime-card, #storyStage"))) {
          e.preventDefault();
        }
      });

      // Trackpad / mouse wheel upward overscroll at top of Home Feed
      gridEl.addEventListener(
        "wheel",
        (e) => {
          if (!canPullFeed() || isPulling) return;
          if (e.deltaY < 0) {
            if (Date.now() - lastRefreshTs < 1400) return;
            wheelAccum += Math.min(85, Math.abs(e.deltaY));
            const h = Math.min(64, (wheelAccum / WHEEL_TRIGGER) * 58);
            pullEl.classList.add("pulling");
            pullEl.style.height = `${h}px`;
            pullEl.style.opacity = String(Math.min(1, h / 34));
            pullEl.style.marginBottom = h > 8 ? "6px" : "0";
            const ready = wheelAccum >= WHEEL_TRIGGER;
            pullEl.classList.toggle("ready", ready);
            pullTextEl.textContent = ready ? "正在刷新推荐..." : "继续上滚刷新推荐";
            if (wheelResetTimer) clearTimeout(wheelResetTimer);
            if (ready) {
              triggerPullRefresh();
            } else {
              wheelResetTimer = setTimeout(() => {
                wheelAccum = 0;
                if (!isRefreshing && !isPulling) resetPullUI();
              }, 420);
            }
          } else if (wheelAccum > 0) {
            wheelAccum = 0;
            if (wheelResetTimer) {
              clearTimeout(wheelResetTimer);
              wheelResetTimer = null;
            }
            if (!isRefreshing && !isPulling) resetPullUI();
          }
        },
        { passive: true }
      );
    })();

    // Search History & Live Suggestions Dropdown
    const SEARCH_HIST_KEY = "bili_search_history";
    const loadSearchHistory = () => {
      try {
        const arr = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || "[]");
        return Array.isArray(arr) ? arr.filter((x) => typeof x === "string" && x.trim()) : [];
      } catch {
        return [];
      }
    };
    const saveSearchHistory = (arr) => {
      try {
        localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(arr.slice(0, 15)));
      } catch {}
    };
    const recordSearchTerm = (term) => {
      const t = (term || "").trim();
      if (!t) return;
      const list = [t, ...loadSearchHistory().filter((x) => x !== t)].slice(0, 15);
      saveSearchHistory(list);
    };

    const searchInputEl = $("searchInput");
    const searchDropEl = $("searchDropdown");
    const searchClearBtn = $("searchClearBtn");
    let searchComposing = false;
    let suggestTimer = null;
    let suggestRequest = null;
    let suggestItems = [];
    let suggestActiveIdx = -1;
    let searchHotItems = [];
    let searchHotLoadedAt = 0;
    let searchHotFetching = false;
    let searchHotFailed = false;
    let searchHotExpanded = false;

    const loadSearchHotwords = async (force = false) => {
      if (searchHotFetching) return;
      if (!force && searchHotItems.length && (Date.now() - searchHotLoadedAt) < 180000) return;
      searchHotFetching = true;
      if (force) renderSearchHistoryDropdown();
      const res = await apiGet(`/api/search/hot?limit=30${force ? "&force=1" : ""}`);
      searchHotFetching = false;
      searchHotFailed = res.code !== 0 || !Array.isArray(res.data?.items) || !res.data.items.length;
      if (!searchHotFailed) {
        searchHotItems = res.data.items;
        searchHotLoadedAt = Date.now();
      }
      if (document.activeElement === searchInputEl && !searchComposing && !searchInputEl.value.trim()) {
        renderSearchHistoryDropdown();
      }
    };
    // Preload trending hotlist silently so opening the search box feels instantaneous
    setTimeout(() => loadSearchHotwords(false), 900);

    const closeSearchDropdown = () => {
      clearTimeout(suggestTimer);
      suggestRequest?.abort();
      suggestRequest = null;
      searchDropEl.classList.add("hidden");
      searchInputEl.removeAttribute("aria-activedescendant");
      suggestItems = [];
      suggestActiveIdx = -1;
    };

    const executeSearch = (rawQuery) => {
      const q = (rawQuery || "").trim();
      if (!q) return;
      searchInputEl.value = q;
      closeSearchDropdown();
      searchInputEl.blur();
      const bvMatch = q.match(/BV[0-9A-Za-z]{10}/i);
      if (bvMatch) {
        openPlayer("", bvMatch[0], "");
        return;
      }
      const avMatch = q.match(/^av(\d+)$/i);
      if (avMatch) {
        openPlayer(avMatch[1], "", "");
        return;
      }
      const ssMatch = q.match(/(?:^|\/)ss(\d+)/i);
      if (ssMatch) {
        openAnimePlayer(ssMatch[1], "");
        return;
      }
      const epMatch = q.match(/(?:^|\/)ep(\d+)/i);
      if (epMatch) {
        openAnimePlayer("", epMatch[1]);
        return;
      }
      recordSearchTerm(q);
      state.searchKeyword = q;
      switchView("search");
    };

    const renderSearchHistoryDropdown = () => {
      const list = loadSearchHistory();

      const historyHtml = list.length
        ? `
          <div class="sd-head">
            <span>搜索历史</span>
            <button type="button" class="sd-clear-btn" id="sdClearAllBtn">清空</button>
          </div>
          <div class="sd-history-chips">
            ${list
              .map(
                (item) => `
              <span class="sd-chip" data-term="${escapeHtml(item)}">
                <span class="sd-chip-text">${escapeHtml(item)}</span>
                <span class="sd-chip-del" data-del="${escapeHtml(item)}" title="删除">×</span>
              </span>`
              )
              .join("")}
          </div>
          <div class="sd-divider"></div>`
        : "";

      const visibleHot = searchHotExpanded ? searchHotItems : searchHotItems.slice(0, 10);
      const canExpandHot = searchHotItems.length > 10;
      const hotBodyHtml = visibleHot.length
        ? `<div class="sd-hot-list${searchHotExpanded ? " expanded" : ""}">
            ${visibleHot
              .map((h, i) => {
                const rank = Number(h.rank || i + 1);
                const rankCls = rank <= 3 ? ` r${rank}` : "";
                let badgeHtml = "";
                if (h.icon) {
                  badgeHtml = `<img class="sd-hot-icon" src="${proxyImg(h.icon)}" alt="" />`;
                } else if (h.word_type === 4) {
                  badgeHtml = `<span class="sd-hot-badge new">新</span>`;
                } else if (h.word_type === 5) {
                  badgeHtml = `<span class="sd-hot-badge hot">热</span>`;
                }
                const heat = Number(h.heat_score || 0);
                const heatText = heat >= 10000 ? `${(heat / 10000).toFixed(1)}万` : (heat > 0 ? String(heat) : "");
                const heatHtml = searchHotExpanded && heatText ? `<span class="sd-hot-heat">${escapeHtml(heatText)}</span>` : "";
                const tip = `${h.show_name || h.keyword}${heatText ? ` · 热度 ${heatText}` : ""}`;
                return `
                  <div class="sd-hot-item" data-term="${escapeHtml(h.keyword)}" title="${escapeHtml(tip)}">
                    <span class="sd-hot-rank${rankCls}">${rank}</span>
                    <span class="sd-hot-text">${escapeHtml(h.show_name || h.keyword)}</span>
                    ${badgeHtml}
                    ${heatHtml}
                  </div>`;
              })
              .join("")}
          </div>`
        : `<div class="empty-tip" style="padding: 12px 0;">${searchHotFetching ? "正在加载热搜榜…" : "热搜榜加载失败，请重试"}</div>`;

      searchDropEl.innerHTML = `
        ${historyHtml}
        <div class="sd-head">
          <span>B 站热搜榜</span>
          <div class="sd-head-actions">
            ${canExpandHot ? `<button type="button" class="sd-clear-btn" id="sdToggleHotBtn">${searchHotExpanded ? "收起" : `完整热榜 (${searchHotItems.length})`}</button>` : ""}
            <button type="button" class="sd-clear-btn" id="sdRefreshHotBtn" ${searchHotFetching ? "disabled" : ""}>${searchHotFetching ? "加载中…" : searchHotFailed ? "重试" : "刷新"}</button>
          </div>
        </div>
        ${hotBodyHtml}
      `;
      searchDropEl.classList.remove("hidden");

      $("sdClearAllBtn")?.addEventListener("mousedown", (e) => {
        e.preventDefault();
        saveSearchHistory([]);
        renderSearchHistoryDropdown();
      });
      $("sdToggleHotBtn")?.addEventListener("mousedown", (e) => {
        e.preventDefault();
        searchHotExpanded = !searchHotExpanded;
        renderSearchHistoryDropdown();
      });
      $("sdRefreshHotBtn")?.addEventListener("mousedown", (e) => {
        e.preventDefault();
        loadSearchHotwords(true);
      });
      searchDropEl.querySelectorAll(".sd-chip-del").forEach((delBtn) => {
        delBtn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const target = delBtn.dataset.del;
          saveSearchHistory(loadSearchHistory().filter((x) => x !== target));
          renderSearchHistoryDropdown();
        });
      });
      searchDropEl.querySelectorAll(".sd-chip").forEach((chip) => {
        chip.addEventListener("mousedown", (e) => {
          if (e.target.closest(".sd-chip-del")) return;
          e.preventDefault();
          executeSearch(chip.dataset.term);
        });
      });
      searchDropEl.querySelectorAll(".sd-hot-item").forEach((row) => {
        row.addEventListener("mousedown", (e) => {
          e.preventDefault();
          executeSearch(row.dataset.term);
        });
      });
    };

    const highlightSuggest = (text, kw) => {
      const safe = escapeHtml(text);
      const q = (kw || "").trim();
      if (!q) return safe;
      const escReg = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return safe.replace(new RegExp(escReg, "ig"), (m) => `<span class="sd-hl">${m}</span>`);
    };

    const updateSuggestHighlight = () => {
      const rows = searchDropEl.querySelectorAll(".sd-suggest-item");
      rows.forEach((row, idx) => {
        row.classList.toggle("active", idx === suggestActiveIdx);
        row.setAttribute("aria-selected", String(idx === suggestActiveIdx));
      });
      const active = rows[suggestActiveIdx];
      searchInputEl.setAttribute("aria-activedescendant", active.id);
      active.scrollIntoView({ block: "nearest" });
    };

    const fetchAndRenderSuggestions = async (kw) => {
      const request = new AbortController();
      suggestRequest = request;
      const res = await fetch(`/api/search/suggest?term=${encodeURIComponent(kw)}`, { signal: request.signal })
        .then((r) => r.json()).catch(() => null);
      if (request.signal.aborted || document.activeElement !== searchInputEl || searchInputEl.value.trim() !== kw) return;
      suggestRequest = null;
      const items = res?.code === 0 && Array.isArray(res.data?.items) ? res.data.items : [];
      suggestItems = items.map((x) => x.value).filter(Boolean);
      suggestActiveIdx = -1;
      if (!suggestItems.length) {
        closeSearchDropdown();
        return;
      }
      searchDropEl.innerHTML = `
        <div class="sd-suggest-list" role="listbox" aria-label="搜索建议">
          ${suggestItems
            .map(
              (val, idx) => `
            <div class="sd-suggest-item" role="option" id="searchOption${idx}" data-term="${escapeHtml(val)}">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.65" y2="16.65"/></svg>
              <span>${highlightSuggest(val, kw)}</span>
            </div>`
            )
            .join("")}
        </div>
      `;
      searchDropEl.classList.remove("hidden");
      searchDropEl.scrollTop = 0;
      searchDropEl.querySelectorAll(".sd-suggest-item").forEach((row) => {
        row.addEventListener("mousedown", (e) => {
          e.preventDefault();
          executeSearch(row.dataset.term);
        });
      });
    };

    const refreshSearchDropdown = (immediate = false) => {
      closeSearchDropdown();
      if (searchComposing || document.activeElement !== searchInputEl) return;
      const val = searchInputEl.value.trim();
      if (!val) {
        loadSearchHotwords();
        renderSearchHistoryDropdown();
        searchDropEl.scrollTop = 0;
      } else if (immediate) {
        fetchAndRenderSuggestions(val);
      } else {
        suggestTimer = setTimeout(() => fetchAndRenderSuggestions(val), 150);
      }
    };

    searchClearBtn.addEventListener("mousedown", (e) => e.preventDefault());
    searchClearBtn.addEventListener("click", () => {
      searchInputEl.value = "";
      if (document.activeElement === searchInputEl) refreshSearchDropdown();
      else searchInputEl.focus();
    });

    searchInputEl.addEventListener("focus", () => refreshSearchDropdown(true));
    searchInputEl.addEventListener("blur", () => {
      searchComposing = false;
      closeSearchDropdown();
    });
    searchInputEl.addEventListener("compositionstart", () => {
      searchComposing = true;
      closeSearchDropdown();
    });
    searchInputEl.addEventListener("compositionend", () => {
      searchComposing = false;
      refreshSearchDropdown();
    });
    searchInputEl.addEventListener("input", (e) => {
      if (e.isComposing) closeSearchDropdown();
      else refreshSearchDropdown();
    });

    searchInputEl.addEventListener("keydown", (e) => {
      if (searchComposing || e.isComposing || e.keyCode === 229) {
        e.stopPropagation();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        searchInputEl.blur();
        return;
      }
      if (!suggestItems.length) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        suggestActiveIdx = (suggestActiveIdx + 1) % suggestItems.length;
        updateSuggestHighlight();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        suggestActiveIdx = suggestActiveIdx <= 0 ? suggestItems.length - 1 : suggestActiveIdx - 1;
        updateSuggestHighlight();
      } else if (e.key === "Enter" && suggestActiveIdx >= 0 && suggestItems[suggestActiveIdx]) {
        e.preventDefault();
        executeSearch(suggestItems[suggestActiveIdx]);
      }
    });

    $("searchForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (searchComposing) return;
      executeSearch(searchInputEl.value);
    });

    // Login modal
    $("closeLoginModal").addEventListener("click", closeLoginModal);
    $("refreshQrBtn").addEventListener("click", generateQr);
    $("loginModal").addEventListener("click", (e) => {
      if (e.target === $("loginModal")) closeLoginModal();
    });

    // Share modal controls
    $("closeShareModal").addEventListener("click", closeShareModal);
    $("shareModal").addEventListener("click", (e) => {
      if (e.target === $("shareModal")) closeShareModal();
    });
    $("shareCopyAllBtn").addEventListener("click", () => {
      const s = state.shareData;
      if (!s) return;
      copyText(`【${s.title}】 ${s.shareUrl}`, "已复制分享口令");
    });
    $("shareCopyUrlBtn").addEventListener("click", () => {
      const s = state.shareData;
      if (!s) return;
      copyText(s.shareUrl, "已复制链接");
    });
    $("shareCopyBvBtn").addEventListener("click", () => {
      const s = state.shareData;
      if (!s) return;
      const val = s.type === "live" ? String(s.roomId) : (s.bvid || `av${s.aid}`);
      copyText(val, s.type === "live" ? "已复制房间号" : "已复制 BV 号");
    });
    $("shareQrToggleBtn").addEventListener("click", () => {
      $("shareQrWrap").classList.toggle("hidden");
    });
    $("shareDynSubmitBtn").addEventListener("click", async () => {
      const s = state.shareData;
      if (!s || !s.aid) return;
      const content = $("shareDynInput").value.trim() || "转发视频";
      const res = await apiPost("/api/share/dynamic", { aid: s.aid, content });
      if (res.code === 0) {
        toast("已成功转发到你的 B 站动态");
        closeShareModal();
      } else {
        toast(res.message || "转发失败，请先扫码登录");
      }
    });

    $("playerShareBtn").addEventListener("click", () => {
      if (!state.playerAid) return;
      openShareModal({
        type: "video",
        aid: state.playerAid,
        bvid: state.playerBvid,
        title: state.playerTitle,
        cover: state.playerCover,
        upName: state.playerUpName,
      });
    });

    $("playerDownloadBtn")?.addEventListener("click", () => {
      if (!state.playerAid && !state.playerEpId) return;
      openDownloadModal({
        aid: state.playerAid || "",
        cid: state.playerCid || "",
        bvid: state.playerBvid || "",
        ep_id: state.playerIsAnime ? (state.playerEpId || "") : "",
        title: state.playerTitle || "视频",
        cover: state.playerCover || "",
        up_name: state.playerUpName || "UP主",
      });
    });

    $("storyShareBtn").addEventListener("click", () => {
      const item = state.storyList[state.storyIndex];
      if (!item) return;
      openShareModal({
        type: "video",
        aid: item.aid,
        bvid: item.bvid || "",
        title: item.title,
        cover: item.cover,
        upName: item.owner?.name || "UP主",
      });
    });

    $("storyDownloadBtn")?.addEventListener("click", () => {
      const item = state.storyList[state.storyIndex];
      if (!item) return;
      const entry = storyPreloadCache.get(item.aid);
      openDownloadModal({
        aid: item.aid,
        cid: entry?.cid || item.cid || "",
        bvid: item.bvid || "",
        ep_id: "",
        title: item.title || "短视频",
        cover: item.cover || "",
        up_name: item.owner?.name || "UP主",
      });
    });

    $("liveShareBtn").addEventListener("click", () => {
      if (!state.liveRoomId) return;
      openShareModal({
        type: "live",
        roomId: state.liveRoomId,
        title: $("liveTitle").textContent,
        cover: $("liveUpAvatar").src,
        upName: $("liveUpName").textContent,
      });
    });

    // Fav modal
    $("closeFavModal").addEventListener("click", closeFavModal);
    $("favModal").addEventListener("click", (e) => {
      if (e.target === $("favModal")) closeFavModal();
    });
    $("confirmFavBtn").addEventListener("click", saveFavModal);

    // Player modal controls
    $("closePlayerBtn").addEventListener("click", handlePlayerBack);
    $("playerPanelToggle").addEventListener("click", () => {
      const open = $("playerSidePanel").classList.contains("hidden");
      if (!narrowPlayer.matches) widePanelOpen = open;
      setPlayerPanel(open);
    });
    $("playerPanelShade").addEventListener("click", () => setPlayerPanel(false));
    narrowPlayer.addEventListener("change", () => setPlayerPanel(!narrowPlayer.matches && widePanelOpen));
    // Support mouse Back side-button (button 3) for natural PC back navigation
    window.addEventListener("mouseup", (e) => {
      if (e.button === 3) {
        if (state.playerOpen) {
          e.preventDefault();
          handlePlayerBack();
        } else if (state.view === "space" && $("spaceBackBtn")) {
          e.preventDefault();
          $("spaceBackBtn").click();
        }
      }
    });
    $("mainVideo").addEventListener("playing", () => $("playerLoading").classList.add("hidden"));
    $("mainVideo").addEventListener("waiting", () => $("playerLoading").classList.remove("hidden"));
    $("mainVideo").addEventListener("canplay", () => $("playerLoading").classList.add("hidden"));
    $("mainVideo").addEventListener("timeupdate", () => checkSteinTrigger(false));
    $("mainVideo").addEventListener("ended", () => {
      if (state.playerIsAnime && tryPlayNextAnimeEpisode()) return;
      checkSteinTrigger(true);
    });

    $("mainDanmakuToggle").addEventListener("click", () => {
      state.dm.enabled = !state.dm.enabled;
      syncDanmakuUI();
    });
    $("storyDanmakuBtn").addEventListener("click", () => {
      state.dm.enabled = !state.dm.enabled;
      syncDanmakuUI();
    });
    $("mainDmSettingsBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleDmSettingsPanel(e.currentTarget);
    });
    $("storyMoreSettingsBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      $("storySettingsPopover").classList.toggle("hidden");
    });
    $("closeStorySettingsBtn").addEventListener("click", () => {
      $("storySettingsPopover").classList.add("hidden");
    });

    $("storyDmSettingsBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleDmSettingsPanel(e.currentTarget);
    });

    // Danmaku settings panel controls
    $("dmOpacityRange").addEventListener("input", (e) => {
      state.dm.opacity = Number(e.target.value);
      syncDanmakuUI();
    });
    $("dmFontRange").addEventListener("input", (e) => {
      state.dm.fontScale = Number(e.target.value);
      syncDanmakuUI();
    });
    $("dmSpeedRange").addEventListener("input", (e) => {
      state.dm.speedScale = Number(e.target.value);
      syncDanmakuUI();
    });
    document.querySelectorAll(".dm-shield-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.shield;
        state.dm[key] = !state.dm[key];
        syncDanmakuUI();
      });
    });
    document.querySelectorAll("#dmAreaGroup .dm-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.dm.areaRatio = Number(btn.dataset.area);
        syncDanmakuUI();
      });
    });
    document.querySelectorAll("#dmDensityGroup .dm-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.dm.maxActive = Number(btn.dataset.max);
        syncDanmakuUI();
      });
    });
    $("dmResetBtn").addEventListener("click", () => {
      state.dm = { ...DEFAULT_DM_CFG };
      syncDanmakuUI();
      toast("弹幕设置已恢复默认");
    });

    $("dmSendForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = $("dmInput").value.trim();
      if (!msg) return;
      const progressMs = Math.floor(($("mainVideo").currentTime || 0) * 1000);
      const res = await apiPost("/api/danmaku/send", {
        aid: state.playerAid,
        cid: state.playerCid,
        msg,
        progress_ms: progressMs,
      });
      if (res.code === 0) {
        $("dmInput").value = "";
        if (mainDanmaku) mainDanmaku.pushLocal(msg);
        toast("弹幕发送成功");
      } else {
        toast(res.message || "发送弹幕失败");
      }
    });

    $("playerSpeedSelect").addEventListener("change", (e) => {
      $("mainVideo").playbackRate = Number(e.target.value || 1);
    });

    const toggleCustomPip = async (videoEl) => {
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else {
          videoEl.disablePictureInPicture = false;
          videoEl.addEventListener(
            "leavepictureinpicture",
            () => {
              videoEl.disablePictureInPicture = true;
            },
            { once: true }
          );
          await videoEl.requestPictureInPicture();
        }
      } catch {
        videoEl.disablePictureInPicture = true;
        toast("当前无法开启画中画");
      }
    };

    $("playerPipBtn").addEventListener("click", () => toggleCustomPip($("mainVideo")));

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        setPlayerRightTab(btn.dataset.ptab);
        const isComments = btn.dataset.ptab === "comments";
        triggerAnim(isComments ? $("playerCommentsWrap") : $("playerRelatedPanel"), "panel-fade-in");
      });
    });

    $("playerUpAvatar").addEventListener("click", () => openUpSpace(state.playerUpMid));
    $("playerUpInfo").addEventListener("click", () => openUpSpace(state.playerUpMid));
    $("playerFollowBtn").addEventListener("click", async () => {
      if (state.playerIsAnime && state.playerSeasonId) {
        const nextFollow = !state.playerFollowing;
        const res = await apiPost("/api/anime/follow", {
          season_id: state.playerSeasonId,
          follow: nextFollow,
        });
        if (res.code === 0) {
          state.playerFollowing = nextFollow;
          $("playerFollowBtn").classList.toggle("following", state.playerFollowing);
          $("playerFollowBtn").textContent = state.playerFollowing ? "已追番" : "♥ 追番";
          toast(state.playerFollowing ? "追番成功" : "已取消追番");
        } else {
          toast(res.message || "请先扫码登录");
        }
        return;
      }
      if (!state.playerUpMid) return;
      const act = state.playerFollowing ? 2 : 1;
      const res = await apiPost("/api/relation/modify", { fid: state.playerUpMid, act });
      if (res.code === 0) {
        state.playerFollowing = !state.playerFollowing;
        $("playerFollowBtn").classList.toggle("following", state.playerFollowing);
        $("playerFollowBtn").textContent = state.playerFollowing ? "已关注" : "+ 关注";
        toast(state.playerFollowing ? "关注成功" : "已取消关注");
      } else {
        toast(res.message || "请先扫码登录");
      }
    });

    $("playerLikeBtn").addEventListener("click", async () => {
      const res = await apiPost("/api/like", { aid: state.playerAid, like: 1 });
      if (res.code === 0) {
        $("playerLikeBtn").classList.add("liked");
        toast("点赞成功");
      } else {
        toast(res.message || "点赞失败");
      }
    });

    $("playerCoinBtn").addEventListener("click", async () => {
      const res = await apiPost("/api/coin", { aid: state.playerAid, multiply: 1 });
      if (res.code === 0) {
        $("playerCoinBtn").classList.add("liked");
        toast("投币成功 +1");
      } else {
        toast(res.message || "投币失败");
      }
    });

    $("playerFavBtn").addEventListener("click", () => {
      openFavModal(state.playerAid, (isFav) => {
        $("playerFavBtn").classList.toggle("liked", isFav);
      });
    });

    $("playerTripleBtn").addEventListener("click", async () => {
      const res = await apiPost("/api/triple", { aid: state.playerAid });
      if (res.code === 0) {
        $("playerLikeBtn").classList.add("liked");
        $("playerCoinBtn").classList.add("liked");
        $("playerFavBtn").classList.add("liked");
        toast("🔥 一键三连成功！");
      } else {
        toast(res.message || "三连失败，请先扫码登录");
      }
    });

    $("playerWatchLaterBtn").addEventListener("click", async () => {
      await addWatchLater(state.playerAid);
    });

    $("playerDescToggle").addEventListener("click", () => {
      const descEl = $("playerDesc");
      const collapsed = descEl.classList.toggle("collapsed");
      $("playerDescToggle").textContent = collapsed ? "展开简介" : "收起简介";
    });

    $("mainCommentForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = $("mainCommentInput").value.trim();
      const pics = getReadyCommentDraftImages("main");
      if (hasUploadingCommentImages("main")) {
        toast("图片正在上传中，请稍候...");
        return;
      }
      if (!msg && !pics.length) return;
      const target = replyTargets.main;
      const payload = { aid: state.playerAid, message: msg };
      if (pics.length) payload.pictures = pics;
      if (target) {
        payload.root = target.root;
        payload.parent = target.parent;
      }
      const btn = $("mainCommentSendBtn");
      if (btn) btn.disabled = true;
      const res = await apiPost("/api/comment/add", payload);
      if (btn) btn.disabled = false;
      if (res.code === 0) {
        $("mainCommentInput").value = "";
        clearCommentDraftImages("main");
        closeEmotePicker();
        setReplyTarget("main", null);
        toast(target ? "回复发布成功" : "评论发布成功");
        loadMainComments(state.playerAid);
      } else {
        toast(res.message || "评论失败");
      }
    });
    $("mainCommentInput").addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeEmotePicker();
        setReplyTarget("main", null);
      }
    });
    bindCommentComposerTools("main");

    // Live modal controls
    $("closeLiveBtn").addEventListener("click", closeLivePlayer);
    $("liveDanmakuToggle").addEventListener("click", () => {
      state.dm.enabled = !state.dm.enabled;
      syncDanmakuUI();
    });
    $("liveQualitySelect").addEventListener("change", (e) => {
      const qn = Number(e.target.value || 10000);
      state.liveQn = qn;
      toast(`正在切换直播画质: ${e.target.selectedOptions[0].textContent}`);
      if (state.liveRoomId) openLivePlayer(state.liveRoomId, qn);
    });
    $("liveVideo").addEventListener("playing", () => $("liveLoading").classList.add("hidden"));
    $("liveVideo").addEventListener("waiting", () => $("liveLoading").classList.remove("hidden"));
    $("liveVideo").addEventListener("canplay", () => $("liveLoading").classList.add("hidden"));
    $("livePipBtn").addEventListener("click", () => toggleCustomPip($("liveVideo")));
    $("liveUpAvatar").addEventListener("click", () => openUpSpace(state.liveAnchorUid));
    $("liveUpInfo").addEventListener("click", () => openUpSpace(state.liveAnchorUid));
    $("liveFollowBtn").addEventListener("click", async () => {
      if (!state.liveAnchorUid) return;
      const act = state.liveFollowing ? 2 : 1;
      const session = liveSession;
      const res = await apiPost("/api/relation/modify", { fid: state.liveAnchorUid, act });
      if (session !== liveSession) return;
      if (res.code === 0) {
        state.liveFollowing = !state.liveFollowing;
        $("liveFollowBtn").classList.toggle("following", state.liveFollowing);
        $("liveFollowBtn").textContent = state.liveFollowing ? "已关注" : "+ 关注";
        toast(state.liveFollowing ? "关注成功" : "已取消关注");
      } else {
        toast(res.message || "请先扫码登录");
      }
    });
    $("liveChatForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = $("liveChatInput").value.trim();
      if (!msg || !state.liveRoomId) return;
      const session = liveSession;
      const res = await apiPost("/api/live/send", { room_id: state.liveRoomId, msg });
      if (session !== liveSession) return;
      if (res.code === 0) {
        $("liveChatInput").value = "";
        if (liveDanmaku && state.dm.enabled) liveDanmaku.pushLocal(msg, "#ffffff", 1, true);
        toast("弹幕已发送");
        pollLiveChat(false);
      } else {
        toast(res.message || "发送失败");
      }
    });

    // Story Mode 3-slot ring buffer & controls (active / next / prev)
    const storySlots = [$("storyVideo"), $("storyVideoAlt"), $("storyVideoPrev"), $("storyVideoRescue")].filter(Boolean);
    getStoryVideo();
    for (const vSlot of storySlots) {
      vSlot.addEventListener("playing", () => {
        if (vSlot !== activeStoryVideo) return;
        if (storyStartup?.video === vSlot) stopStoryStartup();
        if (storyRace?.primary === vSlot) cancelStoryRace();
        clearStoryResumeWatchdog();
        if (storyIdleReleaseTimer) {
          clearTimeout(storyIdleReleaseTimer);
          storyIdleReleaseTimer = null;
        }
        const wasLongPaused = storyPausedAt > 0 && (Date.now() - storyPausedAt) > 90 * 1000;
        storyPausedAt = 0;
        if (storyTiming && !storySwipeAnimating && typeof vSlot.requestVideoFrameCallback !== "function")
          finishStoryTiming(storyTiming);
        if (storyBackground.size) flushStoryWork();
        if (!storySwipeAnimating) hideFallbackStoryCards();
        // Also handle a decoder restart or a browser without video callbacks.
        if (!$("storyFirstFrameCover").hidden) {
          const seq = storyPlaySeq;
          requestAnimationFrame(() => requestAnimationFrame(() => {
            if (seq === storyPlaySeq && vSlot === activeStoryVideo && vSlot.readyState >= 2)
              $("storyFirstFrameCover").hidden = true;
          }));
        }
        $("storyLoading").classList.add("hidden");
        $("storyPauseOverlay")?.classList.add("hidden");
        syncStoryPlayButton(true);
        syncStoryVinylSpin(true);
        if (wasLongPaused && state.view === "story") {
          purgeStaleStoryCaches();
          preloadUpcomingStories();
        }
      });
      vSlot.addEventListener("play", () => {
        if (vSlot !== activeStoryVideo || state.view !== "story") return;
        manuallyPausedSeq = -1;
        const pausedDur = storyPausedAt ? (Date.now() - storyPausedAt) : 0;
        const urlAge = Date.now() - (vSlot._playFetchedAt || 0);
        // After long pause (> 15 min) or expired URL, if decoder/buffer is cold or missing, refresh stream seamlessly!
        if ((pausedDur > 15 * 60 * 1000 || urlAge >= STORY_URL_TTL_MS) && vSlot.readyState < 3) {
          refreshActiveStoryStream(vSlot.currentTime || 0);
          return;
        }
        armStoryResumeWatchdog(vSlot);
      });
      vSlot.addEventListener("pause", () => {
        if (vSlot !== activeStoryVideo) return;
        clearStoryResumeWatchdog();
        storyPausedAt = Date.now();
        syncStoryPlayButton(false);
        syncStoryVinylSpin(false);
        if (state.view === "story" && vSlot.readyState >= 2) {
          $("storyPauseOverlay")?.classList.remove("hidden");
        }
        // Release standby GPU decoder & MSE buffer after 90s paused idle so long AFK never leaks or stalls
        if (storyIdleReleaseTimer) clearTimeout(storyIdleReleaseTimer);
        storyIdleReleaseTimer = setTimeout(() => {
          storyIdleReleaseTimer = null;
          if (state.view === "story" && activeStoryVideo && activeStoryVideo.paused) {
            clearStandbyStoryVideo(true);
          }
        }, 90000);
      });
      vSlot.addEventListener("error", () => {
        if (vSlot !== activeStoryVideo || state.view !== "story") return;
        if (!vSlot.src && !dashPlayers.has(vSlot)) return;
        if (useGuestDash(vSlot)) return;
        // Native MP4 / GPU surface reset recovery after long pause
        refreshActiveStoryStream(vSlot.currentTime || 0);
      });
      vSlot.addEventListener("loadedmetadata", () => {
        syncStoryVideoOrientation(vSlot);
      });
      vSlot.addEventListener("loadeddata", () => {
        if (vSlot === storyRace?.primary && vSlot.readyState >= 2) cancelStoryRace();
        if (vSlot !== activeStoryVideo && vSlot !== rescueSlot && !vSlot.classList.contains("swipe-slot-active")) {
          primeStandbyVideoFrame(vSlot);
        }
      });
      vSlot.addEventListener("progress", () => {
        if (vSlot === activeStoryVideo && storyBackground.size) flushStoryWork();
      });
      const clearMidStall = () => {
        if (vSlot._midStallTimer) {
          clearTimeout(vSlot._midStallTimer);
          vSlot._midStallTimer = null;
        }
      };
      vSlot.addEventListener("waiting", () => {
        if (vSlot !== activeStoryVideo) return;
        $("storyLoading").classList.remove("hidden");
        clearMidStall();
        const waitSeq = storyPlaySeq;
        const waitGen = vSlot.dataset.mediaGen || "";
        const startCt = vSlot.currentTime || 0;
        const bufEndAtStart = (() => {
          const r = vSlot.buffered;
          for (let i = 0; i < (r?.length || 0); i++) {
            if (r.start(i) <= startCt + 0.15 && startCt <= r.end(i) + 0.15) return r.end(i);
          }
          return startCt;
        })();
        // Mid-playback stall recovery: if active video stays stuck in waiting for >3.8s without advancing,
        // jump any MSE timestamp gap or refresh the stream onto a healthier CDN mirror.
        vSlot._midStallTimer = setTimeout(() => {
          vSlot._midStallTimer = null;
          if (state.view !== "story" || waitSeq !== storyPlaySeq || vSlot !== activeStoryVideo) return;
          if ((vSlot.dataset.mediaGen || "") !== waitGen || vSlot.paused || vSlot.ended || vSlot.seeking) return;
          const curCt = vSlot.currentTime || 0;
          if (curCt - startCt > 0.25 || vSlot.readyState >= 3) return;
          const r = vSlot.buffered;
          // 1) Jump tiny MSE timeline gaps if future buffer already exists just ahead of currentTime.
          for (let i = 0; i < (r?.length || 0); i++) {
            if (r.start(i) > curCt + 0.05 && r.start(i) - curCt <= 2.0 && r.end(i) > r.start(i) + 0.3) {
              try {
                const dp = dashPlayers.get(vSlot);
                if (dp) dp.seek(r.start(i) + 0.05);
                else vSlot.currentTime = r.start(i) + 0.05;
                vSlot.play().catch(() => {});
                return;
              } catch {}
            }
          }
          // 2) If buffer frontier hasn't grown meaningfully either, refresh stream to switch off a throttled edge.
          let curBufEnd = curCt;
          for (let i = 0; i < (r?.length || 0); i++) {
            if (r.start(i) <= curCt + 0.15 && curCt <= r.end(i) + 0.15) {
              curBufEnd = r.end(i);
              break;
            }
          }
          const retries = Number(vSlot.dataset.midStallRetries || "0");
          if (curBufEnd <= bufEndAtStart + 0.5 && retries < 2 && curCt > 0.5) {
            vSlot.dataset.midStallRetries = String(retries + 1);
            refreshActiveStoryStream(curCt);
          }
        }, 3800);
      });
      vSlot.addEventListener("playing", () => {
        clearMidStall();
        if (vSlot === activeStoryVideo) {
          delete vSlot.dataset.midStallRetries;
          $("storyLoading").classList.add("hidden");
        }
      });
      vSlot.addEventListener("pause", clearMidStall);
      vSlot.addEventListener("seeking", clearMidStall);
      vSlot.addEventListener("canplay", () => {
        clearMidStall();
        if (vSlot !== activeStoryVideo) return;
        if (!storySwipeAnimating && vSlot.videoWidth > 0) hideFallbackStoryCards();
        $("storyLoading").classList.add("hidden");
      });
      vSlot.addEventListener("timeupdate", () => {
        if (vSlot !== activeStoryVideo || !vSlot.duration) return;
        if (storyBackground.size) flushStoryWork();
        if (!$("storySeek").matches(":active")) syncStoryProgress(vSlot.currentTime, vSlot.duration);
        renderSubtitleAt("story", vSlot.currentTime);
      });
      vSlot.addEventListener("seeked", () => {
        if (vSlot !== activeStoryVideo) return;
        renderSubtitleAt("story", vSlot.currentTime || 0);
      });
      vSlot.addEventListener("ended", () => {
        if (vSlot !== activeStoryVideo) return;
        if (state.storyAutoNext) stepStory(1);
      });
    }

    // Long-press left mouse button for 2.0x speed (bound to stage wrappers so <video> stays pointer-events: none)
    function bindLongPress2x(surfaceEl, getVideo, badgeEl, ignoreSelector = "") {
      let holdTimer = null;
      let isHolding2x = false;
      let heldVideo = null;
      let prevRate = 1.0;
      let suppressClickUntil = 0;

      const endHold = () => {
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
        if (isHolding2x && heldVideo) {
          isHolding2x = false;
          heldVideo.playbackRate = prevRate;
          heldVideo = null;
          badgeEl.classList.add("hidden");
          suppressClickUntil = Date.now() + 260;
        }
      };

      surfaceEl.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        if (ignoreSelector && e.target?.closest?.(ignoreSelector)) return;
        const videoEl = getVideo();
        if (!videoEl || videoEl.paused) return;
        holdTimer = setTimeout(() => {
          holdTimer = null;
          const vNow = getVideo();
          if (!vNow || vNow.paused) return;
          isHolding2x = true;
          heldVideo = vNow;
          prevRate = vNow.playbackRate || 1.0;
          vNow.playbackRate = 2.0;
          badgeEl.classList.remove("hidden");
        }, 240);
      });

      window.addEventListener("mouseup", endHold);
      window.addEventListener("blur", endHold);
      surfaceEl.addEventListener("mouseleave", endHold);

      // Capture-phase click suppressor so releasing a long-press doesn't pause the video
      surfaceEl.addEventListener(
        "click",
        (e) => {
          if (Date.now() < suppressClickUntil) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        },
        true
      );
      return endHold;
    }

    bindLongPress2x(
      $("mainVideoStage"),
      () => $("mainVideo"),
      $("mainSpeedBadge"),
      ".vp-controls, .stein-overlay, .subtitle-popover, .stage-fs-btn, button, input, select, a"
    );
    const cancelStoryHold2x = bindLongPress2x(
      $("storyVideoWrap"),
      () => getStoryVideo(),
      $("storySpeedBadge"),
      ".phone-top-bar, .dy-bottom-bar, .dy-bottom-controls, .dy-action-rail, .story-settings-popover, button, input, select, a"
    );

    // Mobile-style interactive vertical drag/swipe on #storyStage (mouse drag + touch swipe)
    (() => {
      const stage = $("storyStage");
      const track = $("storySwipeTrack");
      if (!stage || !track) return;

      let activePid = null;
      let startX = 0;
      let startY = 0;
      let startTs = 0;
      let lastDy = 0;
      let isDragging = false;
      let dragFrame = null;
      let dragHeight = 0;
      let suppressNextClickUntil = 0;

      const shouldIgnoreTarget = (target) => {
        if (!target || !target.closest) return false;
        return Boolean(
          target.closest(
            ".phone-top-bar, .dy-bottom-bar, .dy-bottom-controls, .dy-action-rail, .dy-nav-float, .dy-bottom-info, .story-settings-popover, .story-music-popover, .dy-music-pill, .dy-comment-drawer, .phone-drawer-scrim, button, input, select, a"
          )
        );
      };

      stage.addEventListener("pointerdown", (e) => {
        if (storySwipeAnimating) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (shouldIgnoreTarget(e.target)) return;
        activePid = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        startTs = performance.now();
        lastDy = 0;
        isDragging = false;
        updateStoryNeighborPreviews();
      });

      window.addEventListener("pointermove", (e) => {
        if (activePid === null || e.pointerId !== activePid) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!isDragging) {
          if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
            isDragging = true;
            dragHeight = track.clientHeight || window.innerHeight;
            if (typeof cancelStoryHold2x === "function") cancelStoryHold2x();
            stage.classList.add("swiping");
            if (storyUpscaler) storyUpscaler.setSuspended(true);
            hideFallbackStoryCards();
            getStoryVideo();
            if (activeStoryVideo) activeStoryVideo.classList.remove("slot-animating");
          } else {
            return;
          }
        }
        e.preventDefault();
        // Apply rubber-band resistance at top/bottom bounds
        const atFirst = state.storyIndex <= 0 && dy > 0;
        const atLast = state.storyIndex >= state.storyList.length - 1 && dy < 0;
        const visualDy = (atFirst || atLast) ? dy * 0.28 : dy;
        lastDy = dy;
        storyDragOffsetY = visualDy;
        if (dragFrame === null) dragFrame = requestAnimationFrame(paintDrag);
      });

      // High polling rate mice can deliver multiple events per display frame.
      const paintDrag = () => {
        dragFrame = null;
        const stageH = dragHeight;
        const visualDy = storyDragOffsetY;
        if (activeStoryVideo) {
          activeStoryVideo.style.transform = `translate3d(0, ${visualDy}px, 0)`;
          const cover = $("storyFirstFrameCover");
          if (!cover.hidden) cover.style.transform = activeStoryVideo.style.transform;
        }
        // Only reveal the single neighbor matching current drag direction (hide opposite so 2 videos NEVER overlap)
        const nextItem = state.storyList[state.storyIndex + 1] || null;
        const prevItem = state.storyList[state.storyIndex - 1] || null;
        const nextCard = $("storyNextPreview");
        const prevCard = $("storyPrevPreview");

        if (visualDy < 0 && nextItem) {
          if (prevStoryVideo && prevStoryVideo !== activeStoryVideo) {
            prevStoryVideo.classList.remove("swipe-slot-active", "slot-animating");
            prevStoryVideo.style.transform = "translate3d(0, 0, 0)";
          }
          if (prevCard) prevCard.style.visibility = "hidden";
          if (isStandbyReadyFor(nextItem)) {
            if (nextCard) nextCard.style.visibility = "hidden";
            standbyStoryVideo.classList.remove("slot-animating");
            standbyStoryVideo.classList.add("swipe-slot-active");
            standbyStoryVideo.style.transform = `translate3d(0, ${stageH + visualDy}px, 0)`;
          } else if (nextCard) {
            if (standbyStoryVideo) standbyStoryVideo.classList.remove("swipe-slot-active");
            nextCard.classList.remove("slot-animating");
            nextCard.style.visibility = "visible";
            nextCard.style.transform = `translate3d(0, ${stageH + visualDy}px, 0)`;
          }
        } else if (visualDy > 0 && prevItem) {
          if (standbyStoryVideo && standbyStoryVideo !== activeStoryVideo) {
            standbyStoryVideo.classList.remove("swipe-slot-active", "slot-animating");
            standbyStoryVideo.style.transform = "translate3d(0, 0, 0)";
          }
          if (nextCard) nextCard.style.visibility = "hidden";
          if (isPrevReadyFor(prevItem)) {
            if (prevCard) prevCard.style.visibility = "hidden";
            prevStoryVideo.classList.remove("slot-animating");
            prevStoryVideo.classList.add("swipe-slot-active");
            prevStoryVideo.style.transform = `translate3d(0, ${-stageH + visualDy}px, 0)`;
          } else if (prevCard) {
            if (prevStoryVideo) prevStoryVideo.classList.remove("swipe-slot-active");
            prevCard.classList.remove("slot-animating");
            prevCard.style.visibility = "visible";
            prevCard.style.transform = `translate3d(0, ${-stageH + visualDy}px, 0)`;
          }
        } else {
          if (standbyStoryVideo && standbyStoryVideo !== activeStoryVideo) standbyStoryVideo.classList.remove("swipe-slot-active");
          if (prevStoryVideo && prevStoryVideo !== activeStoryVideo) prevStoryVideo.classList.remove("swipe-slot-active");
          if (nextCard) nextCard.style.visibility = "hidden";
          if (prevCard) prevCard.style.visibility = "hidden";
        }
      };

      const finishSwipe = (e) => {
        if (activePid === null || (e && e.pointerId !== activePid)) return;
        activePid = null;
        if (!isDragging) return;
        if (dragFrame !== null) {
          cancelAnimationFrame(dragFrame);
          paintDrag();
        }
        isDragging = false;
        stage.classList.remove("swiping");
        suppressNextClickUntil = Date.now() + 280;

        const dt = Math.max(1, performance.now() - startTs);
        const velocity = Math.abs(lastDy) / dt; // px/ms
        const trigger = Math.abs(lastDy) >= 95 || (Math.abs(lastDy) >= 36 && velocity >= 0.42);
        const delta = lastDy < 0 ? 1 : -1;
        const canGo =
          (delta > 0 && state.storyIndex < state.storyList.length - 1) ||
          (delta < 0 && state.storyIndex > 0);

        if (trigger && canGo) {
          stepStory(delta, true);
        } else {
          if (trigger && delta > 0 && state.storyIndex >= state.storyList.length - 1) {
            const lastAid = state.storyList[state.storyList.length - 1]?.aid || "0";
            loadStoryBatch(lastAid, false);
            toast("正在加载更多短视频...");
          } else if (trigger && delta < 0 && state.storyIndex <= 0) {
            toast("已经是第一条短视频了");
          }
          const stageH = track.clientHeight || window.innerHeight;
          storyDragOffsetY = 0;
          $("storyFirstFrameCover").style.transform = "";
          if (activeStoryVideo) {
            activeStoryVideo.classList.add("slot-animating");
            activeStoryVideo.style.transform = "translate3d(0, 0, 0)";
          }
          if (standbyStoryVideo?.classList.contains("swipe-slot-active")) {
            standbyStoryVideo.classList.add("slot-animating");
            standbyStoryVideo.style.transform = `translate3d(0, ${stageH}px, 0)`;
          }
          if (prevStoryVideo?.classList.contains("swipe-slot-active")) {
            prevStoryVideo.classList.add("slot-animating");
            prevStoryVideo.style.transform = `translate3d(0, ${-stageH}px, 0)`;
          }
          const nextCard = $("storyNextPreview");
          const prevCard = $("storyPrevPreview");
          if (nextCard && nextCard.style.visibility === "visible") {
            nextCard.classList.add("slot-animating");
            nextCard.style.transform = `translate3d(0, ${stageH}px, 0)`;
          }
          if (prevCard && prevCard.style.visibility === "visible") {
            prevCard.classList.add("slot-animating");
            prevCard.style.transform = `translate3d(0, ${-stageH}px, 0)`;
          }
          setTimeout(() => {
            resetIdleStorySlots();
            if (storyUpscaler) storyUpscaler.setSuspended(false);
          }, 290);
        }
      };

      window.addEventListener("pointerup", finishSwipe);
      window.addEventListener("pointercancel", finishSwipe);

      // Suppress click on story video wrap right after a vertical swipe
      const storyWrap = $("storyVideoWrap");
      if (storyWrap) {
        storyWrap.addEventListener(
          "click",
          (e) => {
            if (Date.now() < suppressNextClickUntil) {
              e.preventDefault();
              e.stopImmediatePropagation();
            }
          },
          true
        );
      }
    })();

    let clickTimer = null;
    $("storyVideoWrap")?.addEventListener("click", (e) => {
      if (e.target?.closest?.("button, input, select, a")) return;
      if (clickTimer) {
        clearTimeout(clickTimer);
        clickTimer = null;
        triggerStoryLike();
      } else {
        const seq = storyPlaySeq;
        clickTimer = setTimeout(() => {
          clickTimer = null;
          if (seq === storyPlaySeq && state.view === "story" && !storySwipeAnimating) $("storyPlayPauseBtn").click();
        }, 210);
      }
    });

    $("storyPlayPauseBtn").addEventListener("click", () => {
      if ($("storyRetryBtn").onclick) return $("storyRetryBtn").click();
      if (!state.storyList.length || storySwipeAnimating) return;
      const curV = getStoryVideo();
      if (curV.paused) {
        if (!curV.src && !dashPlayers.has(curV)) {
          refreshActiveStoryStream(curV.currentTime || 0);
        } else {
          curV.play().catch(() => refreshActiveStoryStream(curV.currentTime || 0));
        }
      } else {
        pauseStoryByUser(curV);
      }
    });

    $("storySeek").addEventListener("input", (e) => {
      const video = getStoryVideo();
      if (Number.isFinite(video.duration)) syncStoryProgress(e.currentTarget.valueAsNumber / 1000 * video.duration, video.duration);
    });
    $("storySeek").addEventListener("change", (e) => {
      const curV = getStoryVideo();
      if (!Number.isFinite(curV.duration) || !curV.duration || storySwipeAnimating) return;
      curV.currentTime = e.currentTarget.valueAsNumber / 1000 * curV.duration;
      syncStoryProgress(curV.currentTime, curV.duration);
    });
    $("storySeek").addEventListener("pointerup", e => e.currentTarget.blur());

    $("storyAutoNextBtn").textContent = state.storyAutoNext ? "连播: 开" : "连播: 关";
    $("storyAutoNextBtn").addEventListener("click", () => {
      state.storyAutoNext = !state.storyAutoNext;
      localStorage.setItem("bili_story_auto_next", state.storyAutoNext ? "1" : "0");
      getStoryVideo().loop = !state.storyAutoNext;
      $("storyAutoNextBtn").textContent = state.storyAutoNext ? "连播: 开" : "连播: 关";
      syncSettingsPageUI();
    });

    const syncAutoMusicBtn = () => {
      const btn = $("storyAutoMusicBtn");
      if (!btn) return;
      btn.textContent = state.storyAutoMusic ? "识曲: 开" : "识曲: 关";
      btn.classList.toggle("active-ctrl", state.storyAutoMusic);
    };
    syncAutoMusicBtn();
    $("storyAutoMusicBtn")?.addEventListener("click", () => {
      state.storyAutoMusic = !state.storyAutoMusic;
      localStorage.setItem("bili_story_auto_music", state.storyAutoMusic ? "1" : "0");
      syncAutoMusicBtn();
      toast(state.storyAutoMusic ? "已开启短视频自动识曲" : "已关闭短视频自动识曲");
      if (state.storyAutoMusic && state.view === "story") {
        const cur = state.storyList[state.storyIndex];
        if (cur) initStoryMusicForItem(cur, storyPreloadCache.get(cur.aid), storyPlaySeq);
      } else {
        cancelStoryMusicRecognition();
      }
    });

    const toggleStoryMusicPopover = (e) => {
      e?.stopPropagation();
      const pop = $("storyMusicPopover");
      if (!pop) return;
      const willOpen = pop.classList.contains("hidden");
      $("storySettingsPopover")?.classList.add("hidden");
      if (willOpen) {
        setStoryInfoOpen(false);
        populateStoryMusicPopover();
        pop.classList.remove("hidden");
      } else {
        pop.classList.add("hidden");
      }
    };
    $("storyMusicPill")?.addEventListener("click", toggleStoryMusicPopover);
    $("storyMusicDiscBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const pop = $("storyMusicPopover");
      if (!pop) return;
      // If no music has been recognized yet (and not already scanning), 1-click triggers live recognition at current timestamp!
      const isScanning = $("storyMusicPill")?.classList.contains("scanning");
      if (!state.storyMusicCurrent && !isScanning && pop.classList.contains("hidden")) {
        const cur = state.storyList[state.storyIndex];
        if (cur) {
          $("storySettingsPopover")?.classList.add("hidden");
          pop.classList.remove("hidden");
          const curV = getStoryVideo();
          const curSec = curV ? (curV.currentTime || 0) : 0;
          runStoryMusicRecognition(cur, storyPreloadCache.get(cur.aid), storyPlaySeq, true, curSec);
          return;
        }
      }
      toggleStoryMusicPopover(e);
    });
    $("closeStoryMusicPopBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      $("storyMusicPopover")?.classList.add("hidden");
    });
    $("storyMusicCopyBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const cur = state.storyMusicCurrent;
      if (!cur?.title) return;
      const txt = cur.artist ? `${cur.title} - ${cur.artist}` : cur.title;
      copyText(txt, `已复制：${txt}`);
    });
    $("storyMusicSearchBtn")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      const cur = state.storyMusicCurrent;
      if (!cur?.title) return;
      $("storyMusicPopover")?.classList.add("hidden");
      if (state.phoneMode) await exitPhoneStoryMode(true);
      const q = cur.artist ? `${cur.title} ${cur.artist}` : cur.title;
      executeSearch(q);
    });
    $("storyMusicMvBtn")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      const cur = state.storyMusicCurrent;
      if (!cur || (!cur.mv_bvid && !cur.mv_aid)) return;
      $("storyMusicPopover")?.classList.add("hidden");
      if (state.phoneMode) await exitPhoneStoryMode(true);
      openPlayer(cur.mv_aid || "", cur.mv_bvid || "", "", true);
    });
    $("storyMusicRetryBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const cur = state.storyList[state.storyIndex];
      if (!cur) return;
      const curV = getStoryVideo();
      const curSec = curV ? (curV.currentTime || 0) : 0;
      runStoryMusicRecognition(cur, storyPreloadCache.get(cur.aid), storyPlaySeq, true, curSec);
    });
    document.addEventListener("click", (e) => {
      const pop = $("storyMusicPopover");
      if (!pop || pop.classList.contains("hidden")) return;
      if (!e.target.closest("#storyMusicPopover") && !e.target.closest("#storyMusicPill") && !e.target.closest("#storyMusicDiscBtn")) {
        pop.classList.add("hidden");
      }
    });

    $("storySpeedBtn").addEventListener("click", () => {
      state.storySpeedIdx = (state.storySpeedIdx + 1) % state.storySpeeds.length;
      const spd = state.storySpeeds[state.storySpeedIdx];
      getStoryVideo().playbackRate = spd;
      $("storySpeedBtn").textContent = `${spd}x`;
    });

    $("storyMuteBtn").addEventListener("click", () => {
      state.storyMuted = !state.storyMuted;
      getStoryVideo().muted = state.storyMuted;
      $("storyMuteBtn").setAttribute("aria-pressed", String(state.storyMuted));
      $("storyMuteBtn").title = state.storyMuted ? "取消静音 (M)" : "静音 (M)";
    });

    $("storyPrevBtn").addEventListener("click", () => stepStory(-1));
    $("storyNextBtn").addEventListener("click", () => stepStory(1));

    $("storyStage").addEventListener(
      "wheel",
      (e) => {
        if (e.target.closest(".story-settings-popover, .story-music-popover, .dy-bottom-info.is-open, select")) return;
        const rail = e.target.closest(".dy-action-rail");
        if (rail && rail.scrollHeight > rail.clientHeight) return;
        e.preventDefault();
        const now = Date.now();
        if (now - state.storyWheelLock < 260) return;
        if (Math.abs(e.deltaY) < 18) return;
        state.storyWheelLock = now;
        stepStory(e.deltaY > 0 ? 1 : -1);
      },
      { passive: false }
    );

    const infoOpen = () => $("storyInfoPanel").classList.contains("is-open");
    $("storyInfoBtn").addEventListener("click", () => setStoryInfoOpen(!infoOpen()));
    $("storyInfoClose").addEventListener("click", () => {
      setStoryInfoOpen(false);
      $("storyInfoBtn").focus({ preventScroll: true });
    });
    document.addEventListener("pointerdown", (e) => {
      if (infoOpen() && !e.target.closest("#storyInfoBtn, #storyInfoPanel")) setStoryInfoOpen(false);
    }, true);
    $("storyUpAvatar").addEventListener("click", () => openUpSpace(state.storyUpMid));
    $("storyUpName").addEventListener("click", () => openUpSpace(state.storyUpMid));
    bindStoryReactions();

    // Douyin-PC collapsible comment drawer toggle (switches to mobile bottom sheet in phone mode)
    const toggleStoryDrawer = (force) => {
      const drawer = $("storyCommentDrawer");
      const shouldOpen = typeof force === "boolean" ? force : drawer.classList.contains("hidden");
      drawer.classList.toggle("hidden", !shouldOpen);
      $("storyCommentToggleBtn").classList.toggle("active-drawer", shouldOpen);
      $("storyCommentToggleBtn").setAttribute("aria-expanded", String(shouldOpen));
      $("phoneDrawerScrim")?.classList.toggle("hidden", !shouldOpen);
      if (shouldOpen) {
        const curItem = state.storyList[state.storyIndex];
        if (curItem && storyPendingCommentAid === curItem.aid) {
          storyPendingCommentAid = "";
          loadStoryComments(curItem.aid);
        }
      }
      const resizeAfterDrawer = () => {
        if (storyDanmaku) storyDanmaku.resize();
        if (storyUpscaler) storyUpscaler.resize(true);
      };
      setTimeout(resizeAfterDrawer, 60);
      setTimeout(resizeAfterDrawer, 260);
    };
    $("storyCleanBtn").addEventListener("click", () => {
      const clean = !$("storyStage").classList.contains("clean-stage");
      if (clean && !$("storyCommentDrawer").classList.contains("hidden")) toggleStoryDrawer(false);
      setStoryClean(clean);
    });
    $("storyCommentToggleBtn").addEventListener("click", () => toggleStoryDrawer());
    $("closeStoryDrawerBtn").addEventListener("click", () => toggleStoryDrawer(false));
    $("phoneDrawerScrim")?.addEventListener("click", () => toggleStoryDrawer(false));

    // Phone Mini Short-Video Mode buttons
    $("storyPhoneModeBtn")?.addEventListener("click", () => togglePhoneStoryMode());
    $("sidebarPhoneStoryBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      enterPhoneStoryMode();
    });
    $("phoneExitBtn")?.addEventListener("click", () => exitPhoneStoryMode());
    $("phoneTopmostBtn")?.addEventListener("click", () => togglePhoneTopmost());
    $("phoneDanmakuBtn")?.addEventListener("click", () => {
      state.dm.enabled = !state.dm.enabled;
      syncDanmakuUI();
      toast(state.dm.enabled ? "弹幕已开启" : "弹幕已关闭");
    });
    $("phoneSubtitleBtn")?.addEventListener("click", () => toggleSubtitleQuick("story"));
    $("phoneSettingsBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      $("storySettingsPopover")?.classList.toggle("hidden");
    });

    // Multilingual Subtitle controls (Widescreen + Story)
    applySubtitleStylePrefs();
    $("mainSubtitleBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      $("mainSubtitlePopover")?.classList.toggle("hidden");
    });
    $("closeMainSubtitleBtn")?.addEventListener("click", () => {
      $("mainSubtitlePopover")?.classList.add("hidden");
    });
    $("mainSubSecondSelect")?.addEventListener("change", (e) => {
      selectSecondarySubtitleTrack("main", e.target.value || "");
    });
    $("mainSubSizeGroup")?.querySelectorAll(".sub-size-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sub.size = btn.dataset.size || "md";
        saveSubPrefs();
        applySubtitleStylePrefs();
      });
    });
    $("mainSubBgToggle")?.addEventListener("click", () => {
      state.sub.bg = !state.sub.bg;
      saveSubPrefs();
      applySubtitleStylePrefs();
    });
    $("storySubtitleSelect")?.addEventListener("change", (e) => {
      selectSubtitleTrack("story", e.target.value || "", true);
    });
    $("storySubtitleSubSelect")?.addEventListener("change", (e) => {
      selectSecondarySubtitleTrack("story", e.target.value || "");
    });

    $("storyOpenFullBtn").addEventListener("click", () => {
      const item = state.storyList[state.storyIndex];
      if (!item) return;
      openPlayer(item.aid, "", item.cid, true);
    });

    $("storyDislikeBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const item = state.storyList[state.storyIndex];
      if (!item) return;
      showBlockActionPopover(e.currentTarget, {
        aid: item.aid,
        title: item.title || "",
        upMid: item.owner?.mid || 0,
        upName: item.owner?.name || "",
        goto: item.goto || "vertical_av",
        tags: state.storyTags || [],
        onBlockedVideo: () => stepStory(1),
        onBlockedUp: (blockedMid) => {
          // Strip remaining queued stories from the blocked UP immediately
          state.storyList = state.storyList.filter((it, idx) => idx <= state.storyIndex || String(it.owner?.mid || "") !== String(blockedMid));
          stepStory(1);
        },
        onBlockedTag: () => stepStory(1),
      });
    });

    $("playerDislikeBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!state.playerAid) return;
      showBlockActionPopover(e.currentTarget, {
        aid: state.playerAid,
        title: state.playerTitle || "",
        upMid: state.playerUpMid || "",
        upName: state.playerUpName || "",
        goto: "av",
        tags: state.playerTags || [],
      });
    });

    $("mainTranslateAllBtn")?.addEventListener("click", () => {
      translateAllForeignIn($("playerCommentsPanel"), $("mainTranslateAllBtn"));
    });
    $("storyTranslateAllBtn")?.addEventListener("click", () => {
      translateAllForeignIn($("storyCommentList"), $("storyTranslateAllBtn"));
    });

    $("storyCommentForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const item = state.storyList[state.storyIndex];
      const msg = $("storyCommentInput").value.trim();
      const pics = getReadyCommentDraftImages("story");
      if (hasUploadingCommentImages("story")) {
        toast("图片正在上传中，请稍候...");
        return;
      }
      if (!item || (!msg && !pics.length)) return;
      const target = replyTargets.story;
      const payload = { aid: item.aid, message: msg };
      if (pics.length) payload.pictures = pics;
      if (target) {
        payload.root = target.root;
        payload.parent = target.parent;
      }
      const btn = $("storyCommentSendBtn");
      if (btn) btn.disabled = true;
      const res = await apiPost("/api/comment/add", payload);
      if (btn) btn.disabled = false;
      if (res.code === 0) {
        $("storyCommentInput").value = "";
        clearCommentDraftImages("story");
        closeEmotePicker();
        setReplyTarget("story", null);
        toast(target ? "回复发布成功" : "评论发布成功");
        loadStoryComments(item.aid);
      } else {
        toast(res.message || "评论失败");
      }
    });
    $("storyCommentInput").addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeEmotePicker();
        setReplyTarget("story", null);
      }
    });
    bindCommentComposerTools("story");

    // Image Lightbox viewer controls (delegated click for comment & dynamic images)
    $("closeImageViewerBtn").addEventListener("click", closeImageViewer);
    $("copyViewerImgBtn").addEventListener("click", copyViewerImageToClipboard);
    $("saveViewerImgBtn")?.addEventListener("click", saveViewerImageLocally);
    $("imageViewerModal").addEventListener("click", (e) => {
      if (e.target === $("imageViewerModal")) closeImageViewer();
    });

    document.addEventListener("click", (e) => {
      const picImg = e.target.closest(".comment-pics img, .dyn-imgs img, .comment-emote.large");
      if (picImg) {
        e.stopPropagation();
        openImageViewer(picImg.dataset.full || picImg.src);
        return;
      }
      if (!e.target.closest("#dislikePopover") && !e.target.closest(".more-btn") && !e.target.closest("#playerDislikeBtn") && !e.target.closest("#storyDislikeBtn")) {
        hidePopover();
      }
      if (
        !e.target.closest("#dmSettingsPanel") &&
        !e.target.closest("#mainDmSettingsBtn") &&
        !e.target.closest("#storyDmSettingsBtn")
      ) {
        $("dmSettingsPanel").classList.add("hidden");
      }
      if (
        !e.target.closest("#storySettingsPopover") &&
        !e.target.closest("#storyMoreSettingsBtn") &&
        !e.target.closest("#phoneSettingsBtn") &&
        !e.target.closest("#dmSettingsPanel") &&
        !e.target.closest(".glass-select-menu")
      ) {
        $("storySettingsPopover").classList.add("hidden");
      }
      if (
        !e.target.closest("#mainSubtitlePopover") &&
        !e.target.closest("#mainSubtitleBtn") &&
        !e.target.closest(".glass-select-menu")
      ) {
        $("mainSubtitlePopover")?.classList.add("hidden");
      }
      if (!e.target.closest(".glass-select") && !e.target.closest(".glass-select-menu")) {
        closeGlassSelectMenu();
      }
      if (
        !e.target.closest("#emotePickerPopover") &&
        !e.target.closest("#mainEmoteBtn") &&
        !e.target.closest("#storyEmoteBtn")
      ) {
        closeEmotePicker();
      }
    });

    // Disable browser default right-click menu (keep inside text inputs)
    document.addEventListener("contextmenu", (e) => {
      if (!e.target.closest("input, textarea")) {
        e.preventDefault();
      }
    });

    const onStageDblClick = (stageEl) => (e) => {
      // Ignore double-clicks on bottom control bar, interactive overlay, subtitle popover, or buttons
      if (e.target && e.target.closest && e.target.closest("button, select, input, .vp-controls, .stein-overlay, .subtitle-popover")) return;
      const rect = stageEl.getBoundingClientRect();
      if (stageEl.id === "liveVideoStage" && rect.height > 120 && e.clientY > rect.bottom - 52) return;
      e.preventDefault();
      e.stopPropagation();
      toggleStageFullscreen(stageEl);
    };

    $("playerFullscreenBtn").addEventListener("click", () => toggleStageFullscreen($("mainVideoStage")));
    $("mainVideoStage").addEventListener("dblclick", onStageDblClick($("mainVideoStage")), true);
    $("liveFullscreenBtn").addEventListener("click", () => toggleStageFullscreen($("liveVideoStage")));
    $("liveStageFsBtn").addEventListener("click", () => toggleStageFullscreen($("liveVideoStage")));
    $("liveVideoStage").addEventListener("dblclick", onStageDblClick($("liveVideoStage")), true);

    // Custom Bilibili-style bottom control bar for #mainVideo
    (() => {
      const mv = $("mainVideo");
      const stage = $("mainVideoStage");
      const controls = $("mainCustomControls");
      const playBtn = $("mainPlayPauseBtn");
      const playIco = $("mainPlayPauseIco");
      const timeText = $("mainTimeText");
      const progWrap = $("mainProgressWrap");
      const progFill = $("mainProgressFill");
      const progBuf = $("mainProgressBuf");
      const muteBtn = $("mainMuteBtn");
      const volIco = $("mainVolIco");
      const volRange = $("mainVolRange");
      const fsIco = $("mainFsIco");
      if (!mv || !stage || !controls) return;

      let hideTimer = null;
      let isSeeking = false;

      const showControls = (autoHide = true) => {
        stage.classList.remove("controls-hidden");
        if (hideTimer) clearTimeout(hideTimer);
        if (autoHide && !mv.paused && !controls.matches(":hover") && !isSeeking) {
          hideTimer = setTimeout(() => {
            if (!mv.paused && !controls.matches(":hover") && !isSeeking) {
              stage.classList.add("controls-hidden");
            }
          }, 2600);
        }
      };

      const syncPlayIcon = () => {
        if (!playIco) return;
        playIco.innerHTML = mv.paused
          ? `<polygon points="6 4 20 12 6 20 6 4"/>`
          : `<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>`;
        if (mv.paused) showControls(false);
        else showControls(true);
      };

      const syncVolIcon = () => {
        if (volRange) volRange.value = mv.muted ? "0" : String(mv.volume);
        if (!volIco) return;
        if (mv.muted || mv.volume === 0) {
          volIco.innerHTML = `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>`;
        } else {
          volIco.innerHTML = `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>`;
        }
      };

      const syncProgress = () => {
        const dur = Number.isFinite(mv.duration) && mv.duration > 0 ? mv.duration : 0;
        const cur = mv.currentTime || 0;
        if (timeText) timeText.textContent = `${fmtTime(cur)} / ${fmtTime(dur)}`;
        if (progFill && !isSeeking) {
          progFill.style.width = dur > 0 ? `${Math.min(100, (cur / dur) * 100)}%` : "0%";
        }
        if (progBuf && dur > 0 && mv.buffered && mv.buffered.length > 0) {
          const end = mv.buffered.end(mv.buffered.length - 1);
          progBuf.style.width = `${Math.min(100, (end / dur) * 100)}%`;
        }
      };

      const seekFromEvent = (e) => {
        const dur = Number.isFinite(mv.duration) && mv.duration > 0 ? mv.duration : 0;
        if (!dur) return;
        const rect = progWrap.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        if (progFill) progFill.style.width = `${ratio * 100}%`;
        mv.currentTime = ratio * dur;
      };

      progWrap.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        isSeeking = true;
        progWrap.setPointerCapture?.(e.pointerId);
        seekFromEvent(e);
      });
      progWrap.addEventListener("pointermove", (e) => {
        if (!isSeeking) return;
        seekFromEvent(e);
      });
      const endSeek = () => {
        if (!isSeeking) return;
        isSeeking = false;
        showControls(true);
      };
      progWrap.addEventListener("pointerup", endSeek);
      progWrap.addEventListener("pointercancel", endSeek);

      playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (mv.paused) mv.play().catch(() => {});
        else mv.pause();
      });

      muteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        mv.muted = !mv.muted;
        if (!mv.muted && mv.volume === 0) mv.volume = 0.6;
        syncVolIcon();
      });
      volRange.addEventListener("input", (e) => {
        e.stopPropagation();
        const v = Number(e.target.value);
        mv.volume = v;
        mv.muted = v === 0;
        syncVolIcon();
      });

      // Single-click video surface toggles play/pause (220ms delay so double-click fullscreen doesn't pause)
      let mainClickTimer = null;
      stage.addEventListener("click", (e) => {
        if (e.target?.closest?.(".vp-controls, .player-error, .stein-overlay, .subtitle-popover, .stage-fs-btn, button, input, select, a")) return;
        showControls(true);
        if (mainClickTimer) {
          clearTimeout(mainClickTimer);
          mainClickTimer = null;
          return;
        }
        mainClickTimer = setTimeout(() => {
          mainClickTimer = null;
          if (mv.paused) mv.play().catch(() => {});
          else mv.pause();
        }, 220);
      });
      stage.addEventListener("dblclick", () => {
        if (mainClickTimer) {
          clearTimeout(mainClickTimer);
          mainClickTimer = null;
        }
      }, true);

      stage.addEventListener("mousemove", () => showControls(true));
      stage.addEventListener("mouseleave", () => {
        if (!mv.paused && !isSeeking) stage.classList.add("controls-hidden");
      });
      controls.addEventListener("mouseenter", () => showControls(false));
      controls.addEventListener("mouseleave", () => showControls(true));

      mv.addEventListener("play", syncPlayIcon);
      mv.addEventListener("pause", syncPlayIcon);
      mv.addEventListener("timeupdate", () => {
        syncProgress();
        renderSubtitleAt("main", mv.currentTime || 0);
      });
      mv.addEventListener("seeked", () => renderSubtitleAt("main", mv.currentTime || 0));
      mv.addEventListener("progress", syncProgress);
      mv.addEventListener("loadedmetadata", syncProgress);
      mv.addEventListener("volumechange", syncVolIcon);

      const syncFsIco = () => {
        if (!fsIco) return;
        const isFs = appFullscreenEl === stage || document.fullscreenElement === stage;
        fsIco.innerHTML = isFs
          ? `<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/>`
          : `<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>`;
      };
      document.addEventListener("fullscreenchange", syncFsIco);
      document.addEventListener("appfullscreenchange", syncFsIco);

      syncPlayIcon();
      syncVolIcon();
    })();
    $("schedulePrevBtn")?.addEventListener("click", () => {
      $("liveScheduleTrack")?.scrollBy({ left: -520, behavior: "smooth" });
    });
    $("scheduleNextBtn")?.addEventListener("click", () => {
      $("liveScheduleTrack")?.scrollBy({ left: 520, behavior: "smooth" });
    });
    $("liveScheduleToggleBtn")?.addEventListener("click", () => {
      const sec = $("liveScheduleSection");
      const btn = $("liveScheduleToggleBtn");
      if (!sec) return;
      if (sec.classList.contains("hidden")) {
        if ($("liveScheduleTrack")?.children.length > 0) {
          sec.classList.remove("hidden");
          btn?.classList.add("active");
        } else if (state.liveSeasons?.length) {
          loadLiveSchedule(state.liveRoomId, state.liveSeasons[0].id);
        }
      } else {
        sec.classList.add("hidden");
        btn?.classList.remove("active");
      }
    });
    $("liveScheduleSeasonSelect")?.addEventListener("change", (e) => {
      const sid = Number(e.target.value || 0);
      if (sid && state.liveRoomId) {
        loadLiveSchedule(state.liveRoomId, sid);
      }
    });
    $("liveScheduleTrack")?.addEventListener(
      "wheel",
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          $("liveScheduleTrack").scrollLeft += e.deltaY;
        }
      },
      { passive: false }
    );
    $("storyFullscreenBtn").addEventListener("click", () => toggleStageFullscreen($("storyView")));

    // Resize Danmaku & AI Super-Resolution canvases cleanly on fullscreen enter/exit
    document.addEventListener("fullscreenchange", notifyAppFullscreenChange);

    // Keyboard shortcuts (suppress browser-chrome shortcuts like F11 / Ctrl+P / Ctrl+S / Ctrl+U / Ctrl+J)
    document.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "F11") {
        e.preventDefault();
        if (state.playerOpen) toggleStageFullscreen($("mainVideoStage"));
        else if (state.liveOpen) toggleStageFullscreen($("liveVideoStage"));
        else if (state.view === "story") toggleStageFullscreen($("storyView"));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && ["p", "s", "u", "j"].includes(e.key.toLowerCase())) {
        e.preventDefault();
        return;
      }
      const editing = e.target.matches?.("input,textarea,select") || e.target.isContentEditable;
      if (editing && e.key !== "Escape") return;

      if (e.key === "Escape") {
        if (activeGlassSelectMenu) {
          closeGlassSelectMenu();
          return;
        }
        if (!$("emotePickerPopover")?.classList.contains("hidden")) {
          closeEmotePicker();
          return;
        }
        if (!$("imageViewerModal").classList.contains("hidden")) closeImageViewer();
        else if (!$("updateModal").classList.contains("hidden")) closeUpdateModal();
        else if (!$("loginModal").classList.contains("hidden")) closeLoginModal();
        else if (!$("downloadModal").classList.contains("hidden")) closeDownloadModal();
        else if (!$("shareModal").classList.contains("hidden")) closeShareModal();
        else if (!$("bgSettingsModal").classList.contains("hidden")) $("bgSettingsModal").classList.add("hidden");
        else if (!$("favModal").classList.contains("hidden")) closeFavModal();
        else if (!$("dislikePopover").classList.contains("hidden")) hidePopover();
        else if (!$("dmSettingsPanel").classList.contains("hidden")) $("dmSettingsPanel").classList.add("hidden");
        else if (!$("mainSubtitlePopover").classList.contains("hidden")) $("mainSubtitlePopover").classList.add("hidden");
        else if (!$("storySettingsPopover").classList.contains("hidden")) $("storySettingsPopover").classList.add("hidden");
        else if (!$("storyMusicPopover").classList.contains("hidden")) $("storyMusicPopover").classList.add("hidden");
        else if (infoOpen()) {
          setStoryInfoOpen(false);
          $("storyInfoBtn").focus({ preventScroll: true });
        }
        else if (editing) e.target.blur();
        else if (!state.playerOpen && !state.liveOpen && state.view === "story" && $("storyStage").classList.contains("clean-stage")) setStoryClean(false);
        else if (appFullscreenEl || document.fullscreenElement) exitAppFullscreen();
        else if (state.playerOpen && !$("playerPanelShade").classList.contains("hidden")) setPlayerPanel(false);
        else if (!state.playerOpen && !state.liveOpen && state.view === "story" && !$("storyCommentDrawer").classList.contains("hidden")) toggleStoryDrawer(false);
        else if (state.phoneMode) exitPhoneStoryMode();
        else if (state.liveOpen) closeLivePlayer();
        else if (state.playerOpen) handlePlayerBack();
        else if (smallWindow.matches && !sidebar.classList.contains("compact")) setCompactNav(true);
        return;
      }

      if (e.ctrlKey || e.altKey || e.metaKey || document.querySelector(".modal-backdrop:not(.hidden)")) return;
      if (e.key === "/" && !state.playerOpen && !state.liveOpen && state.view !== "story") {
        e.preventDefault();
        searchInputEl.focus();
        searchInputEl.select();
        return;
      }

      if (e.key.toLowerCase() === "c" && (state.playerOpen || state.view === "story")) {
        toggleSubtitleQuick(state.playerOpen ? "main" : "story");
        return;
      }

      if (e.key.toLowerCase() === "p" && !state.playerOpen && !state.liveOpen && state.view === "story") {
        togglePhoneStoryMode();
        return;
      }

      if (e.key.toLowerCase() === "d" && (state.playerOpen || state.liveOpen || state.view === "story")) {
        state.dm.enabled = !state.dm.enabled;
        syncDanmakuUI();
        toast(state.dm.enabled ? "弹幕已开启" : "弹幕已关闭");
        return;
      }

      if (e.key.toLowerCase() === "u" && (state.playerOpen || state.liveOpen || state.view === "story")) {
        const order = ["rtx_vsr", "off", "cas_std", "cas_high", "anime"];
        const nextIdx = (order.indexOf(state.upscaleMode) + 1) % order.length;
        state.upscaleMode = order[nextIdx];
        if (state.upscaleMode === "off" || state.upscaleMode === "rtx_vsr") state.upscaleSplit = false;
        syncUpscalerUI();
        const names = { rtx_vsr: "RTX 硬件 AI 超分", off: "已关闭", cas_std: "WebGL 标准", cas_high: "WebGL 强力", anime: "WebGL 动漫" };
        toast(`AI 超分: ${names[state.upscaleMode]}`);
        return;
      }

      if (state.playerOpen) {
        const v = $("mainVideo");
        if (stein.active && stein.overlayShown && stein.activeChoices.length && /^[1-9]$/.test(e.key)) {
          const idx = Number(e.key) - 1;
          if (stein.activeChoices[idx]) {
            e.preventDefault();
            selectSteinChoice(stein.activeChoices[idx]);
            return;
          }
        }
        if (e.code === "Space") {
          e.preventDefault();
          if (v.paused) v.play().catch(() => {});
          else v.pause();
        } else if (e.key === "ArrowRight") {
          v.currentTime = Math.min(v.duration || 0, v.currentTime + 5);
        } else if (e.key === "ArrowLeft") {
          v.currentTime = Math.max(0, v.currentTime - 5);
        } else if (e.key.toLowerCase() === "m") {
          v.muted = !v.muted;
        } else if (e.key.toLowerCase() === "f") {
          toggleStageFullscreen($("mainVideoStage"));
        }
        return;
      }

      if (state.liveOpen && e.key.toLowerCase() === "f") {
        toggleStageFullscreen($("liveVideoStage"));
        return;
      }

      if (state.view === "story") {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          stepStory(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          stepStory(-1);
        } else if (e.code === "Space") {
          e.preventDefault();
          if (!e.repeat) $("storyPlayPauseBtn").click();
        } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          const video = getStoryVideo();
          if (!storySwipeAnimating && Number.isFinite(video.duration)) {
            video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + (e.key === "ArrowRight" ? 5 : -5)));
          }
        } else if (e.key.toLowerCase() === "h" && !state.phoneMode && !e.repeat) {
          $("storyCleanBtn").click();
        } else if (e.key.toLowerCase() === "m") {
          $("storyMuteBtn").click();
        } else if (e.key.toLowerCase() === "f") {
          toggleStageFullscreen($("storyView"));
        }
        return;
      }

      if (e.key.toLowerCase() === "r" && state.view === "feed" && !e.repeat && !activeGridRequest) {
        $("refreshBtn").click();
      }
    });
  }

  async function postStoryReaction(path, body, changes, success, failure) {
    const item = state.storyList[state.storyIndex];
    if (!item || storySwipeAnimating) return;
    const reactions = storyReactions;
    const res = await apiPost(path, body);
    if (!currentStoryReaction(item, reactions)) return;
    if (res.code !== 0) return toast(res.message || failure);
    if (changes) renderStoryReactions(Object.assign(reactions, changes));
    toast(success);
  }

  function bindStoryReactions() {
    $("storyFollowBtn").addEventListener("click", () => {
      if (!state.storyUpMid) return;
      const following = !state.storyFollowing;
      return postStoryReaction("/api/relation/modify", { fid: state.storyUpMid, act: following ? 1 : 2 },
        { following }, following ? "关注成功" : "已取消关注", "请先扫码登录");
    });
    $("storyLikeBtn").addEventListener("click", triggerStoryLike);
    $("storyCoinBtn").addEventListener("click", () =>
      postStoryReaction("/api/coin", { aid: state.storyList[state.storyIndex]?.aid, multiply: 1 },
        { coins: 1 }, "投币成功 +1", "投币失败"));
    $("storyTripleBtn").addEventListener("click", () =>
      postStoryReaction("/api/triple", { aid: state.storyList[state.storyIndex]?.aid },
        { liked: true, coins: 1, favoured: true }, "🔥 一键三连成功！", "三连失败，请先扫码登录"));
    $("storyWatchLaterBtn").addEventListener("click", () =>
      postStoryReaction("/api/watch_later/add", { aid: state.storyList[state.storyIndex]?.aid },
        null, "已添加到稍后再看", "操作失败"));
    $("storyFavBtn").addEventListener("click", () => {
      const item = state.storyList[state.storyIndex];
      if (!item || storySwipeAnimating) return;
      const reactions = storyReactions;
      return openFavModal(item.aid, (isFav) => {
        if (!currentStoryReaction(item, reactions)) return;
        reactions.favoured = isFav;
        renderStoryReactions(reactions);
      });
    });
  }

  async function triggerStoryLike() {
    const item = state.storyList[state.storyIndex];
    if (!item || storySwipeAnimating) return;
    const heart = $("storyHeartBurst");
    heart.classList.remove("hidden");
    heart.style.animation = "none";
    void heart.offsetWidth;
    heart.style.animation = "";
    setTimeout(() => heart.classList.add("hidden"), 660);

    return postStoryReaction("/api/like", { aid: item.aid, like: 1 },
      { liked: true }, "点赞成功", "请先扫码登录点赞");
  }

  // ------------------------------------------------------------------
  // GitHub Auto-Update (Auto check on startup + One-click download & restart)
  // ------------------------------------------------------------------
  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "";
    const mb = bytes / (1024 * 1024);
    return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
  }

  function openUpdateModal(info) {
    if (!info) return;
    $("updCurrentVer").textContent = `v${info.current_version || state.appVersion}`;
    $("updLatestVer").textContent = `v${info.latest_version || ""}`;
    $("updSizeTag").textContent = info.asset_size ? formatBytes(info.asset_size) : "";
    $("updNotes").textContent = info.notes || `BiliPC v${info.latest_version} 已发布，点击下方按钮即可自动更新。`;
    $("updGithubLink").href = info.html_url || "https://github.com/shennaiqile-stack/BiliPC/releases";

    const installBtn = $("updInstallBtn");
    if (info.can_auto_install) {
      installBtn.textContent = "立即更新并重启";
      installBtn.disabled = false;
      installBtn.style.display = "";
    } else {
      installBtn.style.display = "none";
    }
    $("updProgressWrap").classList.add("hidden");
    $("updProgressBar").style.width = "0%";
    $("updProgressPct").textContent = "0%";
    $("updateModal").classList.remove("hidden");
  }

  function closeUpdateModal() {
    if (state.updateBusy) return;
    $("updateModal").classList.add("hidden");
  }

  async function checkForUpdates(manual = false) {
    const btn = $("checkUpdateBtn");
    const statusText = $("updateStatusText");
    if (manual && statusText) statusText.textContent = "检测中...";

    try {
      const res = await apiGet("/api/update/check");
      if (res.code !== 0 || !res.data) {
        if (manual) {
          toast(res.message || "检查更新失败，请检查网络连接");
          if (statusText) statusText.textContent = "检查更新";
        }
        return;
      }

      const info = res.data;
      state.updateInfo = info;
      if (info.current_version) {
        state.appVersion = info.current_version;
        $("appVersionLabel").textContent = `v${info.current_version}`;
      }

      if (info.has_update) {
        if (btn) btn.classList.add("has-update");
        $("updateBadgeDot").classList.remove("hidden");
        if (statusText) statusText.textContent = `发现 v${info.latest_version}`;
        const ignored = localStorage.getItem("bili_ignored_ver") || "";
        if (manual || ignored !== info.latest_version) {
          openUpdateModal(info);
        }
      } else {
        if (btn) btn.classList.remove("has-update");
        $("updateBadgeDot").classList.add("hidden");
        if (statusText) statusText.textContent = "已是最新";
        if (manual) {
          toast(`当前已是最新版本 v${state.appVersion}`);
        }
      }
    } catch {
      if (manual) {
        toast("检查更新失败，请稍后重试");
        if (statusText) statusText.textContent = "检查更新";
      }
    }
  }

  async function startAutoUpdate() {
    const info = state.updateInfo;
    if (!info || !info.download_url || state.updateBusy) return;
    state.updateBusy = true;
    const installBtn = $("updInstallBtn");
    installBtn.disabled = true;
    installBtn.textContent = "下载中...";
    $("updSkipBtn").disabled = true;
    $("updProgressWrap").classList.remove("hidden");
    $("updProgressText").textContent = "正在连接 GitHub 下载更新包...";
    $("updProgressPct").textContent = "0%";
    $("updProgressBar").style.width = "0%";

    const startRes = await apiPost("/api/update/start", {
      download_url: info.download_url,
      latest_version: info.latest_version,
    });
    if (startRes.code !== 0) {
      state.updateBusy = false;
      installBtn.disabled = false;
      installBtn.textContent = "重试更新";
      $("updSkipBtn").disabled = false;
      toast(startRes.message || "启动下载失败");
      return;
    }

    if (state.updatePollTimer) clearInterval(state.updatePollTimer);
    state.updatePollTimer = setInterval(async () => {
      try {
        const pRes = await apiGet("/api/update/progress");
        if (pRes.code !== 0 || !pRes.data) return;
        const st = pRes.data;
        const pct = Math.max(0, Math.min(100, Number(st.percent || 0)));
        $("updProgressBar").style.width = `${pct}%`;
        $("updProgressPct").textContent = `${pct}%`;

        if (st.status === "downloading") {
          const dl = formatBytes(st.downloaded);
          const tot = formatBytes(st.total);
          $("updProgressText").textContent = tot ? `正在下载更新 (${dl} / ${tot})` : `正在下载更新 (${dl || "..."})`;
        } else if (st.status === "ready") {
          clearInterval(state.updatePollTimer);
          state.updatePollTimer = null;
          $("updProgressBar").style.width = "100%";
          $("updProgressPct").textContent = "100%";
          $("updProgressText").textContent = "下载完成，正在替换并重启应用...";
          installBtn.textContent = "正在重启...";
          const applyRes = await apiPost("/api/update/apply", {});
          if (applyRes.code === 0) {
            toast("更新包已就绪，正在自动重启 BiliPC...");
            setTimeout(() => {
              try {
                window.close();
              } catch {}
            }, 900);
          } else {
            state.updateBusy = false;
            installBtn.disabled = false;
            installBtn.textContent = "立即更新并重启";
            $("updSkipBtn").disabled = false;
            toast(applyRes.message || "安装更新失败");
          }
        } else if (st.status === "error") {
          clearInterval(state.updatePollTimer);
          state.updatePollTimer = null;
          state.updateBusy = false;
          installBtn.disabled = false;
          installBtn.textContent = "重试更新";
          $("updSkipBtn").disabled = false;
          $("updProgressText").textContent = st.error || "下载失败";
          toast(`更新下载失败：${st.error || "网络异常"}`);
        }
      } catch {}
    }, 300);
  }

  function bindUpdateEvents() {
    $("checkUpdateBtn")?.addEventListener("click", () => {
      if (state.updateInfo && state.updateInfo.has_update) {
        openUpdateModal(state.updateInfo);
      } else {
        checkForUpdates(true);
      }
    });
    $("closeUpdateModal")?.addEventListener("click", closeUpdateModal);
    $("updateModal")?.addEventListener("click", (e) => {
      if (e.target === $("updateModal")) closeUpdateModal();
    });
    $("updSkipBtn")?.addEventListener("click", () => {
      if (state.updateInfo?.latest_version) {
        localStorage.setItem("bili_ignored_ver", state.updateInfo.latest_version);
      }
      closeUpdateModal();
      toast("已忽略此版本，随时可在左下角手动检查更新");
    });
    $("updInstallBtn")?.addEventListener("click", startAutoUpdate);
  }

  // ------------------------------------------------------------------
  // Message Center (Unread Badge, DM Chat, Reply / @ / Like / Sys)
  // ------------------------------------------------------------------
  let msgAccount = null;
  let msgUnreadRequest = 0, msgListRequest = 0, dmChatRequest = 0;
  const dmDrafts = new Map();

  function setMessageAccount(mid) {
    if (mid === msgAccount) return;
    msgAccount = mid;
    ++msgUnreadRequest;
    ++msgListRequest;
    ++dmChatRequest;
    dmDrafts.clear();
    state.msgActivePeer = null;
    $("msgSessionList").innerHTML = "";
    $("msgFeedList").innerHTML = "";
    $("msgChatPeerName").textContent = "选择一个联系人开始聊天";
    $("msgChatPeerSign").textContent = "";
    $("msgPeerSpaceBtn").classList.add("hidden");
    $("msgChatBody").innerHTML = `<div class="empty-tip">点击左侧会话查看私信记录</div>`;
    $("msgDmInput").value = "";
    $("msgDmInput").disabled = $("msgDmSendBtn").disabled = true;
    updateMsgBadges({});
    if (state.view === "messages") loadMessagesView();
  }

  function updateMsgBadges(d) {
    if (!d) return;
    const setBadge = (id, n) => {
      const el = $(id);
      if (!el) return;
      const num = Number(n || 0);
      el.classList.toggle("hidden", num <= 0);
      el.textContent = num > 99 ? "99+" : String(num);
    };
    setBadge("msgNavBadge", d.total);
    setBadge("msgTabNumDm", d.dm);
    setBadge("msgTabNumReply", d.reply);
    setBadge("msgTabNumAt", d.at);
    setBadge("msgTabNumLike", d.like);
    setBadge("msgTabNumSys", d.sys_msg);
  }

  async function refreshMsgUnread() {
    const request = ++msgUnreadRequest;
    if (!state.loggedIn) {
      updateMsgBadges({ total: 0, dm: 0, reply: 0, at: 0, like: 0, sys_msg: 0 });
      return;
    }
    try {
      const res = await apiGet("/api/msg/unread");
      if (request === msgUnreadRequest && res.code === 0 && res.data) updateMsgBadges(res.data);
    } catch {}
  }

  function loadMessagesView() {
    refreshMsgUnread();
    document.querySelectorAll("#msgTabs .sub-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.mtab === state.msgTab);
    });
    const isDm = state.msgTab === "dm";
    $("msgDmLayout").classList.toggle("hidden", !isDm);
    $("msgFeedList").classList.toggle("hidden", isDm);
    if (isDm) loadDmSessions();
    else loadMsgFeed(state.msgTab);
  }

  async function loadDmSessions() {
    const request = ++msgListRequest;
    const listEl = $("msgSessionList");
    if (!state.loggedIn) {
      listEl.innerHTML = `<div class="empty-tip">请先扫码登录查看私信</div>`;
      return;
    }
    listEl.innerHTML = `<div class="empty-tip">加载私信会话中...</div>`;
    const res = await apiGet("/api/msg/sessions");
    if (request !== msgListRequest) return;
    if (res.code !== 0) {
      listEl.innerHTML = `<div class="empty-tip">${escapeHtml(res.message || "加载私信失败")}</div>`;
      return;
    }
    const items = res.data?.items || [];
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-tip">暂无私信会话</div>`;
      return;
    }
    listEl.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const s of items) {
      const row = document.createElement("div");
      row.className = `msg-session-item ${state.msgActivePeer?.talker_id === s.talker_id ? "active" : ""}`;
      row.dataset.tid = s.talker_id;
      const avatarHtml = s.face
        ? `<img class="msg-session-avatar" src="${proxyImg(s.face)}" alt="" />`
        : `<div class="msg-session-avatar" style="display:grid;place-items:center;background:linear-gradient(135deg,#ff5d8f,#7c3aed);color:#fff;font-weight:700;font-size:14px;">${escapeHtml((s.uname || "B").slice(0, 1))}</div>`;
      row.innerHTML = `
        ${avatarHtml}
        <div class="msg-session-meta">
          <div class="msg-session-top">
            <span class="msg-session-name">${escapeHtml(s.uname)}</span>
            <span class="msg-session-time">${escapeHtml(s.time_text)}</span>
          </div>
          <div class="msg-session-sub">
            <span class="msg-session-preview">${escapeHtml(s.last_text || "")}</span>
            ${s.unread_count > 0 ? `<span class="msg-session-unread">${s.unread_count > 99 ? "99+" : s.unread_count}</span>` : ""}
          </div>
        </div>
      `;
      row.addEventListener("click", () => openDmConversation(s, row));
      frag.appendChild(row);
    }
    listEl.appendChild(frag);
    if (!state.msgActivePeer && items[0]) {
      openDmConversation(items[0], listEl.firstElementChild);
    }
  }

  async function openDmConversation(session, rowEl = null) {
    const request = ++dmChatRequest;
    const input = $("msgDmInput");
    const previous = dmDrafts.get(state.msgActivePeer?.talker_id);
    if (previous) previous.text = input.value;
    const draft = dmDrafts.get(session.talker_id) || { text: "", sending: false };
    dmDrafts.set(session.talker_id, draft);
    state.msgActivePeer = session;
    document.querySelectorAll("#msgSessionList .msg-session-item").forEach((el) => {
      el.classList.toggle("active", el.dataset.tid === session.talker_id);
    });
    if (rowEl) rowEl.querySelector(".msg-session-unread")?.remove();

    $("msgChatPeerName").textContent = session.uname || `用户 ${session.talker_id}`;
    $("msgChatPeerSign").textContent = session.sign || (session.is_official ? "B站官方通知" : "");
    $("msgPeerSpaceBtn").classList.toggle("hidden", Boolean(session.is_official));
    input.value = draft.text;
    input.disabled = $("msgDmSendBtn").disabled = draft.sending;

    const bodyEl = $("msgChatBody");
    bodyEl.innerHTML = `<div class="empty-tip">加载聊天记录中...</div>`;
    const res = await apiGet(`/api/msg/session_msgs?talker_id=${encodeURIComponent(session.talker_id)}`);
    if (request !== dmChatRequest) return;
    if (res.code !== 0) {
      bodyEl.innerHTML = `<div class="empty-tip">${escapeHtml(res.message || "加载消息失败")}</div>`;
      return;
    }
    const msgs = res.data?.items || [];
    if (!msgs.length) {
      bodyEl.innerHTML = `<div class="empty-tip">暂无聊天记录，打个招呼吧</div>`;
      return;
    }
    bodyEl.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const m of msgs) {
      const wrap = document.createElement("div");
      wrap.className = `msg-bubble-row ${m.is_mine ? "mine" : ""}`;
      let innerHtml = "";
      if (m.image_url) {
        innerHtml = `<img class="msg-bubble-img" src="${proxyImg(m.image_url)}" alt="图片" />`;
      } else if (m.video) {
        innerHtml = `
          <div class="msg-bubble-video">
            ${m.video.cover ? `<img src="${proxyImg(m.video.cover)}" alt="" />` : ""}
            <span>${escapeHtml(m.video.title || "视频分享")}</span>
          </div>`;
      } else {
        innerHtml = `<div class="msg-bubble">${escapeHtml(m.text || "")}</div>`;
      }
      wrap.innerHTML = `${innerHtml}<span class="msg-bubble-time">${escapeHtml(m.time_text || "")}</span>`;
      if (m.image_url) {
        wrap.querySelector(".msg-bubble-img")?.addEventListener("click", () => openImageViewer(m.image_url));
      }
      if (m.video) {
        wrap.querySelector(".msg-bubble-video")?.addEventListener("click", () => {
          openPlayer(m.video.aid || "", m.video.bvid || "", "");
        });
      }
      frag.appendChild(wrap);
    }
    bodyEl.appendChild(frag);
    bodyEl.scrollTop = bodyEl.scrollHeight;
    refreshMsgUnread();
  }

  async function loadMsgFeed(kind) {
    const request = ++msgListRequest;
    const listEl = $("msgFeedList");
    if (!state.loggedIn) {
      listEl.innerHTML = `<div class="empty-tip">请先扫码登录查看消息</div>`;
      return;
    }
    listEl.innerHTML = `<div class="empty-tip">正在加载消息...</div>`;
    const res = await apiGet(`/api/msg/feed?kind=${encodeURIComponent(kind)}`);
    if (request !== msgListRequest) return;
    if (res.code !== 0) {
      listEl.innerHTML = `<div class="empty-tip">${escapeHtml(res.message || "加载消息失败")}</div>`;
      return;
    }
    const items = res.data?.items || [];
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-tip">暂无此类消息</div>`;
      return;
    }
    listEl.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const it of items) {
      const card = document.createElement("article");
      const hasVideo = Boolean(it.aid || it.bvid);
      card.className = `msg-card ${hasVideo ? "clickable" : ""}`;
      if (kind === "sys") {
        card.innerHTML = `
          <div class="msg-card-main">
            <div class="msg-card-head">
              <span class="msg-card-user">${escapeHtml(it.title || "系统通知")}</span>
              <span class="msg-card-time">${escapeHtml(it.time_text || "")}</span>
            </div>
            <div class="msg-card-content">${escapeHtml(it.content || "")}</div>
          </div>
        `;
      } else {
        card.innerHTML = `
          <img class="msg-card-avatar clickable" src="${proxyImg(it.avatar)}" alt="" title="点击进入 UP 主空间" />
          <div class="msg-card-main">
            <div class="msg-card-head">
              <span class="msg-card-user clickable">${escapeHtml(it.uname || "B站用户")}</span>
              <span class="msg-card-action">${escapeHtml(it.action || "")}</span>
              <span class="msg-card-time">${escapeHtml(it.time_text || "")}</span>
            </div>
            ${it.content ? `<div class="msg-card-content">${escapeHtml(it.content)}</div>` : ""}
            ${it.quote ? `<div class="msg-card-quote">${escapeHtml(it.quote)}</div>` : ""}
            ${!it.quote && it.source_title && it.source_title !== it.content ? `<div class="msg-card-quote">${escapeHtml(it.source_title)}</div>` : ""}
          </div>
          ${it.cover ? `<img class="msg-card-thumb" src="${proxyImg(it.cover, "@240w_150h_1c.webp")}" alt="" />` : ""}
        `;
        if (it.uid) {
          card.querySelector(".msg-card-avatar")?.addEventListener("click", (e) => {
            e.stopPropagation();
            openUpSpace(it.uid);
          });
          card.querySelector(".msg-card-user")?.addEventListener("click", (e) => {
            e.stopPropagation();
            openUpSpace(it.uid);
          });
        }
        if (hasVideo) {
          card.addEventListener("click", () => {
            const loc = it.root_rpid
              ? { rootRpid: String(it.root_rpid), targetRpid: String(it.target_rpid || it.root_rpid) }
              : null;
            openPlayer(it.aid || "", it.bvid || "", "", Boolean(loc), loc);
          });
        }
      }
      frag.appendChild(card);
    }
    listEl.appendChild(frag);
    refreshMsgUnread();
  }

  function bindMessageEvents() {
    document.querySelectorAll("#msgTabs .sub-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.msgTab === btn.dataset.mtab) return;
        state.msgTab = btn.dataset.mtab;
        loadMessagesView();
        triggerAnim(state.msgTab === "dm" ? $("msgDmLayout") : $("msgFeedList"), "panel-fade-in");
      });
    });
    $("msgPeerSpaceBtn")?.addEventListener("click", () => {
      if (state.msgActivePeer?.talker_id) openUpSpace(state.msgActivePeer.talker_id);
    });
    $("msgDmForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const peer = state.msgActivePeer;
      const draft = dmDrafts.get(peer?.talker_id);
      if (!state.loggedIn || !peer?.talker_id || !draft || draft.sending) return;
      const input = $("msgDmInput");
      const text = input.value.trim();
      if (!text) return;
      draft.sending = true;
      input.disabled = $("msgDmSendBtn").disabled = true;
      const res = await apiPost("/api/msg/send", { talker_id: peer.talker_id, text });
      if (dmDrafts.get(peer.talker_id) !== draft) return;
      draft.sending = false;
      if (res.code === 0) draft.text = "";
      if (state.msgActivePeer?.talker_id !== peer.talker_id) {
        if (res.code !== 0) toast(`给 ${peer.uname || peer.talker_id} 的私信发送失败，草稿已保留`);
        return;
      }
      input.disabled = $("msgDmSendBtn").disabled = false;
      if (res.code === 0) {
        input.value = "";
        openDmConversation(state.msgActivePeer);
      } else {
        toast(res.message || "私信发送失败");
      }
      input.focus();
    });
  }

  // ------------------------------------------------------------------
  // Comment Emote Picker & Image Upload (File Picker + Ctrl+V Paste)
  // ------------------------------------------------------------------
  const commentDraftImages = { main: [], story: [] };
  let emotePackagesCache = null;
  let emoteActivePkgIdx = 0;
  let emoteTargetScope = "main";

  function loadRecentEmotes() {
    try {
      const arr = JSON.parse(localStorage.getItem("bili_recent_emotes") || "[]");
      return Array.isArray(arr) ? arr.slice(0, 24) : [];
    } catch {
      return [];
    }
  }

  function recordRecentEmote(em) {
    if (!em || !em.text) return;
    const prev = loadRecentEmotes().filter((x) => x.text !== em.text);
    prev.unshift({ text: em.text, alias: em.alias || em.text, url: em.url || "", size: em.size || 1 });
    localStorage.setItem("bili_recent_emotes", JSON.stringify(prev.slice(0, 24)));
  }

  function insertTextAtCursor(inputEl, text) {
    if (!inputEl) return;
    const start = typeof inputEl.selectionStart === "number" ? inputEl.selectionStart : inputEl.value.length;
    const end = typeof inputEl.selectionEnd === "number" ? inputEl.selectionEnd : start;
    const before = inputEl.value.slice(0, start);
    const after = inputEl.value.slice(end);
    inputEl.value = before + text + after;
    const pos = start + text.length;
    inputEl.focus();
    try {
      inputEl.setSelectionRange(pos, pos);
    } catch {}
  }

  function closeEmotePicker() {
    $("emotePickerPopover")?.classList.add("hidden");
    $("mainEmoteBtn")?.classList.remove("active");
    $("storyEmoteBtn")?.classList.remove("active");
  }

  function renderEmotePickerContent() {
    const grid = $("emotePickerGrid");
    const tabs = $("emotePickerTabs");
    const titleEl = $("emotePickerTitle");
    if (!grid || !tabs) return;
    const pkgs = Array.isArray(emotePackagesCache) ? emotePackagesCache : [];
    const recent = loadRecentEmotes();
    const allTabs = recent.length
      ? [{ id: -1, text: "最近使用", icon: "", type: 1, emotes: recent }, ...pkgs]
      : pkgs;

    if (!allTabs.length) {
      grid.className = "emote-picker-grid";
      grid.innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">暂无可用表情包</div>`;
      tabs.innerHTML = "";
      return;
    }
    if (emoteActivePkgIdx >= allTabs.length) emoteActivePkgIdx = 0;
    const activePkg = allTabs[emoteActivePkgIdx];
    if (titleEl) titleEl.textContent = activePkg.text || "表情包";

    const isKaomoji = activePkg.type === 4;
    const isLarge = !isKaomoji && activePkg.emotes.some((e) => Number(e.size || 1) >= 2);
    grid.className = `emote-picker-grid${isKaomoji ? " is-kaomoji" : isLarge ? " is-large" : ""}`;
    grid.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const em of activePkg.emotes || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.title = em.alias || em.text;
      if (isKaomoji || !em.url) {
        btn.className = "emote-cell emote-kaomoji-cell";
        btn.textContent = em.text;
      } else {
        btn.className = "emote-cell";
        const shortName = (em.alias || em.text).replace(/^\[|\]$/g, "").split("_").pop();
        btn.innerHTML =
          `<img src="${proxyImg(em.url, "@96w_96h_1c.webp")}" loading="lazy" alt="${escapeHtml(em.text)}" />` +
          (isLarge ? `<span class="emote-cell-name">${escapeHtml(shortName)}</span>` : "");
      }
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const inputEl = $(emoteTargetScope === "story" ? "storyCommentInput" : "mainCommentInput");
        insertTextAtCursor(inputEl, em.text);
        recordRecentEmote(em);
      });
      frag.appendChild(btn);
    }
    grid.appendChild(frag);
    grid.scrollTop = 0;

    tabs.innerHTML = "";
    allTabs.forEach((p, idx) => {
      const tBtn = document.createElement("button");
      tBtn.type = "button";
      tBtn.className = `emote-tab-btn${idx === emoteActivePkgIdx ? " active" : ""}`;
      tBtn.title = p.text;
      if (p.icon) {
        tBtn.innerHTML = `<img src="${proxyImg(p.icon, "@48w_48h_1c.webp")}" alt="" />`;
      } else {
        tBtn.textContent = p.text.slice(0, 3);
      }
      tBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        emoteActivePkgIdx = idx;
        renderEmotePickerContent();
      });
      tabs.appendChild(tBtn);
    });
  }

  async function toggleEmotePicker(scope, anchorBtn) {
    const pop = $("emotePickerPopover");
    if (!pop || !anchorBtn) return;
    const isSameOpen = !pop.classList.contains("hidden") && emoteTargetScope === scope;
    if (isSameOpen) {
      closeEmotePicker();
      return;
    }
    syncFullscreenOverlays();
    emoteTargetScope = scope;
    $("mainEmoteBtn")?.classList.toggle("active", scope === "main");
    $("storyEmoteBtn")?.classList.toggle("active", scope === "story");

    pop.classList.remove("hidden");
    const rect = anchorBtn.getBoundingClientRect();
    const popW = Math.min(356, window.innerWidth - 20);
    const popH = Math.min(318, window.innerHeight - 24);
    let left = Math.min(rect.left, window.innerWidth - popW - 10);
    left = Math.max(10, left);
    pop.style.left = `${Math.round(left)}px`;

    const spaceBelow = window.innerHeight - rect.bottom;
    if (spaceBelow >= popH + 12 || spaceBelow >= rect.top) {
      pop.style.top = `${Math.round(Math.min(rect.bottom + 8, window.innerHeight - popH - 10))}px`;
      pop.style.bottom = "auto";
    } else {
      pop.style.bottom = `${Math.round(Math.max(10, window.innerHeight - rect.top + 8))}px`;
      pop.style.top = "auto";
    }

    if (!emotePackagesCache) {
      $("emotePickerGrid").innerHTML = `<div class="empty-tip" style="grid-column:1/-1;">正在加载 B 站表情包...</div>`;
      const res = await apiGet("/api/comment/emotes");
      if (res.code === 0 && Array.isArray(res.data?.packages)) {
        emotePackagesCache = res.data.packages;
        emoteActivePkgIdx = loadRecentEmotes().length ? 1 : 0; // default to 小黄脸 on first open
      } else {
        emotePackagesCache = [];
      }
    }
    renderEmotePickerContent();
  }

  function renderCommentDraftImages(scope) {
    const box = $(scope === "story" ? "storyCommentImgDraft" : "mainCommentImgDraft");
    if (!box) return;
    const list = commentDraftImages[scope] || [];
    box.classList.toggle("hidden", list.length === 0);
    box.innerHTML = "";
    list.forEach((it, idx) => {
      const card = document.createElement("div");
      card.className = `comment-draft-thumb${it.uploading ? " uploading" : ""}`;
      card.innerHTML = `
        <img src="${it.previewUrl}" alt="" />
        ${it.uploading ? '<div class="comment-draft-uploading">上传中</div>' : ""}
        <button type="button" class="comment-draft-remove" title="移除图片">✕</button>
      `;
      card.querySelector(".comment-draft-remove").addEventListener("click", () => {
        list.splice(idx, 1);
        renderCommentDraftImages(scope);
      });
      box.appendChild(card);
    });
  }

  function getReadyCommentDraftImages(scope) {
    return (commentDraftImages[scope] || [])
      .filter((x) => !x.uploading && x.uploaded && x.uploaded.img_src)
      .map((x) => x.uploaded);
  }

  function hasUploadingCommentImages(scope) {
    return (commentDraftImages[scope] || []).some((x) => x.uploading);
  }

  function clearCommentDraftImages(scope) {
    commentDraftImages[scope] = [];
    renderCommentDraftImages(scope);
  }

  function uploadCommentFiles(scope, files) {
    if (!state.loggedIn) {
      toast("请先扫码登录再上传评论图片");
      return;
    }
    const list = commentDraftImages[scope];
    for (const file of Array.from(files || [])) {
      if (!file || !file.type.startsWith("image/")) continue;
      if (file.size > 20 * 1024 * 1024) {
        toast("单张图片不能超过 20MB");
        continue;
      }
      if (list.length >= 3) {
        toast("单条评论最多上传 3 张图片");
        break;
      }
      const reader = new FileReader();
      const entry = { previewUrl: "", uploading: true, uploaded: null };
      list.push(entry);
      const isAttached = () => commentDraftImages[scope] === list && list.includes(entry);
      const fail = (message) => {
        if (!isAttached()) return;
        list.splice(list.indexOf(entry), 1);
        renderCommentDraftImages(scope);
        toast(message);
      };
      reader.onerror = reader.onabort = () => fail("图片读取失败，请重新选择");
      reader.onload = async () => {
        if (!isAttached()) return;
        const dataUrl = String(reader.result || "");
        entry.previewUrl = dataUrl;
        renderCommentDraftImages(scope);
        const res = await apiPost("/api/comment/upload_image", {
          data_url: dataUrl,
          filename: file.name || "comment.png",
        });
        if (!isAttached()) return;
        if (res.code !== 0 || !res.data?.img_src) return fail(res.message || "图片上传失败");
        entry.uploading = false;
        entry.uploaded = res.data;
        renderCommentDraftImages(scope);
      };
      try {
        reader.readAsDataURL(file);
      } catch {
        fail("图片读取失败，请重新选择");
      }
    }
  }

  function bindCommentComposerTools(scope) {
    const emoteBtn = $(scope === "story" ? "storyEmoteBtn" : "mainEmoteBtn");
    const imgBtn = $(scope === "story" ? "storyImgUploadBtn" : "mainImgUploadBtn");
    const fileInput = $(scope === "story" ? "storyImgFileInput" : "mainImgFileInput");
    const textInput = $(scope === "story" ? "storyCommentInput" : "mainCommentInput");

    emoteBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleEmotePicker(scope, emoteBtn);
    });
    imgBtn?.addEventListener("click", () => {
      if (!state.loggedIn) {
        toast("请先扫码登录再上传评论图片");
        return;
      }
      if ((commentDraftImages[scope] || []).length >= 3) {
        toast("单条评论最多上传 3 张图片");
        return;
      }
      fileInput?.click();
    });
    fileInput?.addEventListener("change", () => {
      if (fileInput.files?.length) {
        uploadCommentFiles(scope, fileInput.files);
        fileInput.value = "";
      }
    });
    textInput?.addEventListener("paste", (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imgFiles = [];
      for (const it of items) {
        if (it.kind === "file" && it.type.startsWith("image/")) {
          const f = it.getAsFile();
          if (f) imgFiles.push(f);
        }
      }
      if (imgFiles.length) {
        e.preventDefault();
        uploadCommentFiles(scope, imgFiles);
      }
    });
  }

  $("closeEmotePickerBtn")?.addEventListener("click", closeEmotePicker);

  // ------------------------------------------------------------------
  // Unified Liquid Glass Custom Select Enhancer (Zero Native OS Dropdowns)
  // ------------------------------------------------------------------
  let activeGlassSelectMenu = null;
  let activeGlassSelectWrap = null;

  function closeGlassSelectMenu() {
    if (activeGlassSelectMenu) {
      activeGlassSelectMenu.remove();
      activeGlassSelectMenu = null;
    }
    if (activeGlassSelectWrap) {
      activeGlassSelectWrap.classList.remove("is-open");
      activeGlassSelectWrap = null;
    }
  }

  function initGlassSelects() {
    const valDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
    const chevronSvg = `<svg class="glass-select-chev" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
    const checkSvg = `<svg class="glass-select-check" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

    const enhance = (sel) => {
      if (!sel || sel.dataset.glassEnhanced) return;
      sel.dataset.glassEnhanced = "1";

      const isVp = sel.classList.contains("vp-select");
      const isPill = sel.classList.contains("select-pill");
      const variantCls = isVp ? "variant-vp" : (isPill ? "variant-pill" : "variant-ctrl");
      const adaptiveTheme = isPill; // header pills adapt to light/dark; video-bar & dark popovers stay cinema-dark

      const wrap = document.createElement("div");
      wrap.className = "glass-select";
      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = `glass-select-trigger ${variantCls}`;
      trigger.innerHTML = `<span class="glass-select-label"></span>${chevronSvg}`;
      const labelEl = trigger.querySelector(".glass-select-label");

      sel.parentNode.insertBefore(wrap, sel);
      wrap.appendChild(sel);
      wrap.appendChild(trigger);
      sel.classList.add("native-select-hidden");
      sel.tabIndex = -1;

      const syncVisual = () => {
        const opt = sel.selectedOptions && sel.selectedOptions[0]
          ? sel.selectedOptions[0]
          : sel.options[sel.selectedIndex] || sel.options[0];
        labelEl.textContent = opt ? opt.textContent : "";
        wrap.classList.toggle("hidden", sel.classList.contains("hidden"));
        trigger.classList.toggle("audio-select", sel.classList.contains("audio-select"));
        trigger.classList.toggle("is-hires", sel.classList.contains("is-hires"));
        trigger.classList.toggle("is-dolby", sel.classList.contains("is-dolby"));
        trigger.disabled = sel.disabled;
        if (sel.title) trigger.title = sel.title;
      };

      // Hook programmatic `sel.value = ...` so trigger label stays 100% synced immediately
      if (valDesc && valDesc.get && valDesc.set) {
        Object.defineProperty(sel, "value", {
          configurable: true,
          get() {
            return valDesc.get.call(this);
          },
          set(v) {
            valDesc.set.call(this, v);
            syncVisual();
          },
        });
      }

      const mo = new MutationObserver(syncVisual);
      mo.observe(sel, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["class", "title", "disabled"],
      });
      sel.addEventListener("change", syncVisual);
      syncVisual();

      trigger.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activeGlassSelectWrap === wrap) {
          closeGlassSelectMenu();
          return;
        }
        closeGlassSelectMenu();

        const opts = Array.from(sel.options || []);
        if (!opts.length) return;

        const menu = document.createElement("div");
        menu.className = `glass-select-menu${adaptiveTheme ? " theme-adaptive" : ""}`;
        const curVal = sel.value;

        for (const o of opts) {
          const item = document.createElement("button");
          item.type = "button";
          const isCur = o.value === curVal;
          const isHiRes = o.value === "30251";
          const isDolby = o.value === "30250";
          item.className = `glass-select-opt${isCur ? " active" : ""}${isHiRes ? " opt-hires" : ""}${isDolby ? " opt-dolby" : ""}`;
          item.innerHTML = `<span>${escapeHtml(o.textContent || "")}</span>${checkSvg}`;
          item.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const changed = sel.value !== o.value;
            sel.value = o.value;
            closeGlassSelectMenu();
            if (changed) {
              sel.dispatchEvent(new Event("change", { bubbles: true }));
            }
          });
          menu.appendChild(item);
        }

        const host = document.fullscreenElement || document.body;
        host.appendChild(menu);
        activeGlassSelectMenu = menu;
        activeGlassSelectWrap = wrap;
        wrap.classList.add("is-open");

        // Smart upward/downward viewport positioning (always flips upward inside bottom player bar)
        const rect = trigger.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        const preferUp = Boolean(trigger.closest(".vp-controls"));
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        const openUp = preferUp || (spaceBelow < menuRect.height + 12 && spaceAbove > spaceBelow);

        const menuW = Math.max(menuRect.width, rect.width);
        menu.style.minWidth = `${Math.ceil(rect.width)}px`;
        let left = rect.right - menuW;
        if (left < 8) left = rect.left;
        left = Math.max(8, Math.min(left, window.innerWidth - menuW - 8));
        menu.style.left = `${Math.round(left)}px`;

        if (openUp) {
          menu.classList.add("open-up");
          menu.style.bottom = `${Math.max(8, Math.round(window.innerHeight - rect.top + 8))}px`;
          menu.style.top = "auto";
        } else {
          menu.classList.add("open-down");
          menu.style.top = `${Math.round(rect.bottom + 8)}px`;
          menu.style.bottom = "auto";
        }
      });
    };

    document.querySelectorAll("select").forEach(enhance);
    window.addEventListener("resize", closeGlassSelectMenu);
    window.addEventListener("blur", closeGlassSelectMenu);
  }

  function initGlassTooltips() {
    if (document.getElementById("glassTooltip")) return;
    const tip = document.createElement("div");
    tip.id = "glassTooltip";
    tip.className = "glass-tooltip";
    tip.setAttribute("role", "tooltip");
    document.body.appendChild(tip);

    let activeEl = null;
    let showTimer = null;

    const migrateEl = (el) => {
      if (!el || el.nodeType !== 1 || !el.hasAttribute("title")) return;
      const val = (el.getAttribute("title") || "").trim();
      el.removeAttribute("title");
      if (val) el.dataset.tooltip = val;
      else delete el.dataset.tooltip;
    };

    const migrateTree = (root) => {
      if (!root || root.nodeType !== 1) return;
      if (root.hasAttribute("title")) migrateEl(root);
      root.querySelectorAll?.("[title]").forEach(migrateEl);
    };

    migrateTree(document.body);

    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === "attributes" && m.attributeName === "title") {
          migrateEl(m.target);
          if (m.target === activeEl && tip.classList.contains("visible")) {
            const nextTxt = m.target.dataset.tooltip || "";
            if (nextTxt) tip.textContent = nextTxt;
            else hideTip();
          }
        } else if (m.type === "childList" && m.addedNodes.length) {
          m.addedNodes.forEach((n) => {
            if (n.nodeType === 1) migrateTree(n);
          });
        }
      }
    });
    obs.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["title"],
    });

    const hideTip = () => {
      if (showTimer) {
        clearTimeout(showTimer);
        showTimer = null;
      }
      activeEl = null;
      tip.classList.remove("visible", "above", "cinema-dark");
    };

    const positionTip = (el) => {
      const host = document.fullscreenElement || document.body;
      if (tip.parentElement !== host) host.appendChild(tip);

      const text = (el?.dataset?.tooltip || "").trim();
      if (!text || !el.isConnected) {
        hideTip();
        return;
      }
      tip.textContent = text;
      const onDarkSurface = Boolean(
        el.closest(".story-view, .video-stage, .vp-controls, .story-music-popover, .story-settings-popover, .subtitle-popover, .dm-settings-panel")
      );
      tip.classList.toggle("cinema-dark", onDarkSurface);

      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        hideTip();
        return;
      }

      tip.style.left = "0px";
      tip.style.top = "0px";
      tip.classList.add("visible");
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 8;

      let left = rect.left + rect.width / 2 - tw / 2;
      left = Math.max(10, Math.min(vw - tw - 10, left));

      let top = rect.bottom + gap;
      let above = false;
      if (top + th > vh - 10 && rect.top - gap - th >= 10) {
        top = rect.top - gap - th;
        above = true;
      } else if (top + th > vh - 10) {
        top = Math.max(10, vh - th - 10);
      }

      tip.classList.toggle("above", above);
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    };

    document.addEventListener(
      "pointerover",
      (e) => {
        const rawTarget = e.target;
        if (!rawTarget || rawTarget.nodeType !== 1) return;
        // Migrate any just-set title before browser can queue a native tooltip
        let walk = rawTarget;
        let found = null;
        while (walk && walk !== document.body && walk.nodeType === 1) {
          if (walk.hasAttribute("title")) migrateEl(walk);
          if (!found && walk.dataset?.tooltip) found = walk;
          walk = walk.parentElement;
        }
        if (!found) {
          if (activeEl) hideTip();
          return;
        }
        if (found === activeEl) return;
        hideTip();
        activeEl = found;
        showTimer = setTimeout(() => {
          showTimer = null;
          if (activeEl === found) positionTip(found);
        }, 320);
      },
      true
    );

    document.addEventListener(
      "pointerout",
      (e) => {
        if (!activeEl) return;
        const related = e.relatedTarget;
        if (related && activeEl.contains(related)) return;
        hideTip();
      },
      true
    );

    const instantHideEvents = ["pointerdown", "scroll", "wheel", "keydown", "blur"];
    instantHideEvents.forEach((ev) => {
      window.addEventListener(ev, hideTip, { capture: true, passive: true });
    });
  }

  function initSelectionSearchBar() {
    if (document.getElementById("selectionSearchBar")) return;
    const bar = document.createElement("div");
    bar.id = "selectionSearchBar";
    bar.className = "selection-search-bar";
    bar.innerHTML = `
      <button type="button" class="sel-bar-btn primary" id="selSearchBiliBtn">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.65" y2="16.65"/></svg>
        <span>B站搜索</span>
      </button>
      <span class="sel-bar-sep"></span>
      <button type="button" class="sel-bar-btn" id="selCopyTextBtn">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        <span>复制</span>
      </button>
    `;
    document.body.appendChild(bar);

    let currentText = "";
    let showTimer = null;

    const hideBar = () => {
      if (showTimer) {
        clearTimeout(showTimer);
        showTimer = null;
      }
      currentText = "";
      bar.classList.remove("visible", "below", "cinema-dark");
    };

    const isEditableNode = (node) => {
      const el = node?.nodeType === 1 ? node : node?.parentElement;
      if (!el || !el.closest) return false;
      return Boolean(el.closest("input, textarea, [contenteditable='true']"));
    };

    const showForSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        hideBar();
        return;
      }
      if (isEditableNode(document.activeElement) || isEditableNode(sel.anchorNode)) {
        hideBar();
        return;
      }
      const raw = (sel.toString() || "").replace(/\s+/g, " ").trim();
      if (!raw || raw.length > 240) {
        hideBar();
        return;
      }

      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        hideBar();
        return;
      }

      const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
      const onDarkSurface = Boolean(
        anchorEl?.closest?.(".story-view, .video-stage, .story-music-popover, .story-settings-popover")
      );
      const host = document.fullscreenElement || document.body;
      if (bar.parentElement !== host) host.appendChild(bar);

      currentText = raw;
      bar.classList.toggle("cinema-dark", onDarkSurface);
      bar.style.left = "0px";
      bar.style.top = "0px";
      bar.classList.add("visible");

      const bw = bar.offsetWidth;
      const bh = bar.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 9;

      let left = rect.left + rect.width / 2 - bw / 2;
      left = Math.max(10, Math.min(vw - bw - 10, left));

      let top = rect.top - bh - gap;
      let below = false;
      if (top < 10) {
        top = Math.min(vh - bh - 10, rect.bottom + gap);
        below = true;
      }

      bar.classList.toggle("below", below);
      bar.style.left = `${Math.round(left)}px`;
      bar.style.top = `${Math.round(top)}px`;
    };

    // Prevent clicking toolbar buttons from clearing selection before click fires
    bar.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    bar.querySelector("#selSearchBiliBtn").addEventListener("click", async (e) => {
      e.stopPropagation();
      const query = (currentText || (window.getSelection()?.toString() || "").replace(/\s+/g, " ").trim()).slice(0, 80);
      hideBar();
      try { window.getSelection()?.removeAllRanges(); } catch {}
      if (!query) return;
      if (state.phoneMode) await exitPhoneStoryMode(true);
      if (state.playerOpen) closePlayer();
      if (state.liveOpen) closeLivePlayer();
      const input = $("searchInput");
      if (input) input.value = query;
      $("searchForm")?.dispatchEvent(new Event("submit", { cancelable: true }));
    });

    bar.querySelector("#selCopyTextBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const txt = currentText || (window.getSelection()?.toString() || "").trim();
      hideBar();
      try { window.getSelection()?.removeAllRanges(); } catch {}
      if (txt) copyText(txt, "已复制选中文字");
    });

    document.addEventListener("mouseup", (e) => {
      if (e.target?.closest?.("#selectionSearchBar")) return;
      if (showTimer) clearTimeout(showTimer);
      showTimer = setTimeout(() => {
        showTimer = null;
        showForSelection();
      }, 24);
    });

    document.addEventListener("keyup", (e) => {
      if (e.key === "Escape") {
        hideBar();
        return;
      }
      if (e.shiftKey || e.key === "Shift") {
        if (showTimer) clearTimeout(showTimer);
        showTimer = setTimeout(() => {
          showTimer = null;
          showForSelection();
        }, 40);
      }
    });

    document.addEventListener("mousedown", (e) => {
      if (!e.target?.closest?.("#selectionSearchBar")) hideBar();
    });

    document.addEventListener("selectionchange", () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !(sel.toString() || "").trim()) {
        hideBar();
      }
    });

    ["scroll", "wheel", "blur"].forEach((ev) => {
      window.addEventListener(ev, hideBar, { capture: true, passive: true });
    });
  }

  // ------------------------------------------------------------------
  // Unified Settings Page (设置页)
  // ------------------------------------------------------------------
  function summarizeStoryTimings(rows) {
    const completed = rows.filter(r => !r.skipped && r.waitMs >= 0);
    const ready = completed.filter(r => r.ready).length;
    const sorted = completed.map(r => r.waitMs).sort((a,b) => a - b);
    const n = sorted.length;
    const parts = [`最近 ${rows.length} 次切换`];
    if (n) {
      const median = Math.round((sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)]) / 2);
      parts.push(`已出画 ${n} 次，其中 ${ready} 次提前就绪`,
        `滑动结束后等待中位数 ${median} 毫秒，最长 ${sorted[n-1]} 毫秒`);
    }
    const slow = completed.filter(r => r.waitMs >= 1000);
    if (slow.length) {
      const cached = slow.filter(r => r.urlMs === 0).length;
      parts.push(`等待至少 1 秒的有 ${slow.length} 次，其中 ${cached} 次切换时已有播放地址`);
    }
    const rescued = completed.filter(r => r.fallback).length;
    if (rescued) parts.push(`备用线路接管 ${rescued} 次`);
    if (rows.length > n) parts.push(`${rows.length - n} 次在出画前离开`);
    return parts.join("。");
  }

  function syncSettingsPageUI() {
    if (state.view === "settings") {
      apiGet("/api/story/timings").then(res => {
        if (Array.isArray(res.data) && res.data.length)
          $("storyTimingSummary").textContent = summarizeStoryTimings(res.data);
      });
    }
    document.querySelectorAll("#setThemeSeg .settings-seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.themeVal === state.theme);
    });
    const fRange = $("setFontScaleRange");
    const fVal = $("setFontScaleVal");
    if (fRange) fRange.value = String(state.fontScale);
    if (fVal) fVal.textContent = `${state.fontScale}%`;
    document.querySelectorAll("#setFontPresets .settings-preset-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.scale) === state.fontScale);
    });
    $("setAutoContrastSwitch")?.classList.toggle("on", state.autoContrast);

    const sBlur = $("setBgBlurRange");
    const sBlurV = $("setBgBlurVal");
    const sDim = $("setBgDimRange");
    const sDimV = $("setBgDimVal");
    if (sBlur) sBlur.value = String(state.bg.blur);
    if (sBlurV) sBlurV.textContent = `${state.bg.blur}px`;
    if (sDim) sDim.value = String(state.bg.dim);
    if (sDimV) sDimV.textContent = `${state.bg.dim}%`;

    const qSel = $("setQualitySelect");
    if (qSel) qSel.value = String(state.quality);
    const aSel = $("setAudioSelect");
    if (aSel) aSel.value = String(state.audioQuality);
    const uSel = $("setUpscaleSelect");
    if (uSel) uSel.value = state.upscaleMode || "off";

    $("setSubEnabledSwitch")?.classList.toggle("on", Boolean(state.sub.enabled));
    document.querySelectorAll("#setSubSizeSeg .settings-seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.subSize === (state.sub.size || "md"));
    });
    $("setSubBgSwitch")?.classList.toggle("on", Boolean(state.sub.bg));

    $("setDmEnabledSwitch")?.classList.toggle("on", Boolean(state.dm.enabled));
    const dmSz = $("setDmSizeRange");
    const dmSzV = $("setDmSizeVal");
    if (dmSz) dmSz.value = String(state.dm.fontScale || 100);
    if (dmSzV) dmSzV.textContent = `${state.dm.fontScale || 100}%`;
    const dmOp = $("setDmOpacityRange");
    const dmOpV = $("setDmOpacityVal");
    const opPct = Math.round(Number(state.dm.opacity ?? 88));
    if (dmOp) dmOp.value = String(opPct);
    if (dmOpV) dmOpV.textContent = `${opPct}%`;
    const dmArea = $("setDmAreaSelect");
    if (dmArea) dmArea.value = String(state.dm.areaRatio ?? 0.75);
    const dmSpd = $("setDmSpeedSelect");
    if (dmSpd) {
      const sp = Number(state.dm.speedScale || 100);
      dmSpd.value = sp <= 85 ? "75" : (sp >= 115 ? "130" : "100");
    }
    $("setDmBlockColorSwitch")?.classList.toggle("on", Boolean(state.dm.blockColor));

    $("setStoryAutoNextSwitch")?.classList.toggle("on", Boolean(state.storyAutoNext));
    $("setStoryAutoMusicSwitch")?.classList.toggle("on", Boolean(state.storyAutoMusic));
    $("setPhoneTopmostSwitch")?.classList.toggle("on", Boolean(state.phoneTopmost));

    const verDesc = $("setVersionDesc");
    if (verDesc) verDesc.textContent = `当前版本 v${state.appVersion}`;
    const histDesc = $("setSearchHistDesc");
    if (histDesc) {
      try {
        const arr = JSON.parse(localStorage.getItem("bili_search_history") || "[]");
        const cnt = Array.isArray(arr) ? arr.length : 0;
        histDesc.textContent = cnt > 0 ? `当前已保存 ${cnt} 条本地搜索历史` : "当前暂无搜索历史记录";
      } catch {
        histDesc.textContent = "管理本地保存的搜索历史词条";
      }
    }
    applyAutoHomeContrast();
    syncRtxVsrPanelUI();
    refreshDeepLinkStatus();
  }

  // ------------------------------------------------------------------
  // External Deep-Link Receiver (QQ / WeChat / Browser -> BiliPC)
  // ------------------------------------------------------------------
  let deepLinkPolling = false;

  async function openResolvedDeepLink(data) {
    if (!data || !data.type) return false;
    if (data.type === "error") {
      toast(data.message || "未能解析该 B 站链接");
      return false;
    }
    if (data.type === "video" && (data.bvid || data.aid)) {
      toast("已接管 B 站分享链接，正在打开视频...");
      await openPlayer(data.aid || "", data.bvid || "", "", true, null, {
        resumeTime: Number(data.t || 0),
      });
      return true;
    }
    if (data.type === "anime" && (data.ep_id || data.season_id)) {
      toast("已接管番剧链接，正在打开...");
      await openAnimePlayer(data.season_id || "", data.ep_id || "");
      return true;
    }
    if (data.type === "live" && data.room_id) {
      toast("已接管直播间链接，正在进入...");
      await openLivePlayer(data.room_id);
      return true;
    }
    if (data.type === "space" && data.mid) {
      toast("已接管 UP 主链接，正在打开空间...");
      openUpSpace(data.mid);
      return true;
    }
    return false;
  }

  async function resolveAndOpenExternalText(rawText, silent = false) {
    const txt = String(rawText || "").trim();
    if (!txt) return false;
    const res = await apiPost("/api/deeplink/resolve", { text: txt });
    if (res.code === 0 && res.data && res.data.type && res.data.type !== "unknown") {
      return openResolvedDeepLink(res.data);
    }
    if (!silent) toast(res.message || "未识别到有效的 B 站链接或 BV 号");
    return false;
  }

  async function pollPendingDeepLinks() {
    if (deepLinkPolling) return;
    deepLinkPolling = true;
    try {
      const res = await apiGet("/api/deeplink/next");
      if (res.code === 0 && res.data) {
        await openResolvedDeepLink(res.data);
      }
    } catch {
    } finally {
      deepLinkPolling = false;
    }
  }

  async function refreshDeepLinkStatus() {
    const pill = $("deeplinkStatusPill");
    const sel = $("deeplinkFallbackBrowser");
    const desc = $("deeplinkDesc");
    const setBtn = $("deeplinkSetDefaultBtn");
    const diagEl = $("deeplinkDiag");
    if (!pill && !sel) return;
    try {
      const res = await apiGet("/api/deeplink/status");
      if (res.code !== 0 || !res.data) return;
      const d = res.data;
      if (pill) {
        if (d.is_default_https) {
          pill.textContent = "系统路由已生效 ✓";
          pill.classList.remove("pending");
        } else if (d.protocol_registered) {
          pill.textContent = "bilipc:// 已就绪";
          pill.classList.add("pending");
        } else {
          pill.textContent = "未注册";
          pill.classList.add("pending");
        }
      }
      if (setBtn) {
        setBtn.textContent = d.is_default_https
          ? "打开系统默认应用设置"
          : "设为系统默认链接路由（推荐 · 零闪烁）";
      }
      if (desc) {
        desc.innerHTML = d.is_default_https
          ? "当前已由 <strong>BiliPC 链接路由</strong> 接管系统链接：QQ 网址链接、<code>c.pc.qq.com</code> 中转页与 <strong>QQ「哔哩哔哩」小程序卡片</strong>均会自动转入 BiliPC 播放，其他网页秒交回下方浏览器。"
          : "已自动注册 <code>bilipc://</code> 协议，且已开启 <strong>QQ「哔哩哔哩」小程序弹窗自动转跳</strong>（BiliPC 运行期间点击 QQ 里的 B 站小程序卡片会自动识别并转入播放）。也可设为系统默认链接路由或导出浏览器扩展接管普通网页链接。";
      }
      $("setQqMiniappAutoSwitch")?.classList.toggle("on", d.qq_miniapp_auto !== false);
      $("setQqMiniappCloseSwitch")?.classList.toggle("on", d.qq_miniapp_auto_close !== false);
      $("setClipboardAutoSwitch")?.classList.toggle("on", Boolean(d.clipboard_auto));
      if (diagEl) {
        const routes = Array.isArray(d.recent_routes) ? d.recent_routes : [];
        if (routes.length) {
          const latest = routes[0];
          const actMap = {
            bilipc_running: "已直达 BiliPC",
            bilipc_cold: "已拉起 BiliPC",
            forward_browser: "已转交浏览器",
            selftest: "路由自检通过",
            qq_miniapp: "QQ小程序自动转跳",
            clipboard: "剪贴板自动接管",
          };
          const tStr = latest.ts ? new Date(latest.ts * 1000).toLocaleTimeString() : "";
          diagEl.textContent = `最近路由 (${tStr})：${actMap[latest.action] || latest.action} · ${latest.unwrapped_url || latest.raw_url || ""}`;
          diagEl.classList.remove("hidden");
        } else {
          diagEl.classList.add("hidden");
        }
      }
      if (sel && Array.isArray(d.browsers)) {
        sel.innerHTML = d.browsers
          .map((b) => `<option value="${escapeHtml(b.path)}">${escapeHtml(b.name)}</option>`)
          .join("");
        if (d.fallback_browser) sel.value = d.fallback_browser;
      }
    } catch {}
  }

  function initNetworkSettings() {
    const btn = $("setProxySwitch");
    const desc = $("setProxyDesc");
    const route = enabled => enabled ? "使用系统代理" : "直连";
    function render({ active, use_system_proxy: saved }) {
      btn.classList.toggle("on", saved);
      btn.setAttribute("aria-checked", String(saved));
      desc.textContent = active === saved
        ? `当前${route(active)}。修改后需完全退出并重新打开 BiliPC。`
        : `当前${route(active)}。完全退出并重新打开 BiliPC 后将${route(saved)}。`;
      btn.disabled = false;
    }
    apiGet("/api/network/config").then(res => {
      if (res.code === 0) render(res.data);
      else desc.textContent = "读取网络设置失败，请重新打开 BiliPC。";
    });
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      const choice = btn.getAttribute("aria-checked") !== "true";
      const res = await apiPost("/api/network/config", { use_system_proxy: choice });
      if (res.code === 0) render(res.data);
      else {
        btn.disabled = false;
        toast(res.message || "网络设置保存失败");
      }
    });
  }

  function initSettingsPage() {
    initNetworkSettings();
    document.querySelectorAll("#setThemeSeg .settings-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.themeVal;
        if (!next || next === state.theme) return;
        state.theme = next;
        applyTheme();
      });
    });

    $("setFontScaleRange")?.addEventListener("input", (e) => {
      state.fontScale = Number(e.target.value || 110);
      applyFontScale();
    });
    $("setFontScaleResetBtn")?.addEventListener("click", () => {
      state.fontScale = 110;
      applyFontScale();
      toast("界面字体已恢复默认 (110%)");
    });
    document.querySelectorAll("#setFontPresets .settings-preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.fontScale = Number(btn.dataset.scale || 110);
        applyFontScale();
      });
    });

    $("setAutoContrastSwitch")?.addEventListener("click", () => {
      state.autoContrast = !state.autoContrast;
      applyAutoHomeContrast();
      toast(state.autoContrast ? "已开启首页文字对比度自动调节" : "已关闭首页文字对比度自动调节");
    });

    $("setBgUploadBtn")?.addEventListener("click", () => $("bgFileInput")?.click());
    $("setBgModalBtn")?.addEventListener("click", () => {
      applyBgUI();
      $("bgSettingsModal")?.classList.remove("hidden");
    });
    $("setBgClearBtn")?.addEventListener("click", async () => {
      await apiPost("/api/bg/clear");
      state.bg = { ...DEFAULT_BG_CFG };
      bgSampleCache = { key: "", meanLum: 0.12, stdLum: 0.05 };
      applyBgUI();
      toast("背景外观已恢复默认");
    });
    $("setBgDimRange")?.addEventListener("input", (e) => {
      state.bg.dim = Number(e.target.value);
      applyBgUI();
    });
    $("setBgBlurRange")?.addEventListener("input", (e) => {
      state.bg.blur = Number(e.target.value);
      applyBgUI();
    });

    $("setQualitySelect")?.addEventListener("change", (e) => {
      const qn = Number(e.target.value || 80);
      state.quality = qn;
      localStorage.setItem("bili_qn", String(qn));
      clearStandbyStoryVideo(true);
      storyPreloadCache.clear();
      toast(`默认清晰度已设为 ${QN_LABELS[qn] || `${qn}P`}`);
    });

    $("setAudioSelect")?.addEventListener("change", (e) => {
      const aqn = Number(e.target.value || 0);
      state.audioQuality = aqn;
      localStorage.setItem("bili_aqn", String(aqn));
      clearStandbyStoryVideo(true);
      storyPreloadCache.clear();
      toast(`默认音质已更新：${e.target.selectedOptions[0]?.textContent || ""}`);
    });

    $("setUpscaleSelect")?.addEventListener("change", (e) => {
      state.upscaleMode = e.target.value || "off";
      syncUpscalerUI();
      toast(`AI 实时超分：${e.target.selectedOptions[0]?.textContent || state.upscaleMode}`);
    });

    $("openNvAppBtn")?.addEventListener("click", async () => {
      const res = await apiPost("/api/gpu/open-nvidia", { target: "nvapp" });
      toast(res.message || "正在打开 NVIDIA App");
    });
    $("openNvCplBtn")?.addEventListener("click", async () => {
      const res = await apiPost("/api/gpu/open-nvidia", { target: "nvcpl" });
      toast(res.message || "正在打开 NVIDIA 控制面板");
    });
    $("setForceDgpuSwitch")?.addEventListener("click", async () => {
      const next = !(state.gpuInfo?.force_dgpu ?? true);
      const res = await apiPost("/api/gpu/config", { force_dgpu: next });
      if (res.code === 0 && res.data) {
        state.gpuInfo = res.data;
        syncRtxVsrPanelUI();
        toast(next ? "已开启强制 RTX 独显直通（重启生效）" : "已关闭强制独显直通（重启生效）");
      }
    });
    $("rtxRestartBtn")?.addEventListener("click", async () => {
      toast("正在重启 BiliPC 以应用硬件显卡配置...");
      await apiPost("/api/gpu/restart", {});
    });

    $("setSubEnabledSwitch")?.addEventListener("click", () => {
      state.sub.enabled = !state.sub.enabled;
      saveSubSettings();
      syncSubtitleUI("main");
      syncSubtitleUI("story");
      syncSettingsPageUI();
    });
    document.querySelectorAll("#setSubSizeSeg .settings-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.sub.size = btn.dataset.subSize || "md";
        saveSubSettings();
        syncSubtitleUI("main");
        syncSubtitleUI("story");
        syncSettingsPageUI();
      });
    });
    $("setSubBgSwitch")?.addEventListener("click", () => {
      state.sub.bg = !state.sub.bg;
      saveSubSettings();
      syncSubtitleUI("main");
      syncSubtitleUI("story");
      syncSettingsPageUI();
    });

    $("setDmEnabledSwitch")?.addEventListener("click", () => {
      state.dm.enabled = !state.dm.enabled;
      syncDanmakuUI();
      syncSettingsPageUI();
    });
    $("setDmSizeRange")?.addEventListener("input", (e) => {
      state.dm.fontScale = Number(e.target.value || 100);
      syncDanmakuUI();
      const v = $("setDmSizeVal");
      if (v) v.textContent = `${state.dm.fontScale}%`;
    });
    $("setDmOpacityRange")?.addEventListener("input", (e) => {
      const pct = Number(e.target.value || 88);
      state.dm.opacity = Math.max(20, Math.min(100, pct));
      syncDanmakuUI();
      const v = $("setDmOpacityVal");
      if (v) v.textContent = `${state.dm.opacity}%`;
    });
    $("setDmAreaSelect")?.addEventListener("change", (e) => {
      state.dm.areaRatio = Number(e.target.value || 0.75);
      syncDanmakuUI();
    });
    $("setDmSpeedSelect")?.addEventListener("change", (e) => {
      state.dm.speedScale = Number(e.target.value || 100);
      syncDanmakuUI();
    });
    $("setDmBlockColorSwitch")?.addEventListener("click", () => {
      state.dm.blockColor = !state.dm.blockColor;
      syncDanmakuUI();
      syncSettingsPageUI();
    });

    $("setStoryAutoNextSwitch")?.addEventListener("click", () => {
      state.storyAutoNext = !state.storyAutoNext;
      localStorage.setItem("bili_story_auto_next", state.storyAutoNext ? "1" : "0");
      const v = getStoryVideo();
      if (v) v.loop = !state.storyAutoNext;
      const btn = $("storyAutoNextBtn");
      if (btn) btn.textContent = state.storyAutoNext ? "连播: 开" : "连播: 关";
      syncSettingsPageUI();
    });
    $("setStoryAutoMusicSwitch")?.addEventListener("click", () => {
      state.storyAutoMusic = !state.storyAutoMusic;
      localStorage.setItem("bili_story_auto_music", state.storyAutoMusic ? "1" : "0");
      const btn = $("storyAutoMusicBtn");
      if (btn) btn.textContent = state.storyAutoMusic ? "识曲: 开" : "识曲: 关";
      syncSettingsPageUI();
    });
    $("setPhoneTopmostSwitch")?.addEventListener("click", () => {
      togglePhoneTopmost();
      syncSettingsPageUI();
    });

    $("setClearSearchHistBtn")?.addEventListener("click", () => {
      try { localStorage.removeItem("bili_search_history"); } catch {}
      syncSettingsPageUI();
      toast("已清空搜索历史");
    });

    $("deeplinkSetDefaultBtn")?.addEventListener("click", async () => {
      const res = await apiPost("/api/deeplink/router", { action: "open_settings" });
      toast(res.message || "已打开 Windows 默认应用设置");
      setTimeout(refreshDeepLinkStatus, 1500);
    });
    $("deeplinkTestBtn")?.addEventListener("click", async () => {
      const btn = $("deeplinkTestBtn");
      if (btn) btn.disabled = true;
      toast("正在通过 Windows 系统协议实测 https 链接跳转...");
      try {
        const res = await apiPost("/api/deeplink/router", { action: "test" });
        toast(res.message || (res.code === 0 ? "路由测试通过" : "路由测试未通过"));
        refreshDeepLinkStatus();
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    $("deeplinkExportExtBtn")?.addEventListener("click", async () => {
      const res = await apiPost("/api/deeplink/export-extension", {});
      toast(res.code === 0 ? "已导出浏览器跳转扩展文件夹，拖进扩展页即可启用" : (res.message || "导出失败"));
    });
    $("deeplinkRefreshBtn")?.addEventListener("click", () => {
      refreshDeepLinkStatus();
      toast("已刷新链接跳转状态");
    });
    $("deeplinkFallbackBrowser")?.addEventListener("change", async (e) => {
      const browser = e.target.value || "";
      await apiPost("/api/deeplink/router", { action: "set_browser", browser });
      toast("已更新非 B 站网页回退浏览器");
    });
    const bindWatchSwitch = (elId, field, onMsg, offMsg) => {
      $(elId)?.addEventListener("click", async () => {
        const el = $(elId);
        const next = !el.classList.contains("on");
        el.classList.toggle("on", next);
        const res = await apiPost("/api/deeplink/router", { action: "set_watch", [field]: next });
        if (res.code === 0) {
          toast(next ? onMsg : offMsg);
        } else {
          el.classList.toggle("on", !next);
          toast(res.message || "保存失败");
        }
      });
    };
    bindWatchSwitch(
      "setQqMiniappAutoSwitch",
      "qq_miniapp_auto",
      "已开启 QQ「哔哩哔哩」小程序弹窗自动转跳",
      "已关闭 QQ 小程序弹窗自动转跳"
    );
    bindWatchSwitch(
      "setQqMiniappCloseSwitch",
      "qq_miniapp_auto_close",
      "转跳后将自动关闭 QQ 小程序弹窗",
      "转跳后将保留 QQ 小程序弹窗"
    );
    bindWatchSwitch(
      "setClipboardAutoSwitch",
      "clipboard_auto",
      "已开启剪贴板 B 站链接自动接管",
      "已关闭剪贴板自动接管"
    );
    const runQuickLinkOpen = async () => {
      const inp = $("deeplinkQuickInput");
      if (!inp) return;
      const val = inp.value.trim();
      if (!val) {
        toast("请先粘贴 B 站分享链接或 BV 号");
        return;
      }
      const ok = await resolveAndOpenExternalText(val, false);
      if (ok) inp.value = "";
    };
    $("deeplinkQuickOpenBtn")?.addEventListener("click", runQuickLinkOpen);
    $("deeplinkQuickInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") runQuickLinkOpen();
    });

    // Global Ctrl+V outside text inputs: detect QQ/WeChat Bilibili share links and open directly!
    document.addEventListener("paste", (e) => {
      const tag = (e.target?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || e.target?.isContentEditable) return;
      const text = (e.clipboardData?.getData("text") || "").trim();
      if (!text) return;
      const looksLikeBili =
        /b23\.tv\/|acg\.tv\/|bilibili\.com\/|bilipc:\/\/|\bBV[0-9A-Za-z]{10}\b/i.test(text);
      if (looksLikeBili) {
        e.preventDefault();
        resolveAndOpenExternalText(text, false);
      }
    });
    $("setCheckUpdateBtn")?.addEventListener("click", () => {
      checkForUpdates(true);
    });
    $("setResetAllBtn")?.addEventListener("click", async () => {
      state.theme = "dark";
      state.fontScale = 110;
      state.autoContrast = true;
      state.quality = 80;
      state.audioQuality = 0;
      state.upscaleMode = state.gpuInfo?.has_rtx ? "rtx_vsr" : "off";
      state.dm = { ...DEFAULT_DM_CFG };
      state.sub = { enabled: false, prefLan: "", size: "md", bg: true };
      state.storyAutoNext = true;
      state.storyAutoMusic = true;
      state.phoneTopmost = false;
      localStorage.setItem("bili_qn", "80");
      localStorage.setItem("bili_aqn", "0");
      localStorage.setItem("bili_story_auto_next", "1");
      localStorage.setItem("bili_story_auto_music", "1");
      localStorage.setItem("bili_phone_topmost", "0");
      saveSubSettings();
      applyFontScale();
      applyTheme();
      syncDanmakuUI();
      syncUpscalerUI();
      syncSubtitleUI("main");
      syncSubtitleUI("story");
      syncPhoneModeUI();
      syncSettingsPageUI();
      toast("所有常规设置已恢复默认值");
    });

    syncSettingsPageUI();
    initBlocklistSettings();
  }

  async function refreshBlocklistSettingsUI() {
    const res = await apiGet("/api/blocklist");
    if (res.code !== 0 || !res.data) return;
    renderBlocklistSettings(res.data);
  }

  function renderBlocklistSettings(data) {
    const ups = data.ups || [];
    const tags = data.tags || [];
    const videos = data.videos || [];
    const sumEl = $("setBlockSummary");
    if (sumEl) {
      sumEl.textContent = `已屏蔽 ${ups.length} 位 UP 主 · ${tags.length} 个标签/关键词 · ${videos.length} 条视频`;
    }
    const box = $("setBlocklistGroups");
    if (!box) return;
    if (!ups.length && !tags.length && !videos.length) {
      box.innerHTML = `<div class="empty-tip" style="padding: 10px 0;">暂无屏蔽记录，可在首页卡片、播放器或短视频中点击「不感兴趣 / 屏蔽」</div>`;
      return;
    }
    const sections = [];
    if (ups.length) {
      sections.push(`
        <div>
          <div class="blocklist-group-title">已屏蔽 UP 主 (${ups.length})</div>
          <div class="blocklist-chips">
            ${ups.map((u) => `<span class="blocklist-chip"><span class="blocklist-chip-text" title="${escapeHtml(u.name)}">UP: ${escapeHtml(u.name || u.mid)}</span><button type="button" class="blocklist-chip-rm" data-blk-type="up" data-blk-id="${escapeHtml(u.mid)}" title="解除屏蔽">×</button></span>`).join("")}
          </div>
        </div>`);
    }
    if (tags.length) {
      sections.push(`
        <div>
          <div class="blocklist-group-title">已屏蔽标签 / 关键词 (${tags.length})</div>
          <div class="blocklist-chips">
            ${tags.map((t) => `<span class="blocklist-chip"><span class="blocklist-chip-text" title="${escapeHtml(t.tag)}">#${escapeHtml(t.tag)}</span><button type="button" class="blocklist-chip-rm" data-blk-type="tag" data-blk-id="${escapeHtml(t.tag)}" title="解除屏蔽">×</button></span>`).join("")}
          </div>
        </div>`);
    }
    if (videos.length) {
      sections.push(`
        <div>
          <div class="blocklist-group-title">已屏蔽视频 (${videos.length})</div>
          <div class="blocklist-chips">
            ${videos.slice(0, 30).map((v) => `<span class="blocklist-chip"><span class="blocklist-chip-text" title="${escapeHtml(v.title || v.aid)}">${escapeHtml(v.title || `av${v.aid}`)}</span><button type="button" class="blocklist-chip-rm" data-blk-type="video" data-blk-id="${escapeHtml(v.aid)}" title="解除屏蔽">×</button></span>`).join("")}
          </div>
        </div>`);
    }
    box.innerHTML = sections.join("");
  }

  function initBlocklistSettings() {
    const inp = $("setBlockTagInput");
    const addTag = async () => {
      const kw = (inp?.value || "").trim();
      if (!kw) return;
      const res = await apiPost("/api/blocklist/add", { type: "tag", tag: kw });
      if (res.code === 0 && res.data) {
        if (inp) inp.value = "";
        renderBlocklistSettings(res.data);
        toast(`已添加屏蔽标签「#${kw}」`);
      } else {
        toast(res.message || "添加失败");
      }
    };
    $("setBlockTagAddBtn")?.addEventListener("click", addTag);
    inp?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addTag();
      }
    });
    $("setBlockClearAllBtn")?.addEventListener("click", async () => {
      const res = await apiPost("/api/blocklist/clear", { type: "all" });
      if (res.code === 0 && res.data) {
        renderBlocklistSettings(res.data);
        toast("已清空全部本地屏蔽规则");
      }
    });
    $("setBlocklistGroups")?.addEventListener("click", async (e) => {
      const btn = e.target?.closest?.(".blocklist-chip-rm");
      if (!btn) return;
      const res = await apiPost("/api/blocklist/remove", {
        type: btn.dataset.blkType,
        id: btn.dataset.blkId,
      });
      if (res.code === 0 && res.data) {
        renderBlocklistSettings(res.data);
        toast("已解除屏蔽");
      }
    });
    refreshBlocklistSettingsUI();
  }

  // ------------------------------------------------------------------
  // Video Download Manager (Multi-Quality MP4 & Audio Only)
  // ------------------------------------------------------------------
  let dlPollTimer = null;
  let dlModalTarget = null;
  let dlSelectedOpt = null;

  function fmtBytes(n) {
    const v = Number(n || 0);
    if (v <= 0) return "0 B";
    if (v >= 1073741824) return `${(v / 1073741824).toFixed(2)} GB`;
    if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB`;
    if (v >= 1024) return `${(v / 1024).toFixed(0)} KB`;
    return `${v} B`;
  }

  function updateDlNavBadge(count) {
    const b = $("dlNavBadge");
    if (!b) return;
    if (count > 0) {
      b.textContent = count > 99 ? "99+" : String(count);
      b.classList.remove("hidden");
    } else {
      b.classList.add("hidden");
    }
  }

  function closeDownloadModal() {
    $("downloadModal")?.classList.add("hidden");
    dlModalTarget = null;
    dlSelectedOpt = null;
  }

  async function openDownloadModal(meta) {
    if (!meta || (!meta.aid && !meta.ep_id)) return;
    const target = { ...meta };
    dlModalTarget = target;
    dlSelectedOpt = null;
    $("dlModalCover").src = meta.cover ? proxyImg(meta.cover, "@320w.webp") : "";
    $("dlModalTitle").textContent = meta.title || "视频";
    $("dlModalUp").textContent = meta.up_name ? `UP主：${meta.up_name}` : "";
    $("dlModalDir").textContent = "读取中...";
    $("dlModalQualities").innerHTML = `<div class="empty-tip">正在解析可用画质...</div>`;
    $("dlModalStartBtn").disabled = true;
    $("downloadModal")?.classList.remove("hidden");

    const epParam = meta.ep_id ? `&ep_id=${encodeURIComponent(meta.ep_id)}` : "";
    const res = await apiGet(`/api/download/options?aid=${encodeURIComponent(meta.aid || "")}&cid=${encodeURIComponent(meta.cid || "")}${epParam}`);
    if (dlModalTarget !== target) return;
    if (res.code !== 0 || !res.data) {
      $("dlModalQualities").innerHTML = `<div class="empty-tip">${escapeHtml(res.message || "获取画质失败")}</div>`;
      return;
    }
    const d = res.data;
    dlModalTarget.cid = d.cid || dlModalTarget.cid;
    $("dlModalDir").textContent = d.download_dir || "";
    $("dlModalDir").title = d.download_dir || "";
    $("dlModalEngine").textContent = d.mux_engine === "ffmpeg" ? "FFmpeg 无损封装" : "内置无损合成 MP4";

    const opts = [...(d.options || [])];
    if (d.supports_audio_only) {
      opts.push({ qn: 0, label: "仅音频", mode: "audio", sub: "M4A" });
    }
    if (!opts.length) {
      $("dlModalQualities").innerHTML = `<div class="empty-tip">暂无可下载的视频流</div>`;
      return;
    }

    const preferQn = Number(state.quality || d.default_qn || 80);
    const defaultOpt = opts.find((o) => o.mode === "video" && o.qn === preferQn)
      || opts.find((o) => o.mode === "video" && o.qn === d.default_qn)
      || opts[0];
    dlSelectedOpt = defaultOpt;

    const grid = $("dlModalQualities");
    grid.innerHTML = "";
    for (const opt of opts) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dl-quality-pill" + (opt === defaultOpt ? " active" : "");
      btn.innerHTML = `<span>${escapeHtml(opt.label)}</span><span class="dl-quality-sub">${opt.mode === "audio" ? "M4A" : "MP4"}</span>`;
      btn.addEventListener("click", () => {
        dlSelectedOpt = opt;
        grid.querySelectorAll(".dl-quality-pill").forEach((el) => el.classList.remove("active"));
        btn.classList.add("active");
      });
      grid.appendChild(btn);
    }
    $("dlModalStartBtn").disabled = false;
  }

  function renderDownloadTasks(data) {
    if (!data) return;
    const dirEl = $("dlDirPath");
    if (dirEl && data.download_dir) {
      dirEl.textContent = data.download_dir;
      dirEl.title = data.download_dir;
    }
    const tasks = data.tasks || [];
    const listEl = $("dlTaskList");
    if (!listEl) return;
    if (!tasks.length) {
      listEl.innerHTML = `<div class="empty-tip">暂无下载任务，可在视频播放页或短视频页点击「下载」</div>`;
      return;
    }

    listEl.innerHTML = tasks.map((t) => {
      const isRun = t.status === "queued" || t.status === "downloading" || t.status === "muxing";
      const isDone = t.status === "done";
      const isErr = t.status === "error";
      const pct = Math.max(0, Math.min(100, Number(t.percent || 0)));
      const speedText = t.speed_bps > 0 ? `${fmtBytes(t.speed_bps)}/s` : "";
      const sizeText = t.total > 0
        ? (isDone ? fmtBytes(t.total) : `${fmtBytes(t.downloaded)} / ${fmtBytes(t.total)}`)
        : (t.downloaded > 0 ? fmtBytes(t.downloaded) : "");
      const statusCls = isDone ? "dl-status-done" : (isErr ? "dl-status-error" : "");
      const statusTxt = isErr ? `${t.stage || "下载失败"}${t.error ? `：${t.error}` : ""}` : (t.stage || "");
      const cov = t.cover ? proxyImg(t.cover, "@320w.webp") : "";

      let actionsHtml = "";
      if (isRun) {
        actionsHtml = `<button type="button" class="ghost-btn dl-sm-btn" data-dl-act="cancel" data-dl-id="${escapeHtml(t.id)}">取消</button>`;
      } else if (isDone) {
        actionsHtml = `
          <button type="button" class="primary-btn dl-sm-btn" data-dl-act="file" data-dl-id="${escapeHtml(t.id)}">播放</button>
          <button type="button" class="ghost-btn dl-sm-btn" data-dl-act="folder" data-dl-id="${escapeHtml(t.id)}">文件夹</button>
          <button type="button" class="ghost-btn dl-sm-btn" data-dl-act="delete" data-dl-id="${escapeHtml(t.id)}">移除</button>`;
      } else {
        actionsHtml = `
          <button type="button" class="ghost-btn dl-sm-btn" data-dl-act="retry" data-dl-id="${escapeHtml(t.id)}">重试</button>
          <button type="button" class="ghost-btn dl-sm-btn" data-dl-act="delete" data-dl-id="${escapeHtml(t.id)}">移除</button>`;
      }

      return `
        <div class="dl-task-card" data-dl-id="${escapeHtml(t.id)}">
          <img class="dl-task-cover" src="${escapeHtml(cov)}" alt="" />
          <div class="dl-task-body">
            <div class="dl-task-head">
              <div class="dl-task-title" title="${escapeHtml(t.file_name || t.title)}">${escapeHtml(t.title)}</div>
              <span class="dl-task-tag">${escapeHtml(t.qn_label || "")}</span>
            </div>
            <div class="dl-progress-track">
              <div class="dl-progress-fill ${isDone ? "done" : (isErr ? "error" : "")}" style="width:${pct}%"></div>
            </div>
            <div class="dl-task-meta">
              <span class="${statusCls}">${escapeHtml(statusTxt)}</span>
              <span>${[sizeText, speedText, isRun ? `${pct}%` : ""].filter(Boolean).join(" · ")}</span>
            </div>
          </div>
          <div class="dl-task-actions">${actionsHtml}</div>
        </div>`;
    }).join("");
  }

  let dlTaskCache = [];
  let dlActiveIds = new Set();
  let dlRefreshing = false;
  let dlRefreshQueued = false;

  async function refreshDownloadsView() {
    if (dlRefreshing) {
      dlRefreshQueued = true;
      return;
    }
    clearTimeout(dlPollTimer);
    dlRefreshing = true;
    const res = await apiGet("/api/download/list");
    dlRefreshing = false;
    // A manual action during this request may have changed the queue.
    if (dlRefreshQueued) {
      dlRefreshQueued = false;
      return refreshDownloadsView();
    }
    if (res.code !== 0 || !res.data) {
      if (dlActiveIds.size || state.view === "downloads") {
        dlPollTimer = setTimeout(refreshDownloadsView, 2400);
      }
      return;
    }
    dlTaskCache = res.data.tasks || [];
    const activeIds = new Set();
    for (const t of dlTaskCache) {
      if (["queued", "downloading", "muxing"].includes(t.status)) {
        activeIds.add(t.id);
      } else if (t.status === "done" && dlActiveIds.has(t.id)) {
        toast(`下载完成：${t.title}`);
      }
    }
    dlActiveIds = activeIds;
    const activeCount = Number(res.data.active_count || 0);
    updateDlNavBadge(activeCount);
    if (state.view === "downloads") renderDownloadTasks(res.data);
    if (activeCount > 0) dlPollTimer = setTimeout(refreshDownloadsView, 800);
  }

  function bindDownloadEvents() {
    $("closeDownloadModal")?.addEventListener("click", closeDownloadModal);
    $("downloadModal")?.addEventListener("click", (e) => {
      if (e.target === $("downloadModal")) closeDownloadModal();
    });

    const pickDir = async () => {
      const res = await apiPost("/api/download/choose_dir", {});
      if (res.code === 0 && res.data?.download_dir) {
        if ($("dlModalDir")) $("dlModalDir").textContent = res.data.download_dir;
        if ($("dlDirPath")) $("dlDirPath").textContent = res.data.download_dir;
        if (!res.data.cancelled) toast(`已设置保存目录：${res.data.download_dir}`);
      } else if (res.message) {
        toast(res.message);
      }
    };
    $("dlModalChooseDirBtn")?.addEventListener("click", pickDir);
    $("dlChooseDirBtn")?.addEventListener("click", pickDir);

    $("dlOpenDirBtn")?.addEventListener("click", async () => {
      const res = await apiPost("/api/download/open", { action: "dir" });
      if (res.code !== 0) toast(res.message || "打开目录失败");
    });

    $("dlClearDoneBtn")?.addEventListener("click", async () => {
      await apiPost("/api/download/clear", {});
      refreshDownloadsView();
    });

    $("dlModalGoListBtn")?.addEventListener("click", () => {
      closeDownloadModal();
      if (state.playerOpen) closePlayer();
      switchView("downloads");
    });

    $("dlModalStartBtn")?.addEventListener("click", async () => {
      if (!dlModalTarget || !dlSelectedOpt) return;
      const target = dlModalTarget;
      const btn = $("dlModalStartBtn");
      btn.disabled = true;
      const res = await apiPost("/api/download/start", {
        aid: dlModalTarget.aid,
        cid: dlModalTarget.cid,
        bvid: dlModalTarget.bvid,
        ep_id: dlModalTarget.ep_id,
        title: dlModalTarget.title,
        cover: dlModalTarget.cover,
        up_name: dlModalTarget.up_name,
        qn: dlSelectedOpt.qn,
        qn_label: dlSelectedOpt.label,
        mode: dlSelectedOpt.mode,
      });
      if (res.code === 0) {
        if (dlModalTarget === target) closeDownloadModal();
        toast(`已加入下载队列：${res.data?.title || "视频"}`);
        if (res.data?.id) dlActiveIds.add(res.data.id);
        refreshDownloadsView();
      } else {
        if (dlModalTarget === target) btn.disabled = false;
        toast(res.message || "创建下载任务失败");
      }
    });

    $("dlTaskList")?.addEventListener("click", async (e) => {
      const btn = e.target?.closest?.("[data-dl-act]");
      if (!btn) return;
      const act = btn.dataset.dlAct;
      const id = btn.dataset.dlId;
      if (!id) return;
      if (act === "cancel") {
        await apiPost("/api/download/cancel", { id });
        refreshDownloadsView();
      } else if (act === "delete") {
        await apiPost("/api/download/delete", { id });
        refreshDownloadsView();
      } else if (act === "file" || act === "folder") {
        const res = await apiPost("/api/download/open", { id, action: act });
        if (res.code !== 0) toast(res.message || "打开失败");
      } else if (act === "retry") {
        const old = dlTaskCache.find((t) => t.id === id);
        if (!old) return;
        await apiPost("/api/download/delete", { id });
        const res = await apiPost("/api/download/start", {
          aid: old.aid,
          cid: old.cid,
          bvid: old.bvid,
          ep_id: old.ep_id,
          title: old.title,
          cover: old.cover,
          up_name: old.up_name,
          qn: old.qn,
          qn_label: old.qn_label,
          mode: old.mode,
        });
        if (res.code === 0 && res.data?.id) dlActiveIds.add(res.data.id);
        refreshDownloadsView();
      }
    });
  }

  // ------------------------------------------------------------------
  // Bootstrap
  // ------------------------------------------------------------------
  async function boot() {
    // Keep backend alive reliably across Edge process handoffs, and exit cleanly on window close
    const pingAlive = () => fetch("/api/ping").catch(() => {});
    setInterval(pingAlive, 5000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        pingAlive();
        pollPendingDeepLinks();
        if (state.view === "story") {
          purgeStaleStoryCaches();
        }
      }
    });
    window.addEventListener("focus", () => {
      pingAlive();
      pollPendingDeepLinks();
    });
    setInterval(() => {
      pollPendingDeepLinks();
    }, 900);
    window.addEventListener("beforeunload", () => {
      if (navigator.sendBeacon) navigator.sendBeacon("/api/bye");
    });

    applyFontScale();
    applyTheme();
    initGlassSelects();
    initGlassTooltips();
    initSelectionSearchBar();
    initEvents();
    initSettingsPage();
    bindDownloadEvents();
    bindUpdateEvents();
    bindMessageEvents();
    await Promise.all([refreshStatus(), detectHardware4k120Codecs(), refreshGpuInfo()]);
    refreshDownloadsView();
    pollPendingDeepLinks();
    refreshMsgUnread();
    setInterval(() => refreshMsgUnread(), 60000);
    if (state.view === "feed" && !activeGridRequest && !state.feedCache.length) {
      loadFeed(true, state.loggedIn ? 1 : 2);
    }
    // Automatically prompt QR login on first open when not yet logged in
    if (!state.loggedIn) {
      openLoginModal();
    }
    // Automatically check GitHub Releases on every startup (non-blocking)
    setTimeout(() => checkForUpdates(false), 1500);
  }

  boot();
})();

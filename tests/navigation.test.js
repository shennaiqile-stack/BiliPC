const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

// Exercise the actual page handlers without starting Edge or contacting Bilibili.
const source = fs.readFileSync(path.join(__dirname, "../static/app.js"), "utf8");
function setup() {
  const requests = [], readers = [], timers = new Set(), elements = new Map();
  const delays = new Map();
  function element() {
    return {
      setAttribute(name, val) { this[name] = val; },
      getAttribute(name) { return this[name]; },
      dataset: {}, children: [], style: { removeProperty() {} },
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      set innerHTML(value) { this.html = value; this.children = []; },
      get innerHTML() { return this.html; },
      appendChild(el) { this.children.push(el); },
      addEventListener(name, fn) { this[name] = fn; },
      removeEventListener(name, fn) { if (this[name] === fn) delete this[name]; },
      querySelectorAll() { return []; }, querySelector() { return element(); },
      pause() { this.paused = true; }, load() {}, removeAttribute(name) { delete this[name]; }, canPlayType() { return "maybe"; },
      async play() { this.paused = false; },
    };
  }
  function get(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  const context = {
    document: { ...element(), body: element(), getElementById: get, createElement: element, createDocumentFragment: element },
    FileReader: class {
      readAsDataURL(file) { this.result = "data:image/png;base64,AA=="; readers.push(this); }
    },
    window: {}, localStorage: { getItem() {}, setItem() {} }, URLSearchParams, AbortController, Image: class {},
    requestAnimationFrame() {},
    setTimeout(fn, ms) { const id = () => fn(); delays.set(id, ms); return id; },
    clearTimeout(fn) { delays.delete(fn); },
    setInterval(fn) { timers.add(fn); return fn; },
    clearInterval(fn) { timers.delete(fn); },
    fetch(url, options = {}) {
      return new Promise((resolve, reject) => requests.push({
        url, body: options.body && JSON.parse(options.body), fail: () => reject(new Error("offline")), reply: data => resolve({ json: async () => ({ code: 0, data }) }),
      }));
    },
  };
  vm.runInNewContext(source.replace("  boot();", `
    globalThis.app = { state, initNetworkSettings, switchView, loadFeed, loadPopular, loadSearch, loadSimpleList,
      bindMessageEvents, openDmConversation, loadMsgFeed, refreshStatus,
      generateQr, closeLoginModal,
      renderCards, openLivePlayer, closeLivePlayer, pollLiveChat, loadLiveSchedule,
      loadAnimeIndex, loadAnimeTimeline, loadAnimeCurrentTab, openAnimePlayer, playAnimeEpisode,
      tryPlayNextAnimeEpisode, restorePlayer, runStoryMusicRecognition,
      loadStoryBatch,
      bindStoryReactions, loadStoryUserStatus, saveFavModal, closeFavModal,
      getStoryVideo, pauseStoryByUser, playCurrentStory, preloadUpcomingStories, preloadStoryItem, storyPreloadCache,
      flushStoryWork, summarizeStoryTimings, initStoryMusicForItem, cancelStoryMusicRecognition, stepStory,
      openPlayer, handlePlayerBack, loadMainVideoStream, closePlayer, initSteinVideo, loadSteinEdge,
      openDownloadModal, closeDownloadModal, bindDownloadEvents, refreshDownloadsView,
      uploadCommentFiles, clearCommentDraftImages, hasUploadingCommentImages, getReadyCommentDraftImages,
      setMainDanmaku(engine) { mainDanmaku = engine; }, setMediaSource, clearMediaSource };
  `), context);
  function fire(ms) {
    for (const [fn, delay] of [...delays]) {
      if (delay === ms && delays.delete(fn)) fn();
    }
  }
  return { ...context.app, requests, get, timers, readers, fire, window: context.window };
}

const room = (room_id, qn = 80) => ({
  room_id, live_status: 1, hls_url: "https://example.com/" + qn + ".m3u8",
  current_qn: qn, qualities: [{ qn, desc: String(qn) }],
});

test("late messages and notifications never replace the current conversation or tab", async () => {
  const a = setup();
  a.state.loggedIn = true;
  const first = a.openDmConversation({ talker_id: "1", uname: "A" });
  const second = a.openDmConversation({ talker_id: "2", uname: "B" });
  a.requests[1].reply({ items: [{ text: "current chat" }] });
  await second;
  a.requests[0].reply({ items: [{ text: "old chat" }] });
  await first;
  assert.equal(a.get("msgChatPeerName").textContent, "B");
  assert.match(a.get("msgChatBody").children[0].children[0].innerHTML, /current chat/);

  const reply = a.loadMsgFeed("reply");
  const sys = a.loadMsgFeed("sys");
  a.requests.find(r => r.url.endsWith("kind=sys")).reply({ items: [{ content: "current tab" }] });
  await sys;
  a.requests.find(r => r.url.endsWith("kind=reply")).fail();
  await reply;
  assert.match(a.get("msgFeedList").children[0].children[0].innerHTML, /current tab/);
});

test("DM sends stay with their recipient and failed drafts survive switching chats", async () => {
  const a = setup();
  a.state.loggedIn = true;
  a.bindMessageEvents();
  const input = a.get("msgDmInput");
  const open = id => a.openDmConversation({ talker_id: id });
  const send = () => a.get("msgDmForm").submit({ preventDefault() {} });
  open("1");
  input.value = "first";
  const first = send();
  assert.deepEqual(a.requests[1].body, { talker_id: "1", text: "first" });
  open("2");
  assert.equal(input.value, "");
  input.value = "second";
  a.requests[1].reply({});
  await first;
  assert.equal(input.value, "second");
  assert.equal(a.requests.length, 3, "no refresh of the unrelated chat");
  const second = send();
  open("1");
  assert.equal(input.value, "");
  open("2");
  assert.equal(input.disabled, true);
  await send();
  assert.equal(a.requests.length, 6, "cannot send the same draft twice");
  open("1");
  a.requests[3].fail();
  await second;
  open("2");
  assert.equal(input.value, "second");
  assert.equal(input.disabled, false);
  input.focus = () => {};
  const retry = send();
  a.requests.at(-1).reply({});
  await retry;
  assert.equal(input.value, "");
  assert.match(a.requests.at(-1).url, /session_msgs\?talker_id=2$/);
});

test("switching accounts clears DM drafts and invalidates pending messages for the same recipient", async () => {
  const a = setup();
  a.bindMessageEvents();
  const login = async mid => {
    const status = a.refreshStatus();
    a.requests.at(-1).reply({ logged_in: true, mid });
    await status;
  };
  await login(100);
  const peer = { talker_id: "1" };
  const first = a.openDmConversation(peer);
  const input = a.get("msgDmInput");
  input.value = "old account";
  const sending = a.get("msgDmForm").submit({ preventDefault() {} });
  await login(200);
  assert.equal(a.state.msgActivePeer, null);
  a.openDmConversation(peer);
  assert.equal(input.value, "");
  assert.equal(input.disabled, false);
  input.value = "new account";
  a.requests[1].reply({ items: [{ text: "private" }] });
  a.requests[2].reply({});
  await Promise.all([first, sending]);
  assert.equal(input.value, "new account");
  assert.equal(a.get("msgChatBody").children.length, 0);
});

test("a new view can start before the previous request finishes", async () => {
  const a = setup();
  const first = a.loadFeed(true);
  a.switchView("popular");
  assert.equal(a.requests.length, 2);
  a.requests[0].reply({ items: [{ aid: "old" }], next_idx: 42 });
  await first;
  assert.equal(a.state.feedCache.length, 0);
  await a.loadPopular(false);
  assert.equal(a.requests.length, 2, "stale result must not unlock pagination");
  a.requests[1].reply({ items: [] });
  await new Promise(setImmediate);
  assert.equal(a.state.popularPage, 2);
});

test("only the latest search advances the page and renders cards", async () => {
  const a = setup();
  a.state.searchKeyword = "first";
  const old = a.loadSearch(true);
  a.state.searchKeyword = "second";
  const current = a.loadSearch(true);
  assert.equal(a.requests.length, 2);
  a.requests[1].reply({ items: [{ aid: "new" }] });
  await current;
  a.requests[0].reply({ items: [{ aid: "old" }] });
  await old;
  assert.equal(a.state.searchPage, 2);
  assert.equal(a.get("videoGrid").children[0].children[0].dataset.aid, "new");
});

test("returning to cached recommendations invalidates a pending history response", async () => {
  const a = setup();
  a.state.feedCache = [{ aid: "cached" }];
  const history = a.loadSimpleList("/api/history");
  a.switchView("feed");
  a.requests[0].reply({ items: [{ aid: "old" }] });
  await history;
  assert.equal(a.get("videoGrid").children[0].children[0].dataset.aid, "cached");
});

test("a live search card sends its numeric room ID", () => {
  const a = setup();
  a.renderCards([{ goto: "live", room_id: "123" }]);
  a.get("videoGrid").children[0].children[0].click({ target: { closest: () => null } });
  assert.match(a.requests[0].url, /room_id=123&/);
});

test("two quality changes in one room leave only the latest stream and one poller", async () => {
  const a = setup();
  const old = a.openLivePlayer("123", 80);
  const current = a.openLivePlayer("123", 150);
  a.requests[1].reply(room("123", 150));
  await current;
  a.requests[0].reply(room("123", 80));
  await old;
  assert.match(a.get("liveVideo").src, /150\.m3u8/);
  assert.equal(a.timers.size, 1);
  a.closeLivePlayer();
  assert.equal(a.timers.size, 0);
});

test("late chat messages cannot cross rooms", async () => {
  const a = setup();
  const first = a.openLivePlayer("123");
  a.requests[0].reply(room("123"));
  await first;
  const chat = a.requests.find(r => r.url.startsWith("/api/live/chat"));
  a.closeLivePlayer();
  a.openLivePlayer("456");
  chat.reply({ messages: [{ text: "previous room" }] });
  await new Promise(setImmediate);
  assert.equal(a.state.liveChatHistory.length, 0);
});

test("a slower schedule response cannot overwrite a later season", async () => {
  const a = setup();
  a.openLivePlayer("123");
  const old = a.loadLiveSchedule("123", 1);
  const current = a.loadLiveSchedule("123", 2);
  a.requests[2].reply({ seasons: [{ id: 2 }] });
  await current;
  a.requests[1].reply({ seasons: [{ id: 1 }] });
  await old;
  assert.equal(a.state.liveSeasons[0].id, 2);
});

test("interrupted refresh preserves the cursor of the cached feed", async () => {
  const a = setup();
  const initial = a.loadFeed(true);
  a.requests[0].reply({ items: [{ aid: "cached" }], next_idx: 64 });
  await initial;
  const refresh = a.loadFeed(true);
  a.switchView("feed");
  assert.equal(a.get("refreshBtn").disabled, false);
  const more = a.loadFeed(false);
  a.requests[1].reply({ items: [{ aid: "stale" }], next_idx: 0 });
  await refresh;
  assert.equal(a.get("refreshBtn").disabled, true);
  assert.match(a.requests[2].url, /idx=64&pull=false&flush=1&/);
  a.requests[2].reply({ items: [{ aid: "next" }], next_idx: 102 });
  await more;
  assert.equal(a.state.feedCache.length, 2);
});

test("failed and empty refreshes keep the original cards, scroll position and pagination cursor", async () => {
  const a = setup();
  const first = a.loadFeed(true);
  a.requests[0].reply({ items: [{ aid: "1" }], next_idx: 56 });
  await first;
  const grid = a.get("videoGrid"), cards = grid.children[0];
  a.get("gridView").scrollTop = 320;
  for (const fail of [true, false]) {
    const before = a.requests.length;
    const refresh = a.loadFeed(true);
    await a.loadFeed(true);
    await a.loadFeed(false);
    assert.equal(a.requests.length, before + 1);
    assert.equal(a.get("refreshBtn").disabled, true);
    assert.equal(grid.children[0], cards);
    if (fail) a.requests[before].fail();
    else a.requests[before].reply({ items: [], next_idx: 0 });
    await refresh;
    assert.equal(grid.children[0], cards);
    assert.equal(a.get("gridView").scrollTop, 320);
    assert.equal(a.get("refreshBtn").disabled, false);
    assert.equal(grid.getAttribute("aria-busy"), "false");
    assert.equal(a.state.feedCache[0].aid, "1");
    assert.equal(a.state.feedIdx, 56);
    assert.equal(a.state.feedFlush, 1);
  }
});

test("the first-page feed retry button preserves the login event and replaces loading placeholders", async () => {
  const a = setup();
  const grid = a.get("videoGrid"), retry = {};
  grid.querySelector = selector => selector === ".grid-retry" ? retry : null;
  const first = a.loadFeed(true, 1);
  assert.match(grid.innerHTML, /feed-skeleton/);
  a.requests[0].fail();
  await first;
  assert.match(grid.innerHTML, /grid-retry/);
  assert.equal(a.get("refreshBtn").disabled, false);
  const second = retry.onclick();
  assert.equal(a.requests[1].url, a.requests[0].url);
  a.requests[1].reply({ items: [{ aid: "2" }] });
  await second;
  assert.equal(grid.children[0].children[0].dataset.aid, "2");
  assert.equal(a.get("refreshBtn").disabled, false);
});

test("feed pagination deduplicates numeric and string IDs until a successful refresh", async () => {
  const a = setup();
  async function load(reset, ids, next_idx) {
    const request = a.loadFeed(reset);
    a.requests.at(-1).reply({ items: ids.map(aid => ({ aid })), next_idx });
    await request;
  }
  await load(true, [1, "1", 2], 20);
  await load(false, ["2", 3, "3"], 40);
  await load(false, [3], 60);
  assert.equal(a.state.feedIdx, 60);
  assert.deepEqual(Array.from(a.state.feedCache, item => item.aid), [1, 2, 3]);
  assert.deepEqual(a.get("videoGrid").children.flatMap(batch => batch.children.map(c => c.dataset.aid)), [1, 2, 3]);
  await load(true, [2, 1], 10);
  assert.deepEqual(Array.from(a.state.feedCache, item => item.aid), [2, 1]);
});

test("a failed first page leaves the loading state and allows retry", async () => {
  const a = setup();
  const search = a.loadSearch(true);
  a.requests[0].fail();
  await search;
  assert.match(a.get("videoGrid").innerHTML, /刷新重试/);
  const retry = a.loadSearch(true);
  a.requests[1].reply({ items: [{ aid: "retry" }] });
  await retry;
  assert.equal(a.get("videoGrid").children[0].children[0].dataset.aid, "retry");
});

test("closing the player before connection prevents late playback", async () => {
  const a = setup();
  const pending = a.openLivePlayer("456");
  a.closeLivePlayer();
  a.requests[0].reply(room("456"));
  await pending;
  assert.equal(a.get("liveVideo").src, undefined);
  assert.equal(a.requests.length, 1);
  assert.equal(a.timers.size, 0);
});

test("a late playback response cannot replace the next room after reopening", async () => {
  const a = setup();
  const old = a.openLivePlayer("1");
  a.closeLivePlayer();
  const current = a.openLivePlayer("2");
  a.requests[1].reply(room("2"));
  await current;
  a.requests[0].reply(room("1"));
  await old;
  assert.equal(a.state.liveRoomId, "2");
  assert.equal(a.timers.size, 1);
});

const detail = (aid, cid) => ({ aid, cid, title: "video " + aid });
const video = (url) => ({ url: "/proxy/video?url=" + url });
const tick = () => new Promise(setImmediate);

test("returning before the next video loads ignores its late detail response", async () => {
  const a = setup();
  const initial = a.openPlayer("1");
  a.requests[0].reply(detail("1", "11"));
  await initial;
  const pending = a.openPlayer("2", "", "22", true);
  const late = a.requests.at(-1);
  a.handlePlayerBack();
  a.requests.at(-1).reply(detail("1", "11"));
  await tick();
  late.reply(detail("2", "22"));
  await pending;
  assert.equal(a.state.playerAid, "1");
  assert.equal(a.get("playerTitle").textContent, "video 1");
  assert.equal(a.state.playerStack.length, 0);
});

test("retrying a failed video detail keeps the original return destination", async () => {
  const a = setup();
  const first = a.openPlayer("1");
  a.requests[0].reply(detail("1", "11"));
  await first;
  const second = a.openPlayer("2", "", "22", true);
  a.requests.at(-1).fail();
  await second;
  assert.equal(a.get("playerErrorTitle").textContent, "视频信息加载失败");
  const retry = a.get("playerRetryBtn").onclick();
  a.requests.at(-1).reply(detail("2", "22"));
  await retry;
  assert.equal(a.get("playerRetryBtn").onclick, null);
  assert.equal(a.get("playerTitle").textContent, "video 2");
  assert.equal(a.state.playerStack.length, 1);
  assert.equal(a.state.playerStack[0].aid, "1");
});

test("stream retry reuses pending metadata and a failed quality switch keeps the video", async () => {
  const a = setup();
  Object.assign(a.state, { playerOpen: true, playerAid: "1", playerCid: "11" });
  const first = a.loadMainVideoStream("1", "11", 21, true);
  streamsFor(a)[0].fail();
  await first;
  assert.equal(a.get("playerErrorTitle").textContent, "暂时无法播放");
  const before = a.requests.length;
  const retry = a.get("playerRetryBtn").onclick();
  assert.equal(a.requests.length, before + 1);
  streamsFor(a)[1].reply(video("source"));
  await retry;
  const change = a.loadMainVideoStream("1", "11", 31, false);
  streamsFor(a)[2].fail();
  await change;
  assert.match(a.get("mainVideo").src, /source$/);
  assert.equal(a.get("playerRetryBtn").onclick, null);
});

test("a late part cannot replace the active video or its danmaku", async () => {
  const a = setup();
  const shown = [];
  a.setMainDanmaku({ clear() {}, load(items) { shown.push(items[0]); } });
  Object.assign(a.state, { playerOpen: true, playerAid: "1", playerCid: "11" });
  const first = a.loadMainVideoStream("1", "11");
  a.state.playerCid = "12";
  const second = a.loadMainVideoStream("1", "12");
  const streams = a.requests.filter(r => r.url.startsWith("/api/playurl?"));
  const comments = a.requests.filter(r => r.url.startsWith("/api/danmaku?"));
  streams[1].reply(video("part2"));
  comments[1].reply({ items: ["new"] });
  await second;
  streams[0].reply(video("part1"));
  comments[0].reply({ items: ["old"] });
  await first;
  assert.deepEqual(shown, ["new"]);
  assert.match(a.get("mainVideo").src, /part2$/);
});

test("repeated quality changes on one part keep the latest source", async () => {
  const a = setup();
  Object.assign(a.state, { playerOpen: true, playerAid: "1", playerCid: "11" });
  const first = a.loadMainVideoStream("1", "11", 10);
  a.state.quality = 120;
  const second = a.loadMainVideoStream("1", "11", 10);
  a.requests[1].reply(video("4K"));
  await second;
  a.requests[0].reply(video("HD"));
  await first;
  assert.match(a.get("mainVideo").src, /4K$/);
});

test("leaving a video stops playback and never attributes its progress to an unopened video", async () => {
  const a = setup();
  Object.assign(a.state, { playerOpen: true, playerAid: "1", playerCid: "11", loggedIn: true });
  const playing = a.loadMainVideoStream("1", "11");
  streamsFor(a)[0].reply(video("one"));
  await playing;
  a.get("mainVideo").currentTime = 47;
  a.openPlayer("2", "", "22", true);
  assert.equal(a.state.playerStack.at(-1).time, 47);
  assert.equal(a.timers.size, 0);
  assert.equal(a.get("mainVideo").src, undefined);
  a.closePlayer();
  const history = a.requests.filter(r => r.url === "/api/history/report").map(r => r.body);
  assert.equal(history.at(-1).aid, "1");
  assert.equal(history.at(-1).progress, 47);
});

test("a regular video requests playback first, then side content once, ignoring stale results", async () => {
  const a = setup();
  const open = a.openPlayer("1");
  assert.match(a.requests[0].url, /brief=1/);
  a.requests[0].reply(detail("1", "11"));
  await open;
  assert.match(a.requests[1].url, /^\/api\/playurl\?/);
  const extras = () => a.requests.filter(r => /^\/api\/video\/(tags|related)\?/.test(r.url));
  assert.equal(extras().length, 0);
  streamsFor(a)[0].reply(video("one"));
  await tick();
  a.get("mainVideo").loadeddata();
  a.fire(1000);
  assert.equal(extras().length, 2);
  const next = a.openPlayer("2");
  a.requests.at(-1).reply(detail("2", "22"));
  await next;
  a.fire(1000);
  assert.equal(extras().length, 4);
  for (const i of [2, 0]) {
    const name = i ? "current" : "stale";
    for (const req of extras().slice(i, i+2)) req.reply({tags:[name], related:[{title:name}]});
    await tick();
  }
  assert.match(a.get("playerRelatedPanel").innerHTML, /current/);
  assert.equal(a.get("playerTagsBar").children[0].textContent, "# current");
});

test("interactive video keeps the latest story choice", async () => {
  const a = setup();
  Object.assign(a.state, { playerOpen: true, playerAid: "1", playerCid: "11" });
  const first = a.initSteinVideo("1", "11", 10);
  const second = a.loadSteinEdge("2", "12");
  a.requests[1].reply({ edge_id: 2 });
  await second;
  a.requests[0].reply({ edge_id: 1 });
  await first;
  assert.equal(a.state.playerCid, "12");
});

test("clearing a media source invalidates pending metadata callbacks", () => {
  const a = setup();
  const v = a.get("mainVideo");
  v.removeEventListener = () => {};
  v.currentTime = 0;
  a.setMediaSource(v, null, video("one"), 45);
  a.clearMediaSource(v, null);
  v.loadedmetadata();
  assert.equal(v.currentTime, 0);
  assert.equal(v.paused, true);
});

const picture = { name: "image.png", type: "image/png", size: 100 };

test("a failed local image read releases the upload slot and allows retry", async () => {
  const a = setup();
  a.state.loggedIn = true;
  a.uploadCommentFiles("main", [picture]);
  a.readers[0].onerror?.();
  assert.equal(a.hasUploadingCommentImages("main"), false);
  a.uploadCommentFiles("main", [picture]);
  const retry = a.readers[1].onload();
  a.requests[0].reply({ img_src: "ok.png" });
  await retry;
  assert.equal(a.getReadyCommentDraftImages("main")[0].img_src, "ok.png");
});

test("a cleared attachment is not uploaded when its local read completes", () => {
  const a = setup();
  a.state.loggedIn = true;
  a.uploadCommentFiles("story", [picture]);
  a.clearCommentDraftImages("story");
  a.readers[0].onload();
  assert.equal(a.requests.length, 0);
});

test("oversized comment images are rejected before reading the file", () => {
  const a = setup();
  a.state.loggedIn = true;
  a.uploadCommentFiles("main", [{ ...picture, size: 20 * 1024 * 1024 + 1 }]);
  assert.equal(a.readers.length, 0);
  assert.equal(a.hasUploadingCommentImages("main"), false);
});

const episode = n => ({ aid: 100 + n, cid: 200 + n, ep_id: 300 + n, title: String(n) });
const season = n => ({ season_id: String(n), title: "season " + n, episodes: [episode(1), episode(2)] });
const streamsFor = a => a.requests.filter(r => r.url.startsWith("/api/playurl?"));

test("switching anime categories supersedes the previous page and keeps the new page counter", async () => {
  const a = setup();
  Object.assign(a.state, { view: "anime", animeTab: "bangumi" });
  const first = a.loadAnimeIndex(true);
  a.state.animeTab = "guochuang";
  const current = a.loadAnimeIndex(true);
  assert.match(a.requests[1].url, /season_type=4/);
  a.requests[1].reply({ items: [{ title: "current" }], has_next: true });
  await current;
  a.requests[0].reply({ items: [{ title: "previous" }] });
  await first;
  assert.match(a.get("videoGrid").children[0].children[0].innerHTML, /current/);
  assert.equal(a.state.animePage, 2);
  assert.equal(a.state.animeHasMore, true);
});

test("switching away from an anime timeline keeps the current grid", async () => {
  const a = setup();
  Object.assign(a.state, { view: "anime", animeTab: "timeline" });
  const pending = a.loadAnimeTimeline();
  a.switchView("popular");
  a.requests[1].reply({ items: [{ aid: "popular" }] });
  await tick();
  a.requests[0].reply({ days: [{ episodes: [] }] });
  await pending;
  assert.equal(a.get("videoGrid").children[0].children[0].dataset.aid, "popular");
});

test("rapid season changes ignore a late response and honor the selected episode", async () => {
  const a = setup();
  const old = a.openAnimePlayer("1");
  const current = a.openAnimePlayer("2", "302");
  a.requests[1].reply(season(2));
  await current;
  a.requests[0].reply(season(1));
  await old;
  assert.equal(a.state.playerSeasonId, "2");
  assert.equal(a.state.playerEpId, "302");
  assert.equal(streamsFor(a).length, 1);
  assert.match(streamsFor(a)[0].url, /ep_id=302/);
});

test("auto-next keeps episode identity across reordered responses and quality changes", async () => {
  const a = setup();
  const open = a.openAnimePlayer("1");
  a.requests[0].reply(season(1));
  await open;
  assert.equal(a.tryPlayNextAnimeEpisode(), true);
  assert.equal(a.tryPlayNextAnimeEpisode(), false);
  const [first, second] = streamsFor(a);
  assert.match(first.url, /ep_id=301/);
  assert.match(second.url, /ep_id=302/);
  second.reply(video("new"));
  await tick();
  first.reply(video("old"));
  await tick();
  assert.match(a.get("mainVideo").src, /new$/);
  const quality = a.loadMainVideoStream("102", "202", 7, false);
  const req = streamsFor(a).at(-1);
  assert.match(req.url, /ep_id=302/);
  req.reply(video("hd"));
  await quality;
  assert.match(a.get("mainVideo").src, /hd$/);
  assert.equal(a.timers.size, 1);
});

test("back from a regular video restores the anime episode and playback position", async () => {
  const a = setup();
  const open = a.openAnimePlayer("7", "302");
  a.requests[0].reply(season(7));
  await open;
  streamsFor(a)[0].reply(video("anime"));
  await tick();
  const v = a.get("mainVideo");
  v.currentTime = 54;
  v.duration = 500;
  v.removeEventListener = () => {};
  const other = a.openPlayer("99");
  const late = a.requests.at(-1);
  const back = a.handlePlayerBack();
  assert.match(a.requests.at(-1).url, /anime\/season\?season_id=7/);
  a.requests.at(-1).reply(season(7));
  await back;
  late.reply(detail("99", "990"));
  await other;
  v.currentTime = 0;
  streamsFor(a).at(-1).reply(video("restored"));
  await tick();
  v.loadedmetadata();
  assert.equal(v.currentTime, 54);
  assert.equal(a.state.playerEpId, "302");
  assert.equal(a.state.playerIsAnime, true);
});

test("a late BGM response cannot overwrite the music on the next short video", async () => {
  const a = setup();
  const items = [detail("1", "11"), detail("2", "22")];
  Object.assign(a.state, { view: "story", storyList: items, storyIndex: 0 });
  const old = a.runStoryMusicRecognition(items[0], null, 0);
  a.state.storyIndex = 1;
  const current = a.runStoryMusicRecognition(items[1], null, 0);
  a.requests[1].reply({ found: true, title: "next song" });
  await current;
  a.requests[0].reply({ found: true, title: "old song" });
  await old;
  assert.equal(a.get("storyMusicText").textContent, "next song");
});

test("the packaged music recognizer generates a signature from synthetic PCM", () => {
  const context = { window: {}, btoa };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../static/music_recog.js"), "utf8"), context);
  const pcm = Int16Array.from({ length: 80000 }, (_, i) =>
    Math.round(14000 * Math.sin(i * (0.08 + i / 300000)) + 2000 * Math.sin(i / 3)));
  const sig = context.window.BiliMusicRecognizer.generateSignature(pcm);
  assert.match(sig.uri, /^data:audio\/vnd\.shazam\.sig;base64,/);
  assert.ok(sig.peaks > 0);
  assert.ok(Math.abs(sig.samplems - 5000) < 10);
});

function storySetup() {
  const a = setup();
  const items = Array.from({ length: 12 }, (_, i) => ({ aid: String(i + 1) }));
  Object.assign(a.state, { view: "story", storyList: items, storyIndex: 0, storyAutoMusic: true });
  const video = a.getStoryVideo();
  Object.assign(video, { readyState: 4, currentTime: 5, duration: 60, paused: false, playbackRate: 1,
    src: "active", videoWidth: 720, buffered: { length: 1, start: () => 0, end: () => 10 } });
  a.get("storyCommentDrawer").classList.contains = () => true;
  return { ...a, items, video };
}

test("late interactions on a previous story never change the next video or uploader", async () => {
  const a = storySetup();
  a.bindStoryReactions();
  a.state.storyUpMid = "101";
  const buttons = ["storyLikeBtn", "storyCoinBtn", "storyTripleBtn", "storyWatchLaterBtn", "storyFollowBtn"];
  const pending = buttons.map(id => a.get(id).click());
  assert.deepEqual(a.requests.map(r => r.body.aid || r.body.fid), ["1", "1", "1", "1", "101"]);
  a.state.storyIndex = 1;
  a.state.storyUpMid = "102";
  const writes = [];
  for (const id of [...buttons, "storyFavBtn"]) {
    a.get(id).classList.toggle = a.get(id).classList.add = () => writes.push(id);
  }
  a.requests.forEach(r => r.reply({}));
  await Promise.all(pending);
  assert.deepEqual(writes, []);
  assert.equal(a.state.storyFollowing, false);
  assert.equal(a.get("toastContainer").children.length, 0);
});

test("a delayed initial story status preserves successful interactions and fills untouched fields", async () => {
  const a = storySetup();
  a.bindStoryReactions();
  Object.assign(a.state, { loggedIn:true, storyUpMid:"101" });
  const selected = {};
  for (const id of ["storyLikeBtn", "storyFavBtn", "storyCoinBtn"]) {
    a.get(id).classList.toggle = (_, value) => { selected[id] = value; };
  }
  const status = a.loadStoryUserStatus("1", "101");
  const like = a.get("storyLikeBtn").click();
  const follow = a.get("storyFollowBtn").click();
  a.requests[1].reply({});
  a.requests[2].reply({});
  await Promise.all([like, follow]);
  a.requests[0].reply({liked:false, coins:1, favoured:true, following:false});
  await status;
  assert.deepEqual(selected, {storyLikeBtn:true, storyFavBtn:true, storyCoinBtn:true});
  assert.equal(a.state.storyFollowing, true);
  const unfollow = a.get("storyFollowBtn").click();
  assert.deepEqual(a.requests[3].body, {fid:"101", act:2});
  a.requests[3].reply({});
  await unfollow;
  assert.equal(a.state.storyFollowing, false);
});

test("stale favorite lists and saves cannot overwrite a replacement dialog or star another story", async () => {
  const a = storySetup();
  a.bindStoryReactions();
  a.state.loggedIn = true;
  const star = a.get("storyFavBtn");
  const writes = [];
  star.classList.toggle = (_, value) => writes.push(value);
  const first = star.click();
  a.closeFavModal();
  const second = star.click();
  await a.saveFavModal();
  assert.equal(a.requests.length, 2);
  a.requests[1].reply({folders:[{id:2,title:"current"}]});
  await second;
  a.requests[0].reply({folders:[{id:1,title:"stale",fav_state:1}]});
  await first;
  const list = a.get("favFolderList");
  assert.match(list.innerHTML, /current/);
  list.querySelectorAll = () => [{value:"2"}];
  const save = a.saveFavModal();
  await a.saveFavModal();
  assert.equal(a.requests.length, 3);
  assert.deepEqual(a.requests[2].body, {aid:"1", add_media_ids:"2", del_media_ids:""});
  a.closeFavModal();
  a.state.storyIndex = 1;
  const third = star.click();
  a.requests[2].reply({});
  await save;
  assert.deepEqual(writes, []);
  a.requests[3].reply({folders:[{id:2,title:"next"}]});
  await third;
  const currentSave = a.saveFavModal();
  a.requests[4].reply({});
  await currentSave;
  assert.deepEqual(writes, [true]);
});

test("an empty story screen allows retries after errors and empty responses", async () => {
  const a = storySetup();
  a.state.storyList = [];
  const initial = a.loadStoryBatch("12", true);
  a.requests[0].fail();
  await initial;
  const retry = a.get("storyRetryBtn");
  assert.equal(a.get("storyErrorTitle").textContent, "短视频加载失败");
  const second = retry.onclick();
  assert.match(a.requests[1].url, /^\/api\/story\?aid=12&/);
  assert.equal(retry.onclick, null);
  a.requests[1].reply({items:[]});
  await second;
  assert.equal(a.get("storyErrorTitle").textContent, "暂无短视频");
  const third = retry.onclick();
  a.requests[2].reply({items: a.items});
  await third;
  assert.equal(retry.onclick, null);
  assert.equal(a.get("storyCounter").textContent, "1 / 12");
  assert.equal(streamsFor(a).length, 1);
});

test("story playback retry requests the failed clip and is discarded on a switch", async () => {
  const a = storySetup();
  const open = a.playCurrentStory();
  streamsFor(a)[0].fail();
  await open;
  assert.equal(a.get("storyErrorTitle").textContent, "暂时无法播放");
  const retry = a.get("storyRetryBtn");
  const second = retry.onclick();
  assert.equal(retry.onclick, null);
  assert.match(streamsFor(a)[1].url, /^\/api\/playurl\?aid=1&/);
  a.state.storyIndex = 1;
  a.playCurrentStory();
  streamsFor(a)[1].fail();
  await second;
  assert.equal(retry.onclick, null);
});

test("a feed story starts its video first and keeps metadata from its own queue", async () => {
  const a = storySetup();
  const open = a.loadStoryBatch("42", true, {aid:"42", cid:"73", title:"brief"});
  assert.equal(a.requests.length, 1);
  assert.match(a.requests[0].url, /^\/api\/playurl\?aid=42&cid=73/);
  a.fire(140);
  await tick();
  assert.match(a.requests[1].url, /^\/api\/story\?aid=42&/);
  a.requests[1].reply({items:[{aid:"42",owner:{name:"author"},stat:{like:99}}, ...a.items]});
  await open;
  assert.equal(a.get("storyUpName").textContent,"@author");
  assert.equal(a.get("storyLikeNum").textContent,"99");
  assert.equal(a.state.storyList.length, a.items.length + 1);
  assert.equal(a.state.storyFetching, false);
});

test("superseded story batches cannot release or replace a newer queue", async () => {
  const a = storySetup();
  const first = a.loadStoryBatch("1", true, a.items[0]);
  a.fire(140);
  await tick();
  const old = a.requests.at(-1);
  const next = a.loadStoryBatch("2", true, a.items[1]);
  old.reply({items:[{aid:"old"}]});
  await first;
  assert.equal(a.state.storyFetching, true);
  assert.equal(a.state.storyList.length, 1);
  assert.equal(a.state.storyList[0].aid, "2");
  a.state.view = "feed";
  a.fire(140);
  await next;
  assert.equal(a.state.storyFetching, false);
  assert.equal(a.requests.filter(r => r.url.startsWith("/api/story?")).length, 1);
});

test("a repeated story batch stops automatic refills and late results stay off other views", async () => {
  const a = storySetup();
  a.state.storyList = [a.items[0]];
  const first = a.loadStoryBatch("1");
  a.requests[0].reply({items:[a.items[0]]});
  await first;
  a.fire(180);
  assert.equal(a.requests.length,1);
  const retry = a.loadStoryBatch("1");
  a.state.view = "feed";
  a.requests[1].reply({items:[a.items[1]]});
  await retry;
  assert.equal(a.state.storyFetching, false);
  assert.equal(a.state.storyList.length,1);
});

test("only contiguous playback time counts for preloading and auto music", () => {
  const a = storySetup();
  const {video, items} = a;
  let end = 5.2;
  video.buffered = { length: 2, start: i => i ? 25 : 0, end: i => i ? 60 : end };
  video.playbackRate = 2;
  a.preloadUpcomingStories();
  a.initStoryMusicForItem(items[0], null, 0);
  a.fire(600);
  a.fire(1800);
  assert.equal(a.requests.length, 0);
  end = 8;
  video.seeking = true;
  a.flushStoryWork();
  assert.equal(a.requests.length, 0);
  video.seeking = false;
  a.flushStoryWork();
  assert.equal(a.requests.length, 1);
  assert.match(a.requests[0].url, /playurl\?aid=2/);
  end = 17;
  a.flushStoryWork();
  assert.match(a.requests[1].url, /music\?aid=1/);
  end = 22;
  a.flushStoryWork();
  a.flushStoryWork();
  assert.equal(a.requests.length, 3);
  assert.match(a.requests[2].url, /playurl\?aid=3/);
});

test("preload waits through a pause, then a fully buffered short clip can warm its neighbor", async () => {
  const a = storySetup();
  a.preloadUpcomingStories();
  a.video.paused = true;
  a.requests[0].reply({url:"next", mode:"mp4"});
  await tick();
  const next = a.get("storyVideoAlt");
  assert.equal(next.src, undefined);
  a.video.paused = false;
  a.video.currentTime = 9.9;
  a.video.duration = 10;
  a.flushStoryWork();
  assert.match(next.src, /url=next/);
});

test("swiping before the next DASH frame arrives keeps the same decoder and request", async () => {
  const a = storySetup();
  const players = [];
  function MediaPlayer() {
    return { create() {
      const dp = { settings: [], updateSettings(s) { this.settings.push(s.streaming.buffer); },
        on() {}, initialize() {}, reset() { this.resetCalled = true; }, play() {} };
      players.push(dp);
      return dp;
    }};
  }
  MediaPlayer.events = {ERROR:"error"};
  a.window.dashjs = {MediaPlayer};
  a.preloadUpcomingStories();
  a.requests[0].reply({aid:"2", url:"next", mode:"dash", mpd_url:"/next.mpd", quality:120});
  await tick();
  const next = a.get("storyVideoAlt");
  next.readyState = 1;
  const gen = next.dataset.mediaGen;
  a.stepStory(1);
  a.fire(300);
  await tick();
  assert.equal(players.length, 1);
  assert.equal(players[0].resetCalled, undefined);
  assert.equal(a.getStoryVideo(), next);
  assert.equal(next.dataset.mediaGen, gen);
  assert.equal(players[0].settings[0].bufferTimeAtTopQualityLongForm, 4);
  assert.equal(players[0].settings.at(-1).bufferTimeAtTopQuality, 32);
  a.fire(650);
  const fallback = a.requests.find(r => r.url.includes("force_mp4=1"));
  assert.ok(fallback);
  next.readyState = 4;
  fallback.reply({url:"fallback"});
  await tick();
  assert.equal(next.dataset.mediaGen, gen, "late fallback must not restart recovered playback");
});

test("obsolete preloads cannot remove a replacement or prefetch the active story", async () => {
  const a = storySetup();
  a.preloadStoryItem(a.items[1], true);
  a.storyPreloadCache.clear();
  a.preloadStoryItem(a.items[1], true);
  a.requests[0].fail();
  await tick();
  assert.ok(a.storyPreloadCache.has("2"));
  a.state.storyIndex = 1;
  a.requests[1].reply({url:"current"});
  await tick();
  assert.equal(a.requests.length, 2);
});

test("sparse danmaku sleep between cues and wake up on timeupdate and loop", () => {
  const frames = new Set();
  const context = {window:{addEventListener() {}}, requestAnimationFrame(fn) {frames.add(fn); return fn;},
    cancelAnimationFrame(fn) {frames.delete(fn);} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../static/danmaku.js"), "utf8"), context);
  const video = {currentTime:0, paused:false, playbackRate:1, addEventListener(k,v){this[k]=v;}};
  const canvas = {style:{}, getContext:()=>({setTransform(){}}), getBoundingClientRect:()=>({width:800,height:500})};
  const engine = new context.window.DanmakuEngine(canvas,video);
  let spawned = 0;
  engine._spawn = () => spawned++;
  engine.load([{time:0.2},{time:30}]);
  function frame(t) {
    video.currentTime = t;
    const [fn] = frames;
    frames.delete(fn);
    fn(t*1000);
  }
  frame(0.2);
  assert.equal(frames.size,0);
  video.currentTime = 29.7;
  video.timeupdate();
  frame(30);
  assert.equal(frames.size,0);
  video.currentTime = 0;
  video.timeupdate();
  frame(0.2);
  assert.equal(spawned,3);
});

function finishSlide(a, delta = 1) {
  const card = a.get(delta > 0 ? "storyNextPreview" : "storyPrevPreview");
  card.transitionend({target:card, propertyName:"transform"});
}

test("a committed swipe starts the incoming stream before the transition ends and holds its poster", async () => {
  const a = storySetup();
  const slot = a.get("storyVideoAlt");
  let present;
  slot.requestVideoFrameCallback = fn => { present = fn; };
  a.video.readyState = 1;
  a.items[1].cover = "https://example.com/second.jpg";
  a.stepStory(1);
  a.requests[0].reply({url:"second", mode:"mp4"});
  await tick();
  assert.match(slot.src, /url=second/);
  const gen = slot.dataset.mediaGen;
  assert.equal(a.state.storyIndex, 0);
  assert.equal(a.get("storyNextCover").hidden, false);
  finishSlide(a);
  await tick();
  assert.equal(a.getStoryVideo(), slot);
  assert.equal(slot.dataset.mediaGen, gen);
  const cover = a.get("storyFirstFrameCover");
  assert.match(cover.src, /second.jpg/);
  assert.equal(cover.hidden, false);
  slot.readyState = 3;
  present();
  assert.equal(cover.hidden, true);
});

test("a late frame cannot uncover the following video while its URL is pending", async () => {
  const a = storySetup();
  const slot = a.get("storyVideoAlt");
  let late;
  slot.requestVideoFrameCallback = fn => { late = fn; };
  a.items[1].cover = "https://example.com/2.jpg";
  a.items[2].cover = "https://example.com/3.jpg";
  a.stepStory(1);
  a.requests[0].reply({url:"second", mode:"mp4"});
  await tick();
  finishSlide(a);
  await tick();
  a.stepStory(1);
  finishSlide(a);
  await tick();
  slot.readyState = 3;
  late();
  const cover = a.get("storyFirstFrameCover");
  assert.equal(cover.hidden, false);
  assert.match(cover.src,/3.jpg/);
  a.requests.find(r => r.url.startsWith("/api/playurl?aid=3")).reply({url:"third",mode:"mp4"});
  await tick();
  assert.match(a.getStoryVideo().src, /url=third/);
  assert.equal(a.requests.filter(r => r.url.startsWith("/api/playurl?aid=3")).length,1);
});

test("early URL lookup leaves the decoder idle until the buffer is safe", async () => {
  const a = storySetup();
  a.video.buffered.end = () => 5.5;
  a.preloadUpcomingStories();
  assert.equal(a.requests.length,0);
  a.video.buffered.end = () => 6; // 1 s ahead of the playhead: URL lookup only.
  a.flushStoryWork();
  assert.equal(a.requests.length,1);
  a.requests[0].reply({url:"next",mode:"mp4"});
  await tick();
  assert.equal(a.get("storyVideoAlt").src,undefined);
  a.video.buffered.end = () => 7;
  a.flushStoryWork();
  assert.equal(a.get("storyVideoAlt").src,undefined);
  a.video.buffered.end = () => 9; // 4 s ahead: safe to start the standby decoder.
  a.flushStoryWork();
  assert.match(a.get("storyVideoAlt").src,/url=next/);
});

test("backward swipe also reuses media that was started during the slide", async () => {
  const a = storySetup();
  a.state.storyIndex = 1;
  a.stepStory(-1);
  a.requests[0].reply({url:"previous",mode:"mp4"});
  await tick();
  const slot = a.get("storyVideoPrev");
  assert.match(slot.src,/url=previous/);
  const gen = slot.dataset.mediaGen;
  finishSlide(a,-1);
  await tick();
  assert.equal(a.getStoryVideo(),slot);
  assert.equal(slot.dataset.mediaGen,gen);
});

test("leaving the story view discards a late swipe response", async () => {
  const a = storySetup();
  a.stepStory(1);
  a.state.view="feed";
  a.requests[0].reply({url:"next",mode:"mp4"});
  await tick();
  finishSlide(a);
  await tick();
  assert.equal(a.state.storyIndex,0);
  assert.equal(a.get("storyVideoAlt").src,undefined);
});

test("a stalled guest MP4 switches once to the resolved DASH track without another lookup", async () => {
  const a = storySetup();
  let starts = 0;
  function MediaPlayer() {
    return {create: () => ({ on() {}, updateSettings() {}, initialize() { starts++; } })};
  }
  MediaPlayer.events = {ERROR: "error"};
  a.window.dashjs = {MediaPlayer};
  a.stepStory(1);
  a.requests[0].reply({mode:"mp4", url:"primary", aid:"2", dash_fallback:{
    aid:"2", mode:"dash", mpd_url:"/backup.mpd", quality:32, url:"backup"
  }});
  await tick();
  const slot = a.get("storyVideoAlt");
  Object.assign(slot,{readyState:0,currentTime:0});
  finishSlide(a);
  await tick();
  a.fire(2000);
  assert.equal(starts,1);
  assert.equal(a.getStoryVideo()._playMeta.mode, "dash");
  assert.equal(a.requests.filter(r => r.url.includes("/api/playurl")).length,1);
  assert.equal(a.state.quality,80);
});

test("buffered playback prepares a small prefix before a one-second swipe", async () => {
  const a = storySetup();
  a.video.buffered = { length: 1, start: () => 0, end: () => 14 };
  a.preloadUpcomingStories();
  a.fire(600);
  const third = a.requests.find(r => r.url.includes("aid=3"));
  third.reply({url:"third",mode:"mp4"});
  await tick();
  const prefix = a.requests.find(r => r.url==="/api/prefetch");
  assert.equal(prefix.body.buffered,true);
  assert.equal(prefix.body.video_url,"third");
});

test("switch timings exclude skipped clips from the median", () => {
  const a = setup();
  const summary = a.summarizeStoryTimings([{waitMs:125}, {waitMs:5,ready:true}, {skipped:true,waitMs:-1}]);
  assert.match(summary,/中位数 65 毫秒/);
  assert.match(summary,/1 次在出画前离开/);
});

function rescueSetup() {
  const a = storySetup();
  const players = [];
  function MediaPlayer() {
    return { create() {
      const p = {updateSettings(){},on(){},initialize(){},play(){},reset(){this.closed=true}};
      players.push(p);
      return p;
    }};
  }
  MediaPlayer.events = {ERROR:"error"};
  a.window.dashjs = {MediaPlayer};
  a.primary = a.get("storyVideoAlt");
  a.backup = a.get("storyVideoRescue");
  a.primary.readyState = 0;
  a.primary.currentTime = 0;
  a.players = players;
  a.backup.requestVideoFrameCallback = cb => {a.present = cb;return 1;};
  a.backup.cancelVideoFrameCallback = () => {a.cancelled = true};
  a.preloadUpcomingStories();
  a.requests[0].reply({mode:"dash", aid:"2", cid:"22", url:"dash", mpd_url:"/2.mpd"});
  a.fb = () => a.requests.filter(r => r.url.includes("force_mp4=1"));
  return a;
}

async function pendingRace() {
  const a = rescueSetup();
  await tick();
  a.stepStory(1);
  finishSlide(a);
  await tick();
  assert.equal(a.backup.src,undefined);
  a.fire(650);
  assert.equal(a.fb().length,1);
  a.fb()[0].reply({mode:"mp4",aid:"2",cid:"22",quality:64,url:"rescue"});
  await tick();
  assert.match(a.backup.src,/url=rescue/);
  assert.equal(a.backup.muted,true);
  assert.equal(a.primary.muted,false);
  return a;
}

test("a decoded backup can take over a stalled DASH clip without changing preferences", async () => {
  const a = await pendingRace();
  assert.equal(a.players[0].closed,undefined);
  a.backup.readyState = 3;
  a.present();
  assert.equal(a.getStoryVideo(),a.backup);
  assert.equal(a.primary.muted,true);
  assert.equal(a.backup.muted,false);
  assert.equal(a.players[0].closed,true);
  assert.equal(a.state.quality,80);
  assert.equal(a.fb().length,1);
  a.fire(5000);
  assert.match(a.backup.src,/url=rescue/);
  a.stepStory(1);
  finishSlide(a);
  await tick();
  assert.equal(a.state.storyIndex,2);
});

test("a recovering primary wins without restarting when the backup is already loading", async () => {
  const a = await pendingRace();
  a.primary.readyState = 3;
  a.backup.readyState = 3;
  a.present();
  assert.equal(a.getStoryVideo(),a.primary);
  assert.equal(a.backup.src,undefined);
  assert.equal(a.players[0].closed,undefined);
  assert.equal(a.cancelled,true);
});

test("a cancelled video frame callback cannot take over after another swipe", async () => {
  const a = await pendingRace();
  a.stepStory(1);
  a.backup.readyState = 3;
  a.present();
  assert.equal(a.getStoryVideo(),a.primary);
  assert.equal(a.cancelled,true);
  assert.equal(a.backup.src,undefined);
});

test("a backup failure leaves the original decoder attached", async () => {
  const a = await pendingRace();
  a.backup.error();
  assert.equal(a.backup.src,undefined);
  assert.equal(a.getStoryVideo(),a.primary);
  assert.equal(a.players[0].closed,undefined);
});

test("slow standby prepares one prefix and reuses the same backup lookup at swipe time", async () => {
  const a = rescueSetup();
  a.video.buffered = { length: 1, start: () => 0, end: () => 14 };
  await tick();
  a.fire(2200);
  assert.equal(a.fb().length,1);
  a.fb()[0].reply({mode:"mp4",aid:"2",url:"rescue"});
  await tick();
  assert.equal(a.requests.filter(r=>r.url==="/api/prefetch" && r.body.video_url==="rescue").length,1);
  a.stepStory(1);
  finishSlide(a);
  await tick();
  a.fire(650);
  await tick();
  assert.equal(a.fb().length,1);
  assert.match(a.backup.src,/url=rescue/);
});

test("a primed DASH swipe never requests fallback media", async () => {
  const a = rescueSetup();
  a.video.buffered = { length: 1, start: () => 0, end: () => 14 };
  await tick();
  Object.assign(a.primary,{readyState:4,videoWidth:600});
  a.primary.dataset.framePrimed="1";
  a.fire(2200);
  a.stepStory(1);
  a.fire(300);
  await tick();
  a.fire(650);
  assert.equal(a.fb().length,0);
  assert.equal(a.getStoryVideo(),a.primary);
});

test("an explicit pause cancels startup recovery even if a backup frame arrives later", async () => {
  const a = await pendingRace();
  a.pauseStoryByUser(a.primary);
  a.backup.readyState = 4;
  a.present();
  assert.equal(a.getStoryVideo(),a.primary);
  assert.equal(a.primary.paused,true);
  assert.equal(a.backup.src,undefined);
});

async function delayedSeek() {
  const a = rescueSetup();
  await tick();
  a.stepStory(1);
  finishSlide(a);
  await tick();
  a.primary.seeking = true;
  a.fire(650);
  await tick();
  assert.equal(a.backup.src,undefined);
  a.primary.seeking = false;
  return a;
}

test("a transient seek at 650ms still permits recovery before the long watchdog", async () => {
  const a = await delayedSeek();
  a.fire(1400);
  assert.equal(a.fb().length,1);
  a.fb()[0].reply({mode:"mp4",aid:"2",cid:"22",quality:64,url:"rescue"});
  await tick();
  assert.match(a.backup.src,/url=rescue/);
  a.backup.readyState = 3;
  a.present();
  assert.equal(a.getStoryVideo(),a.backup);
});

test("the delayed recheck respects pause, playback, new sources and swipes", async () => {
  for (const change of [
    a => a.pauseStoryByUser(a.primary),
    a => { a.primary.readyState = 3; },
    a => { a.primary.dataset.mediaGen = "changed"; },
    a => a.stepStory(1),
  ]) {
    const a = await delayedSeek();
    change(a);
    a.fire(1400);
    await tick();
    assert.equal(a.backup.src,undefined);
  }
});

test("the second check shares a pending fallback lookup", async () => {
  const a = rescueSetup();
  await tick();
  a.stepStory(1);
  finishSlide(a);
  await tick();
  a.fire(650);
  a.fire(1400);
  assert.equal(a.fb().length,1);
  a.fb()[0].reply({mode:"mp4",aid:"2",cid:"22",quality:64,url:"rescue"});
  await tick();
  assert.match(a.backup.src,/url=rescue/);
  assert.equal(a.cancelled, undefined);
});

test("network settings distinguish the active connection from the next launch", async () => {
  const a = setup();
  a.initNetworkSettings();
  assert.equal(a.requests[0].url,"/api/network/config");
  a.requests[0].reply({active:false,use_system_proxy:false});
  await tick();
  const btn = a.get("setProxySwitch");
  assert.equal(btn["aria-checked"],"false");
  const save = btn.click();
  assert.equal(btn.disabled,true);
  assert.equal(a.requests[1].body.use_system_proxy,true);
  a.requests[1].reply({active:false,use_system_proxy:true});
  await save;
  assert.equal(btn["aria-checked"],"true");
  assert.match(a.get("setProxyDesc").textContent,/当前直连.*重新打开.*使用系统代理/);
});

test("downloads stop polling when idle and coalesce manual refreshes during a request", async () => {
  const a = setup();
  a.state.view = "downloads";
  const pending = a.refreshDownloadsView();
  a.refreshDownloadsView();
  a.refreshDownloadsView();
  assert.equal(a.requests.length, 1);
  a.requests[0].reply({ active_count: 1, tasks: [{ id: "a", status: "queued" }] });
  await tick();
  assert.equal(a.requests.length, 2);
  a.requests[1].reply({ active_count: 0, tasks: [] });
  await pending;
  assert.match(a.get("dlTaskList").innerHTML, /暂无下载任务/);
  a.fire(800);
  assert.equal(a.requests.length, 2);
  assert.equal(a.timers.size, 0);
});

test("background downloads retry transient failures and notify completion once without rendering the list", async () => {
  const a = setup();
  a.state.view = "feed";
  const task = { id: "a", title: "example", status: "downloading" };
  const done = { active_count: 0, tasks: [{ ...task, status: "done" }] };
  const first = a.refreshDownloadsView();
  a.requests[0].reply({ active_count: 1, tasks: [task] });
  await first;
  assert.equal(a.get("dlNavBadge").textContent, "1");
  a.fire(800);
  a.fire(800);
  assert.equal(a.requests.length, 2);
  a.requests[1].fail();
  await tick();
  a.fire(2400);
  a.requests[2].reply(done);
  await tick();
  assert.equal(a.get("dlTaskList").innerHTML, undefined);
  assert.equal(a.get("toastContainer").children[0].textContent, "下载完成：example");
  a.fire(800);
  assert.equal(a.requests.length, 3);
  a.state.view = "downloads";
  const visible = a.refreshDownloadsView();
  a.requests[3].reply(done);
  await visible;
  assert.match(a.get("dlTaskList").innerHTML, /example/);
  assert.equal(a.get("toastContainer").children.length, 1);
});

test("download options and start responses belong to the modal that requested them", async () => {
  const a = setup();
  a.bindDownloadEvents();
  const options = (cid, qn) => ({ cid, options: [{ label: String(qn), qn, mode: "video" }] });
  const old = a.openDownloadModal({ aid: "1", cid: "11", ep_id: "" });
  a.closeDownloadModal();
  const current = a.openDownloadModal({ aid: "2", cid: "22", ep_id: "" });
  a.requests[1].reply(options("22", 80));
  await current;
  a.requests[0].reply(options("11", 16));
  await old;
  const start = a.get("dlModalStartBtn").click();
  assert.equal(a.requests[2].body.cid, "22");
  assert.equal(a.requests[2].body.qn, 80);
  a.closeDownloadModal();
  const next = a.openDownloadModal({ aid: "2", cid: "23", ep_id: "" });
  a.requests[2].reply({ id: "fast", title: "part 1" });
  await start;
  assert.equal(a.requests[4].url, "/api/download/list");
  a.requests[4].reply({ active_count: 0, tasks: [{ id: "fast", title: "part 1", status: "done" }] });
  a.requests[3].reply(options("23", 64));
  await next;
  assert.equal(a.get("toastContainer").children[1].textContent, "下载完成：part 1");
  assert.equal(a.get("dlModalStartBtn").disabled, false);
  assert.match(a.get("dlModalQualities").children[0].innerHTML, /64/);
});

test("QR responses cannot replace a newer code or restart polling after closing", async () => {
  const a = setup();
  a.window.renderQRCodeSVG = url => url;
  const old = a.generateQr();
  const current = a.generateQr();
  a.requests[1].reply({ url: "new", auth_code: "new" });
  await current;
  a.requests[0].reply({ url: "old", auth_code: "old" });
  await old;
  assert.equal(a.get("qrBox").innerHTML, "new");
  const last = a.generateQr();
  a.closeLoginModal();
  a.requests[2].reply({ url: "late", auth_code: "late" });
  await last;
  a.fire(2000);
  assert.equal(a.state.qrTimer, null);
  assert.equal(a.requests.length, 3);
});

test("QR polls never overlap, retry on failure and ignore success for a replaced code", async () => {
  const a = setup();
  a.window.renderQRCodeSVG = url => url;
  const open = a.generateQr();
  a.requests[0].reply({ url: "first", auth_code: "1" });
  await open;
  a.fire(2000);
  a.fire(2000);
  assert.equal(a.requests.length, 2);
  a.requests[1].fail();
  await tick();
  a.fire(2000);
  assert.match(a.requests[2].url, /auth_code=1$/);
  const next = a.generateQr();
  a.requests[3].reply({ url: "second", auth_code: "2" });
  await next;
  a.requests[2].reply({});
  await tick();
  assert.equal(a.requests.length, 4);
  a.fire(2000);
  assert.match(a.requests[4].url, /auth_code=2$/);
  a.requests[4].reply({});
  await tick();
  assert.equal(a.requests[5].url, "/api/status");
  a.requests[5].reply({ logged_in: true, mid: 42 });
  await tick();
  a.fire(450);
  a.fire(2000);
  assert.equal(a.requests.length, 7);
  assert.match(a.requests[6].url, /^\/api\/feed\?.*login_event=1/);
});

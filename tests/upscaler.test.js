const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../static/upscaler.js"), "utf8");

function setup(available = true) {
  const window = { addEventListener() {} };
  vm.runInNewContext(source, { window });
  const counts = { contexts: 0, shaders: 0, draws: 0 };
  const gl = new Proxy({
    compileShader() { counts.shaders++; },
    drawArrays() { counts.draws++; },
  }, { get: (target, key) => target[key] ?? (() => true) });
  const canvas = {
    style: {}, classList: { add() {}, remove() {} },
    getContext() { counts.contexts++; return available ? gl : null; },
  };
  const video = {
    parentElement: { getBoundingClientRect: () => ({ width: 800, height: 450 }) },
    readyState: 2, videoWidth: 640, videoHeight: 360,
    requestVideoFrameCallback(fn) { assert.equal(this.next, null); this.next = fn; return 0; },
    cancelVideoFrameCallback() { this.next = null; },
    frame() { const fn = this.next; this.next = null; fn(); },
    next: null,
  };
  return { player: new window.VideoUpscaler(canvas, video), video, counts };
}

test("only the first active WebGL mode allocates a context and compiles shaders", () => {
  const { player, video, counts } = setup();
  player.setMode("off");
  player.setMode("rtx_vsr");
  player.resize(true);
  assert.equal(counts.contexts, 0);
  player.setMode("cas_std");
  assert.deepEqual(counts, { contexts: 1, shaders: 2, draws: 1 });
  player.setMode("cas_high");
  player.setMode("off");
  assert.equal(video.next, null);
  player.setMode("anime");
  assert.deepEqual(counts, { contexts: 1, shaders: 2, draws: 3 });
});

test("a suspended first activation waits for resume and draws a resized frame once", () => {
  const { player, video, counts } = setup();
  player.setSuspended(true);
  player.setMode("cas_std");
  const incoming = { ...video, readyState: 0, videoWidth: 0, videoHeight: 0 };
  player.setVideo(incoming);
  assert.equal(counts.contexts, 0);
  player.setSuspended(false);
  assert.equal(counts.draws, 0);
  assert.equal(video.next, null);
  Object.assign(incoming, { readyState: 2, videoWidth: 360, videoHeight: 640 });
  incoming.frame();
  assert.equal(counts.draws, 1);
  Object.assign(incoming, { videoWidth: 1280, videoHeight: 720 });
  incoming.frame();
  assert.equal(counts.draws, 2);
});

test("unavailable WebGL stays disabled across mode changes and resumes", () => {
  const { player, video, counts } = setup(false);
  player.setMode("cas_std");
  player.setSuspended(true);
  player.setSuspended(false);
  player.setMode("anime");
  assert.deepEqual(counts, { contexts: 1, shaders: 0, draws: 0 });
  assert.equal(video.next, null);
});

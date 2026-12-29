// Exercise the exact signed-in bridge with a deterministic clock and no network.
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const bridge = readFileSync(__dirname + "/../ui/site-player.js", "utf8");
function scenario(prepare = false) {
  let time = 1000,
    poll;
  const messages = [],
    badge = { pathname: "/artist/current" },
    timeline = { textContent: "0:00" };
  const media = {
    currentTime: 0,
    duration: 61,
    paused: prepare,
    preload: "metadata",
    buffered: { length: 1, start: () => 0, end: () => media.seconds || 0 },
    removeEventListener(name) {
      delete this[name + "Listener"];
    },
    ended: false,
    pause() {
      this.paused = true;
    },
    addEventListener(name, handler) {
      this[name + "Listener"] = handler;
    },
  };
  const page = {
    window: { ipc: { postMessage: (s) => messages.push(JSON.parse(s)) } },
    document: {
      querySelector: (selector) => {
        if (selector.startsWith("audio[")) return media;
        if (selector.includes("playbackSoundBadge")) return badge;
        if (selector.includes("timePassed")) return timeline;
        if (selector.includes("Timeline__duration"))
          return { textContent: "1:01" };
        if (selector === ".playControl.playing" && !media.paused)
          return { click: () => media.pause() };
        if (selector === ".playControl") return { click: () => media.pause() };
      },
    },
    URL,
    location: { pathname: badge.pathname },
    performance: { now: () => time },
    job: { prepare, url: "https://soundcloud.com" + badge.pathname },
    setInterval: (fn, delay) => {
      if (delay === 120) poll = fn;
    },
    guestQA: true,
    current: media,
    audioCtx: null,
    transportOutput() {},
    applyAudio() {},
    Date: { now: () => time },
  };
  vm.runInNewContext(bridge, page);
  if (!prepare) page.window.snapTransport({ method: "play" });
  return {
    media,
    badge,
    messages,
    page,
    timeline,
    tick(ms = 120) {
      time += ms;
      poll();
    },
    count: (key) => messages.filter((x) => x.method === key).length,
  };
}
{
  const s = scenario();
  s.tick();
  s.badge.pathname = "/artist/previous";
  s.tick();
  s.tick(800);
  assert.equal(s.count("finish"), 0);
  assert.equal(s.count("error"), 1);
}
{
  const s = scenario();
  s.badge.pathname = "/artist/previous";
  s.tick();
  s.badge.pathname = "/artist/current/";
  s.media.currentTime = 1;
  s.tick();
  assert.equal(s.count("playProgress"), 1);
  assert.equal(s.count("finish"), 0);
  assert.equal(s.count("error"), 0);
  s.media.currentTime = 60.9;
  s.tick();
  s.media.paused = true;
  s.media.currentTime = 0;
  s.tick();
  s.media.endedListener();
  s.tick();
  assert.equal(s.count("finish"), 1);
}
{
  const s = scenario();
  s.media.currentTime = 2;
  s.tick();
  s.media.ended = true;
  s.media.endedListener();
  s.tick();
  assert.equal(s.count("finish"), 0);
  assert.equal(s.count("error"), 1);
}
{
  const s = scenario();
  s.page.current = null;
  s.media.paused = true;
  s.timeline.textContent = "1:01";
  s.tick();
  assert.equal(s.count("finish"), 0);
  s.media.paused = false;
  s.timeline.textContent = "1:00";
  s.tick();
  s.media.paused = true;
  s.timeline.textContent = "0:00";
  s.tick();
  assert.equal(s.count("finish"), 1);
}
{
  const s = scenario();
  s.media.currentTime = 60.8;
  s.tick();
  s.page.window.snapTransport({ method: "pause" });
  s.media.endedListener();
  s.tick();
  assert.equal(s.count("finish"), 0);
}
{
  const s = scenario(true);
  s.badge.pathname = "/artist/previous";
  s.tick();
  assert.equal(s.media.preload, "metadata");
  s.badge.pathname = "/artist/current";
  s.tick();
  assert.equal(s.media.preload, "auto");
  s.media.seconds = 10;
  s.media.progressListener();
  assert.equal(s.media.preload, "none");
  assert.equal(s.messages.length, 0);
  assert.equal(s.media.paused, true);
  s.page.window.snapTransport({ method: "play" });
  assert.equal(s.media.preload, "metadata");
}
console.log("Site bridge: 6 scenarios passed");

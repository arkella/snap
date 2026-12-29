let audioCtx,
  fx,
  fxDest,
  deck,
  cfg = { volume: 0, embedded: true },
  current;
// Both the signed player and the fallback start silent. A late play
// callback from the site must never override a pause from Snap.
let permitted = false,
  requestedLevel = 0;
function enforceOutput(el) {
  const gain = permitted ? requestedLevel : 0;
  if (routed) {
    cfg.volume = gain;
    if (fxDest) {
      fxDest.gain.cancelScheduledValues(audioCtx.currentTime);
      fxDest.gain.value = gain;
    }
  } else {
    cfg.volume = 1;
    if (fxDest && fxDest.gain.value !== 1) fxDest.gain.value = 1;
  }
  if (el) {
    const level = routed && permitted && gain > 0 ? 1 : gain;
    if (Math.abs(el.volume - level) > 0.00001) el.volume = level;
    if (!permitted && !el.paused) el.pause();
  }
}
function transportOutput(method, value) {
  if (method === "setVolume")
    requestedLevel = Math.min(0.5, Math.max(0, Number(value) / 100 || 0));
  else if (method === "play") permitted = true;
  else if (method === "pause") permitted = false;
  else return;
  enforceOutput(current);
}
const nodes = new WeakMap();
let routed = false,
  failure = "";
const connect = AudioNode.prototype.connect,
  disconnect = AudioNode.prototype.disconnect;
// If the player already has a graph, put the EQ immediately before its speakers.
AudioNode.prototype.connect = function (destination, ...args) {
  if (
    destination instanceof AudioDestinationNode &&
    this !== fxDest &&
    this.context instanceof AudioContext &&
    (!audioCtx || this.context === audioCtx)
  ) {
    graph(this.context);
    routed = true;
    enforceOutput(current);
    connect.call(this, fx.input, ...args);
    return destination;
  }
  return connect.call(this, destination, ...args);
};
AudioNode.prototype.disconnect = function (...args) {
  if (routed && args[0] === audioCtx.destination && this !== fxDest)
    args[0] = fx.input;
  return disconnect.apply(this, args);
};
function report() {
  if (!current) return;
  if (parent === window)
    return window.ipc.postMessage(
      JSON.stringify({
        method: "snapAudio",
        value: {
          eq: routed || nodes.has(current),
          failure,
          routed,
          rate: current.playbackRate,
          bass: fx?.eq[10].gain.value,
        },
      }),
    );
  parent.postMessage(
    JSON.stringify({
      method: "snapAudio",
      value: {
        eq: routed || nodes.has(current),
        failure,
        routed,
        rate: current.playbackRate,
        bass: fx?.eq[10].gain.value,
      },
    }),
    "https://snap.localhost",
  );
}
function attach(el) {
  if (!(el instanceof HTMLAudioElement)) return;
  if (current && current !== el && !current.paused) current.pause();
  current = el;
  enforceOutput(el);
  el.playbackRate = settingsAudio().speed;
  const src = el.currentSrc || el.src;
  if (
    !routed &&
    !nodes.has(el) &&
    src &&
    (src.startsWith("blob:" + location.origin + "/") ||
      el.crossOrigin ||
      src.startsWith(location.origin + "/"))
  ) {
    try {
      graph();
      const node = audioCtx.createMediaElementSource(el);
      node.connect(fx.input);
      nodes.set(el, node);
    } catch (e) {
      failure = e.name;
    }
  }
  audioCtx?.resume();
  report();
}
const playMedia = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function (...args) {
  if (this instanceof HTMLAudioElement) {
    enforceOutput(this);
    if (!permitted) return Promise.resolve();
  }
  if (this instanceof HTMLAudioElement && !this.snapListening) {
    this.addEventListener("volumechange", () => enforceOutput(this));
    this.snapListening = true;
    this.addEventListener("playing", () => attach(this));
    // The fallback widget sometimes reports only pause on the last frame.
    this.addEventListener("ended", () => {
      if (parent !== window && permitted && current === this)
        parent.postMessage(
          JSON.stringify({ method: "finish" }),
          "https://snap.localhost",
        );
    });
    this.addEventListener("loadedmetadata", () => {
      if (!this.paused) attach(this);
    });
  }
  return playMedia.apply(this, args);
};
addEventListener("message", (e) => {
  if (
    e.source !== parent ||
    e.origin !== "https://snap.localhost" ||
    typeof e.data !== "string"
  )
    return;
  let msg;
  try {
    msg = JSON.parse(e.data);
  } catch {
    return;
  }
  transportOutput(msg?.method, msg?.value);
  if (msg?.method !== "snapEffects") return;
  cfg.audio = msg.value;
  if (current) {
    attach(current);
    applyAudio();
    setTimeout(report, 160);
  }
});

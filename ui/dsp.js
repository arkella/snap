const bands = [42, 72, 120, 185, 380, 1000, 2800, 5500, 10000, 14500];
function freq(n) {
  return n >= 1000 ? n / 1000 + "k" : n;
}
function defaults() {
  return {
    speed: 1,
    preamp: 100,
    bass: 0,
    mud: 0,
    drive: 0,
    stereo: 100,
    verb: 0,
    lofi: 0,
    protect: true,
    bands: Array(10).fill(0),
  };
}
function settingsAudio() {
  return (cfg.audio ??= defaults());
}
// The hosts pass the already attenuated level to embedded transports.
function outputLevel() {
  const level = cfg.volume ?? 0.55;
  return cfg.embedded ? level : 0.5 * level;
}
function graph(context) {
  if (!audioCtx) {
    const c = (audioCtx =
      context || new AudioContext({ latencyHint: "playback" }));
    const input = c.createGain(),
      comp = c.createDynamicsCompressor(),
      lim = c.createGain(),
      pre = c.createGain();
    comp.threshold.value = -5;
    comp.knee.value = 3;
    comp.ratio.value = 19;
    comp.attack.value = 0.002;
    comp.release.value = 0.15;
    const eq = [...bands, 98, 255, 14000].map((v, i) => {
      const f = c.createBiquadFilter();
      f.type = i === 10 ? "lowshelf" : i === 12 ? "lowpass" : "peaking";
      f.frequency.value = v;
      f.Q.value = 1.2;
      return f;
    });
    const drive = c.createWaveShaper(),
      splitter = c.createChannelSplitter(2),
      merge = c.createChannelMerger(2),
      matrix = [];
    input.channelCountMode = "explicit";
    input.channelCount = 2;
    eq.reduce((prev, node) => prev.connect(node), input)
      .connect(drive)
      .connect(splitter);
    for (let i = 0; i < 4; i++) {
      let g = c.createGain();
      splitter.connect(g, i % 2);
      g.connect(merge, 0, Math.floor(i / 2));
      matrix.push(g);
    }
    const wet = c.createGain();
    merge.connect(pre);
    fxDest = c.createGain();
    fxDest.gain.value = outputLevel();
    fxDest.connect(c.destination);
    fx = { input, eq, drive, matrix, pre, wet, lim, comp, merge };
    applyAudio();
  }
  if (audioCtx.state === "suspended") audioCtx.resume();
}
function applyAudio() {
  const a = settingsAudio();
  if (deck) deck.el.playbackRate = a.speed;
  if (typeof sendEffects === "function") sendEffects();
  if (!fx) return;
  const { eq, pre, wet, drive, matrix, lim, comp, merge } = fx;
  const set = (p, v) => p.setTargetAtTime(v, audioCtx.currentTime, 0.015);
  const factors = [...a.bands, a.bass, -a.mud * 0.16];
  factors.forEach((v, i) => set(eq[i].gain, v));
  set(
    eq[12].frequency,
    Math.min(audioCtx.sampleRate / 2, 21800 * Math.pow(0.11, a.lofi / 100)),
  );
  set(
    pre.gain,
    (a.preamp / 100) * (a.protect ? 10 ** (-Math.max(0, ...factors) / 30) : 1),
  );
  matrix.forEach((node, i) =>
    set(node.gain, (1 + ((i === 0 || i === 3 ? 1 : -1) * a.stereo) / 100) / 2),
  );
  if (fx.dist !== a.drive) {
    fx.dist = a.drive;
    drive.curve = a.drive
      ? Float32Array.from({ length: 2049 }, (_, i) =>
          Math.tanh((i / 1024 - 1) * (1 + a.drive / 20)),
        )
      : null;
  }
  if (a.verb && !fx.reverb) {
    let buffer = audioCtx.createBuffer(
      2,
      Math.floor(audioCtx.sampleRate * 1.6),
      audioCtx.sampleRate,
    );
    for (let channel = 0; channel < 2; channel++) {
      let arr = buffer.getChannelData(channel);
      for (let i = 0; i < arr.length; i++)
        arr[i] = (Math.random() * 2 - 1) * (1 - i / arr.length) ** 3;
    }
    fx.reverb = audioCtx.createConvolver();
    fx.reverb.buffer = buffer;
    merge.connect(fx.reverb).connect(wet).connect(pre);
  } else if (!a.verb && fx.reverb) {
    merge.disconnect(fx.reverb);
    fx.reverb.disconnect();
    wet.disconnect();
    fx.reverb = null;
  }
  set(wet.gain, a.verb / 100);
  if (fx.protect !== a.protect) {
    fx.protect = a.protect;
    pre.disconnect();
    comp.disconnect();
    lim.disconnect();
    if (a.protect) pre.connect(comp).connect(lim);
    else pre.connect(lim);
    lim.connect(fxDest);
  }
  set(fxDest.gain, outputLevel());
}
// Tap the playing track only while the lyrics pane needs automatic captions.
// The processor's output is silent, so it doesn't mix a second copy into playback.
function captionTap(input, position, onChunk) {
  const ctx = input.context,
    node = ctx.createScriptProcessor(4096, 1, 1);
  let frame = new Int16Array(16000 * 15),
    count = 0,
    start = 0,
    last = 0,
    phase = 0,
    peak = 0;
  function flush() {
    if (count > 24000 && peak > 0.01) {
      const bytes = new Uint8Array(frame.buffer, 0, count * 2);
      let body = "";
      for (let j = 0; j < bytes.length; j += 8192)
        body += String.fromCharCode(...bytes.subarray(j, j + 8192));
      onChunk({ pcm: btoa(body), offset: start });
    }
    count = 0;
    peak = 0;
  }
  node.onaudioprocess = (e) => {
    const t = position();
    if (t == null || !Number.isFinite(t)) return;
    if (Math.abs(last - t) > 1.4) count = 0;
    last = t;
    const channel = e.inputBuffer.getChannelData(0);
    for (let i = 0; i < channel.length; i++) {
      phase += 16000;
      if (phase < ctx.sampleRate) continue;
      phase -= ctx.sampleRate;
      if (!count) start = Math.max(0, t - channel.length / ctx.sampleRate);
      peak = Math.max(peak, Math.abs(channel[i]));
      frame[count++] = Math.max(-32768, Math.min(32767, channel[i] * 32767));
      if (count === frame.length) flush();
    }
  };
  input.connect(node);
  node.connect(
    typeof fxDest !== "undefined" && fxDest ? fxDest : ctx.destination,
  );
  return () => {
    input.disconnect(node);
    node.disconnect();
    node.onaudioprocess = null;
    flush();
  };
}

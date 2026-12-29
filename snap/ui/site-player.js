// Use the site's own play button and session. No synthetic history requests.
const emit = (method, value = null) =>
  window.ipc.postMessage(JSON.stringify({ method, value }));
const query = (s) => document.querySelector(s);
const button = () =>
  trackControl(document, /^(play|pause)$/i) ||
  query(
    ".listenHero .playButton,.fullListenHero .playButton,.soundTitle__playButton .playButton,.soundTitle__playButton button,.soundTitle__playButton.sc-button-play,.listenHero button[title^='Play']",
  );
let wantsCaptions = false,
  endCaptions;
let active = false,
  started = false,
  lastDuration = 0,
  lastPosition = 0,
  actual,
  pausedSince = 0,
  pendingSeek = null;
// The site may restore a previous song's badge and clock before loading this one.
const canonicalPath = (s) => {
  try {
    return decodeURI(s).replace(/\/+$/, "");
  } catch {
    return s;
  }
};
const expectedPath = canonicalPath(new URL(job.url).pathname);
const path = () => canonicalPath(location.pathname) === expectedPath;
let mismatchSince = 0,
  progressed = false;
function nearEnd(duration, position, tolerance = 0.85) {
  return (
    progressed &&
    duration > 0 &&
    position > 0 &&
    Math.abs(duration - position) <= Math.min(duration * 0.5, tolerance)
  );
}
const owns = () => path() && (guestQA || signedInLink(document) === job.handle);
// Only hint a source that the signed player has already attached to this song.
// Never start playback, select a stream URL, or change tracks in a warm view.
let endHint;
function hintAttachedMedia() {
  if (!job.prepare || started || endHint) return;
  const badge = query("a.playbackSoundBadge__titleLink");
  if (!badge?.pathname || canonicalPath(badge.pathname) !== expectedPath)
    return;
  const el = query("audio[src],audio:has(source[src])");
  if (!el || !el.paused || el.currentTime !== 0) return;
  const previous = el.preload;
  const limit = () => {
    if (
      !started &&
      el.paused &&
      el.buffered.length &&
      el.buffered.start(0) === 0 &&
      el.buffered.end(0) >= 10
    ) {
      el.preload = "none";
      el.removeEventListener("progress", limit);
    }
  };
  endHint = () => {
    el.removeEventListener("progress", limit);
    el.preload = previous;
  };
  el.addEventListener("progress", limit);
  el.preload = "auto";
  limit();
}
const timer = setInterval(() => {
  if (query(".webAuthContainerWrapper iframe")?.getClientRects().length) {
    clearInterval(timer);
    emit("error", "login");
    return;
  }
  if (!owns() || !button()) return;
  clearInterval(timer);
  emit("ready");
  if (job.prepare) hintAttachedMedia();
}, 45);
function stopAtEnd() {
  if (!active || !progressed) return;
  active = false;
  transportOutput("pause");
  emit("finish");
}
window.snapTransport = ({ method, value }) => {
  if (method === "setLike" && owns() && !guestQA) {
    siteAction({
      type: "like",
      url: job.url,
      handle: job.handle,
      value: value.like,
      playing: true,
    }).then(
      () => emit("liked", { request: value.request, ok: true }),
      () => emit("liked", { request: value.request, ok: false }),
    );
    return;
  }
  if (method === "captions") {
    wantsCaptions = !!value;
    if (!value) {
      endCaptions?.();
      endCaptions = null;
    }
  }
  if (method === "pause") {
    active = false;
    query(".playControl.playing")?.click();
    transportOutput("pause");
    return;
  }
  if (method === "setVolume") transportOutput(method, value);
  if (method === "snapEffects") {
    cfg.audio = value;
    if (current) {
      attach(current);
      applyAudio();
    }
  }
  if (method === "seekTo") {
    lastPosition = value / 1000;
    if (current && Number.isFinite(current.duration))
      current.currentTime = value / 1000;
    else pendingSeek = value / 1000;
  }
  if (method === "play" && owns()) {
    endHint?.();
    endHint = null;
    transportOutput("play");
    pausedSince = mismatchSince = 0;
    active = true;
    if (!started || !current) {
      started = true;
      let attempts = 0;
      const startTrack = () => {
        if (active && owns() && !current && !query(".playControl.playing")) {
          const node = button();
          if (++attempts < 4) setTimeout(startTrack, 680);
          if (
            !node ||
            node.matches(
              ".playing,.sc-button-pause,[title^='Pause'],[aria-label^='Pause']",
            )
          )
            return;
          node.dispatchEvent(
            new MouseEvent("mousedown", {
              bubbles: true,
              button: 0,
              buttons: 1,
              view: window,
            }),
          );
          node.dispatchEvent(
            new MouseEvent("mouseup", {
              bubbles: true,
              button: 0,
              view: window,
            }),
          );
          node.click();
        }
      };
      startTrack();
    } else if (current.paused) {
      const control = query(".playControl");
      if (control && !control.matches(".playing")) control.click();
      else current.play().catch(() => emit("error"));
    }
  }
};
setInterval(() => {
  if (!started) {
    if (job.prepare && !endHint && performance.now() < 5000)
      hintAttachedMedia();
    return;
  }
  if (
    active &&
    query(".webAuthContainerWrapper iframe")?.getClientRects().length
  ) {
    active = false;
    current?.pause();
    emit("error", "login");
    return;
  }
  if (audioCtx?.state === "suspended") audioCtx.resume();
  const media = current;
  if (active) {
    const badge = query("a.playbackSoundBadge__titleLink");
    if (badge?.pathname && canonicalPath(badge.pathname) !== expectedPath) {
      // A stale badge, redirect or unrelated playback is not an end event.
      if (nearEnd(lastDuration, lastPosition, 1.25)) return stopAtEnd();
      mismatchSince ||= Date.now();
      if (Date.now() - mismatchSince >= 650) {
        active = false;
        transportOutput("pause");
        emit("error", "mismatch");
      }
      return;
    }
    mismatchSince = 0;
  }
  if (wantsCaptions && fx && !endCaptions && (routed || nodes.has(current)))
    endCaptions = captionTap(
      fx.input,
      () => (active && current && !current.paused ? current.currentTime : null),
      (chunk) => emit("captionChunk", chunk),
    );
  if (!media) {
    const label = query(
      ".playbackTimeline__timePassed span[aria-hidden=true]",
    )?.textContent?.trim();
    if (active && /^\d+:\d\d$/.test(label)) {
      const [m, s] = label.split(":").map(Number);
      const seconds = m * 60 + s;
      const duration = query(
        ".playbackTimeline__duration span[aria-hidden=true]",
      )?.textContent?.trim();
      if (/^\d+:\d\d$/.test(duration)) {
        const [minutes, secs] = duration.split(":").map(Number);
        const secondsTotal = minutes * 60 + secs;
        if (secondsTotal > 0 && secondsTotal !== lastDuration) {
          lastDuration = secondsTotal;
          emit("getDuration", lastDuration * 1000);
        }
      }
      if (
        nearEnd(lastDuration, Math.max(seconds, lastPosition), 1.25) &&
        !query(".playControl.playing")
      )
        return stopAtEnd();
      if (seconds && query(".playControl.playing")) {
        progressed = true;
        emit("playProgress", { currentPosition: seconds * 1000 });
        lastPosition = seconds;
      }
    }
    return;
  }
  if (media !== actual) {
    actual = media;
    media.addEventListener(
      "ended",
      () => {
        if (
          media === actual &&
          media === current &&
          active &&
          !mismatchSince &&
          nearEnd(
            Number.isFinite(media.duration) ? media.duration : lastDuration,
            Math.max(lastPosition, media.currentTime),
          )
        )
          stopAtEnd();
      },
      { once: true },
    );
    applyAudio();
  }
  if (!active) {
    if (!media.paused) media.pause();
    return;
  }
  if (!owns()) {
    media.pause();
    active = false;
    emit("error");
    return;
  }
  const duration = Number.isFinite(media.duration)
    ? media.duration
    : lastDuration;
  if (media.ended || media.paused) {
    if (nearEnd(duration, Math.max(lastPosition, media.currentTime)))
      return stopAtEnd();
    if (media.ended) {
      active = false;
      transportOutput("pause");
      emit("error", "early-end");
      return;
    }
  }
  if (media.paused && lastDuration > 0) {
    pausedSince ||= Date.now();
    if (Date.now() - pausedSince > 550 && !query(".playControl.playing")) {
      active = false;
      transportOutput("pause");
      emit("pause");
      return;
    }
  } else pausedSince = 0;
  if (Number.isFinite(media.duration)) {
    if (lastDuration !== media.duration) {
      lastDuration = media.duration;
      emit("getDuration", media.duration * 1000);
    }
    if (pendingSeek !== null) {
      media.currentTime = pendingSeek;
      pendingSeek = null;
    }
  }
  if (!media.paused) {
    if (media.currentTime > 0) progressed = true;
    lastPosition = media.currentTime;
    emit("playProgress", { currentPosition: media.currentTime * 1000 });
  }
}, 120);

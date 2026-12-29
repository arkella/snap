let lastUi = 0,
  deck = null,
  tail = null,
  epoch = 0,
  audioCtx,
  fx,
  iframe,
  widgetReady = false,
  watchdog,
  sleepId,
  sleepAt = 0,
  lastTick = 0,
  prevSecond = -1,
  starting = false,
  dragSeek = false,
  fxDest,
  recordDest;
let liveFx = null;
function sendEffects() {
  if (iframe) widget("snapEffects", settingsAudio());
}
function audioStatus() {
  return !iframe
    ? ""
    : !liveFx
      ? translate("Проверяем аудиовыход…")
      : liveFx.eq
        ? `${translate("Эквалайзер подключён ·")} ` + liveFx.rate + "×"
        : translate(
            "Доступны скорость и громкость. Эквалайзер недоступен для этого потока.",
          );
}
function release(d) {
  if (!d) return;
  d.el.onended =
    d.el.onerror =
    d.el.ontimeupdate =
    d.el.onpause =
    d.el.onplaying =
      null;
  d.el.pause();
  d.hls?.destroy();
  d.el.removeAttribute("src");
  d.el.load();
  d.input?.disconnect();
  d.volume?.disconnect();
  if (d.url) URL.revokeObjectURL(d.url);
}
// Keep the signed-in queue head warm even while browsing or searching.
let reserved = null,
  reserveTimer,
  backup = null,
  backupTimer;
function dropBackup() {
  clearTimeout(backupTimer);
  backup?.el.remove();
  backup = null;
}
function dropReserved() {
  clearTimeout(reserveTimer);
  reserved?.el.remove();
  reserved = null;
}
let staged = null,
  warmTimer,
  desired = false,
  awaitingPlay = false,
  retryTimer,
  stalledTimer,
  terminalPause;
// Let the official player offer a manual retry if playback stalls.
function showWidget() {
  if (!iframe || !desired || playing) return;
  clearTimeout(watchdog);
  clearTimeout(retryTimer);
  clearTimeout(stalledTimer);
  $("#stream").classList.add("waiting");
  $("#widgetHelp").innerHTML =
    btn("widgetSite", ico("play") + translate("Повторить"), "pill") +
    icon("widgetDismiss", "x", translate("Закрыть"));
  starting = awaitingPlay = false;
  footer();
  toast(translate("Нажми Play или повтори попытку"));
}
window.addEventListener("snap-ready", () => {
  actions.widgetSite = () => {
    pauseWidget();
    $("#stream").classList.remove("waiting");
    stopAudio();
    play(now);
  };
  actions.widgetDismiss = () => {
    pauseWidget();
    $("#stream").classList.remove("waiting");
  };
});
function discardStage() {
  resetProximity();
  trimLocalBuffers(true);
  clearTimeout(aheadTimer);
  aheadSignature = null;
  dropReserved();
  dropBackup();
  discardHover();
}
function discardHover() {
  clearTimeout(warmTimer);
  staged?.el.remove();
  staged = null;
}
function makeFrame(id) {
  const el = document.createElement("iframe");
  el.allow = "autoplay";
  el.title = "SoundCloud";
  el.src =
    "https://w.soundcloud.com/player/?url=" +
    encodeURIComponent(id) +
    "&auto_play=false&show_comments=false&visual=false";
  $("#stream").append(el);
  return el;
}
function siteFrame(id, prepare = false) {
  const promise = call("browserPlayer", {
    url: id,
    handle: me.handle,
    prepare,
  });
  const target = serial;
  const frame = {
    signed: true,
    target,
    remove() {
      call("browserClose", { target }).catch(() => {});
    },
  };
  promise.catch(() => {
    if (iframe === frame) retryWidget();
    else if (staged?.el === frame) staged = null;
    else if (reserved?.el === frame) reserved = null;
  });
  return frame;
}
function stageNext(id, delay = 70, intent = null) {
  if (!canPrefetch() || !id || (intent && nearby !== intent)) return;
  const head = me?.site && id === queue[0] && id !== now;
  if (
    !intent &&
    !head &&
    !iframe &&
    staged?.id === now &&
    id !== now &&
    performance.now() - staged.at < 2800
  )
    return;
  if (head) {
    if (reserved?.id === id) return;
    dropReserved();
    if (staged?.id === id) {
      delete staged.intent;
      reserved = staged;
      staged = null;
      return;
    }
  } else clearTimeout(warmTimer);
  if (
    !id ||
    (id === now && iframe) ||
    state.offline?.includes(id) ||
    tracks.get(id)?.local ||
    !id.startsWith("https://") ||
    reserved?.id === id ||
    staged?.id === id ||
    (!me?.site && me && !me.preview)
  )
    return;
  if (head) {
    reserveTimer = setTimeout(() => {
      if (
        ready &&
        me?.site &&
        id === queue[0] &&
        id !== now &&
        reserved?.id !== id
      )
        reserved = { id, el: siteFrame(id, true), ready: false };
    }, delay);
    return;
  }
  warmTimer = setTimeout(() => {
    if (
      reserved?.id === id ||
      (intent &&
        (nearby !== intent || !intent.el.isConnected || priorityPlayback())) ||
      (!ready && !(me?.site && id === now && cfg.rememberSession))
    )
      return;
    discardHover();
    staged = {
      id,
      intent,
      el: me?.site ? siteFrame(id, true) : makeFrame(id),
      ready: false,
      at: performance.now(),
    };
    staged.el.className = "staged";
  }, delay);
}
function stopAudio() {
  clearTimeout(terminalPause);
  dropBackup();
  clearTimeout(reserveTimer);
  stopCaptions();
  clearTimeout(stalledTimer);
  clearTimeout(aheadTimer);
  epoch++;
  clearTimeout(watchdog);
  clearTimeout(retryTimer);
  clearTimeout(warmTimer);
  release(deck);
  release(tail);
  tail = deck = null;
  if (iframe) widget("pause");
  iframe?.remove();
  $("#stream").classList.remove("waiting");
  iframe = null;
  desired = awaitingPlay = widgetReady = playing = starting = false;
  lastTick = 0;
  resetDisplayClock();
}
function widget(method, value = null) {
  if (iframe?.signed) {
    if (
      [
        "play",
        "pause",
        "seekTo",
        "setVolume",
        "snapEffects",
        "captions",
        "setLike",
      ].includes(method)
    )
      call("browserTransport", {
        target: iframe.target,
        command: { method, value },
      }).catch(warn);
    return;
  }
  iframe?.contentWindow?.postMessage(
    JSON.stringify({ method, value }),
    "https://w.soundcloud.com",
  );
}
function askForPlay() {
  clearTimeout(terminalPause);
  clearTimeout(stalledTimer);
  $("#stream").classList.remove("waiting");
  desired = awaitingPlay = starting = true;
  footer();
  clearTimeout(retryTimer);
  clearTimeout(watchdog);
  if (widgetReady) {
    widget("setVolume", Math.round(outputLevel() * 100));
    widget("play");
    let attempts = 0;
    function checkPlay() {
      if (!iframe || !awaitingPlay || !desired) return;
      widget("isPaused");
      if (++attempts < 5) retryTimer = setTimeout(checkPlay, 750);
    }
    retryTimer = setTimeout(checkPlay, 350);
  }
  watchdog = setTimeout(
    () => {
      if (iframe && desired && !playing) {
        if (iframe.signed) return retryWidget();
        if (!widgetReady)
          return failed(translate("Нет ответа от SoundCloud. Нажми ещё раз."));
        showWidget();
      }
    },
    iframe?.signed ? (widgetReady ? 3200 : 2500) : 7500,
  );
}
function readyWidget() {
  if (widgetReady) return;
  widgetReady = true;
  for (const name of [
    "play",
    "pause",
    "playProgress",
    "finish",
    "error",
    "seek",
  ])
    widget("addEventListener", name);
  widget("getDuration");
  widget("getCurrentSound");
  if (iframe.resumeAt > 0) {
    widget("seekTo", iframe.resumeAt * 1000);
    delete iframe.resumeAt;
  }
  sendEffects();
  widget("setVolume", Math.round(outputLevel() * 100));
  if (desired) askForPlay();
}
function pauseWidget() {
  clearTimeout(terminalPause);
  clearTimeout(stalledTimer);
  desired = awaitingPlay = false;
  clearTimeout(retryTimer);
  clearTimeout(watchdog);
  if (widgetReady) widget("pause");
  setPlaying(false);
}
window.addEventListener("message", (e) => {
  if (e.origin !== "https://w.soundcloud.com") return;
  let msg;
  try {
    msg = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
  } catch {
    return;
  }
  if (!msg) return;
  const { method, value } = msg;
  if (backup && e.source === backup.el.contentWindow) {
    if (method === "ready") backup.ready = true;
    if (method === "error") dropBackup();
    return;
  }
  if (staged && e.source === staged.el.contentWindow) {
    if (method === "ready") staged.ready = true;
    if (method === "error") discardHover();
    return;
  }
  if (!iframe || iframe.signed || e.source !== iframe.contentWindow) return;
  playerMessage(method, value);
});
const activeLikes = new Map();
async function playerLike(value) {
  const request = crypto.randomUUID();
  const reply = new Promise((resolve) => activeLikes.set(request, resolve));
  const timer = setTimeout(() => activeLikes.get(request)?.(false), 4000);
  widget("setLike", { like: value, request });
  try {
    return await reply;
  } finally {
    activeLikes.delete(request);
    clearTimeout(timer);
  }
}
window.snapPlayerEvent = (id, data) => {
  if (data.method === "liked" && iframe?.target === id) {
    activeLikes.get(data.value?.request)?.(data.value.ok);
    return;
  }
  if (reserved?.el.target === id) {
    if (data.method === "ready") reserved.ready = true;
    if (data.method === "error") dropReserved();
    return;
  }
  if (staged?.el.target === id) {
    if (data.method === "ready") staged.ready = true;
    if (data.method === "error") discardHover();
    return;
  }
  if (!iframe?.signed || id !== iframe.target) return;
  if (data.method === "captionChunk") return processCaptions(now, data.value);
  if (data.method === "error") return retryWidget();
  playerMessage(data.method, data.value);
};
function finishPlayer() {
  if (!desired || !iframe) return;
  clearTimeout(terminalPause);
  const duration = tracks.get(now)?.seconds;
  // Never consume the queue on a stale/empty finish during page startup.
  if (
    !playing ||
    awaitingPlay ||
    !(pos > 0) ||
    (duration > 0 && pos < duration - Math.min(1.75, duration / 2))
  ) {
    if (iframe.signed) return retryWidget();
    return failed(translate("Трек прервался. Нажми Play, чтобы повторить."));
  }
  desired = awaitingPlay = false;
  advance(true);
}
function playerMessage(method, value) {
  if (!desired && (method === "playProgress" || method === "finish")) {
    if (method === "playProgress") widget("pause");
    return;
  }
  if (method === "snapAudio") {
    liveFx = value;
    if ($("#audioStatus")) $("#audioStatus").textContent = audioStatus();
    return;
  }
  if (
    method === "getCurrentSound" &&
    value?.artwork_url?.startsWith("https://i1.sndcdn.com/")
  ) {
    const track = tracks.get(now);
    if (
      track &&
      trackCover(value.artwork_url) &&
      value.permalink_url === now &&
      track.art !== value.artwork_url
    ) {
      track.art = value.artwork_url;
      footer();
      right();
      save();
    }
  }
  if (method === "ready") readyWidget();
  else if (method === "getDuration" && Number(value) > 0) {
    tracks.get(now).seconds = value / 1000;
    timeline();
  } else if (method === "isPaused" && awaitingPlay && desired && value === true)
    widget("play");
  else if (method === "play") {
    if (!desired) {
      widget("pause");
      return;
    }
    if (awaitingPlay && !value?.loadedProgress && !value?.currentPosition)
      return;
    awaitingPlay = false;
    setPlaying(true);
  } else if (method === "pause") {
    if (
      awaitingPlay &&
      desired &&
      !value?.loadedProgress &&
      !value?.currentPosition
    ) {
      clearTimeout(stalledTimer);
      stalledTimer = setTimeout(showWidget, 1400);
      return;
    }
    if (awaitingPlay || !desired) return;
    // SoundCloud can dispatch pause just before finish. An explicit
    // pause from Snap has already cleared desired and never reaches here.
    clearTimeout(terminalPause);
    const duration = tracks.get(now)?.seconds;
    const at = Math.max(pos, (Number(value?.currentPosition) || 0) / 1000);
    const ending =
      duration > 0 &&
      pos > 0 &&
      Math.abs(duration - at) <= Math.min(duration / 2, 0.8);
    const frame = iframe;
    terminalPause = setTimeout(
      () => {
        if (frame !== iframe || !desired) return;
        if (ending) return finishPlayer();
        desired = false;
        setPlaying(false);
      },
      ending ? 180 : 350,
    );
  } else if (method === "finish") {
    finishPlayer();
  } else if (
    method === "playProgress" &&
    desired &&
    Number.isFinite(value?.currentPosition)
  ) {
    if (value.currentPosition > pos * 1000 + 5) clearTimeout(terminalPause);
    if (!playing && value.currentPosition > 0) {
      awaitingPlay = false;
      setPlaying(true);
    }
    tick(value.currentPosition / 1000);
  } else if (method === "error")
    failed(translate("Трек недоступен в виджете SoundCloud"));
}
// Fall back once, only when the account player cannot start.
function retryWidget() {
  if (!iframe?.signed || !desired) return;
  const resume = pos;
  if (backup?.id === now) {
    discardHover();
    staged = backup;
    backup = null;
  }
  stopAudio();
  embed(now, true);
  if (resume > 0) {
    if (widgetReady) widget("seekTo", resume * 1000);
    else iframe.resumeAt = resume;
  }
  right();
}
function embed(id, fallback = false) {
  liveFx = null;
  desired = true;
  if (
    me?.site &&
    !fallback &&
    /^https:\/\/soundcloud\.com\/[\w-]+\/[^/?#]+$/.test(id)
  ) {
    if (reserved?.id === id) {
      discardHover();
      staged = reserved;
      reserved = null;
    } else if (reserved?.id !== queue[0]) dropReserved();
    if (staged?.id === id && staged.el.signed) {
      const loaded = staged;
      staged = null;
      iframe = loaded.el;
      if (loaded.ready) return readyWidget();
    } else {
      discardHover();
      iframe = siteFrame(id);
    }
    // Cold start only. Queue the official widget without autoplay while waiting for the account page.
    backupTimer = setTimeout(() => {
      if (now !== id || !iframe?.signed || !desired || playing || widgetReady)
        return;
      backup = { id, el: makeFrame(id), ready: false };
      backup.el.className = "staged";
    }, 650);
    return askForPlay();
  }
  if (staged?.id === id && !staged.el.signed) {
    const prepared = staged;
    staged = null;
    iframe = prepared.el;
    iframe.className = "";
    if (prepared.ready) return readyWidget();
  } else {
    discardStage();
    iframe = makeFrame(id);
  }
  askForPlay();
}
function failed(reason) {
  stopAudio();
  footer();
  toast(reason);
}
async function createDeck(t, rev) {
  const cached = t.local ? await takeLocal(t, rev) : null;
  if (rev !== epoch) return;
  const el = cached?.el || new Audio();
  const d = cached || { el };
  if (!cached) {
    el.crossOrigin = "anonymous";
    el.preservesPitch = false;
    el.preload = "auto";
    if (t.local) {
      const file = await store(t.offlineKey || t.id);
      if (!file) throw Error(translate("Файл недоступен"));
      if (rev !== epoch) return;
      d.url = URL.createObjectURL(file);
      el.src = d.url;
    } else {
      const stream = await call("stream", { urn: t.urn });
      if (rev !== epoch) return;
      if (stream.hls) {
        if (!window.Hls)
          await new Promise((ok, no) => {
            const js = document.createElement("script");
            js.src = "hls.js";
            js.onload = ok;
            js.onerror = no;
            document.head.append(js);
          });
        if (rev !== epoch) return;
        d.hls = new Hls({
          maxBufferLength: 18,
          maxMaxBufferLength: 35,
          backBufferLength: 6,
          maxBufferSize: 1200000,
          enableWorker: false,
        });
        d.hls.on(Hls.Events.ERROR, (_, data) => {
          if (data.fatal && rev === epoch && deck === d) fallback(t);
        });
        d.hls.attachMedia(el);
        d.hls.loadSource(stream.url);
      } else el.src = stream.url;
    }
  }
  graph();
  d.volume = audioCtx.createGain();
  d.input = audioCtx.createMediaElementSource(el);
  d.input.connect(d.volume).connect(fx.input);
  el.playbackRate = settingsAudio().speed;
  return d;
}
function fallback(t) {
  stopAudio();
  starting = true;
  embed(t.id);
  toast(translate("Поток недоступен · включён виджет SoundCloud"));
}
async function play(id, fade = 0, remember = true, restart = false) {
  if (!id) return;
  if (
    !restart &&
    id === now &&
    !playing &&
    !starting &&
    (iframe || deck) &&
    !fade &&
    (iframe || !deck.el.ended)
  ) {
    return actions.toggle();
  }
  if (remember && id !== now) {
    past.push(now);
    if (past.length > 80) past.shift();
  }
  const pair = transition(now, id);
  const curve = pair.curve;
  const t = state.offline?.includes(id)
    ? { ...tracks.get(id), local: true, offlineKey: offlineKey(id) }
    : tracks.get(id);
  if (fade && deck && !iframe && (t.local || t.urn)) {
    epoch++;
    release(tail);
    tail = deck;
    deck = null;
    tail.el.onended =
      tail.el.ontimeupdate =
      tail.el.onpause =
      tail.el.onerror =
        null;
  } else stopAudio();
  const rev = epoch;
  now = id;
  pos = 0;
  prevSecond = -1;
  starting = true;
  lastTick = 0;
  resetDisplayClock();
  const redraw = ["studio", "lyrics", "profile"].includes(view.page);
  if (view.page === "studio") view = { page: "home" };
  const embedded = !t.local && (!me || me.preview || me.site);
  if (embedded) embed(id);
  if (redraw) render();
  else {
    footer();
    right();
    for (const row of $$(".track[data-ref],.singerSong[data-ref]"))
      row.classList.toggle("playing", keys[row.dataset.ref] === id);
    if (view.page === "home" && $(".heroes"))
      $(".heroes").outerHTML = heroes(selectionPool());
  }
  save();
  if (tab === "lyrics" || view.page === "lyrics") getLyrics();
  if (embedded) return;
  if (me && !me.preview && !me.site && !t.local && !t.urn) {
    try {
      await resolveTrack(id);
    } catch {}
    if (rev !== epoch) return;
  }
  if (!t.local && (!me || me.preview || me.site || !t.urn)) {
    embed(id);
    return;
  }
  try {
    const d = await createDeck(t, rev);
    if (!d || rev !== epoch) {
      release(d);
      return;
    }
    deck = d;
    const el = d.el;
    el.onloadedmetadata = () => {
      if (Number.isFinite(el.duration) && rev === epoch) {
        t.seconds = el.duration;
        timeline();
      }
    };
    if (el.readyState >= 1) el.onloadedmetadata();
    el.onended = () => {
      if (d === deck && epoch === rev) advance(true);
    };
    el.ontimeupdate = () => {
      if (d === deck && playing) tick(el.currentTime);
    };
    el.onplaying = () => {
      if (rev === epoch) setPlaying(true);
    };
    el.onpause = () => {
      if (d === deck && !el.ended) setPlaying(false);
    };
    el.onerror = () => {
      if (rev === epoch)
        t.local
          ? failed(translate("Формат файла не поддерживается"))
          : fallback(t);
    };
    if (tail || pair.intro) d.volume.gain.value = 0;
    await el.play();
    if (rev !== epoch) return;
    if (!tail && pair.intro) {
      d.volume.gain.setValueAtTime(0, audioCtx.currentTime);
      d.volume.gain.linearRampToValueAtTime(
        1,
        audioCtx.currentTime + pair.intro,
      );
    }
    if (tail) {
      const end = audioCtx.currentTime + fade,
        old = tail;
      if (curve === 3) {
        const begin = audioCtx.currentTime;
        old.volume.gain.setValueAtTime(old.volume.gain.value, begin);
        old.volume.gain.linearRampToValueAtTime(0, begin + fade * 0.4);
        d.volume.gain.setValueAtTime(0, begin + fade * 0.6);
        d.volume.gain.linearRampToValueAtTime(1, end);
      } else if (curve === 2) {
        const frames = 48,
          begin = audioCtx.currentTime;
        for (let i = 1; i <= frames; i++) {
          const r = i / frames;
          d.volume.gain.linearRampToValueAtTime(
            Math.sin((r * Math.PI) / 2),
            begin + r * fade,
          );
          old.volume.gain.linearRampToValueAtTime(
            Math.cos((r * Math.PI) / 2),
            begin + r * fade,
          );
        }
      } else if (curve === 1) {
        d.volume.gain.setTargetAtTime(1, audioCtx.currentTime, fade / 4);
        old.volume.gain.setTargetAtTime(0, audioCtx.currentTime, fade / 4);
      } else {
        d.volume.gain.linearRampToValueAtTime(1, end);
        old.volume.gain.linearRampToValueAtTime(0, end);
      }
      setTimeout(
        () => {
          if (tail === old) {
            release(tail);
            tail = null;
          }
        },
        fade * 1000 + 100,
      );
    }
  } catch (err) {
    if (rev === epoch) t.local ? failed(err.message) : fallback(t);
  }
}
function setPlaying(val) {
  clearTimeout(stalledTimer);
  if (val === playing && !starting) return;
  if (val) startCaptions();
  if (val) {
    dropBackup();
    if (cfg.repeat !== 2 && canPrefetch()) stageNext(queue[0]);
  }
  $("#stream").classList.remove("waiting");
  starting = false;
  playing = val;
  lastTick = 0;
  resetDisplayClock();
  if (val && deck) displaySample(deck.el.currentTime, performance.now());
  planAhead();
  clearTimeout(watchdog);
  if (val) {
    state.history = unique([now, ...state.history]).slice(0, 5000);
    save();
    const t = tracks.get(now);
    if (navigator.mediaSession) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title,
        artist: t.artist,
        artwork: t.art ? [{ src: t.art }] : [],
      });
      navigator.mediaSession.playbackState = "playing";
    }
  } else {
    if (navigator.mediaSession) navigator.mediaSession.playbackState = "paused";
    saveStats();
  }
  footer();
}
function playList(list, i = 0, title, card = "", key = "", suffix = "") {
  if (!list[i]) return toast(translate("В списке пока нет треков"));
  playingCard = card;
  source = title ?? "Подборка";
  sourceKey = title == null ? "Подборка" : key;
  sourceSuffix = suffix;
  past = list.slice(0, i).slice(-80);
  queue = list.slice(i + 1);
  if (cfg.shuffle) queue = mixed(queue);
  return play(list[i], 0, false);
}
function advance(auto = false, fade = 0) {
  if (auto && cfg.repeat === 2) return play(now, 0, false, true);
  if (
    !queue.length &&
    source === "Мой Поток" &&
    cfg.repeat !== 1 &&
    waveActive()
  )
    return shake();
  if (!queue.length && cfg.repeat === 1) {
    queue = [...past, now];
    past = [];
    return play(queue.shift(), 0, false, true);
  }
  if (!queue.length) {
    if (!auto) return toast(translate("Конец очереди"));
    stopAudio();
    playingCard = "";
    pos = 0;
    footer();
    saveStats();
    return;
  }
  const next = queue.shift();
  return play(next, fade, true, true);
}
function seek(v) {
  v = Math.max(0, Math.min(v, tracks.get(now).seconds || 0));
  if (deck) deck.el.currentTime = v;
  else if (iframe) widget("seekTo", Math.round(v * 1000));
  else return;
  pos = v;
  lastTick = 0;
  resetDisplayClock();
  if (playing && deck) displaySample(v, performance.now());
  timeline();
  highlightLyrics(true);
}
function tick(s) {
  if (!playing || !isFinite(s)) return;
  const stamp = performance.now();
  if (lastTick && stamp - lastTick > 1700) planAhead();
  if (lastTick && s > pos)
    recordTime(
      Math.min(
        (stamp - lastTick) / 1000,
        (s - pos) / (iframe ? 1 : settingsAudio().speed),
        3,
      ),
    );
  lastTick = stamp;
  pos = s;
  displaySample(s, stamp);
  // Pick up a reordered queue before the current song ends.
  if (
    iframe &&
    canPrefetch() &&
    queue.length &&
    Math.floor(s) !== prevSecond &&
    cfg.repeat !== 2
  ) {
    const remaining = (tracks.get(now)?.seconds || 0) - s;
    if (
      remaining > 0 &&
      remaining <= 14 &&
      queue[0] !== staged?.id &&
      queue[0] !== reserved?.id
    )
      stageNext(queue[0], 0);
  }
  if (
    Math.floor(s) !== prevSecond ||
    (!document.hidden && stamp - lastUi > 180)
  ) {
    lastUi = stamp;
    timeline();
    highlightLyrics();
    prevSecond = Math.floor(s);
  }
  if (!deck || recorder) return;
  const left = deck.el.duration - s;
  const fade = transition().fade || 0;
  if (
    deck &&
    !tail &&
    !starting &&
    fade &&
    queue.length &&
    cfg.repeat !== 2 &&
    left > 0 &&
    left <= fade &&
    s > fade &&
    (tracks.get(queue[0]).local ||
      state.offline?.includes(queue[0]) ||
      tracks.get(queue[0]).urn)
  )
    advance(true, left / settingsAudio().speed);
}
function syncRanges() {
  for (const r of $$("input[type=range]")) pct(r);
}
function pct(r) {
  if (r.id === "vol" || r.id === "waveVol")
    r.style.setProperty("--level-on", +r.value ? "1" : "0");

  r.style.setProperty(
    "--pct",
    ((r.value - r.min) / (r.max - r.min)) * 100 + "%",
  );
}
// The audio clock drives playback and statistics. The display clock only
// interpolates the gaps between SoundCloud progress events.
let paintFrame = 0,
  sampleTime = 0,
  samplePos = 0,
  paintedPos = 0;
function resetDisplayClock() {
  cancelAnimationFrame(paintFrame);
  paintFrame = sampleTime = 0;
  samplePos = paintedPos = pos;
}
function displaySample(seconds, stamp) {
  if (!sampleTime || samplePos !== seconds) {
    if (
      !sampleTime ||
      seconds < samplePos ||
      Math.abs(seconds - paintedPos) > 1.1
    )
      paintedPos = seconds;
    samplePos = seconds;
    sampleTime = stamp;
  }
  scheduleTimeline();
}
function scheduleTimeline() {
  if (playing && !paintFrame && !document.hidden && !dragSeek && sampleTime)
    paintFrame = requestAnimationFrame(paintTimeline);
}
function displayPosition(stamp) {
  if (deck) return deck.el.currentTime;
  const age = Math.max(0, stamp - sampleTime);
  // Some pages only report whole seconds. Repeated positions are not new
  // samples. Never extrapolate indefinitely while the stream is buffering.
  const rate = liveFx?.rate || 1;
  return Math.max(paintedPos, samplePos + Math.min((age * rate) / 1000, 1));
}
function paintTimeline(stamp) {
  paintFrame = 0;
  if (!playing || document.hidden || dragSeek || !sampleTime) return;
  const sec = tracks.get(now)?.seconds;
  if (!sec) return;
  paintedPos = Math.min(sec, displayPosition(stamp));
  paintPosition(paintedPos, sec);
  if (deck || stamp - sampleTime < 1100) scheduleTimeline();
}
function paintPosition(value, duration) {
  const full = waveActive();
  const r = document.getElementById(full ? "waveSeek" : "seek");
  if (!r) return;
  const time = document.getElementById(full ? "waveTime" : "pos");
  const resized = +r.max !== duration;
  if (resized) r.max = duration;
  if (resized || +r.value !== value) {
    r.value = value;
    pct(r);
  }
  const label = clock(value);
  if (time.textContent !== label) time.textContent = label;
}
function timeline() {
  const duration = tracks.get(now)?.seconds || 0;
  const total = $("#duration"),
    label = clock(duration);
  if (total.textContent !== label) total.textContent = label;
  waveTick();
  if (!dragSeek)
    paintPosition(playing && sampleTime ? paintedPos : pos, duration || 1);
  scheduleTimeline();
}
document.addEventListener("visibilitychange", scheduleTimeline);

function bindSeek(r, time) {
  r.oninput = () => {
    dragSeek = true;
    const label = clock(+r.value);
    if (time.textContent !== label) time.textContent = label;
    pct(r);
  };
  r.onchange = () => {
    dragSeek = false;
    seek(+r.value);
    scheduleTimeline();
  };
  // Releasing at exactly the starting value can skip the change event.
  r.onpointerup = () =>
    requestAnimationFrame(() => {
      if (dragSeek && !r.matches(":active")) r.onpointercancel();
    });
  r.onpointercancel = r.onblur = () => {
    if (!dragSeek) return;
    dragSeek = false;
    timeline();
  };
}

function updateFooterGroup(id, html) {
  const group = document.getElementById(id);
  if (group._markup === html) return;
  group.innerHTML = html;
  group._markup = html;
}
function footer() {
  syncCardButtons();
  if (waveActive()) drawWave();
  const k = ref(now);
  updateFooterGroup(
    "current",
    btn("menu:" + k, art(now, 54), "", translate("Действия с треком")) +
      songInfo(now) +
      icon("hide:" + k, "thumbs-down", translate("Меньше такого"), "optional") +
      likeBtn(now),
  );
  updateFooterGroup(
    "controls",
    icon(
      "shuffle",
      "shuffle",
      translate("Перемешивание"),
      cfg.shuffle ? "active" : "",
    ) +
      icon("prev", "skip-back", translate("Предыдущий"), "", true) +
      btn(
        "toggle",
        ico(playing || starting ? "pause" : "play", true),
        "primary circle",
        playing || starting ? translate("Пауза") : translate("Воспроизвести"),
      ) +
      icon("next", "skip-forward", translate("Следующий"), "", true) +
      icon(
        "repeat",
        cfg.repeat === 2 ? "repeat-1" : "repeat",
        translate("Повтор"),
        cfg.repeat ? "active" : "",
      ),
  );
  updateFooterGroup(
    "extraButtons",
    icon("panel", "list-music", translate("Очередь")) +
      icon(
        "sleep",
        "moon",
        translate("Таймер сна"),
        sleepAt ? "active optional" : "optional",
      ) +
      icon("sound", "sliders-vertical", translate("Звук")) +
      icon("lyrics", "mic-vocal", translate("Текст песни"), "optional") +
      icon(
        "mute",
        cfg.volume === 0 ? "volume-x" : "volume-2",
        translate("Громкость"),
      ),
  );
  bindVolume($("#vol"));
  timeline();
}
let volumeFrame = 0,
  configTimer;
function queueConfigSave() {
  clearTimeout(configTimer);
  configTimer = setTimeout(flushConfig, 180);
}
function flushConfig() {
  if (!configTimer) return;
  clearTimeout(configTimer);
  configTimer = 0;
  saveConfig();
}
window.addEventListener("pagehide", flushConfig);
function bindVolume(r) {
  r.value = cfg.volume ?? 0.55;
  pct(r);
  r.oninput = () => volume(+r.value, true);
  r.onchange = flushConfig;
}
function sendVolume() {
  volumeFrame = 0;
  widget("setVolume", Math.round(outputLevel() * 100));
}
function volume(v, dragging = false) {
  const muted = cfg.volume === 0;
  cfg.volume = Math.min(1, Math.max(0, Number(v) || 0));
  for (const id of ["vol", "waveVol"]) {
    const slider = document.getElementById(id);
    if (!slider) continue;
    if (+slider.value !== cfg.volume) slider.value = cfg.volume;
    pct(slider);
  }
  if (muted !== (cfg.volume === 0)) {
    const label =
      cfg.volume === 0
        ? translate("Включить звук")
        : translate("Выключить звук");
    for (const button of $$('[data-do="mute"]')) {
      button
        .querySelector("use")
        .setAttribute(
          "href",
          cfg.volume === 0 ? "#snap-i-volume-x" : "#snap-i-volume-2",
        );
      button.title = label;
      button.setAttribute("aria-label", label);
    }
    $("#extraButtons")._markup = null;
  }
  queueConfigSave();
  if (!dragging) flushConfig();
  if (fxDest)
    fxDest.gain.setTargetAtTime(outputLevel(), audioCtx.currentTime, 0.008);
  if (!dragging || cfg.volume === 0 || document.hidden) {
    cancelAnimationFrame(volumeFrame);
    sendVolume();
  } else if (iframe && !volumeFrame)
    volumeFrame = requestAnimationFrame(sendVolume);
}
function right() {
  if (ready) planAhead();
  const t = tracks.get(now),
    k = ref(now);
  $("#right").style.setProperty(
    "--tone",
    `hsl(${hash(now) % 360} 31% ${cfg.light ? 82 : 27}%)`,
  );
  $("#right").innerHTML =
    `<div class="spread"><div class="grow"><small>${translate("Играет из")}</small><b class="cut">${esc(playbackHeading())}</b></div>${btn("radio:" + k, ico("radio") + translate("Радио по треку"), "box")}</div>
 ${tab === "queue" ? btn("menu:" + k, art(now, 340), "", translate("Действия с треком")).replace("<button", '<button id="big"') : "<br>"}
 <div class="line"><div class="grow"><b class="cut nowTitle" title="${esc(t.title)}">${esc(t.title)}</b>${btn(t.local ? "lib:local" : "site:" + k, esc(t.artist), "dim cut")}</div>${icon("hide:" + k, "thumbs-down", translate("Меньше такого")) + likeBtn(now)}</div>
 <div class="tabs">${["queue", "lyrics"].map((v, i) => btn(v, (v === tab ? ico("check") : "") + [translate("Дальше"), translate("Текст")][i], v === tab ? "selected" : "")).join("")}</div>
 <div id="queue">${
   tab === "lyrics"
     ? lyricView(false)
     : queue
         .slice(0, 50)
         .map(
           (id, i) =>
             `<div data-do="jump:${i}" class="row" data-ref="${ref(id)}" draggable="true">${art(id, 46) + songInfo(id) + ico("equal") + icon("drop:" + i, "x", translate("Убрать"))}</div>`,
         )
         .join("") || `<div class="hint">${translate("Конец очереди")}</div>`
 }</div>`;
  highlightLyrics(true);
}
function startSound() {
  bindSeek($("#seek"), $("#pos"));
  if (navigator.mediaSession)
    for (const [action, handler] of Object.entries({
      play: () => !playing && !starting && actions.toggle(),
      pause: () => (playing || starting) && actions.toggle(),
      previoustrack: () => actions.prev(),
      nexttrack: () => advance(),
      seekto: (d) => seek(d.seekTime),
    }))
      navigator.mediaSession.setActionHandler(action, handler);
  Object.assign(actions, {
    toggle: () => {
      if (iframe) return desired ? pauseWidget() : askForPlay();
      if (starting) {
        stopAudio();
        footer();
        return;
      }
      if (deck) {
        if (!deck.el.paused) {
          deck.el.pause();
          release(tail);
          tail = null;
          deck.volume.gain.cancelScheduledValues(audioCtx.currentTime);
          deck.volume.gain.value = 1;
        } else {
          audioCtx?.resume();
          deck.el.play().catch(warn);
        }
      } else play(now);
    },
    prev: () => {
      if (pos > 4 || !past.length) return seek(0);
      queue.unshift(now);
      play(past.pop(), 0, false);
    },
    next: () => advance(),
    shuffle: () => {
      cfg.shuffle = !cfg.shuffle;
      if (cfg.shuffle) queue = mixed(queue);
      saveConfig();
      footer();
      right();
    },
    repeat: () => {
      cfg.repeat = ((cfg.repeat || 0) + 1) % 3;
      planAhead();
      saveConfig();
      footer();
    },
    mute: () => {
      if (cfg.volume !== 0) cfg.oldVol = cfg.volume ?? 0.55;
      volume(cfg.volume === 0 ? cfg.oldVol || 0.55 : 0);
    },
    panel: () => document.body.classList.toggle("noRight"),
    queue: () => {
      tab = "queue";
      right();
    },
    jump: (k) => {
      past.push(...queue.splice(0, +k));
      advance();
    },
    drop: (k) => {
      queue.splice(+k, 1);
      right();
      save();
    },
    sleep: () =>
      sheet(
        `<h2>${translate("Таймер сна")}</h2>` +
          [15, 30, 45, 60, 90, 0]
            .map((n) =>
              row(
                "timer:" + n,
                "moon",
                n ? n + ` ${translate("мин")}` : translate("Отключить"),
              ),
            )
            .join(""),
      ),
    timer: (k) => {
      clearTimeout(sleepId);
      sleepAt = Number(k);
      if (sleepAt)
        sleepId = setTimeout(() => {
          if (playing) actions.toggle();
          sleepAt = 0;
          footer();
        }, sleepAt * 60000);
      closeSheet();
      footer();
      toast(
        sleepAt
          ? `${translate("Пауза через")} ` + k + ` ${translate("мин")}`
          : translate("Таймер отключён"),
      );
    },
    sound: soundSheet,
    preset: (k) => {
      cfg.audio = { ...defaults(), ...presets[k][1] };
      applyAudio();
      saveConfig();
      soundSheet();
    },
    protect: () => {
      const a = settingsAudio();
      a.protect = !a.protect;
      applyAudio();
      saveConfig();
      soundSheet();
    },
    saveFx: () => {
      const title = $("#fxName").value.trim();
      if (!title) return;
      cfg.fx ??= [];
      cfg.fx.unshift([title, structuredClone(settingsAudio())]);
      cfg.fx.length = Math.min(40, cfg.fx.length);
      saveConfig();
      soundSheet();
    },
    useFx: (k) => {
      cfg.audio = structuredClone(cfg.fx[k][1]);
      saveConfig();
      applyAudio();
      soundSheet();
    },
    copyFx: async (k) => copy(await encodeFX(...cfg.fx[k])),
    importFx: async () => {
      const p = await decodeFX($("#fxCode").value);
      cfg.fx ??= [];
      cfg.fx.unshift(p);
      cfg.fx.length = Math.min(cfg.fx.length, 40);
      cfg.audio = structuredClone(p[1]);
      saveConfig();
      applyAudio();
      soundSheet();
      toast(translate("Пресет применён"));
    },
    deleteFx: (k) => {
      cfg.fx.splice(+k, 1);
      saveConfig();
      soundSheet();
    },
    fade: fadeSheet,
  });
}
const presets = [
  ["Без эффектов", {}],
  ["Чистый бас", { bass: 9, mud: 35, bands: [2, 2, 2, 0, 0, 0, 0, 2, 2, 0] }],
  [
    "Клубный",
    { bass: 8, mud: 30, stereo: 125, bands: [0, 2, 3, 0, -2, 0, 0, 0, 2, 0] },
  ],
  ["Инфра-808", { bass: 10, mud: 40, bands: [4, 2, 0, 0, -2, 0, 0, 0, 0, 0] }],
  [
    "3D-Космос",
    { bass: 5, stereo: 175, verb: 15, bands: [0, 0, 0, 0, 0, 0, 0, 2, 0, 3] },
  ],
  [
    "Slowed + Reverb",
    { speed: 0.83, verb: 30, bass: 7, mud: 25, drive: 15, stereo: 135 },
  ],
  ["Speed Up", { speed: 1.19, bass: 6, bands: [0, 0, 2, 0, 0, 0, 0, 2, 3, 0] }],
  [
    "Lo-fi",
    {
      lofi: 65,
      verb: 10,
      speed: 0.94,
      bass: 5,
      drive: 35,
      bands: [0, 0, 0, 2, 0, 0, 0, 0, -8, -10],
    },
  ],
  ["Вокал", { bass: 3, mud: 35, bands: [0, 0, 0, 0, -2, 2, 3, 2, 0, 0] }],
  [
    "Raw",
    {
      bass: 12,
      drive: 65,
      protect: false,
      bands: [3, 3, 2, 0, 0, 0, 0, 0, 0, 0],
    },
  ],
];
const bandKeys = [
  "subBass",
  "deepBass",
  "punchBass",
  "upperBass",
  "lowMids",
  "mids",
  "upperMids",
  "presence",
  "treble",
  "airBand",
];
async function checksum(payload) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(payload),
  );
  return Array.from(new Uint8Array(digest, 0, 6), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
async function encodeFX(name, a) {
  const audio = {
    antiClip: a.protect,
    preamp: Math.max(0.5, a.preamp / 100),
    bassBoost: a.bass,
    mudCut: a.mud,
    warmth: a.drive,
    stereoWidth: Math.max(0, a.stereo - 100),
    reverbMix: a.verb,
    speedPitch: a.speed,
    snapLofi: a.lofi,
    snapStereo: a.stereo,
    snapGain: a.preamp,
  };
  bandKeys.forEach((key, i) => (audio[key] = a.bands[i]));
  const data = new TextEncoder().encode(JSON.stringify({ v: 1, name, audio }));
  const payload = btoa(String.fromCharCode(...data))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return "SC1." + payload + "." + (await checksum(payload));
}
async function decodeFX(code) {
  const [prefix, payload, check, ...rest] = code.trim().split(".");
  if (
    prefix !== "SC1" ||
    !payload ||
    code.length > 8192 ||
    rest.length ||
    (await checksum(payload)) !== check
  )
    throw Error(translate("Проверь код SC1"));
  const {
    name,
    v,
    audio: a,
  } = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(
        atob(payload.replaceAll("-", "+").replaceAll("_", "/")),
        (c) => c.charCodeAt(0),
      ),
    ),
  );
  if (
    v !== 1 ||
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 64 ||
    typeof a.antiClip !== "boolean"
  )
    throw Error(translate("Неверные данные пресета"));
  const valid = (n, min = 0, max = 100) => {
    if (!Number.isFinite(n) || n < min || n > max)
      throw Error(translate("Недопустимый параметр"));
    return n;
  };
  return [
    name,
    {
      ...defaults(),
      bands: bandKeys.map((key, i) => valid(a[key], -15, i < 4 ? 20 : 15)),
      protect: a.antiClip,
      bass: valid(a.bassBoost, 0, 25),
      drive: valid(a.warmth),
      mud: valid(a.mudCut),
      stereo: valid(a.snapStereo ?? 100 + valid(a.stereoWidth), 0, 200),
      verb: valid(a.reverbMix),
      speed: valid(a.speedPitch, 0.5, 2),
      preamp: valid(a.snapGain ?? valid(a.preamp, 0.5, 4) * 100, 0, 400),
      lofi: valid(a.snapLofi ?? 0),
    },
  ];
}
function slider(key, label, v, min, max, step = 1, unit = "") {
  return `<label class="row"><span class="grow">${label}</span><input type="range" data-slider="${key}" min="${min}" max="${max}" step="${step}" value="${v}"><span style="width:60px;text-align:right" data-unit="${unit}">${v}${unit}</span></label>`;
}
function rangeActions(cb) {
  syncRanges();
  for (let r of $$(
    $("#popup").hidden ? "#main [data-slider]" : "#popup [data-slider]",
  ))
    r.oninput = () => {
      pct(r);
      r.nextElementSibling.textContent =
        r.value + r.nextElementSibling.dataset.unit;
      cb(r.dataset.slider, +r.value);
    };
}
function soundSheet() {
  const a = settingsAudio();
  sheet(`<h2>${translate("Звук")}</h2><small id="audioStatus">${esc(audioStatus())}</small> <div class="line" style="flex-wrap:wrap">${presets.map(([n], i) => btn("preset:" + i, translate(n), "box")).join("")}</div>
 <h3>${translate("Эквалайзер")}</h3><div class="eq">${bands.map((f, i) => `<label><input type="range" data-slider="eq${i}" min="-15" max="${i < 4 ? 20 : 15}" value="${a.bands[i]}"><span data-unit="">${a.bands[i]}</span><small>${freq(f)}</small></label>`).join("")}</div>
 ${row("protect", "zap", translate("Защита от перегруза"), a.protect ? translate("Вкл") : translate("Выкл"))}
 ${[
   ["speed", translate("Скорость"), 0.5, 2, 0.05, "×"],
   ["preamp", translate("Усиление"), 0, 400, 1, "%"],
   ["bass", "Bass Boost", 0, 25, 1, ` ${translate("дБ")}`],
   ["mud", translate("Срез · 255 Гц"), 0, 100],
   ["drive", translate("Перегруз"), 0, 100],
   ["stereo", translate("Стерео"), 0, 200],
   ["verb", translate("Реверберация"), 0, 100],
   ["lofi", "Lo-fi", 0, 100],
 ]
   .map(([k, n, min, max, step = 1, u = "%"]) =>
     slider(k, n, a[k], min, max, step, u),
   )
   .join("")}
 ${row("fade", "shuffle", translate("Переход между треками"), (cfg.fade || 0) + ` ${translate("с")}`)}
 <h3>${translate("Мои пресеты")}</h3><div class="line"><input id="fxCode" class="grow" maxlength="8192" placeholder="${translate("Код SC1.…")}">${btn("importFx", translate("Применить"), "btn")}</div><br><div class="line"><input class="grow" id="fxName" placeholder="${translate("Название")}" maxlength="40">${btn("saveFx", translate("Сохранить"), "btn primary")}</div>
 ${(cfg.fx || []).map(([name], i) => `<div class="line">${row("useFx:" + i, "sliders-vertical", name) + icon("copyFx:" + i, "copy", translate("Код SC1")) + icon("deleteFx:" + i, "x", translate("Удалить"))}</div>`).join("")}`);
  rangeActions((k, v) => {
    if (k.startsWith("eq")) a.bands[+k.slice(2)] = v;
    else a[k] = v;
    applyAudio();
    queueConfigSave();
  });
}

function transition(a = now, b = queue[0]) {
  const l = state.lists.find((l) => l.title === source && l.ids?.includes(a));
  const options = state.transitions?.[a + "|" + b] || cfg;
  return l?.fade == null
    ? options
    : { ...options, fade: l.fade ? options.fade || 3 : 0 };
}
function fadeSheet() {
  const from = now,
    to = queue[0],
    key = from + "|" + to;
  const own = !!state.transitions?.[key],
    current = transition();
  const label = to ? tracks.get(to).title : translate("Дальше");
  sheet(
    `<h2>${translate("Переход между треками")}</h2>
 <div class="cross"><b class="cut">${esc(tracks.get(from).title)}</b><b class="cut">${esc(label)}</b></div>
 ${to ? switcher("pair", translate("Отдельно для этой пары"), own) : ""}
 ${slider("fade", translate("Перекрытие"), current.fade || 0, 0, 12, 0.5, ` ${translate("с")}`)}
 <div class="tabs">${[translate("Перетекают"), translate("Второй сразу"), translate("Равная мощность"), translate("Через тишину")].map((n, i) => btn("curve:" + i, n, (current.curve || 0) === i ? "selected" : "")).join("")}</div>
 ${slider("intro", translate("Плавное начало"), current.intro || 0, 0, 5, 0.25, ` ${translate("с")}`)}
 <small>${translate("Переход для файлов и прямых потоков. Виджет переключает треки без наложения.")}</small><br>
 ${to ? btn("testFade", ico("play", true) + translate("Прослушать переход"), "wide pill") : ""}
 ${btn("close", translate("Готово"), "wide pill primary")}`.replace(
      'data-do="switch:pair"',
      'data-do="pair"',
    ),
  );
  function change(k, v) {
    current[k] = v;
    if (own) save();
    else queueConfigSave();
  }
  actions.pair = () => {
    state.transitions ??= {};
    if (own) delete state.transitions[key];
    else
      state.transitions[key] = {
        curve: cfg.curve || 0,
        fade: cfg.fade || 0,
        intro: cfg.intro || 0,
      };
    save();
    fadeSheet();
  };
  actions.curve = (k) => {
    change("curve", +k);
    fadeSheet();
  };
  actions.testFade = async () => {
    if (
      !deck ||
      now !== from ||
      queue[0] !== to ||
      !Number.isFinite(deck.el.duration)
    )
      return toast(
        translate("Сначала включи трек из файла или прямого потока"),
      );
    seek(deck.el.duration - (current.fade || 0) - 3);
    await deck.el.play();
    closeSheet();
  };
  rangeActions((k, v) => change(k, v));
}
window.addEventListener("snap-ready", startSound);

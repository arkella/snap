// Pointer position lives in this window only. There is one speculative player,
// independent of the current track and the reserved first item in the queue.
const approachRadius = 36,
  leaveRadius = approachRadius * 3;
const playableSelector = [
  ".playlistTile",
  ".track[data-ref]",
  ".singerSong[data-ref]",
  ".hit[data-ref]",
  "[data-do^='lib:']",
  "[data-do^='single:']",
  "[data-do^='jump:']",
  "[data-do^='waveJump:']",
  "[data-do=all]",
  "[data-do^='artistPlay:']",
  "[data-do^='daily']",
  "[data-do^='flowFrom:']",
].join(",");
let cursorPoint,
  nearby,
  probing,
  proximityTimer,
  proximityTask,
  lastProbe = 0,
  lastCandidate = -Infinity;
function canPrefetch() {
  const net = navigator.connection;
  return (
    navigator.onLine !== false &&
    !net?.saveData &&
    !["slow-2g", "2g"].includes(net?.effectiveType) &&
    !(net?.downlink > 0 && net.downlink < 1)
  );
}
function priorityPlayback() {
  return (
    starting || (playing && lastTick && performance.now() - lastTick > 1700)
  );
}
function distanceToCard(box, x, y) {
  return Math.hypot(
    Math.max(box.left - x, x - box.right, 0),
    Math.max(box.top - y, y - box.bottom, 0),
  );
}
function nearControl(x, y) {
  let nearest = null,
    best = Infinity;
  // Hit-test only a small ring, never force a layout read for the whole library.
  for (let i = -1; i < 12; i++) {
    const angle = (i * Math.PI) / 6;
    const px = x + (i < 0 ? 0 : Math.cos(angle) * approachRadius);
    const py = y + (i < 0 ? 0 : Math.sin(angle) * approachRadius);
    const hit = document.elementFromPoint(px, py);
    const el = hit?.closest(".playlistTile") || hit?.closest(playableSelector);
    if (!el || el === nearest || el.disabled) continue;
    const distance = distanceToCard(el.getBoundingClientRect(), x, y);
    if (distance <= approachRadius && distance < best) {
      nearest = el;
      best = distance;
      if (!best) break;
    }
  }
  return nearest;
}
function candidate(el) {
  const control = el.matches(".playlistTile")
    ? el.querySelector(".tilePlay")
    : el;
  const [op, key] = (control?.dataset.do || "").split(":");
  if (op === "listenList" || op === "lib" || op === "listenCard") {
    if (key === "likes") return { id: state.likes[0] };
    if (key === "local") return { id: state.files[0] };
    const remote = op === "listenCard";
    const list = remote
      ? state.lists.find((l) => l.url === keys[key])
      : getList(key);
    const url = remote ? keys[key] : list?.url;
    const cache = url && collectionCache.get(url);
    const id =
      list?.ids?.[0] ||
      (cache && Date.now() - cache.at < 120000 ? cache.ids?.[0] : null);
    return { id, url };
  }
  if (op === "all" || op === "artistPlay") return { id: shown[0] };
  if (op === "daily") return { id: daily(Number(key) || 0)[0] };
  if (op === "jump" || op === "waveJump") return { id: queue[+key] };
  return { id: keys[control?.dataset.ref ?? key] };
}
function clearCandidate() {
  clearTimeout(proximityTask);
  probing = null;
  const old = nearby;
  nearby = null;
  if (!old) return;
  if (old.id && old.id !== now && !queue.slice(0, 5).includes(old.id)) {
    priorityMeta.delete(old.id);
    warmMeta.delete(old.id);
  }
  old.cancel?.();
  if (staged?.intent === old) discardHover();
  trimLocalBuffers();
}
function openPreparedPage() {
  // A click on a cover hands the warm player to the destination page.
  if (
    staged?.intent &&
    (shown[0] === staged.id ||
      (nearby?.url && nearby.url === (view.url || getList(view.key)?.url)))
  )
    delete staged.intent;
  resetProximity();
}
function resetProximity() {
  clearTimeout(proximityTimer);
  proximityTimer = null;
  cursorPoint = null;
  clearCandidate();
}
function prepareCandidate(intent, id) {
  if (
    nearby !== intent ||
    !ready ||
    !id ||
    !tracks.has(id) ||
    !intent.el.isConnected
  )
    return;
  intent.id = id;
  if (id === now) return;
  if (priorityPlayback()) {
    intent.deferred = true;
    return;
  }
  if (localKey(id)) return warmLocal(id);
  if (!canPrefetch() || !me?.site) return;
  prioritizeArt([id]);
  if (staged?.id === id) staged.intent = intent;
  else if (id !== reserved?.id) stageNext(id, 0, intent);
}
async function loadCandidate(intent) {
  if (
    nearby !== intent ||
    !ready ||
    priorityPlayback() ||
    !intent.el.isConnected
  )
    return;
  const { id, url } = candidate(intent.el);
  if (id) return prepareCandidate(intent, id);
  if (
    !url ||
    !me?.site ||
    !canPrefetch() ||
    !url.startsWith("https://soundcloud.com/")
  )
    return;
  intent.url = url;
  // Preview data can warm a player, but must never replace a saved playlist.
  intent.preview = (data) => {
    const first = data.tracks?.find((t) => t.kind === "track");
    if (nearby === intent && !intent.id && first)
      prepareCandidate(intent, ingest([first])[0]);
  };
  try {
    const rows = await readCollection(url, intent);
    if (nearby !== intent || !rows.length) return;
    if (rows.complete) {
      intent.rows = rows;
      intent.at = Date.now();
    }
    prepareCandidate(intent, ingest([rows[0]])[0]);
  } catch {
    /* Clicking still performs the normal foreground request. */
  }
}
function inspectProximity() {
  proximityTimer = null;
  lastProbe = performance.now();
  if (!cursorPoint || !ready || document.hidden) return resetProximity();
  const { x, y } = cursorPoint;
  if (
    nearby &&
    (!nearby.el.isConnected ||
      distanceToCard(nearby.el.getBoundingClientRect(), x, y) > leaveRadius)
  )
    clearCandidate();
  if (priorityPlayback()) return;
  const el = nearControl(x, y);
  if (el && nearby?.el === el && nearby.deferred) {
    nearby.deferred = false;
    prepareCandidate(nearby, nearby.id);
  }
  if (el === probing) return;
  clearTimeout(proximityTask);
  probing = null;
  if (!el || el === nearby?.el) return;
  probing = el;
  proximityTask = setTimeout(
    () => {
      probing = null;
      if (
        !cursorPoint ||
        !el.isConnected ||
        priorityPlayback() ||
        !ready ||
        nearControl(cursorPoint.x, cursorPoint.y) !== el
      )
        return;
      clearCandidate();
      lastCandidate = performance.now();
      nearby = { el };
      loadCandidate(nearby);
    },
    Math.max(85, 360 - (performance.now() - lastCandidate)),
  );
}
function scheduleProximity() {
  if (!cursorPoint || proximityTimer != null) return;
  proximityTimer = setTimeout(
    inspectProximity,
    Math.max(0, 55 - (performance.now() - lastProbe)),
  );
}
window.addEventListener("snap-ready", () => {
  document.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "touch" || e.buttons) return;
      if (e.target.closest?.("footer,#wave,#popup,header")) {
        if (cursorPoint) resetProximity();
        return;
      }
      cursorPoint = { x: e.clientX, y: e.clientY };
      scheduleProximity();
    },
    { passive: true },
  );
  document.addEventListener("scroll", scheduleProximity, {
    capture: true,
    passive: true,
  });
  window.addEventListener("resize", scheduleProximity);
  document.documentElement.addEventListener("pointerleave", resetProximity);
  window.addEventListener("blur", resetProximity);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) resetProximity();
  });
});

// Only local / offline blobs are opened directly. Keep the actual paused
// audio element so a click reuses its decoder, buffered ranges and URL.
const localBuffers = new Map();
function localKey(id) {
  const t = tracks.get(id);
  if (t?.local) return t.offlineKey || id;
  if (state.offline?.includes(id)) return offlineKey(id);
}
function trimLocalBuffers(all = false) {
  for (const [id, d] of localBuffers) {
    if (
      !all &&
      (id === nearby?.id ||
        id === now ||
        (["library", "catalogue", "radio", "today"].includes(view.page) &&
          shown[0] === id) ||
        (cfg.repeat !== 2 && queue.slice(0, 5).includes(id))) &&
      d.key === localKey(id)
    )
      continue;
    localBuffers.delete(id);
    d.el.onprogress = null;
    release(d);
  }
}
function warmLocal(id) {
  const key = localKey(id);
  if (!key || localBuffers.has(id) || (id === now && deck)) return;
  const el = new Audio();
  const d = { el, key };
  localBuffers.set(id, d);
  el.preload = "auto";
  el.preservesPitch = false;
  el.crossOrigin = "anonymous";
  el.onprogress = () => {
    if (el.buffered.length && el.buffered.end(0) >= 10) el.preload = "none";
  };
  d.ready = store(key)
    .then((file) => {
      if (localBuffers.get(id) !== d) return;
      if (!file) {
        localBuffers.delete(id);
        return;
      }
      d.url = URL.createObjectURL(file);
      el.src = d.url;
      return d;
    })
    .catch(() => {
      if (localBuffers.get(id) === d) localBuffers.delete(id);
    });
}
async function takeLocal(t, rev) {
  const d = localBuffers.get(t.id);
  if (
    !d ||
    d.key !== (t.offlineKey || t.id) ||
    !(await d.ready) ||
    rev !== epoch ||
    localBuffers.get(t.id) !== d
  )
    return;
  localBuffers.delete(t.id);
  d.el.onprogress = null;
  d.el.preload = "auto";
  if (d.el.error) {
    release(d);
    return;
  }
  return d;
}
let aheadTimer, aheadSignature;
function planAhead() {
  clearTimeout(aheadTimer);
  trimLocalBuffers();
  if (!ready || starting) return;
  aheadTimer = setTimeout(() => {
    if (!ready || priorityPlayback()) return;
    const next = cfg.repeat === 2 ? [] : queue.slice(0, 5);
    const key = JSON.stringify([now, ...next]);
    if (reserved && reserved.id !== next[0]) dropReserved();
    if (key !== aheadSignature) {
      aheadSignature = key;
      for (const id of next) if (localKey(id)) warmLocal(id);
      if (me?.site && canPrefetch()) prioritizeArt([now, ...next]);
    }
    if (next[0] && me?.site && canPrefetch() && !localKey(next[0]))
      stageNext(next[0], 0);
    pumpImages();
    fillCovers();
    scheduleProximity();
  }, 120);
}

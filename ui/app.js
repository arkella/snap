"use strict";
win("mounted");
document.getElementById("launch").classList.add("running");
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const esc = (v) =>
  String(v ?? "").replace(
    /[<>"'&]/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const ico = (name, fill = false) =>
  `<svg aria-hidden="true" class="${fill ? "filled" : ""}" viewBox="0 0 24 24"><use href="#snap-i-${name}"/></svg>`;
const btn = (action, body, cls = "", tip = "") =>
  `<button data-do="${esc(action)}" class="${cls}" title="${esc(tip)}" aria-label="${esc(tip || body.replace(/<[^>]*>/g, ""))}">${body}</button>`;
const icon = (a, n, t, c = "", fill = false) =>
  btn(a, ico(n, fill), "icon " + c, t);
const row = (a, n, t, s = "", end = "") =>
  btn(
    a,
    (n ? ico(n) : "") +
      `<span class="grow cut">${esc(t)}</span><small class="cut">${esc(s)}</small>` +
      (end || ico("chevron-right")),
    "row",
  );
const detail = (t, s = "") =>
  `<span class="grow"><b class="cut">${esc(t)}</b><small class="cut">${esc(s)}</small></span>`;
const clock = (s) =>
  Math.floor((s || 0) / 60) +
  ":" +
  String(Math.floor((s || 0) % 60)).padStart(2, "0");
const count = (n) =>
  uiLanguage === "en"
    ? n + (n === 1 ? " track" : " tracks")
    : n +
      " " +
      (n % 100 >= 11 && n % 100 <= 14
        ? "треков"
        : n % 10 === 1
          ? "трек"
          : n % 10 >= 2 && n % 10 <= 4
            ? "трека"
            : "треков");
const unique = (list) => [...new Set(list)];
const hash = (s) =>
  [...String(s)].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7);
const mixed = (items) => {
  let a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    let j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const trendColors = [
  "#c5efd8",
  "#ffc0ca",
  "#cde7ff",
  "#ffd5bf",
  "#e3f7a5",
  "#f5d0ef",
  "#ebceae",
  "#a4ecea",
];
const pending = new Map(),
  actions = {},
  tracks = new Map(),
  refs = new Map(),
  keys = [];
let serial = 0,
  toastTimer,
  db,
  me,
  state,
  cfg = JSON.parse(localStorage.settings || "{}"),
  scope = "guest",
  start = [],
  queue = [],
  past = [],
  now,
  source = "Для тебя",
  sourceKey = "Для тебя",
  sourceSuffix = "",
  pos = 0,
  playing = false,
  tab = "queue",
  view = { page: "home" },
  back = [],
  forward = [],
  shown = [],
  selection = new Set(),
  anchor = 0,
  libraryFilter = "",
  limit = 70,
  order = 0,
  ready = false,
  drag = [],
  busy = false;
function call(op, args = {}) {
  return new Promise((ok, no) => {
    const id = ++serial;
    pending.set(id, { ok, no });
    window.ipc.postMessage(JSON.stringify({ id, op, args }));
  });
}
window.receive = (id, val, error) => {
  const entry = pending.get(id);
  if (!entry) return;
  pending.delete(id);
  if (error) entry.no(Error(translate(error)));
  else entry.ok(val);
};
function toast(str) {
  clearTimeout(toastTimer);
  $("#toast").textContent = str;
  $("#toast").hidden = false;
  toastTimer = setTimeout(() => ($("#toast").hidden = true), 3400);
}
function warn(err) {
  toast(err.message || String(err));
}
window.addEventListener("unhandledrejection", (e) => warn(e.reason));
function closeSheet() {
  $("#popup").hidden = true;
  $("#popup").innerHTML = "";
}
function sheet(html) {
  if (!$("#finder").hidden) dismissFinder();
  $("#popup").innerHTML =
    `<div class="sheet">${icon("close", "x", translate("Закрыть"), "circle")}${html}</div>`;
  $("#popup").hidden = false;
}
function win(cmd) {
  window.ipc.postMessage(JSON.stringify({ id: 0, op: "win:" + cmd }));
}
function copy(s) {
  return navigator.clipboard
    .writeText(s)
    .then(() => toast(translate("Скопировано")));
}
function saveFile(file, name) {
  let link = document.createElement("a");
  link.download = name;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
function saveConfig() {
  localStorage.settings = JSON.stringify(cfg);
}
function store(key, val) {
  return new Promise((ok, no) => {
    const write = val !== undefined,
      tx = db.transaction("data", write ? "readwrite" : "readonly"),
      data = tx.objectStore("data");
    const req = write
      ? val === null
        ? data.delete(key)
        : data.put(val, key)
      : data.get(key);
    tx.oncomplete = () => ok(req.result);
    tx.onabort = () =>
      no(tx.error || Error(translate("Не удалось сохранить данные")));
  });
}
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 250);
}
function flush() {
  if (!state) return;
  saveStats();
  const needed = unique([
    ...state.likes,
    ...(state.offline || []),
    ...Object.values(state.daily || {}).flat(),
    ...state.files,
    ...state.history,
    ...(state.recentSearch || []),
    ...state.lists.flatMap((l) => l.ids || []),
    ...(state.profile.top || []),
    state.profile.song,
    ...queue.slice(0, 40),
    now,
  ]);
  const storedTracks = needed.map((x) => tracks.get(x)).filter(Boolean);
  state.last = now;
  state.queue = queue.slice(0, 40);
  state.source = source;
  state.sourceKey = sourceKey;
  state.sourceSuffix = sourceSuffix;
  return store("state:" + scope, { ...state, tracks: storedTracks });
}
function ref(id) {
  if (!refs.has(id)) {
    refs.set(id, keys.length);
    keys.push(id);
  }
  return refs.get(id);
}
function trackCover(src) {
  return /^https:\/\/[\w.-]+\.sndcdn\.com\/artworks-/i.test(src || "");
}
function ingest(list) {
  let ids = [];
  for (let item of list) {
    if (!item?.id) continue;
    let t = tracks.get(item.id);
    if (!t) tracks.set(item.id, (t = { id: item.id }));
    for (let [k, v] of Object.entries(item)) {
      if (k === "art" && !item.local && !t.local) {
        if (
          !trackCover(v) ||
          (t.artChecked &&
            !item.artChecked &&
            Date.now() - t.artChecked < 86400000)
        )
          continue;
      }
      if (v || t[k] === undefined) t[k] = v;
    }
    ref(t.id);
    ids.push(t.id);
  }
  return ids;
}
function art(id, size = 48, extra = "") {
  const kind = ["likes", "moods", "local"].includes(id) ? id : "",
    url =
      tracks.get(id)?.art ||
      coverCache.get(id) ||
      (id?.includes?.("/sets/") &&
        state?.lists?.find((l) => l.url === id)?.art) ||
      (/^data:image\/jpeg;base64,|^https:|^blob:/.test(id || "") &&
      !tracks.has(id)
        ? id
        : "");
  let src =
    url &&
    /^(https:\/\/[^/]+\.sndcdn\.com\/|data:image\/jpeg;base64,|blob:)/.test(url)
      ? url
      : "";
  if (src)
    src = src.replace(
      /-(large|t\d+x\d+)\./,
      Number(size) <= 85 ? "-large." : "-t500x500.",
    );
  const symbol =
    kind === "likes"
      ? "heart"
      : kind === "local"
        ? "inbox"
        : kind === "moods"
          ? ""
          : extra.includes("avatar")
            ? "user"
            : "music-2";
  const track = tracks.get(id);
  const verify =
    track && !track.local && !(Date.now() - track.artChecked < 86400000);
  return `<span ${id?.startsWith?.("https://soundcloud.com/") ? (src && !verify ? "data-art-id=" : "data-cover=") + ref(id) : ""} class="art ${kind} ${extra}" style="--h:${hash(id) % 360};--size:${typeof size === "number" ? size + "px" : size}">${symbol ? ico(symbol, kind === "likes") : ""}${src ? `<img draggable="false" alt="" loading="lazy" decoding="async" data-original="${esc(url)}" src="${esc(src)}">` : ""}</span>`;
}
document.addEventListener(
  "error",
  (e) => {
    const img = e.target;
    if (img.tagName !== "IMG") return;
    if (
      img.dataset.original &&
      img.src !== img.dataset.original &&
      img.dataset.original.startsWith("https://")
    ) {
      img.src = img.dataset.original;
      delete img.dataset.original;
      return;
    }
    const node = img.closest("[data-art-id]");
    img.remove();
    if (node) {
      const id = keys[node.dataset.artId];
      node.dataset.cover = node.dataset.artId;
      delete node.dataset.artId;
      if (id && !checkedCovers.has(id)) {
        pendingCovers.set(id, node);
        fillCovers();
      }
    }
  },
  true,
);
function go(page, data = {}) {
  back.push(view);
  if (back.length > 35) back.shift();
  forward = [];
  show({ page, ...data });
}
const reducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;
async function revealApp() {
  const splash = $("#launch");
  if (!splash || splash.dataset.leaving) return;
  splash.dataset.leaving = "true";
  if (!reducedMotion()) {
    const entrance = splash.getAnimations({ subtree: true });
    await Promise.race([
      Promise.allSettled(entrance.map((a) => a.finished)),
      new Promise((resolve) => setTimeout(resolve, 1150)),
    ]);
    const fade = splash.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 205,
      easing: "ease-in-out",
      fill: "forwards",
    });
    await fade.finished.catch(() => {});
  }
  splash.remove();
}
let pageMotion;
function show(next) {
  if (document.body.classList.contains("full")) actions.full();
  view = next;
  if (view.titleKey) view.title = pageHeading(view);
  selection.clear();
  limit = 70;
  order = 0;
  closeSheet();
  render(true);
  openPreparedPage();
  $("#main").scrollTop = 0;
  pageMotion?.cancel();
  if (!reducedMotion())
    pageMotion = $("#main").animate(
      [
        { opacity: 0.55, transform: "translateY(7px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 210, easing: "cubic-bezier(.22,.77,.24,1)" },
    );
  if (
    me?.site &&
    !starting &&
    ["library", "artist", "today", "catalogue"].includes(view.page) &&
    shown.length
  )
    stageNext(shown[0], 160);
}
function render(navigation = false) {
  const top = $("#main").scrollTop;
  $("#nav").innerHTML =
    icon("back", "chevron-left", translate("Назад")) +
    icon("nextPage", "chevron-right", translate("Вперёд"));
  $("#nav").firstChild.disabled = !back.length;
  $("#nav").lastChild.disabled = !forward.length;
  $("#house").innerHTML = icon(
    "home",
    "house",
    translate("Главная"),
    "",
    view.page === "home",
  );
  $("#mag").innerHTML = ico("search");
  $("#tools").innerHTML =
    icon("light", cfg.light ? "moon" : "sun", translate("Сменить тему")) +
    btn(
      "avatar",
      art(profileImages.avatar || me?.avatar, 36, "avatar"),
      "",
      translate("Профиль SoundCloud"),
    ) +
    icon("min", "minus", translate("Свернуть"), "win") +
    icon("max", "maximize", translate("Развернуть"), "win") +
    icon("exit", "x", translate("Закрыть"), "win exit");
  if (navigation && waveActive()) drawWave();
  if (!navigation) sidebar();
  else $("#left")._lastSidebar = null;
  if (navigation)
    for (const b of $$("#left .row"))
      b.classList.toggle("chosen", b.dataset.do === "lib:" + view.key);
  shown = [];
  const pages = {
    home,
    artist: artistPage,
    catalogue: collectionPage,
    today: dailyPage,
    hub,
    feed,
    inbox,
    library: collection,
    search: collection,
    radio: collection,
    moods,
    settings,
    profile,
    design,
    badges,
    lyrics: lyricsPage,
    studio: studioPage,
    stations,
  };
  $("#main").innerHTML = pages[view.page]();
  $("#main").scrollTop = top;
  if (view.page === "studio") initStudio();
  if (view.page === "lyrics") highlightLyrics(true);
  syncRanges();
  if (!navigation) {
    footer();
    right();
  }
}
function sidebar() {
  const items = sidebarLists();
  let old = $("#left").scrollTop;
  const sidebarHtml =
    `<div class="spread"><button class="libTitle" data-do="collapse">${ico("library")}<span class="hide">${translate("Медиатека")}</span></button>${icon("create", "plus", translate("Создать плейлист"), "circle hide")}</div><div class="spread hide">${icon("filter", "search", translate("Поиск в медиатеке"))}${libraryFilter ? `<input id="lsearch" value="${esc(libraryFilter.trim())}" placeholder="${translate("Плейлист или артист")}">` : btn("sortLib", (cfg.alpha ? translate("По имени") : state.sidebarOrder ? translate("Мой порядок") : translate("Недавние")) + ico("list-filter"), "dim")}</div>` +
    items
      .filter((i) =>
        i[1].toLowerCase().includes(libraryFilter.trim().toLowerCase()),
      )
      .map(([id, t, s, cover, kind]) =>
        btn(
          id.startsWith("performer-") ? "artist:" + id.slice(10) : "lib:" + id,
          (id.startsWith("performer-")
            ? art(cover || id, 48, "avatar")
            : listBadge(id, cover, kind)) +
            detail(t, s) +
            (kind === "pin"
              ? ico("pin")
              : kind === "folder-open"
                ? ico(state.mixOpen ? "chevron-down" : "chevron-right")
                : ""),
          "row " + (kind || "") + " " + (view.key === id ? "chosen" : ""),
          t,
        ).replace(
          "<button",
          '<button draggable="true" data-library-id="' + esc(id) + '"',
        ),
      )
      .join("");
  if ($("#left")._lastSidebar === sidebarHtml) return;
  $("#left")._lastSidebar = sidebarHtml;
  $("#left").innerHTML = sidebarHtml;
  $("#left").scrollTop = old;
  if (libraryFilter)
    $("#lsearch").oninput = (e) => {
      libraryFilter = e.target.value || " ";
      sidebar();
      $("#lsearch").focus();
    };
}
function pool() {
  return unique([
    ...state.likes,
    ...state.history,
    ...state.files,
    ...start,
  ]).filter((id) => !state.hide.includes(id) && tracks.has(id));
}
function tiles(list) {
  return `<div class="stations">${list
    .map((id, i) => {
      let c = trendColors[i % 8],
        t = tracks.get(id);
      const open = btn(
        "radio:" + ref(id),
        `<span class="tile" style="background:${c};--color:${c}"><span class="spread"><i></i>${translate("Радио")}</span><span class="line">${art(list.at(i - 1), "42%")}${art(id, "60%")}${art(list[(i + 1) % list.length], "42%")}</span><b>${esc(t.title)}</b></span><small class="cut">${esc(t.artist)} ${translate("и похожие")}</small>`,
        "stationOpen",
      );
      return playlistCard(
        open,
        "listenRadio:" + ref(id),
        t.title,
        false,
        " station",
      );
    })
    .join("")}</div>`;
}
let playingCard = "";
function cardIcon(active) {
  return active && (playing || starting) ? "pause" : "play";
}
function syncCardButtons() {
  for (const button of $$(".tilePlay")) {
    const active = button.dataset.do === playingCard;
    const glyph = cardIcon(active);
    if (
      button.dataset.glyph === glyph &&
      button.classList.contains("onAir") === active
    )
      continue;
    button.classList.toggle("onAir", active);
    button.dataset.glyph = glyph;
    button.innerHTML = ico(glyph, true);
    button.setAttribute(
      "aria-label",
      (glyph === "pause"
        ? translate("Пауза")
        : active
          ? translate("Продолжить")
          : translate("Слушать")) +
        " · " +
        button.dataset.label,
    );
  }
}
function playlistCard(open, playAction, label, compact = false, extra = "") {
  const active = playingCard === playAction,
    glyph = cardIcon(active);
  return `<div class="playlistTile${compact ? " compact" : ""}${extra}">${open}<div class="playPlacement"><button type="button" class="tilePlay${active ? " onAir" : ""}" data-do="${esc(playAction)}" data-label="${esc(label)}" data-glyph="${glyph}" aria-label="${glyph === "pause" ? translate("Пауза") : active ? translate("Продолжить") : translate("Слушать")} · ${esc(label)}">${ico(glyph, true)}</button></div></div>`;
}
async function listenSeed(key, button) {
  const id = keys[key],
    t = tracks.get(id);
  if (!t) return;
  const station = button.dataset.do.startsWith("listenRadio:");
  const title = station ? `${translate("Радио ·")} ` + t.title : t.title;
  const initial = station
    ? [id, ...mixed(pool().filter((x) => x !== id && !state.hide.includes(x)))]
    : [id];
  playList(
    initial,
    0,
    title,
    button.dataset.do,
    station ? "Радио ·" : "",
    station ? " " + t.title : "",
  );
  if (!station) return;
  const before = epoch,
    oldQueue = queue;
  try {
    const list = await call(me && t.urn ? "related" : "search", {
      urn: t.urn,
      q: t.artist,
    });
    if (
      epoch !== before ||
      queue !== oldQueue ||
      !ready ||
      now !== id ||
      oldQueue.length !== initial.length - 1
    )
      return;
    queue = unique([...mixed(ingest(list)), ...queue]).filter(
      (x) => x !== id && !state.hide.includes(x),
    );
    if (playing && queue.length) stageNext(queue[0]);
    right();
    save();
  } catch {
    /* The local station remains playable. */
  }
}
function libraryCard(l, compact = false) {
  const title = l.title;
  const open = btn(
    "lib:" + l.key,
    art(setCover(l) || l.key, compact ? 58 : "100%") +
      (compact
        ? '<span class="cut">' + esc(title) + "</span>"
        : detail(title, count(l.ids?.length ?? l.count ?? 0))),
    "tileOpen",
    title,
  );
  return playlistCard(open, "listenList:" + l.key, title, compact);
}
let pendingCard = 0;
async function listenList(key, button, remote = false) {
  const ticket = ++pendingCard,
    owner = state,
    before = epoch;
  const url = remote ? keys[key] : null;
  const l = remote
    ? state.lists.find((item) => item.url === url)
    : getList(key);
  button?.setAttribute("aria-busy", "true");
  let ids, title;
  try {
    if (l) {
      if (!l.ids?.length) await loadSet(l);
      ids = l.ids;
      title = l.title;
    } else if (!remote && key === "likes") {
      ids = state.likes;
      title = translate("Нравится");
    } else if (url) {
      const cached = collectionCache.get(url);
      title =
        button?.closest(".playlistTile")?.querySelector(".scCard")?.title ||
        translate("Плейлист");
      if (cached?.ids?.length && Date.now() - cached.at < 120000)
        ids = cached.ids;
      else ids = ingest(await readCollection(url));
    }
    if (ticket !== pendingCard || owner !== state || !ready || epoch !== before)
      return;
    if (!ids?.length) return toast(translate("В плейлисте пока нет треков"));
    return playList(
      ids,
      0,
      title,
      button?.dataset.do,
      !remote && key === "likes" ? "Нравится" : "",
    );
  } finally {
    button?.removeAttribute("aria-busy");
  }
}
function home() {
  const list = selectionPool();
  return `<div class="home"><div class="quick">${
    libraryCard({ key: "likes", title: translate("Нравится") }, true) +
    state.lists
      .slice(0, 3)
      .map((l) => libraryCard(l, true))
      .join("")
  }</div>
 ${heroes(list)}
 <div class="spread"><h2>${translate("Для тебя")}</h2>${btn("stations", translate("Показать все"), "dim")}</div>${tiles(list.slice(0, 7))}
 <div class="spread"><h2>${translate("Плейлисты")}</h2>${btn("create", ico("plus") + translate("Новый"), "dim")}</div>
 <div class="albumStrip">${
   state.lists
     .filter((l) => !inFolder(l))
     .map((l) => libraryCard(l))
     .join("") +
   btn(
     "create",
     '<span class="art">' +
       ico("plus") +
       "</span>" +
       detail(translate("Новый плейлист"), translate("Добавить треки")),
     "newTile",
   )
 }</div>${personalShelves()}
 <h2>${state.history.length ? translate("Недавно слушали") : translate("Включить сейчас")}</h2>${rows(state.history.length ? state.history.slice(0, 12) : list.slice(0, 8))}</div>`;
}

function stations() {
  return `<h1>${translate("Для тебя")}</h1>` + tiles(pool().slice(0, 48));
}
const genres = ["Chill", "Phonk", "Lo-fi", "Techno", "Ambient", "Hip-hop"];
function moods() {
  return (
    `<h1>${translate("Под настроение")}</h1><h2>${translate("Выбери настроение")}</h2><div class="stations">` +
    genres
      .map((g, i) =>
        btn(
          "genre:" + i,
          `<span class="tile" style="background:${trendColors[i]}"><b>${g}</b>${art(pool()[i], 55)}${ico("play", true)}</span>`,
          "station",
        ),
      )
      .join("") +
    "</div>"
  );
}
function likeLabel(id) {
  return uiLanguage === "en"
    ? state.likes.includes(id)
      ? "Unlike"
      : "Like"
    : "Нравится";
}
function likeBtn(id) {
  return icon(
    "like:" + ref(id),
    "heart",
    likeLabel(id),
    state.likes.includes(id) ? "active" : "",
    state.likes.includes(id),
  );
}
function rows(list) {
  shown = list;
  return (
    list
      .slice(0, limit)
      .map((id, i) => {
        const t = tracks.get(id),
          k = ref(id);
        return `<div draggable="true" data-ref="${k}" data-do="play:${i}" class="row track ${id === now ? "playing" : ""} ${selection.has(id) ? "chosen" : ""}" role="button" tabindex="0"><span class="num">${id === now ? ico("audio-lines") : i + 1}</span>${btn("menu:" + k, art(id, 40), "", translate("Действия")) + songInfo(id) + likeBtn(id)}<small class="end">${t.seconds ? clock(t.seconds) : "—"}</small>${icon("menu:" + k, "ellipsis", translate("Ещё"), "reveal")}</div>`;
      })
      .join("") +
    (limit < list.length
      ? btn(
          "more",
          `${translate("Показать ещё ·")} ` + (list.length - limit),
          "pill loadMore",
        )
      : "")
  );
}
const getList = (key) => state.lists.find((l) => l.key === key);
function collection() {
  const { key, title, ids, loading } = view,
    l = getList(key),
    liked = key === "likes",
    local = key === "local";
  const list = [
    ...(liked ? state.likes : local ? state.files : l?.ids || ids || []),
  ];
  if (order === 1) list.reverse();
  if (order === 2)
    list.sort((a, b) => tracks.get(a).title.localeCompare(tracks.get(b).title));
  const img =
      liked || local ? key : l?.customArt || l?.art || list[0] || l?.url,
    name = l?.title || title;
  const head =
    view.page === "search"
      ? `<h1 style="padding:24px 0">${esc(title)}</h1>`
      : `<div class="coverhead">${art(img, "clamp(136px,11vw,208px)")}<div class="grow"><b>${liked ? translate("Любимые треки") : local ? translate("На этом компьютере") : l?.pendingSet ? (setWrites.has(l.key) ? translate("Сохраняется в SoundCloud") : translate("Синхронизация не завершена")) : l?.sharing === "private" ? translate("Приватный плейлист") : l?.preview ? translate("Плейлист") : l?.sharing === "public" ? translate("Открытый плейлист") : l?.urn ? translate("Приватный плейлист") : l ? translate("Локальный плейлист") : translate("Подборка")}</b><h1 class="cut">${esc(name)}</h1><div class="line">${art(me?.avatar, 23, "avatar")}${esc(me?.name || "Snap")} · ${loading && !list.length ? "…" : count(list.length) + " · " + Math.round(list.reduce((s, id) => s + (tracks.get(id).seconds || 0), 0) / 60) + ` ${translate("мин")}`}</div></div></div>`;
  return `<div class="collection" style="--wash:${liked ? "#b32b52" : local ? "#267db9" : view.page === "search" ? "transparent" : `hsl(${hash(img) % 360} 48% 37%)`}">${head}<div class="line bar">
 ${btn("all", ico("play", true), "primary circle", translate("Слушать")) + icon("mixAll", "shuffle", translate("Перемешать")) + (l ? icon("offlineList", "download", translate("Без интернета")) : icon("export", "download", translate("Сохранить список"))) + (l?.url ? icon("shareSet", "copy", translate("Копировать ссылку")) : "") + (l && owns(l) ? icon("addSongs", "plus", translate("Добавить треки")) + icon("rename", "pencil", translate("Переименовать")) : "") + (local ? btn("choose", translate("Добавить файлы"), "pill") : "")}<span class="grow"></span>
 ${btn("order", ico("arrow-up-down") + [translate("По порядку"), translate("В обратном порядке"), translate("По названию")][order], "dim")}</div>
 ${l?.pendingSet ? btn("continueSet", setWrites.has(l.key) ? translate("Сохраняем…") : translate("Продолжить"), "pill primary") : ""}
 ${selection.size ? btn("bulk", `${translate("В плейлист ·")} ` + selection.size, "pill primary") : ""}
 <div class="line tableHead"><span class="num">#</span><span class="grow">${translate("Трек")}</span>${ico("clock-3")}</div>
 ${rows(list)}${!list.length ? `<div class="hint">${loading ? '<div class="cardSkeleton"></div>' : view.loadError ? esc(view.loadError) + btn("lib:" + key, translate("Повторить"), "pill") : liked ? translate("Нажми ♡ рядом с треком, чтобы добавить его сюда") : local ? translate("Добавь музыку с компьютера") : l ? translate("Добавь треки через + или перетащи их на плейлист слева") : translate("Ничего не найдено")}<br><br>${liked && !me ? btn("login", translate("Войти в SoundCloud"), "pill primary") : ""}</div>` : ""}
 ${
   l
     ? `<div class="spread"><h2>${translate("Рекомендуемые")}</h2>${icon("refreshRec", "refresh-cw", translate("Обновить"))}</div>${(
         view.recs || pool()
       )
         .filter((x) => !list.includes(x) && (!l.urn || tracks.get(x)?.urn))
         .slice(0, 8)
         .map(
           (id) =>
             `<div class="row" data-do="single:${ref(id)}">${art(id) + detail(tracks.get(id).title, tracks.get(id).artist) + icon("addOne:" + ref(id), "circle-plus", translate("В плейлист"))}</div>`,
         )
         .join("")}`
     : ""
 }</div>`;
}
async function lib(key) {
  if (key === "mixFolder") {
    state.mixOpen = !state.mixOpen;
    sidebar();
    save();
    return;
  }
  if (key === "offline")
    return go("library", {
      key,
      titleKey: "Скачанное",
      ids: [...(state.offline || [])],
    });
  if (key === "moods") return go("moods", { key });
  const l = getList(key);
  const prepared =
    l?.url && l.preview && l.url === nearby?.url && (!l.ids || l.stale)
      ? loadSet(l)
      : null;
  go("library", {
    key,
    titleKey: key === "likes" ? "Нравится" : key === "local" ? "Мои файлы" : "",
    title: l?.title,
    loading: !!l && !l.ids,
  });
  if (l && (!l.ids || l.stale)) {
    const current = view;
    if (!prepared && !l.ids && l.url && l.preview)
      call("publicItems", { url: l.url })
        .then((items) => {
          if (items.length && view === current && current.loading && !l.ids) {
            current.ids = ingest(items);
            render();
          }
        })
        .catch(() => {});
    try {
      await (prepared || loadSet(l));
    } catch (e) {
      if (view.key === key) view.loadError = e.message;
      throw e;
    } finally {
      if (view.key === key) {
        view.loading = false;
        render();
      }
    }
  }
}
async function loadSet(l) {
  if (l.ids && (!l.stale || !navigator.onLine)) return;
  const data = l.preview ? await siteSet(l) : await call("set", { urn: l.urn });
  if (
    !l.preview &&
    (data.some((t) => !t.id || !t.urn) ||
      (l.count != null && l.count !== data.length))
  )
    throw Error(
      translate(
        "Неполный плейлист. Изменения отключены для сохранности треков.",
      ),
    );
  l.refreshed = Date.now();
  l.ids = ingest(data);
  l.stale = data.complete === false;
  l.count = l.ids.length;
  if (!l.art) l.art = tracks.get(l.ids[0])?.art;
  save();
  if (l.preview && view.key === l.key) enrichPublic(l.ids);
}
const searchTerms = new WeakMap();
function foldTitle(text) {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function scoreTrack(t, q, titleOnly, tokens = q.split(" ")) {
  let index = searchTerms.get(t);
  if (!index || index.raw !== t.title || index.user !== t.artist) {
    index = {
      title: foldTitle(t.title),
      artist: foldTitle(t.artist),
      raw: t.title,
      user: t.artist,
    };
    searchTerms.set(t, index);
  }
  const { title, artist } = index;
  if (!q) return -1;
  if (title === q) return 120;
  if (!titleOnly && (artist + " " + title === q || title + " " + artist === q))
    return 115;
  if (title.startsWith(q)) return 105;
  if (title.includes(q)) return 95;
  if (tokens.every((x) => title.includes(x))) return 90;
  if (titleOnly) return -1;
  if (tokens.every((x) => title.includes(x) || artist.includes(x))) return 80;
  return -1;
}

let searchMode = "all",
  finderItems = [],
  selectedHit = -1,
  finderEpoch = 0,
  finderTimer;
const recentRequests = new Map();
function remoteTracks(q) {
  const k = q.trim();
  let hit = recentRequests.get(k);
  if (hit && Date.now() - hit.time < 60000) return hit.promise;
  if (recentRequests.size > 15)
    recentRequests.delete(recentRequests.keys().next().value);
  const promise = call("search", { q: k }).catch((err) => {
    recentRequests.delete(k);
    throw err;
  });
  recentRequests.set(k, { promise, time: Date.now() });
  return promise;
}
function ranked(q, mode, remote = []) {
  const text = foldTitle(q),
    tokens = text.split(" "),
    only = mode === "title",
    urls = /^https:\/\//i.test(q);
  const local =
    mode === "cloud" || urls
      ? []
      : [
          ...state.likes,
          ...state.files,
          ...state.history,
          ...(catalog.history || [])
            .filter((c) => c.kind === "track")
            .map((c) => c.id),
          ...state.lists.flatMap((l) => l.ids || []),
          ...(mode === "local" ? [] : start),
        ];
  return unique([...remote, ...local])
    .filter((id) => tracks.has(id))
    .map((id, i) => ({
      id,
      i,
      score: scoreTrack(tracks.get(id), text, only, tokens),
    }))
    .filter((x) => x.score >= 0 || ((urls || !only) && x.i < remote.length))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.id);
}
function rememberHit(id) {
  state.recentSearch = unique([id, ...(state.recentSearch || [])]).slice(0, 30);
  save();
}
function dismissFinder() {
  cancelSuggestions();
  clearTimeout(finderTimer);
  finderEpoch++;
  $("#finder").hidden = $("#shade").hidden = true;
  $("#finder").replaceChildren();
  $("#query").setAttribute("aria-expanded", "false");
  $("#query").blur();
}
let finderChoices = [],
  suggestionCall;
function nameMatches(q, artists, ids) {
  const key = foldTitle(q),
    names = new Map();
  if (!key) return [];
  function insert(id, title, art) {
    if (
      !id ||
      artistBase(id) !== id ||
      !title ||
      names.has(id) ||
      !foldTitle(title).includes(key)
    )
      return;
    names.set(id, { kind: "artist", id, title, art });
  }
  for (const a of [...artists, ...(catalog.following || [])])
    insert(a.id, a.title, a.art);
  for (const a of artistCache.values()) insert(a.id, a.name, a.art);
  for (const id of ids) insert(artistBase(id), tracks.get(id)?.artist);
  const rank = (a) =>
    foldTitle(a.title) === key ? 0 : foldTitle(a.title).startsWith(key) ? 1 : 2;
  return [...names.values()].sort((a, b) => rank(a) - rank(b)).slice(0, 3);
}
function hitList(ids, status = "", suggestions = {}) {
  const q = $("#query").value.trim(),
    empty = !q,
    group =
      q && ["all", "cloud"].includes(searchMode) && !q.startsWith("https://");
  const artists = group ? nameMatches(q, suggestions.artists || [], ids) : [];
  const terms = group
    ? (suggestions.terms || [])
        .filter(
          (s) => typeof s === "string" && foldTitle(s).includes(foldTitle(q)),
        )
        .slice(0, 5)
    : [];
  const matches = group
    ? ids.filter((id) =>
        foldTitle(tracks.get(id)?.title).includes(foldTitle(q)),
      )
    : [];
  finderItems = (matches.length ? matches : ids).slice(0, group ? 5 : 30);
  finderChoices = [
    ...artists,
    ...finderItems.map((id) => ({ kind: "track", id })),
    ...terms.map((id) => ({ kind: "query", id })),
  ];
  selectedHit = -1;
  const tabs = [
    ["all", translate("Везде")],
    ["title", translate("По названию")],
    ["local", translate("Медиатека")],
    ["cloud", "SoundCloud"],
  ];
  $("#finder").innerHTML =
    '<div class="line findTabs">' +
    tabs
      .map(([k, label]) =>
        btn("findMode:" + k, label, searchMode === k ? "picked" : ""),
      )
      .join("") +
    "</div>" +
    '<div class="spread findTitle"><b>' +
    (empty
      ? translate("История поиска")
      : translate("Поиск «") + esc(q) + "»") +
    "</b>" +
    (empty && ids.length
      ? btn("clearFind", translate("Стереть"), "dim")
      : !empty
        ? btn("allFind", translate("Все результаты"), "dim")
        : "") +
    "</div>" +
    '<div class="findScroll">' +
    finderChoices
      .map(({ kind, id, title, art: src }, i) => {
        const action = "hit:" + i;
        if (kind === "artist")
          return btn(
            action,
            art(src || id, 38, "avatar") +
              detail(title, translate("Артист")) +
              ico("user"),
            "row hit artistHit",
          );
        if (kind === "query")
          return btn(
            action,
            ico("search") + '<b class="cut">' + esc(id) + "</b>",
            "row hit queryHit",
          );
        const t = tracks.get(id);
        return btn(
          action,
          art(id, 38) + detail(t.title, t.artist) + ico("audio-lines"),
          "row hit",
        ).replace("<button", '<button data-ref="' + ref(id) + '"');
      })
      .join("") +
    (status || !finderChoices.length
      ? '<div class="findStatus">' +
        esc(
          status ||
            (empty
              ? translate("Здесь появятся треки из поиска")
              : translate("Ничего не найдено")),
        ) +
        "</div>"
      : "") +
    `</div><div class="line findKeys"><kbd>Esc</kbd> ${translate("закрыть")} <kbd>↑</kbd><kbd>↓</kbd> ${translate("выбрать")} <kbd>Enter</kbd> ${translate("открыть")}</div>`;
}
function updateFinder() {
  cancelSuggestions();
  if (!ready) return;
  clearTimeout(finderTimer);
  const stamp = ++finderEpoch,
    q = $("#query").value.trim(),
    mode = searchMode;
  $("#finder").hidden = $("#shade").hidden = false;
  $("#query").setAttribute("aria-expanded", "true");
  if (!q)
    return hitList(
      (state.recentSearch || []).filter(
        (id) => tracks.has(id) && (mode !== "cloud" || !tracks.get(id).local),
      ),
    );
  const found = ranked(q, mode);
  if (mode === "local" || q.length < 2) return hitList(found);
  hitList(found, translate("Поиск в SoundCloud…"));
  finderTimer = setTimeout(async () => {
    let ids = found,
      meta = {},
      status = translate("Поиск в SoundCloud…");
    const refresh = () => {
      if (stamp !== finderEpoch) return;
      const before = finderChoices[selectedHit];
      hitList(ids, status, meta);
      if (before) {
        const i = finderChoices.findIndex(
          (c) => c.id === before.id && c.kind === before.kind,
        );
        if (i >= 0) highlightHit(i);
      }
    };
    if (
      me?.site &&
      ["cloud", "all"].includes(mode) &&
      !q.startsWith("https://")
    ) {
      const pending = call("browserTask", {
        type: "suggest",
        url: scRoot + "/search/people?q=" + encodeURIComponent(q),
        handle: me.handle,
        query: q,
      });
      const target = serial;
      suggestionCall = target;
      const timer = setTimeout(() => {
        if (suggestionCall === target) cancelSuggestions();
      }, 9000);
      pending
        .then((data) => {
          if (data?.done && stamp === finderEpoch) {
            meta = data;
            refresh();
          }
        })
        .catch(() => {})
        .finally(() => {
          clearTimeout(timer);
          if (suggestionCall === target) suggestionCall = null;
        });
    }
    try {
      const result = await remoteTracks(q);
      if (stamp !== finderEpoch) return;
      ids = ranked(q, mode, ingest(result));
      status = "";
      refresh();
      if (me?.site && !starting && finderItems.length)
        stageNext(finderItems[0], 110);
    } catch (e) {
      status = `${translate("SoundCloud недоступен.")} ` + e.message;
      refresh();
    }
  }, 280);
}
function cancelSuggestions() {
  if (suggestionCall)
    call("browserClose", { target: suggestionCall }).catch(() => {});
  suggestionCall = null;
}
function highlightHit(i) {
  if (!finderChoices.length) return;
  selectedHit = (i + finderChoices.length) % finderChoices.length;
  const hit = finderChoices[selectedHit];
  if (me?.site && !starting && hit.kind === "track") stageNext(hit.id, 95);
  $$(".hit").forEach((el, j) => {
    el.classList.toggle("marked", j === selectedHit);
    if (j === selectedHit) el.scrollIntoView({ block: "nearest" });
  });
}
function finderKeys(e) {
  if ($("#finder").hidden) return false;
  if (e.isComposing) return true;
  if (e.key === "Escape") dismissFinder();
  else if (e.key === "ArrowDown") highlightHit(selectedHit + 1);
  else if (e.key === "ArrowUp")
    highlightHit(selectedHit < 0 ? finderChoices.length - 1 : selectedHit - 1);
  else if (e.key === "Enter" && e.target === $("#query")) {
    if (selectedHit >= 0) actions.hit(selectedHit);
    else search(e.target.value, searchMode);
  } else if (e.key === "Tab") {
    dismissFinder();
    return false;
  } else return true;
  e.preventDefault();
  return true;
}
async function search(q, mode = "all") {
  q = q.trim();
  dismissFinder();
  if (!q) return;
  const found = ranked(q, mode);
  go("search", { title: q, ids: found, loading: mode !== "local" });
  if (mode === "local") return;
  const active = view;
  try {
    const results = await remoteTracks(q);
    active.ids = ranked(q, mode, ingest(results));
  } catch (e) {
    if (view === active) warn(e);
  } finally {
    active.loading = false;
    if (active === view) {
      render();
      if (mode !== "local")
        enrichPublic(
          active.ids.filter(
            (id) => !tracks.get(id).local && !tracks.get(id).art,
          ),
        );
    }
  }
}

function resizeLibrary(width, storeNow = true) {
  const mini = width < 150;
  const available =
    $("#shell").clientWidth - ($("#right").offsetWidth || 0) - 402;
  width = mini
    ? 72
    : Math.max(180, Math.min(Math.round(width), 510, available));
  document.body.classList.toggle("collapsed", mini);
  document.body.classList.toggle("wideLibrary", !mini);
  $("#shell").style.setProperty("--library", width + "px");
  $("#sizer").setAttribute("aria-valuenow", width);
  if (storeNow) {
    if (!mini) cfg.openWidth = width;
    cfg.library = width;
    saveConfig();
  }
}
function initControls() {
  const input = $("#query"),
    sizer = $("#sizer");
  input.onfocus = updateFinder;

  input.oninput = updateFinder;
  input.onclick = () => {
    if ($("#finder").hidden) updateFinder();
  };
  $("#search").onsubmit = (e) => {
    e.preventDefault();
    search(input.value, searchMode);
  };
  $("#finder").onmousedown = (e) => e.preventDefault();
  $("#mag").onclick = () => input.focus();
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!$("#finder").hidden && !e.target.closest("#finder,#search"))
        dismissFinder();
      if ($("#edit") && !e.target.closest('#edit,[data-do="edit"]'))
        $("#edit").hidden = true;
    },
    true,
  );
  // A range drag may end on the backdrop and synthesize a click there.
  let startPress = null;
  const pop = $("#popup");
  pop.addEventListener(
    "pointerdown",
    (e) => {
      startPress =
        e.target === pop && e.button === 0
          ? { id: e.pointerId, x: e.clientX, y: e.clientY }
          : null;
    },
    true,
  );
  pop.addEventListener("pointercancel", () => (startPress = null));
  pop.addEventListener("click", (e) => {
    if (
      e.target === pop &&
      startPress &&
      (e.pointerId == null || e.pointerId === startPress.id) &&
      Math.hypot(e.clientX - startPress.x, e.clientY - startPress.y) < 6
    )
      closeSheet();
    startPress = null;
  });
  const restore = () => {
    if (cfg.library) resizeLibrary(cfg.library, false);
  };
  restore();
  new ResizeObserver(restore).observe($("#shell"));
  let dragState;
  sizer.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    sizer.setPointerCapture(e.pointerId);
    dragState = {
      start: e.clientX,
      width: $("#left").offsetWidth,
      pointer: e.pointerId,
    };
    document.body.classList.add("sizing");
  };
  window.addEventListener("pointermove", (e) => {
    if (dragState && e.pointerId === dragState.pointer)
      resizeLibrary(
        dragState.width +
          (e.clientX - dragState.start) /
            (parseFloat(document.body.style.zoom) || 1),
        false,
      );
  });
  const endResize = () => {
    if (!dragState) return;
    resizeLibrary($("#left").offsetWidth);
    document.body.classList.remove("sizing");
    dragState = null;
  };
  window.addEventListener("pointerup", endResize, true);
  window.addEventListener("pointercancel", endResize, true);
  window.addEventListener("blur", endResize);
  sizer.onlostpointercapture = endResize;
  sizer.ondblclick = () => resizeLibrary(Math.min(innerWidth * 0.187, 358));
  sizer.onkeydown = (e) => {
    if (!["ArrowRight", "ArrowLeft", "Enter", "Home", "End"].includes(e.key))
      return;
    e.preventDefault();
    e.stopPropagation();
    const w = $("#left").offsetWidth;
    if (e.key === "Enter") actions.collapse();
    else
      resizeLibrary(
        e.key === "Home"
          ? 72
          : e.key === "End"
            ? 510
            : e.key === "ArrowRight"
              ? Math.max(w + 20, 180)
              : w <= 180
                ? 72
                : w - 20,
      );
  };
  Object.assign(actions, {
    collapse: () =>
      resizeLibrary($("#left").offsetWidth <= 100 ? cfg.openWidth || 300 : 72),
    hit: (k) => {
      const choice = finderChoices[k];
      if (!choice) return;
      const { id, kind } = choice;
      if (kind === "artist") {
        dismissFinder();
        input.value = "";
        const artist = artistData(id);
        artist.name = choice.title;
        artist.art = choice.art || artist.art;
        return openArtist(id);
      }
      if (kind === "query") {
        input.value = id;
        return search(id, searchMode);
      }
      rememberHit(id);
      dismissFinder();
      input.value = "";
      playList(finderItems, finderItems.indexOf(id), "Поиск", "", "Поиск");
    },
    allFind: () => search(input.value, searchMode),
    findMode: (k) => {
      searchMode = k;
      updateFinder();
    },
    clearFind: () => {
      state.recentSearch = [];
      save();
      updateFinder();
    },
  });
}

async function radio(id, flow = false) {
  const t = tracks.get(id);
  go("radio", {
    titleKey: flow ? "Мой поток" : "Радио ·",
    titleSuffix: flow ? "" : " " + t.title,
    ids: [id, ...mixed(pool().filter((x) => x !== id))],
  });
  const page = view;
  if (flow) playList(page.ids, 0, page.title);
  try {
    const list = ingest(
      await call(me && t.urn ? "related" : "search", {
        urn: t.urn,
        q: t.artist,
      }),
    );
    if (view !== page) return;
    page.ids = unique([id, ...mixed(list), ...page.ids]).filter(
      (x) => !state.hide.includes(x),
    );
    if (flow && now === id) queue = page.ids.slice(1);
    render();
  } catch (err) {
    warn(err);
  }
}
let editing = [];
function menu(id) {
  const t = tracks.get(id),
    k = ref(id),
    l = getList(view.key);
  editing = selection.has(id) ? [...selection] : [id];
  sheet(
    `<div class="line">${art(id, 56) + detail(t.title, t.artist)}</div><div class="actions">${btn("pick", ico("plus") + translate("В плейлист"), "box") + btn("like:" + k, ico("heart", state.likes.includes(id)) + likeLabel(id), "box") + btn("later:" + k, ico("list-plus") + translate("Следующим"), "box") + btn("share:" + k, ico("send") + translate("Скинуть"), "box")}</div>${row("flowFrom:" + k, "waves", translate("Мой Поток по треку")) + row("radio:" + k, "radio", translate("Радио по треку")) + (!t.local ? row("site:" + k, "user", translate("Перейти к артисту")) : "") + (l?.ids?.includes(id) ? row("removeSong", "minus", translate("Убрать из плейлиста")) : "") + (t.local ? row("removeLocal:" + k, "trash-2", translate("Убрать файл из Snap")) : "") + row("hide:" + k, "thumbs-down", translate("Меньше такого"))}`,
  );
}
async function resolveTrack(id) {
  const t = tracks.get(id);
  if (!t.urn) {
    const items = await call("search", { q: id });
    if (!items[0]?.urn)
      throw Error(translate("Трек недоступен для этого аккаунта"));
    ingest([{ ...items[0], id }]);
  }
  return t.urn;
}
const likeWrites = new Map(),
  likeChanges = new Map();
let likeRevision = 0;
function markLike(id, value) {
  state.likes = value
    ? unique([id, ...state.likes])
    : state.likes.filter((x) => x !== id);
  likeChanges.set(id, ++likeRevision);
  save();
  render();
}
async function like(id) {
  const t = tracks.get(id),
    initial = state.likes.includes(id),
    value = !initial,
    owner = state;
  if (!t) return;
  if ($("#popup [data-do^='like:']")) closeSheet();
  markLike(id, value);
  if (!me || me.preview || t.local) {
    prizes();
    return;
  }
  if (likeWrites.has(id)) return likeWrites.get(id);
  const write = async () => {
    let confirmed = initial;
    try {
      while (
        ready &&
        state === owner &&
        owner.likes.includes(id) !== confirmed
      ) {
        const want = !confirmed;
        if (me.site) {
          const res = await withSite(async (run) => {
            const inPlayer =
              iframe?.signed &&
              widgetReady &&
              now === id &&
              (await playerLike(want));
            const change = inPlayer
              ? { done: true }
              : await run("like", id, { value: want }).catch(() => null);
            if (change?.done && owner.likes.includes(id) !== want)
              return change;
            if (!ready || owner !== state)
              throw Error(translate("Аккаунт изменился"));
            // A selected button can still be an optimistic change on the website.
            let fresh = await run("readLike", id, { value: want }).catch(
              () => null,
            );
            // Retry only after the site explicitly reported the opposite state.
            // siteAction checks the current button again before actually clicking.
            if (
              fresh?.done &&
              fresh.liked === !want &&
              owner.likes.includes(id) === want &&
              ready &&
              owner === state
            ) {
              await run("like", id, { value: want }).catch(() => null);
              fresh = await run("readLike", id, { value: want }).catch(
                () => null,
              );
            }
            if (!fresh?.done || fresh.liked !== want) {
              const likes = await requestSite("browserScan", {
                url: scRoot + "/you/likes",
              });
              if (
                likes?.handle !== me.handle ||
                (!want &&
                  (!likes.complete ||
                    (!likes.empty && !likes.tracks?.length))) ||
                likes.tracks.some((c) => c.id === id) !== want
              )
                throw Error(translate("Изменение не сохранилось"));
            }
            return { done: true };
          });
          if (!res.done) throw Error(translate("Лайк не сохранён"));
        } else {
          await resolveTrack(id);
          await call("like", { urn: t.urn, value: want });
        }
        confirmed = want;
        likeChanges.set(id, ++likeRevision);
        owner.previewLikes = want
          ? unique([id, ...(owner.previewLikes || [])])
          : (owner.previewLikes || []).filter((x) => x !== id);
        save();
      }
      prizes();
    } catch (e) {
      if (ready && owner === state && owner.likes.includes(id) !== confirmed) {
        markLike(id, confirmed);
        actionToast(
          e.message || translate("Не удалось изменить лайк"),
          translate("Повторить"),
          () => like(id),
        );
      }
    } finally {
      likeWrites.delete(id);
    }
  };
  const pendingWrite = write();
  likeWrites.set(id, pendingWrite);
  return pendingWrite;
}
function songPicker(l = null, creating = false, initialTitle = "") {
  const chosen = new Set(creating ? editing : []);
  const title = creating
    ? translate("Новый плейлист")
    : translate("Добавить треки");
  const cloud =
    !!me?.site &&
    (creating
      ? !editing.some((id) => tracks.get(id)?.local)
      : !!(l.url || l.draft));
  sheet(
    '<div class="songPicker"><h2>' +
      title +
      "</h2>" +
      (creating
        ? `<input id="listName" class="wide" maxlength="100" placeholder="${translate("Название плейлиста")}" aria-label="${translate("Название плейлиста")}">`
        : '<div class="line pickerDest">' +
          art(setCover(l), 36) +
          detail(l.title, count(l.ids?.length || 0)) +
          "</div>") +
      '<label class="pickerQuery line">' +
      ico("search") +
      `<input autocomplete="off" placeholder="${translate("Поиск по треку или артисту")}" aria-label="${translate("Найти трек")}"></label>` +
      '<div class="spread pickerHeading"><small></small>' +
      btn("clearPicks", translate("Сбросить"), "dim") +
      '</div><div class="pickerRows"></div>' +
      '<div class="spread pickerBottom"><small></small>' +
      btn(
        "commitPicks",
        creating ? translate("Создать") : translate("Добавить"),
        "pill primary",
      ) +
      "</div></div>",
  );
  const box = $(".songPicker"),
    field = box.querySelector(".pickerQuery input"),
    list = box.querySelector(".pickerRows"),
    submit = box.querySelector("[data-do=commitPicks]"),
    name = $("#listName");
  let timer,
    extra = [],
    status = "",
    limit = 50;
  const poolIds = () =>
    unique([
      now,
      ...state.likes,
      ...state.history,
      ...pool(),
      ...state.files,
      ...queue,
    ]);
  function paint() {
    const q = field.value.trim();
    const ids = unique([
      ...(q ? ranked(q, "all", extra) : [...poolIds(), ...chosen]),
    ]).filter(
      (id) =>
        tracks.has(id) &&
        (!cloud || !tracks.get(id).local) &&
        !l?.ids?.includes(id),
    );
    const scroll = list.scrollTop;
    list.innerHTML =
      ids
        .slice(0, limit)
        .map((id) => {
          const t = tracks.get(id),
            on = chosen.has(id);
          return btn(
            "choosePick:" + ref(id),
            art(id, 42) +
              detail(t.title, t.artist) +
              (t.seconds ? "<small>" + clock(t.seconds) + "</small>" : "") +
              '<span class="pickMark">' +
              ico(on ? "check" : "plus") +
              "</span>",
            "row songChoice" + (on ? " chosen" : ""),
          ).replace("<button", '<button aria-pressed="' + on + '"');
        })
        .join("") +
      (ids.length > limit
        ? btn("morePicks", translate("Ещё треки"), "wide box")
        : "") +
      (ids.length
        ? ""
        : '<div class="hint">' +
          esc(status || translate("Нет подходящих треков")) +
          "</div>");
    list.scrollTop = scroll;
    box.querySelector(".pickerHeading small").textContent = q
      ? translate("Результаты поиска")
      : translate("Из твоей медиатеки");
    box.querySelector("[data-do=clearPicks]").hidden = !chosen.size;
    box.querySelector(".pickerBottom small").textContent =
      (creating && cloud ? `${translate("Только я ·")} ` : "") +
      count(chosen.size);
    submit.disabled =
      (!chosen.size && (!creating || cloud)) ||
      (creating && !name.value.trim());
  }
  actions.morePicks = () => {
    limit += 50;
    paint();
  };
  actions.choosePick = (k) => {
    const id = keys[k];
    if (chosen.has(id)) chosen.delete(id);
    else chosen.add(id);
    paint();
  };
  actions.clearPicks = () => {
    chosen.clear();
    paint();
  };
  actions.commitPicks = () => {
    if (!box.isConnected || submit.disabled) return;
    const ids = [...chosen],
      title = name?.value.trim();
    clearTimeout(timer);
    closeSheet();
    if (creating && cloud) return createPrivateSet(ids, title);
    if (creating) return put(null, ids, title);
    return append(l, ids);
  };
  field.oninput = () => {
    clearTimeout(timer);
    limit = 50;
    extra = [];
    list.scrollTop = 0;
    status = "";
    const q = field.value.trim();
    if (q.length >= 2 && me?.site) {
      status = translate("Поиск в SoundCloud…");
      timer = setTimeout(async () => {
        try {
          if (!box.isConnected) return;
          const items = await remoteTracks(q);
          if (!box.isConnected || q !== field.value.trim()) return;
          extra = ingest(items);
          status = "";
          paint();
        } catch {
          if (box.isConnected && field.value.trim() === q) {
            status = translate("Поиск временно недоступен");
            paint();
          }
        }
      }, 220);
    }
    paint();
  };
  if (name) {
    name.value = initialTitle;
    name.oninput = () => {
      submit.disabled = !name.value.trim() || (!chosen.size && cloud);
    };
    name.onkeydown = (e) => {
      if (e.key === "Enter" && !submit.disabled) actions.commitPicks();
    };
    name.focus();
  } else field.focus();
  paint();
}
function nameForm(l) {
  if (!l) return songPicker(null, true);
  sheet(
    `<h2>${translate("Переименовать")}</h2><input id="listName" class="wide" maxlength="100" value="` +
      esc(l.title) +
      '">' +
      btn("saveList", translate("Сохранить"), "primary pill wide"),
  );
  $("#listName").select();
  actions.saveList = () => {
    const title = $("#listName").value.trim();
    if (title) return put(l, l.ids, title);
  };
  $("#listName").onkeydown = (e) => {
    if (e.key === "Enter") actions.saveList();
  };
}
// Serialize changes only within one list. Consecutive additions share a readback.
const setWrites = new Map(),
  addBatches = new Map();
function scheduleSet(l, title, work) {
  const owner = state,
    key = l?.key || "new:" + title;
  if (!l && setWrites.has(key))
    throw Error(translate("Это название уже используется. Выбери другое."));
  if (!l && me?.site) toast(translate("Создаём «") + title + "»…");
  const task = (setWrites.get(key) || Promise.resolve())
    .catch(() => {})
    .then(() => {
      if (owner !== state || !ready || (l && !owner.lists.includes(l)))
        throw Error(translate("Плейлист уже недоступен"));
      return work();
    })
    .finally(() => {
      if (setWrites.get(key) === task) setWrites.delete(key);
      busy = setWrites.size > 0;
      if (ready && owner === state) sidebar();
    });
  setWrites.set(key, task);
  busy = true;
  sidebar();
  return task;
}
function put(l, ids, title = l?.title) {
  const original = l?.ids?.slice();
  const dialog = $("#popup .sheet");
  return scheduleSet(l, title, () => {
    if (original && JSON.stringify(original) !== JSON.stringify(l.ids))
      throw Error(
        translate("Список обновился. Проверь треки перед изменением."),
      );
    return writeSet(l, ids, title, dialog);
  });
}
async function writeSet(l, ids, title, dialog) {
  if (l?.pendingSet)
    throw Error(translate("Сначала заверши сохранение плейлиста"));
  if (l?.ids && l.stale && ids) {
    await loadSet(l);
    render();
    throw Error(
      translate("Плейлист обновлён. Проверь треки и повтори действие."),
    );
  }
  if (l) await loadSet(l);
  if (!ids) ids = l.ids;
  if (me?.site && l?.url && ids.some((id) => tracks.get(id)?.local))
    throw Error(
      translate("Локальный файл нельзя добавить в плейлист SoundCloud"),
    );
  if (me?.site && !ids.some((x) => tracks.get(x)?.local)) {
    const updates = await cloudSet(l, ids, title);
    if (!l && updates.url)
      l = state.lists.find((item) => item.url === updates.url);
    if (!l) {
      l = { key: crypto.randomUUID() };
      state.lists.unshift(l);
    }
    Object.assign(l, { ids: [...ids], title, edited: false }, updates);
    if (l.url) state.hiddenSets = state.hiddenSets?.filter((x) => x !== l.url);
    prizes();
    await flush();
    if (dialog?.isConnected) closeSheet();
    selection.clear();
    render();
    toast(
      l.detailsPending
        ? translate("Треки сохранены. Повтори сохранение обложки и описания.")
        : l.draft
          ? translate("Добавь первый трек, чтобы создать плейлист в SoundCloud")
          : translate("Сохранено в SoundCloud"),
    );
    return;
  }
  const remote = l
    ? l.urn
    : me && !me.preview && !me.site && !ids.some((x) => tracks.get(x).local);
  if (remote)
    for (const id of ids) {
      if (!tracks.get(id)?.local && !tracks.get(id)?.urn)
        await resolveTrack(id);
    }
  const tr = ids.map((x) => tracks.get(x).urn);
  if (remote && tr.some((v) => !v))
    throw Error(
      translate(
        "В плейлист SoundCloud можно добавить только треки из поиска после входа",
      ),
    );
  if (l?.urn) {
    const onServer = await call("set", { urn: l.urn });
    if (
      onServer.length !== l.ids.length ||
      onServer.some((t, i) => t.urn !== tracks.get(l.ids[i]).urn)
    )
      throw Error(
        translate(
          "Список изменился на SoundCloud. Обнови медиатеку перед редактированием.",
        ),
      );
  }
  let data = remote
    ? await call("saveSet", { urn: l?.urn, title, tracks: tr })
    : null;
  if (!l) {
    if (remote && !data?.urn)
      throw Error(translate("Обнови медиатеку через настройки"));
    l = { key: crypto.randomUUID(), ...data };
    state.lists.unshift(l);
  }
  if (l.preview) l.edited = true;
  l.title = title;
  l.ids = ids.slice();
  prizes();
  save();
  if (dialog?.isConnected) closeSheet();
  selection.clear();
  render();
  toast(translate("Сохранено в «") + title + "»");
}
function append(l, ids) {
  if (!l || !ids.length) return;
  if ($("#popup .sheet")) closeSheet();
  if (!owns(l)) throw Error(translate("Добавить треки можно в свой плейлист"));
  const current = addBatches.get(l);
  if (current) {
    ids.forEach((id) => current.ids.add(id));
    return current.promise;
  }
  const batch = { ids: new Set(ids) };
  addBatches.set(l, batch);
  batch.promise = scheduleSet(l, l.title, async () => {
    try {
      await Promise.all([
        loadSet(l),
        new Promise((resolve) => setTimeout(resolve, 140)),
      ]);
      if (l.stale)
        throw Error(translate("Не удалось проверить все треки плейлиста"));
      const updated = unique([...l.ids, ...batch.ids]);
      if (updated.length === l.ids.length)
        return toast(translate("Уже в плейлисте"));
      addBatches.delete(l);
      await writeSet(l, updated, l.title, null);
    } finally {
      if (addBatches.get(l) === batch) addBatches.delete(l);
    }
  });
  batch.promise
    .finally(() => {
      if (addBatches.get(l) === batch) addBatches.delete(l);
    })
    .catch(() => {});
  return batch.promise;
}
function picker() {
  sheet(
    `<h2>${translate("В плейлист")}</h2>` +
      row("newWith", "plus", translate("Новый плейлист")) +
      state.lists
        .filter(owns)
        .map((l) =>
          btn(
            "add:" + l.key,
            art(setCover(l), 40) +
              detail(l.title, count(l.ids?.length ?? l.count ?? 0)) +
              ico("plus"),
            "row",
          ),
        )
        .join(""),
  );
}
async function enrichPublic(ids) {
  for (const id of ids.slice(0, 12)) {
    if (tracks.get(id)?.art) continue;
    try {
      const item = await call("meta", { url: id });
      if (item.id !== id) continue;
      ingest([
        {
          ...item,
          id,
          artChecked: trackCover(item.art) ? Date.now() : undefined,
        },
      ]);
      const el = $('#main [data-ref="' + ref(id) + '"]');
      if (el) {
        if (!el.classList.contains("track")) continue;
        el.querySelector("button").innerHTML = art(id, 40);
        el.querySelector(".end").textContent = clock(item.seconds);
      }
    } catch {}
  }
  save();
}
async function boot() {
  const req = indexedDB.open("snap", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("data");
  db = await new Promise((ok, no) => {
    req.onsuccess = () => ok(req.result);
    req.onerror = () => no(req.error);
  });
  start = ingest(await (await fetch("start.json")).json());
  start.unshift(...start.splice(6, 1));
  mountAccount();
  window.dispatchEvent(new Event("snap-entry"));
  const signed = await authenticate();
  if (signed) {
    me = signed.profile;
    scope = me.id;
  }
  const [snapshot, savedCatalog] = await Promise.all([
    store("state:" + scope),
    signed ? store("catalog:" + scope) : null,
  ]);
  state = snapshot || {
    likes: [],
    lists: [],
    files: [],
    history: [],
    hide: [],
    profile: {},
    stats: { days: {}, songs: {}, night: 0, total: 0, best: 0 },
  };
  if (!(state.artRevision >= 2)) {
    for (const t of state.tracks || [])
      if (!t.local) {
        delete t.art;
        delete t.artChecked;
      }
    for (const l of state.lists) if (l.url && !trackCover(l.art)) delete l.art;
    state.artRevision = 2;
  }
  ingest(state.tracks || []);
  if (me?.site)
    for (const l of state.lists)
      if (!l.url && !l.urn && !l.ids?.length) l.draft = true;
  delete state.tracks;
  if (signed) {
    catalog = savedCatalog || {};
    catalog.discover = catalog.discover?.filter(realShelf) || [];
    catalog.following = catalog.following?.filter(validArtist) || [];
    for (const entries of Object.values(catalog)) {
      for (const c of entries)
        if (c.kind === "track" && !trackCover(c.art)) delete c.art;
      ingest(entries.filter((c) => c.kind === "track"));
    }
    mergeLikes(signed.tracks);
  }
  state.likes = state.likes.filter(musicOnly);
  state.history = state.history.filter(musicOnly);
  for (const l of state.lists)
    if (l.ids) l.ids = l.ids.filter((id) => tracks.has(id));
  now = musicOnly(state.last) ? state.last : pool()[0] || start[0];
  queue = state.queue?.filter(musicOnly) || pool().filter((x) => x !== now);
  source = state.source || source;
  sourceKey =
    state.sourceKey ??
    (["Для тебя", "Мой Поток"].includes(source) ? source : "");
  sourceSuffix = state.sourceSuffix || "";
  if (me?.site) {
    // Prepare pages muted during the intro. Never generate playback or history here.
    if (localKey(now)) warmLocal(now);
    else if (canPrefetch()) stageNext(now, 0);
    if (canPrefetch() && queue[0] && queue[0] !== now && cfg.repeat !== 2)
      stageNext(queue[0], 320);
  }
  await loadPictures();
  applyTheme();
  initControls();
  render();
  ready = true;
  window.dispatchEvent(new Event("snap-ready"));
  $("#welcome").hidden = true;
  revealApp();
  if (me?.site) {
    save();
    planAhead();
    warmLibrary();
    setTimeout(warmLists, 800);
    resumeCloud().catch(warn);
    if (!me.avatar || me.name === me.handle)
      call("publicProfile", { handle: me.handle })
        .then((p) => {
          if (!ready || me?.handle !== p.handle) return;
          me.avatar ||= p.avatar;
          me.name = p.name || me.name;
          rememberProfile(me);
          if (view.page === "profile" || view.page === "home") render();
        })
        .catch(() => {});
  }
}
Object.assign(actions, {
  listenRadio: listenSeed,
  listenTrack: listenSeed,
  listenList: (key, el) => listenList(key, el),
  listenCard: (key, el) => listenList(key, el, true),
  home: () => go("home"),
  back: () => {
    if (back.length) {
      forward.push(view);
      show(back.pop());
    }
  },
  nextPage: () => {
    if (forward.length) {
      back.push(view);
      show(forward.pop());
    }
  },
  exit: async () => {
    flushConfig();
    await flush();
    win("exit");
  },
  min: () => win("min"),
  max: () => win("max"),
  close: closeSheet,

  filter: () => {
    libraryFilter = libraryFilter ? "" : " ";
    sidebar();
  },
  sortLib: () => {
    cfg.alpha = !cfg.alpha;
    saveConfig();
    sidebar();
  },
  lib,
  profile: () => go("profile"),
  settings: () => go("settings"),
  stations: () => go("stations"),
  genre: (k) => search(genres[k]),
  daily: () => {
    const ids = daily();
    go("radio", { title: translate("Плейлист дня"), ids });
    playList(ids, 0, translate("Плейлист дня"));
  },
  flow: () => radio(mixed(pool())[0] || now, true),
  flowFrom: (k) => radio(keys[k], true),
  radio: (k) => radio(keys[k]),
  menu: (k) => menu(keys[k]),
  like: (k) => like(keys[k]),
  share: (k) =>
    copy(tracks.get(keys[k]).local ? tracks.get(keys[k]).title : keys[k]),
  site: (k) => openArtist(keys[k]),
  later: (k) => {
    queue = [keys[k], ...queue.filter((x) => x !== keys[k])];
    closeSheet();
    right();
    save();
  },
  hide: (k) => {
    state.hide = unique([...state.hide, keys[k]]);
    closeSheet();
    if (now === keys[k]) advance();
    save();
    render();
  },
  create: () => {
    editing = [];
    nameForm();
  },
  rename: () => {
    editing = [];
    nameForm(getList(view.key));
  },
  bulk: () => {
    editing = [...selection];
    picker();
  },
  pick: picker,
  newWith: () => nameForm(),
  add: (k) => append(getList(k), editing),
  continueSet: () => resumeSet(getList(view.key)),
  addSongs: () => songPicker(getList(view.key)),
  addOne: (k) => append(getList(view.key), [keys[k]]),
  removeSong: () => {
    const l = getList(view.key);
    return put(
      l,
      l.ids.filter((x) => !editing.includes(x)),
    );
  },
  refreshRec: () => {
    view.recs = mixed(pool());
    render();
  },
  shareSet: () => copy(getList(view.key).url),
  export: () =>
    saveFile(
      new Blob([
        shown
          .map(
            (id) =>
              tracks.get(id).artist +
              " — " +
              tracks.get(id).title +
              " " +
              (tracks.get(id).local ? "" : id),
          )
          .join("\r\n"),
      ]),
      "snap.txt",
    ),
  order: () => {
    order = (order + 1) % 3;
    render();
  },
  more: () => {
    limit += 100;
    render();
  },
  single: (k) => playList([keys[k]], 0, "Выбор трека", "", "Выбор трека"),
  all: () =>
    playList(shown, 0, view.title, "", view.titleKey, view.titleSuffix),
  mixAll: () =>
    playList(mixed(shown), 0, view.title, "", view.titleKey, view.titleSuffix),
  play: (k, el, e) => {
    let i = Number(k);
    if (e.ctrlKey || e.shiftKey) {
      if (e.shiftKey)
        selection = new Set(
          shown.slice(Math.min(i, anchor), Math.max(i, anchor) + 1),
        );
      else {
        anchor = i;
        if (selection.has(shown[i])) selection.delete(shown[i]);
        else selection.add(shown[i]);
      }
      render();
      return;
    }
    anchor = i;
    selection.clear();
    for (const row of $$(".track.chosen")) row.classList.remove("chosen");
    if (view.page === "search") rememberHit(shown[i]);
    playList(
      shown,
      i,
      getList(view.key)?.title || view.title || "Главная",
      "",
      view.titleKey || (!view.title ? "Главная" : ""),
      view.titleSuffix,
    );
  },
  choose: () => $("#files").click(),
  removeLocal: async (k) => {
    const id = keys[k];
    if (
      !confirm(
        translate(
          "Убрать копию из Snap и локальных плейлистов? Оригинал останется на диске.",
        ),
      )
    )
      return;
    if (now === id) {
      stopAudio();
      now = start[0];
      pos = 0;
    }
    for (let a of [
      state.likes,
      state.files,
      state.history,
      queue,
      past,
      state.profile.top || [],
      ...state.lists.map((l) => l.ids || []),
    ]) {
      while (a.includes(id)) a.splice(a.indexOf(id), 1);
    }
    if (state.profile.song === id) delete state.profile.song;
    await store(id, null);
    closeSheet();
    save();
    render();
  },
});
$("#files").onchange = async (e) => {
  for (const file of [...e.target.files]) {
    const id = "file:" + crypto.randomUUID();
    await store(id, file);
    const name = file.name.replace(/\.[^.]+$/, ""),
      parts = name.split(" - ");
    ingest([
      {
        id,
        local: true,
        title: parts.at(-1),
        artist: parts.length > 1 ? parts[0] : translate("Мои файлы"),
        seconds: 0,
      },
    ]);
    state.files.push(id);
    save();
  }
  e.target.value = "";
  render();
};
document.onclick = (e) => {
  if (e.target === $("#popup")) return;
  const el = e.target.closest("[data-do]");
  if (!el || el.disabled || !ready) return;
  if (el.classList.contains("tilePlay")) {
    if (el.hasAttribute("aria-busy")) return;
    if (
      playingCard === el.dataset.do &&
      (playing || starting || iframe || deck)
    ) {
      pendingCard++;
      return actions.toggle();
    }
  }
  const [op, key] = el.dataset.do.split(":");
  actions[op]?.(key, el, e);
};
document.oncontextmenu = (e) => {
  if (e.target.closest("input,textarea")) return;
  e.preventDefault();
  const el = e.target.closest("[data-ref]");
  if (el) {
    if (!$("#finder").hidden) dismissFinder();
    menu(keys[el.dataset.ref]);
  }
};
let libraryDrag;
function clearLibraryMark() {
  $$("#left .dropAbove,#left .dropBelow").forEach((el) =>
    el.classList.remove("dropAbove", "dropBelow"),
  );
}
function dropAfter(el, e) {
  const box = el.getBoundingClientRect();
  return e.clientY > box.top + box.height / 2;
}
document.ondragstart = (e) => {
  const item = e.target.closest("[data-library-id]");
  if (item) {
    libraryDrag = item.dataset.libraryId;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-snap-item", libraryDrag);
    return;
  }
  const el = e.target.closest("[data-ref]");
  if (el) {
    let id = keys[el.dataset.ref];
    drag = selection.has(id) ? [...selection] : [id];
    e.dataTransfer.setData("text/plain", id);
  }
};
document.ondragover = (e) => {
  if (libraryDrag) {
    clearLibraryMark();
    const item = e.target.closest("[data-library-id]");
    const source = $("[data-library-id=" + CSS.escape(libraryDrag) + "]");
    if (
      !item ||
      !source ||
      item === source ||
      ["pin", "child"].some(
        (c) => item.classList.contains(c) !== source.classList.contains(c),
      )
    )
      return;
    e.preventDefault();
    item.classList.add(dropAfter(item, e) ? "dropBelow" : "dropAbove");
    return;
  }
  if (!drag.length) return;
  e.preventDefault();
  const el = e.target.closest('[data-ref],[data-do^="lib:"]');
  if (el) el.classList.add("dragOver");
};
document.ondragleave = (e) =>
  e.target.closest(".dragOver")?.classList.remove("dragOver");
document.ondragend = () => {
  libraryDrag = null;
  clearLibraryMark();
  drag = [];
  $$(".dragOver").forEach((el) => el.classList.remove("dragOver"));
};
document.ondrop = (e) => {
  if (libraryDrag) {
    e.preventDefault();
    const item = e.target.closest("[data-library-id]"),
      from = libraryDrag;
    libraryDrag = null;
    clearLibraryMark();
    if (item) moveLibraryItem(from, item.dataset.libraryId, dropAfter(item, e));
    return;
  }
  e.preventDefault();
  if (!drag.length) return;
  const el = e.target.closest('[data-ref],[data-do^="lib:"]');
  if (!el) return;
  const l = getList(el.dataset.do.split(":")[1]);
  if (el.dataset.do.startsWith("lib:")) return l && append(l, drag);
  const id = keys[el.dataset.ref];
  if (drag.includes(id)) return;
  const target = getList(view.key),
    isQueue = !!el.closest("#queue"),
    src = isQueue ? queue : target?.ids;
  if (!src || !src.includes(id)) return;
  const dest = src.filter((x) => !drag.includes(x));
  dest.splice(dest.indexOf(id), 0, ...drag);
  if (isQueue) {
    queue = dest;
    right();
    save();
  } else put(target, dest);
};
$("header").onmousedown = (e) => {
  if (e.button === 0 && !e.target.closest("button,input,form,#finder"))
    win("drag");
};
$("header").ondblclick = (e) => {
  if (!e.target.closest("button,input,form,#finder")) win("max");
};
document.onkeydown = (e) => {
  if ($("#connection").open) return;
  if (!$("#sitePanel").hidden) {
    if (e.key === "Escape") call("browserClose");
    return;
  }
  if (!ready) return;
  if (e.key === "Escape" && !$("#avatarMenu").hidden) {
    $("#avatarMenu").hidden = true;
    return;
  }
  if (finderKeys(e)) return;
  if (
    e.target.closest?.(".languageSwitch") &&
    ["Space", "Enter"].includes(e.code)
  )
    return;
  if (e.key === "Escape") {
    if (!$("#popup").hidden) closeSheet();
    else if (waveActive()) actions.exitWave();
    else if (document.body.classList.contains("full")) actions.full();
    else actions.back();
    return;
  }
  if (
    e.target.matches("input,textarea,select") ||
    !$("#popup").hidden ||
    !ready ||
    cfg.noKeys
  )
    return;
  if (e.ctrlKey && e.code === "KeyA") {
    e.preventDefault();
    selection = new Set(shown);
    render();
    return;
  }
  if (e.code === "Enter" && e.target.matches("[data-ref]"))
    return e.target.click();
  if (e.code === "Slash") {
    e.preventDefault();
    $("#query").focus();
    return;
  }
  if (e.code === "Space") {
    e.preventDefault();
    actions.toggle();
  }
  if (e.code === "ArrowRight") e.ctrlKey ? advance() : seek(pos + 5);
  if (e.code === "ArrowLeft") e.ctrlKey ? actions.prev() : seek(pos - 5);
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    flushConfig();
    flush();
  }
  atmosphere();
});
boot().catch((err) => {
  revealApp();
  $("#entryNote").textContent = $("#main").textContent =
    `${translate("Ошибка запуска ·")} ` + err.message;
  warn(err);
});

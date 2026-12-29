"use strict";
const scRoot = "https://soundcloud.com";
const scPages = {
  discover: ["Подборки", "/discover"],
  feed: ["Лента", "/feed"],
  messages: ["Сообщения", "/messages"],
  notifications: ["Уведомления", "/notifications"],
  overview: ["Обзор", "/you"],
  likes: ["Лайки", "/you/likes"],
  sets: ["Плейлисты", "/you/sets"],
  albums: ["Альбомы", "/you/albums"],
  stations: ["Станции", "/you/stations"],
  following: ["Подписки", "/you/following"],
  history: ["История", "/you/history"],
};
let syncSerial = 0,
  syncing = "",
  catalog = {},
  syncQueue = [],
  loggingOut = false;
function childRect() {
  const r = $("#siteRect").getBoundingClientRect(),
    px = (n) => Math.round(n * devicePixelRatio);
  return { x: px(r.left), y: px(r.top), w: px(r.width), h: px(r.height) };
}
// Optional integration with the existing Zapret user list. No driver or process control.
const scDomains = [
  "soundcloud.com",
  "sndcdn.com",
  "soundcloud.cloud",
  "soundcloud.app.link",
];
function missingDomains(text) {
  const present = new Set(
    text
      .toLowerCase()
      .split(/\r?\n/)
      .map((line) => line.split("#")[0].trim()),
  );
  return scDomains.filter((domain) => !present.has(domain));
}
async function configureDomains(root) {
  const dir =
    root.name.toLowerCase() === "lists"
      ? root
      : await root.getDirectoryHandle("lists");
  await dir.getFileHandle("list-general.txt");
  const handle = await dir.getFileHandle("list-general-user.txt", {
    create: true,
  });
  const file = await handle.getFile();
  if (file.size > 2_000_000)
    throw Error(translate("Слишком большой файл списка."));
  const text = await file.text();
  if (text.includes("\0"))
    throw Error(translate("Для списка нужен текстовый файл UTF-8."));
  const absent = missingDomains(text);
  if (!absent.length)
    return translate(
      "Все домены уже добавлены. Если они ещё недоступны, перезапусти Zapret.",
    );
  const stream = await handle.createWritable({ keepExistingData: true });
  try {
    const current = await handle.getFile();
    if (
      current.size !== file.size ||
      current.lastModified !== file.lastModified
    )
      throw Error(translate("Список изменился. Повтори попытку."));
    const extra =
      (file.size && !text.endsWith("\n") ? "\r\n" : "") +
      absent.join("\r\n") +
      "\r\n";
    await stream.write({ type: "write", position: file.size, data: extra });
    await stream.close();
  } catch (e) {
    await stream.abort().catch(() => {});
    throw e;
  }
  if (missingDomains(await (await handle.getFile()).text()).length)
    throw Error(translate("Не удалось проверить сохранение списка."));
  return translate(
    "Список обновлён. Запусти или перезапусти Zapret с профилем general, затем перезапусти Snap.",
  );
}
function accountLabels() {
  const controls =
    icon("min", "minus", translate("Свернуть"), "win") +
    icon("max", "maximize", translate("Развернуть"), "win") +
    icon("exit", "x", translate("Закрыть"), "win exit");
  for (const bar of $$(".snapBar"))
    bar.querySelector(".windowBtns").innerHTML = controls;
  $("#enter").innerHTML =
    ico("cloud", true) + translate("Войти через SoundCloud");
  $("#siteBack").innerHTML = ico("arrow-left") + translate("Назад");
}
function mountAccount() {
  const dialog = $("#connection"),
    status = $("#networkStatus"),
    pick = $("#setDomains");
  actions.connection = $("#networkHelp").onclick = () => {
    pick.hidden = !window.showDirectoryPicker;
    status.textContent = pick.hidden
      ? translate(
          "Добавь скопированные строки в lists/list-general-user.txt и перезапусти Zapret.",
        )
      : "";
    dialog.showModal();
  };
  $("#copyDomains").onclick = async () => {
    try {
      await navigator.clipboard.writeText(scDomains.join("\r\n") + "\r\n");
      status.textContent = translate(
        "Список скопирован. Добавь его в конец lists/list-general-user.txt и перезапусти Zapret.",
      );
    } catch {
      status.textContent = scDomains.join(" · ");
    }
  };
  pick.onclick = async () => {
    pick.disabled = true;
    try {
      const root = await window.showDirectoryPicker({
        mode: "readwrite",
        id: "snap-zapret",
      });
      status.textContent = await configureDomains(root);
    } catch (e) {
      if (e.name !== "AbortError")
        status.textContent =
          e.name === "NotFoundError"
            ? translate("Выбери папку Zapret с подпапкой lists.")
            : e.name === "Error"
              ? e.message
              : translate(
                  "Не удалось записать список. Можно скопировать домены вручную.",
                );
    } finally {
      pick.disabled = false;
    }
  };
  accountLabels();
  for (const bar of $$(".snapBar")) {
    bar.onmousedown = (e) => {
      if (!e.target.closest("button") && e.button === 0) win("drag");
    };
    bar.onclick = (e) => {
      const op = e.target.closest("[data-do]")?.dataset.do;
      if (["min", "max", "exit"].includes(op)) {
        e.stopPropagation();
        win(op);
      }
    };
  }
  $("#welcomeArt").innerHTML = start
    .slice(0, 3)
    .map((id) => art(id, "100%"))
    .join("");
  $("#siteBack").onclick = () => call("browserClose");
  new ResizeObserver(() => {
    if (!$("#sitePanel").hidden) call("browserBounds", childRect());
  }).observe($("#siteRect"));
}
const previewListeners = new Map();
window.snapPreview = (id, data) => {
  if (ready && me?.site && data?.handle === me.handle)
    previewListeners.get(id)?.(data);
};
async function requestSite(op, args = {}, preview) {
  const promise = call(op, args),
    target = serial;
  if (preview) previewListeners.set(target, preview);
  const timer = setTimeout(
    () => call("browserClose", { target }),
    args.type === "download"
      ? 180000
      : op === "browserScan"
        ? 64000
        : op === "browserProbe"
          ? 18000
          : 38000,
  );
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    previewListeners.delete(target);
  }
}
function suspendSync() {
  ++syncSerial;
  syncing = "";
}
async function panel(title, url) {
  suspendSync();
  const panel = $("#sitePanel");
  $("#siteTitle").textContent = title;
  panel.classList.toggle("loginPanel", !url);
  panel.hidden = false;
  const background = $$("body > :is(header,#shell,footer,#welcome,#stream)");
  for (const node of background) node.inert = true;
  try {
    return await call(url ? "browserOpen" : "browserLogin", {
      url,
      ...childRect(),
    });
  } finally {
    for (const node of background) node.inert = false;
    panel.hidden = true;
  }
}
function rememberProfile(user) {
  cfg.lastAccount = {
    handle: user.handle,
    name: user.name,
    avatar: user.avatar,
  };
  saveConfig();
}
async function authenticate() {
  const button = $("#enter"),
    note = $("#entryNote");
  delete cfg.browserProfile;
  saveConfig();
  let session;
  if (cfg.rememberSession) {
    const cache = cfg.lastAccount;
    if (cache && /^[\w-]{1,100}$/.test(cache.handle)) session = cache;
    else {
      button.disabled = true;
      try {
        const probe = await requestSite("browserProbe");
        if (probe?.handle) session = probe;
        else if (probe?.signedOut) {
          delete cfg.rememberSession;
          saveConfig();
        }
      } catch {}
      button.disabled = false;
    }
  }
  if (!session) {
    $("#welcome").hidden = false;
    revealApp();
  }
  const signed =
    session ||
    (await new Promise((resolve) => {
      button.onclick = async () => {
        button.disabled = true;
        note.textContent = "";
        try {
          const data = await panel(translate("Вход в Snap"));
          if (data?.handle) return resolve(data);
          note.textContent = translate("Вход не завершён");
        } catch (e) {
          note.textContent = e.message;
        }
        button.disabled = false;
      };
    }));
  button.onclick = null;
  const profile = {
    id: "site:" + signed.handle,
    site: true,
    handle: signed.handle,
    url: scRoot + "/" + signed.handle,
    name: signed.name || signed.handle,
    avatar: signed.avatar,
  };
  cfg.rememberSession = true;
  delete cfg.preview;
  rememberProfile(profile);
  return { profile, tracks: signed.tracks || [] };
}
async function logout() {
  if (loggingOut) return;
  loggingOut = true;
  delete cfg.rememberSession;
  delete cfg.lastAccount;
  suspendSync();
  stopAudio();
  discardStage();
  ready = false;
  $("#welcome").hidden = false;
  $("#enter").disabled = true;
  $("#entryNote").textContent = translate("Завершаем сеанс…");
  delete cfg.browserProfile;
  saveConfig();
  try {
    await flush();
    if (!(await call("browserClear")))
      throw Error(translate("Сеанс не очищен"));
    location.reload();
  } catch (e) {
    $("#entryNote").textContent = e.message;
    loggingOut = false;
    $("#enter").innerText = translate("Повторить выход");
    $("#enter").onclick = logout;
    $("#enter").disabled = false;
  }
}
function verifyAccount(data) {
  if (data?.signedOut || (data?.handle && data.handle !== me.handle)) {
    suspendSync();
    stopAudio();
    discardStage();
    ready = false;
    $("#welcome").hidden = false;
    $("#enter").disabled = true;
    delete cfg.rememberSession;
    delete cfg.lastAccount;
    delete cfg.browserProfile;
    saveConfig();
    $("#entryNote").textContent = translate("Аккаунт изменился…");
    flush().finally(() => location.reload());
    return false;
  }
  if (data?.handle && me?.site && (data.name || data.avatar)) {
    me.name = data.name || me.name;
    me.avatar = data.avatar || me.avatar;
    if (
      cfg.lastAccount?.name !== me.name ||
      cfg.lastAccount?.avatar !== me.avatar
    )
      rememberProfile(me);
  }
  return !!data?.handle;
}
function openSection(k) {
  if (k === "likes") return lib("likes");
  if (k === "discover") return go("hub", { key: "discover" });
  return go("hub", { key: k });
}
function mergeLikes(items) {
  const ids = ingest(items.filter((v) => !v.kind || v.kind === "track"));
  const previous = new Set(state.previewLikes);
  state.likes = unique([
    ...ids.filter((x) => !previous.has(x)),
    ...state.likes,
  ]);
  state.previewLikes = unique([...ids, ...previous]);
}
function validArtist(c) {
  return (
    c.kind === "artist" &&
    !/^(topics|transparency reports)$/i.test(c.title || "") &&
    !/\/(topics|transparency-reports|transparencyreports|pages|mobile)$/i.test(
      c.id,
    )
  );
}
function realShelf(c) {
  return (
    ["set", "album", "track", "station", "mix"].includes(c.kind) &&
    !(c.section && c.section === c.artist) &&
    !/(new crew|suggested for you|лайки исполнителей из подписок)/i.test(
      c.section,
    ) &&
    !/^\d[\d.,\s]* (followers?|tracks?)$|^latest comments$/i.test(c.title) &&
    !/\/(comments|followers|following|tracks|popular-tracks|likes|reposts|sets|albums)$/.test(
      c.id,
    )
  );
}
function mergeSection(k, items, partial = false) {
  if (k === "following") items = items.filter(validArtist);
  if (k === "discover") items = items.filter(realShelf);
  if (!items.length) return;
  if (k === "sets")
    items = items.filter((c) => ["set", "mix", "album"].includes(c.kind));
  if (k === "likes") return mergeLikes(items);
  if (k === "sets") {
    const known = new Map(state.lists.map((l) => [l.url, l]));
    for (const item of items.filter(
      (x) =>
        ["set", "mix", "album"].includes(x.kind) &&
        !state.hiddenSets?.includes(x.id),
    )) {
      if (state.lists.some((l) => l.pendingSet?.url === item.id)) continue;
      const l = known.get(item.id);
      if (l) {
        if (l.preview && !l.edited && !setWrites.has(l.key)) {
          l.art = item.art || l.art;
          l.stale = !l.refreshed || Date.now() - l.refreshed > 60000;
          l.title = item.title;
        }
        continue;
      }
      state.lists.push({
        preview: true,
        key: crypto.randomUUID(),
        title: item.title,
        url: item.id,
        art: item.art,
      });
    }
  }
  if (partial && catalog[k]) {
    const key = (c) => (k === "discover" ? c.section + "|" + c.id : c.id);
    const seen = new Set(items.map(key));
    items = items
      .concat(catalog[k].filter((c) => !seen.has(key(c))))
      .slice(0, 5000);
  }
  catalog[k] = items;
  ingest(items.filter((c) => c.kind === "track"));
}
function paintAccount() {
  if (!ready) return;
  if (!$("#lsearch")?.matches(":focus")) sidebar();
  if (
    ["home", "hub", "feed"].includes(view.page) ||
    (view.page === "library" && view.key === "likes" && !selection.size)
  ) {
    const scrolled = $$(".scStrip").map((el) => el.scrollLeft);
    const main = $("#main"),
      y = main.scrollTop;
    main.innerHTML = { home, hub, feed, library: collection }[view.page]();
    main.scrollTop = y;
    $$(".scStrip").forEach((el, i) => (el.scrollLeft = scrolled[i] || 0));
  }
}
// A slow, lazy-loaded page can look complete after just one batch.
// Confirm a smaller snapshot before it may remove previously synced items.
async function scanLibrary(url, previous = [], fast = false, preview) {
  const data = await requestSite(
    "browserScan",
    { url, expected: fast ? previous.map((id) => new URL(id).pathname) : null },
    preview,
  );
  if (!data?.handle || !data.complete || !previous?.length) return data;
  const ids = new Set(data.tracks.map((t) => t.id));
  if (previous.every((id) => ids.has(id))) return data;
  const check = await requestSite("browserScan", { url }).catch(() => null);
  if (check?.handle !== data.handle || !check?.complete)
    return { ...data, complete: false };
  const retry = new Set(check.tracks.map((t) => t.id));
  if (
    previous.every((id) => retry.has(id)) ||
    (ids.size === retry.size && [...ids].every((id) => retry.has(id)))
  )
    return check;
  return { ...(retry.size > ids.size ? check : data), complete: false };
}
async function syncAccount(restart = true) {
  if (!me?.site || !ready || !$("#sitePanel").hidden) return;
  if (restart)
    syncQueue = [
      "likes",
      "sets",
      "following",
      "discover",
      "feed",
      "history",
      "albums",
      "stations",
    ];
  const token = ++syncSerial;
  let partial = false;
  while (syncQueue.length && token === syncSerial) {
    const k = syncQueue[0];
    syncing = scPages[k][0];
    const status = $("#syncStatus");
    if (status)
      status.textContent = `${translate("Загружаем ·")} ` + translate(syncing);
    const snapshot = likeRevision,
      follows = followRevision;
    let result;
    try {
      result = await scanLibrary(
        scRoot + scPages[k][1],
        k === "likes"
          ? state.previewLikes
          : ["sets", "following"].includes(k)
            ? catalog[k]?.map((t) => t.id)
            : [],
        false,
        (data) => {
          if (
            token === syncSerial &&
            ["feed", "discover", "albums"].includes(k) &&
            !catalog[k]?.length
          ) {
            mergeSection(k, data.tracks, true);
            paintAccount();
          }
        },
      );
    } catch {}
    if (token !== syncSerial) return;
    if (result?.signedOut) {
      const check = await requestSite("browserProbe").catch(() => null);
      if (token !== syncSerial) return;
      if (check?.signedOut) {
        verifyAccount(check);
        return;
      }
      result = null;
    }
    if (verifyAccount(result)) {
      if (
        k === "following" &&
        (artistChanges.size || follows !== followRevision)
      ) {
        syncQueue.shift();
        continue;
      }
      if (
        k === "likes" &&
        result.complete &&
        (result.empty || result.tracks?.some((c) => c.kind === "track"))
      ) {
        const ids = ingest(result.tracks.filter((c) => c.kind === "track"));
        const keep = (id) =>
          (likeChanges.get(id) || 0) > snapshot ||
          likeWrites.has(id) ||
          tracks.get(id)?.local;
        state.likes = unique([
          ...state.likes.filter(keep),
          ...ids.filter((id) => !keep(id)),
        ]);
        state.previewLikes = ids;
      } else if (k === "following" && result.empty && result.complete)
        catalog.following = [];
      else if (k !== "likes" || (snapshot === likeRevision && !likeWrites.size))
        mergeSection(
          k,
          result.tracks || [],
          !result.complete ||
            (k === "history" &&
              result.tracks.length < (catalog.history?.length || 0)),
        );
      if (k === "sets") warmLists();
      if (k === "discover") warmLibrary();
      partial ||= !result.complete || !result.tracks?.length;
      save();
      await store("catalog:" + scope, catalog);
      if (token !== syncSerial) return;
      paintAccount();
    } else if (token !== syncSerial) return;
    else partial = true;
    syncQueue.shift();
  }
  if (token !== syncSerial) return;
  syncing = "";
  state.lastImport = Date.now();
  state.partialImport = partial;
  state.cloudStatus = cloudStatusLabel();
  save();
  const status = $("#syncStatus");
  if (status) status.textContent = state.cloudStatus;
}
function cloudStatusLabel() {
  if (!state.lastImport) return translate(state.cloudStatus || "");
  if (state.partialImport)
    return translate("Некоторые разделы загружены частично");
  return (
    translate("Последнее обновление ·") +
    " " +
    new Date(state.lastImport).toLocaleTimeString(uiLanguage, {
      hour: "2-digit",
      minute: "2-digit",
    })
  );
}
const scans = new Map();
async function readCollection(url, intent = null) {
  if (!ready || !me?.site) return [];
  if (
    !intent &&
    nearby &&
    nearby.url === url &&
    nearby.rows &&
    Date.now() - nearby.at < 30000
  ) {
    const rows = nearby.rows;
    delete nearby.rows;
    return rows;
  }
  if (!scans.has(url)) {
    const owner = state;
    const job = scanLibrary(
      url,
      state.lists.find((l) => l.url === url)?.ids,
      false,
      intent?.preview,
    );
    const target = serial;
    const pending = job
      .then((data) => {
        if (
          !ready ||
          !data?.handle ||
          state !== owner ||
          data?.signedOut ||
          !verifyAccount(data)
        )
          throw Error(
            translate("Не удалось загрузить плейлист. Повтори попытку."),
          );
        const result = data.tracks.filter((t) => t.kind === "track");
        result.complete = data.complete;
        result.empty = data.empty;
        return result;
      })
      .finally(() => {
        if (scans.get(url) === pending) scans.delete(url);
      });
    scans.set(url, pending);
    if (intent) {
      pending.hoverOnly = true;
      intent.cancel = () => {
        if (pending.hoverOnly && scans.get(url) === pending) {
          scans.delete(url);
          call("browserClose", { target }).catch(() => {});
        }
      };
    }
  }
  const pending = scans.get(url);
  if (!intent) pending.hoverOnly = false;
  return pending;
}
async function siteSet(l) {
  let songs = await readCollection(l.url);
  if (!songs.length && !songs.empty && ready)
    songs = await readCollection(l.url);
  if (
    (!songs.length && !songs.empty) ||
    (!songs.complete && l.ids?.some((id) => !songs.some((t) => t.id === id)))
  )
    throw Error(translate("Треки ещё не загрузились. Повтори попытку."));
  return songs;
}
let warming = false;
async function warmLists() {
  if (warming || !ready || !me?.site || !canPrefetch()) return;
  warming = true;
  const jobs = state.lists
    .filter((l) => l.url && l.preview && (!l.ids?.length || l.stale))
    .slice(0, 4);
  async function worker() {
    while (ready && jobs.length) {
      if (priorityPlayback() || scans.has(nearby?.url)) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      const l = jobs.shift();
      if (!state.lists.includes(l)) continue;
      try {
        await loadSet(l);
        if (ready && !libraryFilter) sidebar();
        if (ready && view.key === l.key && !selection.size) render();
      } catch {
        l.stale = true;
      }
    }
  }
  try {
    await worker();
  } finally {
    warming = false;
  }
}

function trackCards(ids) {
  return ids
    .map((id) => tracks.get(id))
    .filter(Boolean)
    .map((t) => ({ ...t, kind: "track" }));
}
function scCard(c, index, mix = false) {
  const action =
    c.action ||
    (c.kind === "track" ? "single:" + ref(c.id) : "openCard:" + ref(c.id));
  const open = btn(
    action,
    `<span class="scFace">${art(c.kind === "track" ? c.id : c.art || c.id, "100%")}${mix ? `<b style="background:${["#b8a7ff", "#8bbdff", "#faf5f2", "#ff8954", "#c5efd8"][index % 5]}">MIX ${index + 1}</b>` : ""}</span>` +
      detail(c.title, c.artist === c.title ? "" : c.artist),
    "scCard",
    c.title,
  );
  if (action.startsWith("radio:"))
    return playlistCard(open, "listenRadio:" + ref(c.id), c.title);
  if (action.startsWith("lib:"))
    return playlistCard(open, "listenList:" + action.slice(4), c.title);
  if (action.startsWith("single:"))
    return playlistCard(open, "listenTrack:" + ref(c.id), c.title);
  return !c.action && ["mix", "album", "set", "station"].includes(c.kind)
    ? playlistCard(open, "listenCard:" + ref(c.id), c.title)
    : open;
}
function shelf(title, list, mix = false) {
  if (!list?.length) return "";
  return `<section class="scShelf"><div class="spread"><h2>${esc(title)}</h2><div class="line">${icon("slide:left", "chevron-left", translate("Прокрутить влево")) + icon("slide:right", "chevron-right", translate("Прокрутить вправо"))}</div></div><div class="scStrip">${list
    .map((c, i) => scCard(c, i, mix))
    .join("")}</div></section>`;
}
function personalShelves() {
  if (!me?.site) return "";
  const groups = new Map();
  for (const item of catalog.discover || []) {
    if (!realShelf(item)) continue;
    const name = item.section || translate("Подборки SoundCloud");
    if (!groups.has(name)) groups.set(name, []);
    const group = groups.get(name);
    if (/more of what you like/i.test(name) && group.length >= 20) continue;
    if (!group.some((x) => x.id === item.id)) group.push(item);
  }
  const recent =
    [...groups.keys()].find((t) =>
      /recently played|недавно слушали/i.test(t),
    ) || translate("Недавно слушали");
  const history = new Map();
  for (const item of [
    ...trackCards(state.history),
    ...(groups.get(recent) || []),
    ...(catalog.history || []),
  ])
    if (!history.has(item.id)) history.set(item.id, item);
  if (history.size) groups.set(recent, [...history.values()]);
  const songs = unique([
    ...state.likes,
    ...state.history,
    ...(catalog.history || [])
      .filter((c) => c.kind === "track")
      .map((c) => c.id),
  ]);
  const mixes = !Array.from(groups.keys()).some((t) =>
    /mixed for|миксы для/i.test(t),
  );
  const seeds = mixes
    ? trackCards(songs.slice(0, 10)).map((t) => ({
        ...t,
        action: "radio:" + ref(t.id),
      }))
    : [];
  return (
    `<div class="spread scMore">${btn("hub:overview", ico("library") + translate("Медиатека"), "pill") + btn("section:discover", `${translate("Все подборки SoundCloud")} ` + ico("chevron-right"), "dim")}</div>` +
    shelf(`${translate("Миксы Snap для")} ` + me.name, seeds, true) +
    Array.from(groups, ([title, items]) => shelf(title, items)).join("")
  );
}
function libraryItems(k) {
  if (k === "likes") return trackCards(state.likes);
  if (k === "sets") {
    const urls = new Set(state.lists.map((l) => l.url));
    return state.lists
      .map((l) => ({
        action: "lib:" + l.key,
        id: l.url || l.key,
        title: l.title,
        art: setCover(l),
        artist: l.ids ? count(l.ids.length) : "SoundCloud",
      }))
      .concat(
        (catalog.sets || []).filter(
          (c) => !urls.has(c.id) && !state.hiddenSets?.includes(c.id),
        ),
      );
  }
  if (k === "history") {
    const ids = new Set(state.history);
    return trackCards(state.history).concat(
      (catalog.history || []).filter((c) => !ids.has(c.id)),
    );
  }
  return catalog[k] || [];
}
function hub() {
  const key = view.key || "overview";
  const tabs = [
    "overview",
    "discover",
    "likes",
    "sets",
    "albums",
    "stations",
    "following",
    "history",
  ];
  const list = key === "overview" ? [] : libraryItems(key);
  const cards =
    key === "overview"
      ? ["history", "likes", "sets", "albums", "stations", "following"]
          .map((k) => shelf(translate(scPages[k][0]), libraryItems(k)))
          .join("")
      : list.length
        ? `<div class="scGrid">${list
            .slice(0, limit)
            .map((c, i) => scCard(c, i))
            .join(
              "",
            )}</div>${list.length > limit ? btn("more", translate("Показать ещё"), "pill loadMore") : ""}`
        : "";
  return `<div class="accountPage"><div class="spread"><h1>${translate("Медиатека")}</h1><div class="line"><small id="syncStatus">${esc(syncing ? `${translate("Загружаем ·")} ` + translate(syncing) : cloudStatusLabel())}</small>${icon("sync", "refresh-cw", translate("Обновить медиатеку"))}</div></div><div class="scTabs">${tabs.map((k) => btn("hub:" + k, translate(scPages[k][0]), key === k ? "current" : "")).join("")}</div><div class="spread">${btn("charts", ico("audio-lines") + "Charts", "pill") + (key === "likes" ? btn("lib:likes", translate("Списком"), "pill") : "")}</div>${cards || `<div class="hint">${translate("Здесь пока нет музыки.")}</div>`}</div>`;
}
async function openCard(id, artist = false) {
  if (!artist && [scRoot + "/charts", scRoot + "/discover/charts"].includes(id))
    return actions.charts();
  const url = artist ? id + "/likes" : id;
  const card = Object.values(catalog)
    .flat()
    .find((c) => c.id === id);
  const title = artist
    ? `${translate("Лайки ·")} ` + card?.title
    : card?.title || "SoundCloud";
  if (!artist && (card?.kind === "artist" || artistBase(id) === id))
    return openArtist(id);
  if (!artist && tracks.has(id)) return playList([id], 0, title);
  return openCollection(url, title);
}
function avatarLabels() {
  const menu = $("#avatarMenu");
  menu.innerHTML = [
    ["profile", "user", translate("Профиль")],
    ["hub:overview", "library", translate("Медиатека")],
    ["feed", "audio-lines", translate("Лента")],
    ["charts", "audio-lines", "Charts"],
    ["section:notifications", "bell", translate("Уведомления")],
    ["section:messages", "message-circle", translate("Сообщения")],
    ["settings", "settings", translate("Настройки")],
    ["logout", "log-out", translate("Выйти")],
  ]
    .map(([a, i, t]) => btn(a, ico(i) + t, "row"))
    .join("");
}
window.addEventListener("snap-ready", () => {
  const menu = $("#avatarMenu");
  avatarLabels();
  Object.assign(actions, {
    avatar: (_, el) => {
      menu.hidden = !menu.hidden;
      const r = el.getBoundingClientRect();
      menu.style.top = r.bottom + 8 + "px";
      menu.style.right = Math.max(10, innerWidth - r.right) + "px";
    },
    hub: (k) => go("hub", { key: k }),
    feed: () => {
      go("feed");
      if (me?.site && syncQueue[0] !== "feed")
        return actions.refreshFeed("quiet");
    },
    section: (k) =>
      ["messages", "notifications"].includes(k) ? showInbox(k) : openSection(k),
    openCard: (k) => openCard(keys[k]),
    artistLikes: (k) => openCard(keys[k], true),
    slide: (direction, el) => {
      const strip = el.closest(".scShelf").querySelector(".scStrip");
      strip.scrollBy({
        left: (direction === "left" ? -1 : 1) * strip.clientWidth * 0.86,
        behavior: cfg.lite ? "instant" : "smooth",
      });
    },
    logout,
    sync: () => syncAccount(),
  });
  document.addEventListener(
    "click",
    (e) => {
      if (!e.target.closest('[data-do="avatar"]')) menu.hidden = true;
    },
    true,
  );
  window.addEventListener("resize", () => (menu.hidden = true));
});

let refreshedAt = 0;
function refreshOnReturn() {
  if (
    !ready ||
    !me?.site ||
    syncing ||
    loggingOut ||
    document.hidden ||
    Date.now() - refreshedAt < 90000 ||
    busy
  )
    return;
  refreshedAt = Date.now();
  syncQueue = ["likes", "sets", "following", "history"];
  syncAccount(false).catch(warn);
}
window.addEventListener("focus", refreshOnReturn);
setInterval(refreshOnReturn, 180000);

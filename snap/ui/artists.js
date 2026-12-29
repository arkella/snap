"use strict";
let followRevision = 0;
const artistCache = new Map(),
  collectionCache = new Map(),
  artistChanges = new Set();
function artistBase(id) {
  if (!id?.startsWith(scRoot + "/")) return "";
  const handle = new URL(id).pathname.split("/")[1];
  return /^[\w-]+$/.test(handle) ? scRoot + "/" + handle : "";
}
function songInfo(id) {
  const t = tracks.get(id);
  return t.local
    ? detail(t.title, t.artist)
    : `<span class="grow"><b class="cut">${esc(t.title)}</b>${btn("site:" + ref(id), esc(t.artist), "artistLink cut")}</span>`;
}
const isFollowed = (id) => catalog.following?.some((x) => x.id === id);
function performerRows() {
  return (catalog.following || [])
    .filter((c) => c.kind === "artist")
    .map((c) => [
      "performer-" + ref(c.id),
      c.title,
      translate("Артист"),
      c.art,
      state.artistPins?.[c.id] ? "pin" : "performer",
    ])
    .sort(
      (a, b) =>
        (state.artistPins?.[keys[b[0].slice(10)]] || 0) -
          (state.artistPins?.[keys[a[0].slice(10)]] || 0) ||
        (cfg.alpha ? a[1].localeCompare(b[1]) : 0),
    );
}
function artistMenu(id) {
  const k = ref(id);
  return [
    ["artist:" + k, "user", translate("Открыть артиста")],
    ["artistPlay:" + k, "play", translate("Слушать")],
    ["artistMix:" + k, "shuffle", translate("Перемешать")],
    ["artistRadio:" + k, "radio", translate("Радио")],
    ["artistCopy:" + k, "copy", translate("Скопировать ссылку")],
    [
      "artistPin:" + k,
      "pin",
      state.artistPins?.[id]
        ? translate("Открепить")
        : translate("Закрепить наверху"),
    ],
    ["artistFollow:" + k, "x", translate("Отписаться")],
  ]
    .map(([a, i, t]) => btn(a, ico(i) + t, i === "x" ? "danger" : ""))
    .join("");
}
async function followArtist(id, el) {
  if (artistChanges.has(id) || id === me.url) return;
  const value = !isFollowed(id),
    artist = artistCache.get(id);
  artistChanges.add(id);
  const owner = state,
    previous = catalog.following?.find((c) => c.id === id);
  function reflect(item) {
    ++followRevision;
    catalog.following = (catalog.following || []).filter((c) => c.id !== id);
    if (item) catalog.following.unshift(item);
    sidebar();
    if (view.artist?.id === id) render();
  }
  reflect(
    value
      ? {
          kind: "artist",
          id,
          title: artist?.name || id.split("/").pop(),
          art: artist?.art,
        }
      : null,
  );
  try {
    await withSite(async (run) => {
      try {
        await run("follow", id, { value });
        const result = await run("readFollow", id, { value });
        if (result.done) return;
      } catch {}
      if (!ready || state !== owner)
        throw Error(translate("Аккаунт изменился"));
      const d = await requestSite("browserScan", {
        url: scRoot + "/you/following",
      });
      if (
        !verifyAccount(d) ||
        (!value && (!d.complete || (!d.tracks.length && !d.empty))) ||
        d.tracks.some((c) => c.id === id) !== value
      )
        throw Error(translate("SoundCloud не подтвердил подписку"));
    });
    if (!value && state.artistPins) delete state.artistPins[id];
    save();
    toast(
      value
        ? translate("Артист добавлен в медиатеку")
        : translate("Подписка отменена"),
    );
  } catch (err) {
    if (ready && owner === state) reflect(previous);
    throw err;
  } finally {
    artistChanges.delete(id);
    ++followRevision;
    if (ready && owner === state) await store("catalog:" + scope, catalog);
  }
}
function collectionPage() {
  if (view.shelves?.length) {
    const groups = new Map();
    for (const c of view.shelves) {
      const key = c.section || view.title;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(c);
    }
    return (
      '<div class="accountPage"><h1>' +
      esc(view.title) +
      "</h1>" +
      Array.from(groups, ([title, items]) => shelf(title, items)).join("") +
      "</div>"
    );
  }
  if (view.ids?.length) return collection();
  return (
    '<div class="accountPage"><h1>' +
    esc(view.title) +
    "</h1>" +
    (view.loading
      ? '<div class="cardSkeleton"></div>'
      : btn("openCard:" + ref(view.url), translate("Обновить"), "pill")) +
    "</div>"
  );
}
async function openCollection(url, title) {
  const existing = state.lists.find((l) => l.url === url);
  if (existing) return lib(existing.key);
  const cached = collectionCache.get(url);
  const prepared =
    nearby?.url === url && (nearby.rows || scans.has(url))
      ? readCollection(url)
      : null;
  go("catalogue", { url, title, loading: true, ...cached });
  if (prepared) {
    const page = view;
    try {
      const rows = await prepared;
      if (page !== view) return;
      if (rows.length) {
        page.ids = ingest(rows);
        page.loading = !rows.complete;
        render();
        if (rows.complete) return;
      }
    } catch {
      if (page !== view) return;
    }
  }
  const active = view;
  if (cached && Date.now() - cached.at < 120000) {
    active.loading = false;
    return;
  }
  if (!cached && url.endsWith("/discover/charts") && catalog.charts?.length) {
    active.shelves = catalog.charts;
    render();
  }
  if (!cached && url.includes("/sets/"))
    call("publicItems", { url })
      .then((rows) => {
        if (view === active && active.loading && rows.length) {
          active.ids = ingest(rows);
          render();
        }
      })
      .catch(() => {});
  try {
    const result = await requestSite("browserScan", { url }, (data) => {
      if (active !== view || active.ids?.length || active.shelves?.length)
        return;
      active.ids = ingest(data.tracks.filter((t) => t.kind === "track"));
      if (!url.includes("/sets/"))
        active.shelves = data.tracks.filter((t) =>
          ["set", "mix", "album", "station"].includes(t.kind),
        );
      render();
    });
    if (!verifyAccount(result)) return;
    const ids = ingest(result.tracks.filter((c) => c.kind === "track"));
    const shelves = result.tracks.filter((c) =>
      ["set", "mix", "album", "station", "page"].includes(c.kind),
    );
    const data = {
      ids: ids.length ? ids : active.ids,
      shelves: url.includes("/sets/") ? [] : shelves,
      at: Date.now(),
    };
    if (ids.length || shelves.length) {
      if (collectionCache.size > 30)
        collectionCache.delete(collectionCache.keys().next().value);
      collectionCache.set(url, data);
      if (url.endsWith("/discover/charts") && shelves.length) {
        catalog.charts = shelves;
        store("catalog:" + scope, catalog).catch(() => {});
      }
      Object.assign(active, data);
    }
  } finally {
    active.loading = false;
    if (active === view) render();
  }
}
function changeArtist(a) {
  if (view.page !== "artist" || view.artist !== a) return;
  const focus = document.activeElement?.id === "artistQuery";
  render();
  if (focus) $("#artistQuery")?.focus();
}
function artistData(id) {
  if (artistCache.has(id)) return artistCache.get(id);
  const c = catalog.following?.find((c) => c.id === id),
    known = [...tracks.values()].filter((t) => artistBase(t.id) === id);
  const a = {
    id,
    name: c?.title || known[0]?.artist || id.split("/").pop(),
    art: c?.art,
    top: known.map((t) => t.id),
    latest: ingest(
      (catalog.newTracks || []).filter((c) => artistBase(c.id) === id),
    ),
    reposts: [],
    sharedSets: [],
    albums: [],
    sets: [],
    related: [],
  };
  if (artistCache.size >= 24)
    artistCache.delete(artistCache.keys().next().value);
  artistCache.set(id, a);
  return a;
}
async function refreshArtist(a) {
  if (a.pending || Date.now() - a.updated < 150000) return a.pending;
  a.loading = true;
  const { id } = a,
    handle = id.split("/").pop();
  async function scan(route) {
    if (view.artist !== a) return;
    const d = await requestSite(
      "browserScan",
      { url: id + "/" + route },
      (data) => {
        if (view.artist !== a) return;
        const songs = data.tracks.filter(
          (c) =>
            c.kind === "track" &&
            (route === "reposts" || artistBase(c.id) === id),
        );
        const key = {
          tracks: "latest",
          "popular-tracks": "top",
          reposts: "reposts",
        }[route];
        if (key && songs.length && !a[key].length) {
          a[key] = ingest(songs);
          changeArtist(a);
        }
        if (!key && !a[route].length) {
          a[route] = data.tracks.filter((c) =>
            ["set", "album"].includes(c.kind),
          );
          changeArtist(a);
        }
      },
    );
    if (!d?.handle || !verifyAccount(d)) return;
    const sets = d.tracks.filter((c) => c.kind === "set" || c.kind === "album");
    const songs = d.tracks.filter(
      (c) =>
        c.kind === "track" && (route === "reposts" || artistBase(c.id) === id),
    );
    if (route === "popular-tracks" && songs.length) a.top = ingest(songs);
    if (route === "tracks" && songs.length) {
      a.latest = ingest(songs);
      catalog.newTracks = [
        ...songs.slice(0, 40),
        ...(catalog.newTracks || []).filter((c) => artistBase(c.id) !== id),
      ].slice(0, 480);
      store("catalog:" + scope, catalog).catch(() => {});
    }
    if (route === "reposts") {
      a.reposts = ingest(songs);
      a.sharedSets = sets;
    }
    if (route === "albums") a.albums = sets;
    if (route === "sets") a.sets = sets;
    if (d.followers) a.followers = d.followers;
    const related = d.tracks.filter((c) => c.kind === "artist" && c.id !== id);
    if (related.length) a.related = related;
    changeArtist(a);
  }
  a.pending = (async () => {
    await Promise.allSettled([
      call("publicItems", { url: id + "/tracks" }).then((rows) => {
        const fresh = rows.filter(
          (c) => artistBase(c.id) === id && !/^latest comments$/i.test(c.title),
        );
        if (fresh.length && !a.latest.length && view.artist === a) {
          a.latest = ingest(fresh);
          changeArtist(a);
        }
      }),
      call("publicProfile", { handle }).then((p) => {
        a.name = p.name || a.name;
        a.art = p.avatar || a.art;
        changeArtist(a);
      }),
      call("publicItems", { url: id + "/popular-tracks" }).then((s) => {
        s = s.filter(
          (c) => artistBase(c.id) === id && !/^latest comments$/i.test(c.title),
        );
        if (s.length && s.length > a.top.length) {
          a.top = ingest(s);
          changeArtist(a);
        }
      }),
      scan("popular-tracks"),
      scan("tracks"),
    ]);
    if (view.artist === a) {
      await Promise.allSettled([scan("albums"), scan("sets"), scan("reposts")]);
      if (!a.related.length && a.top.length && view.artist === a) {
        const d = await withSite((run) => run("similar", a.top[0])).catch(
          () => null,
        );
        a.related = (d?.items || []).filter(
          (x) => artistBase(x.id) === x.id && x.id !== id,
        );
      }
      if (a.top.length || a.latest.length) a.updated = Date.now();
    }
  })().finally(() => {
    a.pending = null;
    a.loading = false;
    changeArtist(a);
  });
  return a.pending;
}
function openArtist(url) {
  const id = artistBase(url);
  if (!id) return;
  const artist = artistData(id);
  go("artist", {
    artist,
    title: artist.name,
    tab: "all",
    amount: 5,
    q: "",
    find: false,
  });
  refreshArtist(artist);
}
function artistSongs(a, tab) {
  if (tab === "new") return a.latest;
  if (tab === "reposts") return a.reposts;
  if (tab === "popular") return a.top;
  return unique([...a.top, ...a.latest]);
}
function artistTracks() {
  return artistSongs(view.artist, view.tab).filter((id) =>
    foldTitle(tracks.get(id).title).includes(foldTitle(view.q)),
  );
}
function artistPage() {
  const a = view.artist,
    k = ref(a.id),
    added = isFollowed(a.id);
  const data = artistTracks();
  shown = data;
  const releases = a.albums.filter(
    (x) => !/single|\bEP\b|сингл/i.test(x.title),
  );
  const singles = a.albums.filter((x) => !releases.includes(x));
  const albums = new Set(a.albums.map((x) => x.id));
  const extra = (name, list, round = false) => {
    if (!list.length) return "";
    const i = ref(name),
      all = view.expanded === name || view.tab !== "all";
    return `<section class="releases ${round ? "round" : ""}"><div class="spread"><h2>${name}</h2>${view.tab === "all" ? btn("allReleases:" + i, all ? translate("Свернуть") : translate("Все"), "dim") : ""}</div><div class="releaseGrid ${all ? "all" : ""}">${list.map((c, index) => scCard(c, index)).join("")}</div></section>`;
  };
  const rows = data
    .slice(0, view.q ? data.length : view.amount)
    .map((id, i) => {
      const t = tracks.get(id);
      return `<div class="row singerSong ${id === now ? "playing" : ""}" data-do="play:${i}" data-ref="${ref(id)}"><small>${view.q ? artistSongs(a, view.tab).indexOf(id) + 1 : i + 1}</small>${art(id, 36)}${detail(t.title, t.artist)}<small class="cut">${esc(t.album || "")}</small><small>${esc(t.plays || "—")}</small><small>${t.seconds ? clock(t.seconds) : "—"}</small></div>`;
    })
    .join("");
  const more =
    !view.q && data.length > 5
      ? `<div class="artistMore">${view.amount < data.length ? btn("expandSongs", ico("chevron-down") + (view.amount === 5 ? translate("Ещё треки") : translate("Ещё 30")), "box") : ""}${view.amount > 5 ? btn("lessSongs", ico("chevron-up") + translate("Свернуть"), "box") : ""}<small>${Math.min(data.length, view.amount)} ${translate("из")} ${count(data.length)}</small></div>`
      : "";
  const tabs = [
    ["all", translate("Все")],
    ["popular", translate("Популярные треки")],
    ["new", translate("Новые")],
    ["albums", translate("Альбомы")],
    ["sets", translate("Плейлисты")],
    ["reposts", translate("Репосты")],
  ];
  const empty = a.loading
    ? '<div class="cardSkeleton"></div>'
    : `<div class="hint">${translate("Здесь пока ничего нет")}</div>`;
  const albumsGrid =
    extra(translate("Альбомы"), releases) +
    extra(translate("Синглы и EP"), singles);
  const setsGrid = extra(
    translate("Плейлисты артиста"),
    a.sets.filter((x) => !albums.has(x.id)),
  );
  const table = data.length
    ? `<div class="singerSong captions"><span>#</span><span></span><span>${translate("Трек")}</span><span>${translate("Альбом")}</span><span>${translate("Слушали")}</span>${ico("clock-3")}</div>${rows}${more}`
    : "";
  const content =
    view.tab === "albums"
      ? albumsGrid
      : view.tab === "sets"
        ? setsGrid
        : view.tab === "reposts"
          ? table + extra(translate("Репосты плейлистов"), a.sharedSets)
          : view.tab === "all"
            ? table +
              albumsGrid +
              setsGrid +
              extra(translate("Похожие артисты"), a.related, true)
            : table;
  return `<div class="singer" style="--singerTint:hsl(${hash(a.id) % 360} 60% 26%)"><div class="singerInner">
 <div class="singerHero">${art(a.art || a.id, "clamp(120px,11vw,190px)", "avatar")}<div class="grow"><small>${translate("Артист")}</small><h1>${esc(a.name)}</h1><small>${a.followers ? esc(a.followers) : ""}</small></div></div>
 <div class="line singerTools">${icon("artistPlay:" + k, "play", translate("Слушать"), "primary circle", true) + icon("artistMix:" + k, "shuffle", translate("Перемешать")) + icon("artistRadio:" + k, "radio", translate("Радио")) + (a.id === me?.url ? "" : btn("artistFollow:" + k, ico(added ? "check" : "plus") + (added ? translate("Добавлен") : translate("Добавить")), "box " + (added ? "on" : "")))}<span class="grow"></span>
 ${view.find ? `<label class="line artistFind">${ico("search")}<input id="artistQuery" value="${esc(view.q)}" placeholder="${translate("Поиск по трекам")}"><small>${data.length}</small>${icon("artistFind", "x", translate("Закрыть"))}</label>` : icon("artistFind", "search", translate("Найти трек"))}</div>
 <nav class="singerTabs" aria-label="${translate("Разделы артиста")}">${tabs.map(([slug, title]) => btn("aTab:" + slug, title, view.tab === slug ? "selected" : "")).join("")}</nav>
 ${content || empty}</div></div>`;
}
document.addEventListener("input", (e) => {
  if (e.target.id !== "artistQuery") return;
  view.q = e.target.value;
  const pos = e.target.selectionStart;
  changeArtist(view.artist);
  $("#artistQuery").setSelectionRange(pos, pos);
});
async function artistStart(id, mode) {
  const a = artistData(id);
  if (view.artist !== a) openArtist(id);
  if (!a.top.length && !a.latest.length) await a.pending;
  if (a !== view.artist) return;
  const list = artistTracks();
  if (!list.length) return toast(translate("Нет доступных треков"));
  if (mode === "radio") return radio(list[0], true);
  playList(mode === "mix" ? mixed([...list]) : list, 0, a.name);
}
window.addEventListener("snap-ready", () =>
  Object.assign(actions, {
    artist: (k) => openArtist(keys[k]),
    artistFind: () => {
      view.find = !view.find;
      view.q = "";
      render();
      $("#artistQuery")?.focus();
    },
    artistPlay: (k) => artistStart(keys[k]),
    artistMix: (k) => artistStart(keys[k], "mix"),
    artistRadio: (k) => artistStart(keys[k], "radio"),
    artistFollow: (k, el) => followArtist(keys[k], el),
    artistCopy: (k) => copy(keys[k]),
    artistPin: (k) => {
      const pins = (state.artistPins ??= {});
      if (pins[keys[k]]) delete pins[keys[k]];
      else pins[keys[k]] = Date.now();
      save();
      sidebar();
    },
    aTab: (t) => {
      view.tab = t;
      view.find = false;
      view.q = "";
      view.expanded = null;
      view.amount = t === "all" ? 5 : 35;
      $("#main").scrollTop = 0;
      render();
    },
    expandSongs: () => {
      view.amount += 30;
      render();
    },
    lessSongs: () => {
      view.amount = 5;
      render();
    },
    allReleases: (k) => {
      view.expanded = view.expanded === keys[k] ? null : keys[k];
      render();
    },
    charts: () => openCollection(scRoot + "/discover/charts", "Charts"),
  }),
);

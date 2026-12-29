"use strict";
async function resumeCloud() {
  if (!ready || !me?.site) return;
  syncAccount().catch(warn);
}
async function withSite(job) {
  const owner = state,
    handle = me?.handle;
  const run = async (type, url, options = {}) => {
    if (
      !ready ||
      state !== owner ||
      !handle ||
      me.handle !== handle ||
      !url.startsWith(scRoot + "/")
    )
      throw Error(translate("Проверь вход в аккаунт"));
    const result = await requestSite("browserTask", {
      type,
      url,
      handle,
      ...options,
    });
    if (!ready || state !== owner || !result || result.failed || result.error)
      throw Error(
        translate(result?.error) ||
          translate("Не удалось загрузить данные. Попробуй ещё раз."),
      );
    return result;
  };
  return job(run);
}
function safeSet(url) {
  try {
    const u = new URL(url);
    return u.origin === scRoot && /^\/[\w-]+\/sets\/[^/]+$/.test(u.pathname)
      ? u.pathname
      : null;
  } catch {
    return null;
  }
}
// Persist a private creation in the library before starting the first
// network task. Resume only against the exact set URL returned by the site.
function createPrivateSet(ids, title) {
  const existing = state.lists.find((l) => l.title === title);
  if (existing) {
    if (
      existing.pendingSet &&
      JSON.stringify(existing.ids) === JSON.stringify(ids)
    )
      return resumeSet(existing);
    throw Error(translate("Плейлист с таким названием уже есть"));
  }
  const draft = {
    key: crypto.randomUUID(),
    title,
    ids: [...ids],
    sharing: "private",
    draft: true,
    pendingSet: { done: 0 },
  };
  state.lists.unshift(draft);
  return resumeSet(draft);
}
function resumeSet(draft) {
  if (!draft?.pendingSet || setWrites.has(draft.key) || !me?.site) return;
  const owner = state;
  return scheduleSet(draft, draft.title, async () => {
    await flush();
    const check = () => {
      if (!ready || owner !== state || !owner.lists.includes(draft))
        throw Error(translate("Сохранение прервано"));
    };
    const pending = draft.pendingSet;
    try {
      check();
      let previous = [];
      if (pending.url) {
        const songs = await readCollection(pending.url);
        check();
        previous = ingest(songs);
      }
      const target = unique([...previous, ...draft.ids]);
      const base = pending.url
        ? { ...draft, url: pending.url, ids: previous }
        : draft;
      const result = await cloudSet(
        base,
        target,
        draft.title,
        async (path, count) => {
          check();
          pending.url = scRoot + path;
          pending.done =
            previous.filter((id) => draft.ids.includes(id)).length + count;
          if (count === 1) await flush();
          else save();
          sidebar();
        },
      );
      check();
      Object.assign(draft, { ids: target }, result);
      delete draft.pendingSet;
      draft.draft = false;
      await flush();
      toast(translate("Сохранено в SoundCloud"));
    } catch (error) {
      if (owner === state) await flush();
      throw error;
    } finally {
      if (owner === state && ready)
        setTimeout(() => {
          if (ready && owner === state) render();
        }, 0);
    }
  });
}
async function cloudSet(l, ids, title, progress) {
  if (!ids.length && !l?.url)
    throw Error(translate("Сначала добавь трек в плейлист"));
  if (l?.url && l.title !== title) {
    await editOnSite(l.url, { type: "editSet", title });
    return {};
  }
  const prev = l?.url ? l.ids || [] : [];
  const additions = ids.filter((id) => !prev.includes(id)),
    removals = prev.filter((id) => !ids.includes(id));
  if (
    !additions.length &&
    !removals.length &&
    ids.some((v, i) => v !== prev[i])
  )
    throw Error(translate("Измени порядок в редакторе плейлиста SoundCloud."));
  return withSite(async (run) => {
    let path = safeSet(l?.url),
      done = 0;
    if (path && !path.startsWith("/" + me.handle + "/sets/"))
      throw Error(translate("Изменить можно только свой плейлист"));
    if (l?.url && !path)
      throw Error(translate("Это подборка SoundCloud. Создай свой плейлист."));
    if (!path && state.lists.some((q) => q !== l && q.title === title))
      throw Error(translate("Плейлист с таким названием уже есть"));
    for (const id of [...additions, ...removals]) {
      const type = !path
        ? "create"
        : additions.includes(id)
          ? "append"
          : "remove";
      done++;
      let data;
      try {
        const send = () =>
          run(type, id, { title, path, sharing: l?.sharing || "private" });
        try {
          data = await send();
        } catch (e) {
          // A lost response to Create must not create another set. Adding
          // to a specific set is idempotent because siteAction checks Added.
          if (type !== "append" || !progress) throw e;
          data = await send();
        }
      } catch (e) {
        if (e.message === translate("Плейлист с таким названием уже есть"))
          throw e;
        if (type === "create") {
          const sets = await requestSite("browserScan", {
            url: scRoot + "/you/sets",
          });
          const matches = sets?.tracks?.filter(
            (t) =>
              t.title === title &&
              safeSet(t.id)?.startsWith("/" + me.handle + "/sets/"),
          );
          if (
            verifyAccount(sets) &&
            matches?.length === 1 &&
            !state.lists.some((q) => q.url === matches[0].id)
          ) {
            // A title alone cannot identify a new list. Require the first track too.
            const first = await readCollection(matches[0].id);
            if (first.complete && first.length === 1 && first[0].id === id) {
              path = safeSet(matches[0].id);
              await progress?.(path, done);
              continue;
            }
          }
        }
        if (l?.url) l.stale = true;
        if (!syncQueue.includes("sets")) syncQueue.unshift("sets");
        throw Error(
          (progress
            ? `${translate("Открой плейлист и нажми «Продолжить». Подтверждено")} `
            : `${translate("Проверь плейлист в медиатеке. SoundCloud подтвердил изменений:")} `) +
            (done - 1) +
            ` ${translate("из")} ` +
            (additions.length + removals.length),
        );
      }
      if (!data.done)
        throw Error(translate("SoundCloud не подтвердил изменение."));
      if (type === "create") {
        path = safeSet(scRoot + data.path);
        if (!path?.startsWith("/" + me.handle + "/sets/"))
          throw Error(translate("Проверь новый плейлист в SoundCloud"));
      }
      await progress?.(path, done);
    }
    const url = scRoot + path;
    if (additions.length || removals.length || progress) {
      // Check the saved list in a separate view, including tracks added on another device.
      const saved = await scanLibrary(url, ids, !removals.length);
      if (!ready || !verifyAccount(saved))
        throw Error(
          translate("Не удалось перечитать плейлист. Обнови медиатеку."),
        );
      const observed = ingest(saved.tracks.filter((t) => t.kind === "track"));
      if (
        ids.some((id) => !observed.includes(id)) ||
        removals.some((id) => observed.includes(id)) ||
        (removals.length && !saved.complete)
      ) {
        if (l) l.stale = true;
        throw Error(
          translate(
            "Состав плейлиста изменился. Обнови медиатеку перед повтором.",
          ),
        );
      }
      let detailsPending = false;
      if (!l?.url && (l?.customArt || l?.description)) {
        try {
          await editOnSite(url, {
            type: "editSet",
            image: l.customArt,
            description: l.description,
          });
        } catch {
          detailsPending = true;
        }
      }
      const merged = saved.complete ? observed : unique([...ids, ...observed]);
      return {
        url,
        preview: true,
        draft: false,
        sharing: l?.url ? l.sharing : l?.sharing || "private",
        detailsPending,
        ids: merged,
        count: merged.length,
        stale: !saved.complete,
      };
    }
    return { url, preview: true, draft: false };
  });
}
async function editOnSite(url, edit) {
  const result = await withSite((run) => run(edit.type, url, edit));
  if (!result.done) throw Error(translate("Изменения не сохранены"));
  if (edit.sharing)
    await withSite((run) => run("checkSet", url, { sharing: edit.sharing }));
  return result;
}
function profileEditor() {
  sheet(
    `<h2>${translate("Профиль SoundCloud")}</h2>` +
      imageEditor(profileImages.avatar || me.avatar, true) +
      `<label class="profileField">${translate("Имя")}<input class="wide" id="nick" maxlength="50" value="` +
      esc(me.name) +
      '"></label>' +
      `<label class="profileField">${translate("Адрес профиля")}<div class="line"><small>soundcloud.com/</small><input id="permalink" class="grow" maxlength="100" value="` +
      esc(me.handle) +
      '"></div></label>' +
      btn("profileSave", translate("Сохранить"), "wide primary"),
  );
  bindImageEditor();
  $("#nick").select();
}
async function saveProfile(_, el) {
  const name = $("#nick").value.trim(),
    newHandle = $("#permalink").value.trim().toLowerCase(),
    image = $("#chosenImage").dataset.image;
  if (!name || !/^[\w-]{1,100}$/.test(newHandle))
    return toast(translate("Проверь имя и адрес профиля"));
  if (!image && name === me.name && newHandle === me.handle)
    return closeSheet();
  el.disabled = true;
  el.textContent = translate("Сохраняем…");
  try {
    const previous = me.handle;
    const result = await editOnSite(me.url, {
      type: "editProfile",
      name: me.name === name ? undefined : name,
      previousName: me.name,
      newHandle,
      image,
    });
    let user = await requestSite("browserProbe");
    if (
      user?.handle !== newHandle ||
      (name !== me.name && user?.name !== name) ||
      (image && user?.avatar === me.avatar)
    ) {
      await new Promise((resolve) => setTimeout(resolve, 850));
      user = await requestSite("browserProbe");
    }
    if (!ready || user?.handle !== newHandle)
      throw Error(
        translate("Не удалось проверить новый адрес профиля. Обнови данные."),
      );
    if (newHandle !== previous) {
      suspendSync();
      for (const l of state.lists)
        if (l.url?.startsWith(me.url + "/sets/"))
          l.url = scRoot + "/" + newHandle + l.url.slice(me.url.length);
      me.handle = newHandle;
      me.url = scRoot + "/" + newHandle;
      const oldScope = scope;
      const nextScope = "site:" + newHandle;
      const keysToMove = [
        "avatar",
        "banner",
        "wall",
        ...(state.offline || []).map((id) => "offline:" + id),
      ];
      for (const field of keysToMove) {
        const path = (s) =>
          field.startsWith("offline:")
            ? "offline:" + s + ":" + field.slice(8)
            : s + field;
        const data = await store(path(oldScope));
        if (data) await store(path(nextScope), data);
      }
      scope = me.id = nextScope;
      await flush();
      await store("state:" + oldScope, null);
      await store("catalog:" + oldScope, null);
      for (const field of keysToMove)
        await store(
          field.startsWith("offline:")
            ? "offline:" + oldScope + ":" + field.slice(8)
            : oldScope + field,
          null,
        );
    }
    const previousAvatar = me.avatar;
    const fresh = await call("publicProfile", { handle: newHandle }).catch(
      () => null,
    );
    if (!ready || me.handle !== newHandle) return;
    const verifiedName = [fresh?.name, user.name, result.name].find(
      (n) => n === name,
    );
    const verifiedImage = [fresh?.avatar, user.avatar, result.art].find(
      (x) =>
        x &&
        x.split("?")[0].replace(/-[a-z0-9]+\./i, ".") !==
          previousAvatar?.split("?")[0].replace(/-[a-z0-9]+\./i, "."),
    );
    const changedName = me.name !== name;
    me.name = verifiedName || fresh?.name || user.name || me.name;
    me.avatar = verifiedImage || user.avatar || me.avatar;
    rememberProfile(me);
    if ((changedName && !verifiedName) || (image && !verifiedImage)) {
      render();
      throw Error(
        translate(
          "Данные профиля обновились не полностью. Проверь имя и фото.",
        ),
      );
    }
    if (image) {
      if (profileImages.avatar) URL.revokeObjectURL(profileImages.avatar);
      delete profileImages.avatar;
      await store(scope + "avatar", null);
    }
    await flush();
    if (el.isConnected) closeSheet();
    render();
    toast(translate("Профиль обновлён"));
    if (newHandle !== previous) syncAccount().catch(warn);
  } finally {
    el.disabled = false;
    el.textContent = translate("Сохранить");
  }
}
function feed() {
  const list = (catalog.feed || []).filter((c) =>
    ["set", "mix", "album", "track"].includes(c.kind),
  );
  return `<div class="accountPage posts"><div class="spread"><h1>${translate("Лента")}</h1>${icon("refreshFeed", "refresh-cw", translate("Обновить ленту"))}</div><h2>${translate("Новое в подписках")}</h2>${
    list
      .slice(0, limit)
      .map((c) => {
        const song = c.kind === "track",
          k = ref(c.id);
        return `<article class="group post"><div class="line">${art(c.art || c.id, 36, "avatar")}<b class="cut">${esc(c.artist)}</b><small>${song ? translate("Трек") : translate("Плейлист")}</small></div>${btn((song ? "single:" : "openCard:") + k, art(c.art || c.id, 108) + detail(c.title, c.artist) + ico("circle-play"), "row postBody")}<div class="line">${(song ? likeBtn(c.id) + icon("later:" + k, "list-plus", translate("Следующим")) + icon("radio:" + k, "radio", translate("Радио")) : "") + icon("sharePost:" + k, "link-2", translate("Скопировать ссылку"))}</div></article>`;
      })
      .join("") ||
    `<div class="cloudEmpty">${ico("audio-lines")}<h2>${translate("Публикаций пока нет")}</h2>${btn("refreshFeed", translate("Обновить ленту"), "pill primary")}</div>`
  }${list.length > limit ? btn("more", translate("Показать ещё"), "pill") : ""}</div>`;
}
let inboxRev = 0;
function entryTime(date) {
  const t = Date.parse(date);
  return esc(
    isFinite(t)
      ? new Date(t).toLocaleDateString(uiLanguage, {
          day: "numeric",
          month: "short",
          year: "numeric",
        })
      : date,
  );
}
function inbox() {
  const v = view,
    notes = v.kind === "notifications",
    thread = v.thread;
  const rows = (v.items || [])
    .map((item, i) => {
      const b = !notes
        ? item.body
        : item.body
            .replace("started following you", translate("подписался на тебя"))
            .replace("liked your track", translate("оценил твой трек"))
            .replace("liked your playlist", translate("оценил твой плейлист"))
            .replace(
              "reposted your track",
              translate("сделал репост твоего трека"),
            );
      return btn(
        "readItem:" + i,
        art(item.art, 48, "avatar") +
          `<span class="grow"><b class="cut">${esc(item.name)}</b><small class="${notes ? "" : "cut"}">${esc(b)}</small></span><small>${entryTime(item.when)}</small>`,
        "row note " + (thread === item ? "chosen" : ""),
      );
    })
    .join("");
  const message =
    v.loading && !rows
      ? translate("Загружаем…")
      : v.error ||
        (!rows
          ? notes
            ? translate("Новых уведомлений нет")
            : translate("Пока нет диалогов")
          : "");
  const content = thread
    ? `<div class="conversation"><div class="line">${art(thread.art, 38, "avatar")}<b class="cut">${esc(thread.name)}</b></div><div id="threadBody">${(v.entries || []).map((m) => `<article><div class="line"><b>${esc(m.name)}</b><small>${entryTime(m.when)}</small></div><p>${esc(m.body)}</p></article>`).join("") || `<p class="hint">${translate("Загружаем…")}</p>`}</div><textarea class="wide" rows="3" maxlength="2000" id="reply" placeholder="${translate("Написать сообщение")}">${esc(v.draft)}</textarea>${btn("reply", ico("send") + translate("Отправить"), "primary pill")}</div>`
    : "";
  return `<div class="accountPage inbox"><div class="spread"><h1>${notes ? translate("Уведомления") : translate("Сообщения")}</h1>${icon("refreshInbox", "refresh-cw", translate("Обновить"))}</div>${message ? `<div class="hint">${esc(message)}</div>` : ""}<div class="inboxCols ${thread ? "split" : ""}"><section class="group">${rows}</section>${content}</div></div>`;
}
// Conversation previews stay in memory and are scoped to this login.
const inboxSnapshots = new WeakMap();
async function showInbox(kind, replace = false) {
  const snapshot = inboxSnapshots.get(state) || {};
  inboxSnapshots.set(state, snapshot);
  if (!replace)
    go("inbox", { kind, items: snapshot[kind] || [], loading: true });
  const v = view;
  const rev = ++inboxRev;
  v.loading = true;
  v.error = "";
  render();
  try {
    const result = await withSite((run) =>
      run(kind, scRoot + scPages[kind][1]),
    );
    if (rev !== inboxRev) return;
    v.items = result.items
      .map((r) => ({
        ...r,
        path: r.path?.replace(/%3A/gi, ":").replace(/\/$/, ""),
      }))
      .filter(
        (r) =>
          typeof r.name === "string" &&
          typeof r.body === "string" &&
          (kind === "notifications" || /^\/messages\/[\w:-]+$/.test(r.path)),
      );
    if (!v.items.length && !result.empty) {
      v.items = snapshot[kind] || [];
      v.error = translate("Не удалось прочитать раздел. Попробуй обновить.");
    } else snapshot[kind] = v.items;
  } catch (e) {
    v.error = e.message;
  } finally {
    v.loading = false;
    if (v === view) render();
  }
}
async function readItem(i) {
  const v = view,
    item = v.items[i];
  if (!item) return;
  if (v.kind === "notifications") {
    if (/^\/[\w-]+$/.test(item.path)) return showArtist(item);
    return sheet(
      art(item.art, 68, "avatar") +
        `<h2>${esc(item.name)}</h2><p>${esc(item.body)}</p><small>${entryTime(item.when)}</small>`,
    );
  }
  if (!/^\/messages\/[\w:-]+$/.test(item.path)) return;
  v.thread = item;
  v.entries = [];
  v.error = "";
  v.draft = "";
  render();
  try {
    const result = await withSite((run) => run("thread", scRoot + item.path));
    if (v.thread !== item) return;
    v.entries = result.items;
    if (!v.entries.length) v.error = translate("Сообщения недоступны");
  } catch (e) {
    v.error = e.message;
  }
  if (v === view && v.thread === item) {
    render();
    $("#threadBody").scrollTop = $("#threadBody").scrollHeight;
  }
}
async function showArtist(item) {
  openArtist(scRoot + item.path);
}
async function sendReply() {
  const v = view,
    el = $("#reply"),
    msg = el?.value.trim();
  if (!msg || !v.thread || el.disabled) return;
  const thread = v.thread;
  el.disabled = true;
  try {
    await withSite((run) =>
      run("reply", scRoot + v.thread.path, { text: msg }),
    );
    if (thread !== v.thread) return;
    v.entries.push({
      name: me.name,
      body: msg,
      when: new Date().toISOString(),
    });
    v.draft = "";
    if (v === view) render();
  } catch {
    toast(
      translate("Отправка не подтверждена. Проверь диалог перед повтором."),
    );
    el.disabled = false;
  }
}
window.addEventListener("snap-ready", () => {
  Object.assign(actions, {
    readItem,
    reply: sendReply,
    refreshInbox: () => showInbox(view.kind, true),
    sharePost: (k) => copy(keys[k]),
    refreshFeed: async (mode) => {
      if (mode !== "quiet") toast(translate("Обновляем ленту…"));
      const data = await requestSite(
        "browserScan",
        { url: scRoot + "/feed" },
        (d) => {
          if (!catalog.feed?.length && view.page === "feed") {
            mergeSection("feed", d.tracks, true);
            paintAccount();
          }
        },
      );
      if (!ready || !verifyAccount(data)) return;
      mergeSection("feed", data.tracks, !data.complete);
      await store("catalog:" + scope, catalog);
      paintAccount();
      if (mode !== "quiet")
        toast(
          catalog.feed?.length
            ? translate("Лента обновлена")
            : translate("Нет новых публикаций"),
        );
    },
    profileSave: saveProfile,
    profilePhoto: () => {
      profileEditor();
      $("#imagePick").click();
    },
    editPlaylist: () => renameList(getList(view.key)),
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "reply") view.draft = e.target.value;
  });
});

// Share requests between visible cards and the lower-priority startup queue.
const coverCache = new Map(),
  checkedCovers = new Set(),
  pendingCovers = new Map();
let coverSlots = 2;
const warmMeta = new Set(),
  warmImages = new Set(),
  warmedImages = new Set();
let fetchingImages = 0;
const priorityImages = new Set(),
  priorityMeta = new Set();
function prioritizeArt(ids) {
  if (!ready || !canPrefetch() || !me?.site) return;
  for (const id of ids) {
    const t = tracks.get(id);
    if (!t || t.local) continue;
    const url = t.art || coverCache.get(id);
    if (url) {
      prefetchArt(url, true, true);
      prefetchArt(url, false, true);
    } else if (
      id.startsWith("https://soundcloud.com/") &&
      !checkedCovers.has(id) &&
      !(Date.now() - t.artChecked < 86400000)
    ) {
      warmMeta.add(id);
      priorityMeta.add(id);
    }
  }
  pumpImages();
  fillCovers();
}
function prefetchArt(url, large = false, front = false) {
  if (!/^https:\/\/[\w.-]+\.sndcdn\.com\//i.test(url || "")) return;
  const src = url.replace(
    /-(large|t\d+x\d+)\./,
    large ? "-t500x500." : "-large.",
  );
  if (warmedImages.has(src)) return;
  if (front) {
    warmImages.delete(src);
    priorityImages.add(src);
  } else if (!priorityImages.has(src)) warmImages.add(src);
}
function pumpImages() {
  if (!ready || !me?.site || !canPrefetch() || priorityPlayback()) return;
  while (
    fetchingImages < (playing ? 2 : 3) &&
    (priorityImages.size || warmImages.size)
  ) {
    const pool = priorityImages.size ? priorityImages : warmImages;
    const src = pool.values().next().value;
    pool.delete(src);
    const img = new Image();
    fetchingImages++;
    warmedImages.add(src);
    if (warmedImages.size > 320)
      warmedImages.delete(warmedImages.values().next().value);
    img.decoding = "async";
    img.fetchPriority = "low";
    img.onload = img.onerror = () => {
      if (!img.naturalWidth) warmedImages.delete(src);
      fetchingImages--;
      pumpImages();
    };
    img.src = src;
  }
}
function warmLibrary() {
  if (!ready || !me?.site || !canPrefetch()) return;
  // Keep the first screen cheap. The observer handles further rows on scroll.
  prioritizeArt([now, ...queue.slice(0, 5)]);
  const likely = unique([
    ...state.likes.slice(0, 8),
    ...state.history.slice(0, 6),
    ...state.lists.slice(0, 10).map((list) => list.ids?.[0]),
    ...daily().slice(0, 3),
  ]);
  for (const id of likely) prefetchArt(tracks.get(id)?.art);
  for (const list of state.lists.slice(0, 10))
    prefetchArt(list.art || tracks.get(list.ids?.[0])?.art, true);
  for (const card of (catalog.discover || []).slice(0, 8))
    prefetchArt(card.art, true);
  pumpImages();
  fillCovers();
}
function fillCovers() {
  const background = ready && me?.site && canPrefetch() && !priorityPlayback();
  while (
    coverSlots &&
    (pendingCovers.size || (background && warmMeta.size && coverSlots === 2))
  ) {
    const priority =
      background && priorityMeta.size && coverSlots === 2
        ? priorityMeta.values().next().value
        : null;
    const [id, node] = priority
      ? [priority, null]
      : pendingCovers.entries().next().value || [
          warmMeta.values().next().value,
          null,
        ];
    priorityMeta.delete(id);
    pendingCovers.delete(id);
    if ((node && !node.isConnected) || checkedCovers.has(id)) {
      if (checkedCovers.has(id)) warmMeta.delete(id);
      continue;
    }
    const owner = state,
      warm = warmMeta.delete(id);
    checkedCovers.add(id);
    coverSlots--;
    call("meta", { url: id })
      .then((data) => {
        if (!ready || state !== owner) return;
        const list = state.lists.find((l) => l.url === id);
        const t = tracks.get(id);
        if (data.id !== id) return;
        // Once playing, the media clock is more accurate than public metadata.
        if (t && data.seconds && (id !== now || !playing || !t.seconds))
          t.seconds = data.seconds;
        const src = data.art;
        if (t && !trackCover(src)) return;
        if (t) t.artChecked = Date.now();
        if (!/^https:\/\/[\w.-]+\.sndcdn\.com\//i.test(src || "")) return;
        if (warm) {
          prefetchArt(src);
          if (id === now || nearby?.id === id || queue.slice(0, 5).includes(id))
            prefetchArt(src, true, true);
          pumpImages();
        }
        coverCache.set(id, src);
        if (list) list.art = src;
        if (t) t.art = src;
        for (const el of $$('[data-cover="' + ref(id) + '"]')) {
          const prior = el.querySelector("img");
          if (prior?.dataset.original === src) continue;
          prior?.remove();
          const img = new Image();
          img.alt = "";
          img.loading = "lazy";
          img.dataset.original = src;
          img.src = src.replace(
            /-(large|t\d+x\d+)\./,
            el.clientWidth <= 85 ? "-large." : "-t500x500.",
          );
          el.append(img);
        }
        save();
      })
      .catch(() => setTimeout(() => checkedCovers.delete(id), 30000))
      .finally(() => {
        coverSlots++;
        setTimeout(fillCovers, 100);
      });
  }
}
window.addEventListener("snap-ready", () => {
  const io = new IntersectionObserver(
    (rows) => {
      for (const row of rows) {
        if (!row.isIntersecting) continue;
        io.unobserve(row.target);
        const id = keys[row.target.dataset.cover];
        if (!checkedCovers.has(id)) pendingCovers.set(id, row.target);
      }
      fillCovers();
    },
    { rootMargin: "500px 320px" },
  );
  function watch(node) {
    if (node.nodeType !== 1) return;
    if (node.matches("[data-cover]")) io.observe(node);
    for (const child of node.querySelectorAll("[data-cover]"))
      io.observe(child);
  }
  watch(document.body);
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) watch(n);
  }).observe(document.body, { childList: true, subtree: true });
});

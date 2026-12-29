"use strict";
function actionToast(message, label, callback, delay = 6500) {
  toast(message);
  const el = document.createElement("button");
  el.textContent = label;
  el.onclick = () => {
    $("#toast").hidden = true;
    callback();
  };
  $("#toast").append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").hidden = true), delay);
}
function imageEditor(src, profile = false) {
  return (
    '<div class="line coverEdit"><span id="chosenImage">' +
    art(src, 60, profile ? "avatar" : "") +
    '</span><div><input hidden type="file" id="imagePick" accept="image/png,image/jpeg,image/webp">' +
    btn(
      "chooseImage",
      ico("camera") +
        (profile ? translate("Выбрать фото") : translate("Своя обложка")),
      "box",
    ) +
    (profile
      ? ""
      : btn(
          "drawImage",
          ico("pencil") + translate("Нарисовать обложку"),
          "box",
        )) +
    '</div></div><div id="sketch" hidden><canvas width="640" height="640"></canvas><div class="line"><input type="color" value="#ff2c62"><input type="range" min="2" max="90" value="28">' +
    btn("eraseArt", translate("Очистить"), "box") +
    "</div></div>"
  );
}
function bindImageEditor() {
  const target = $("#chosenImage"),
    board = $("#sketch"),
    canvas = $("#sketch canvas"),
    ctx = canvas.getContext("2d");
  function preview() {
    const image = canvas.toDataURL("image/jpeg", 0.86);
    if (image.length > 850000)
      throw Error(translate("Выбери другое изображение"));
    target.dataset.image = image;
    target.innerHTML =
      `<img alt="${translate("Предпросмотр")}" src="` + image + '">';
  }
  function clear() {
    ctx.fillStyle = "#221d23";
    ctx.fillRect(0, 0, 640, 640);
  }
  clear();
  actions.chooseImage = () => $("#imagePick").click();
  $("#imagePick").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 15000000) return toast(translate("Выбери файл до 15 МБ"));
    const img = await createImageBitmap(f),
      n = Math.min(img.width, img.height);
    clear();
    ctx.drawImage(
      img,
      (img.width - n) / 2,
      (img.height - n) / 2,
      n,
      n,
      0,
      0,
      640,
      640,
    );
    img.close();
    preview();
  };
  actions.drawImage = () => {
    board.hidden = !board.hidden;
  };
  actions.eraseArt = () => {
    clear();
    preview();
  };
  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    return [
      ((e.clientX - r.left) * 640) / r.width,
      ((e.clientY - r.top) * 640) / r.height,
    ];
  };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    ctx.strokeStyle = board.querySelector("input").value;
    ctx.lineWidth = +board.querySelector("[type=range]").value;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(...point(e));
    ctx.lineTo(...point(e));
    ctx.stroke();
  };
  canvas.onpointermove = (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) {
      ctx.lineTo(...point(e));
      ctx.stroke();
    }
  };
  canvas.onlostpointercapture = preview;
}
const isMix = (l) => /^your\s+mix(?:\s*#?\d+)?\b/i.test(l.title) || l.mix;
const inFolder = (l) => isMix(l) && !l.outside && !l.pinned;
const owns = (l) =>
  !l.url || safeSet(l.url)?.startsWith("/" + me?.handle + "/sets/");
const setCover = (l) => l.customArt || l.art || l.ids?.[0] || l.url;
function sidebarLists() {
  const rows = [["likes", translate("Нравится"), count(state.likes.length)]];
  const lists = [...state.lists].sort(
    (a, b) =>
      (b.pinned || 0) - (a.pinned || 0) ||
      (cfg.alpha ? a.title.localeCompare(b.title) : 0),
  );
  const add = (l) =>
    rows.push([
      l.key,
      l.title,
      l.pendingSet
        ? (setWrites.has(l.key)
            ? translate("Сохраняем")
            : translate("Продолжить")) +
          " · " +
          l.pendingSet.done +
          ` ${translate("из")} ` +
          l.ids.length
        : setWrites.has(l.key)
          ? translate("Сохраняем…")
          : l.ids
            ? `${translate("Плейлист ·")} ` + count(l.ids.length)
            : translate("Плейлист"),
      setCover(l),
      l.pinned ? "pin" : inFolder(l) ? "child" : "",
    ]);
  lists.filter((l) => l.pinned).forEach(add);
  const performers = performerRows();
  rows.push(...performers.filter((x) => x[4] === "pin"));
  if (state.offline?.length || downloadCount)
    rows.push([
      "offline",
      translate("Скачанное"),
      count(state.offline?.length || 0),
      "",
      "download",
    ]);
  const mixes = lists
    .filter(inFolder)
    .sort((a, b) => a.title.localeCompare(b.title, "en", { numeric: true }));
  if (mixes.length) {
    rows.push([
      "mixFolder",
      "Your Mix",
      `${translate("Подборки ·")} ` + mixes.length,
      "",
      "folder-open",
    ]);
    if (state.mixOpen || libraryFilter) mixes.forEach(add);
  }
  lists.filter((l) => !l.pinned && !inFolder(l)).forEach(add);
  rows.push(...performers.filter((x) => x[4] !== "pin"));
  const sorted = (group) => {
    if (!cfg.alpha && state.sidebarOrder) {
      const index = new Map(state.sidebarOrder.map((id, i) => [id, i]));
      const rank = (row) => index.get(libraryKey(row[0])) ?? Infinity;
      group.sort((a, b) => rank(a) - rank(b));
    }
    return group;
  };
  const top = sorted(rows.filter((row) => row[4] === "pin"));
  const rest = sorted(
    rows.filter((row) => row[4] !== "pin" && row[4] !== "child"),
  );
  const children = sorted(rows.filter((row) => row[4] === "child"));
  return top.concat(
    rest.flatMap((row) =>
      row[0] === "mixFolder" ? [row, ...children] : [row],
    ),
  );
}
// Artist refs are transient offsets. Persist the profile URL instead.
function libraryKey(id) {
  return id.startsWith("performer-") ? keys[id.slice(10)] : id;
}
function moveLibraryItem(from, to, after) {
  const rows = sidebarLists();
  const group = (id) => {
    const row = rows.find((r) => r[0] === id);
    return row ? (["pin", "child"].includes(row[4]) ? row[4] : "main") : null;
  };
  if (!group(from) || from === to || group(from) !== group(to)) return false;
  const order = rows
    .map((r) => libraryKey(r[0]))
    .filter((id) => id !== libraryKey(from));
  order.splice(
    order.indexOf(libraryKey(to)) + (after ? 1 : 0),
    0,
    libraryKey(from),
  );
  state.sidebarOrder = unique([...order, ...(state.sidebarOrder || [])]).slice(
    0,
    10000,
  );
  cfg.alpha = false;
  saveConfig();
  save();
  sidebar();
  return true;
}
function listBadge(id, cover, kind) {
  return kind === "folder-open" || kind === "download"
    ? '<span class="listBadge ' + kind + '">' + ico(kind) + "</span>"
    : art(cover || id);
}
function pinList(l) {
  l.pinned = l.pinned ? 0 : Date.now();
  save();
  render();
  $("#left").scrollTop = 0;
  toast(
    (l.pinned ? translate("Закрепили «") : translate("Открепили «")) +
      l.title +
      "»",
  );
}
function moveMix(l) {
  l.outside = inFolder(l);
  if (!l.outside) {
    l.pinned = 0;
    state.mixOpen = true;
  }
  save();
  sidebar();
  toast(
    l.outside ? translate("Убрали из папки") : translate("Вернули в Your Mix"),
  );
}
function renameList(l) {
  if (!owns(l))
    return toast(translate("Редактировать можно только свои плейлисты"));
  sheet(
    imageEditor(setCover(l)) +
      `<label class="profileField">${translate("Новое название")}<input class="wide" maxlength="100" id="listName" value="` +
      esc(l.title) +
      `"></label><label class="profileField">${translate("Описание")}<textarea class="wide" rows="4" id="listInfo" maxlength="4000" placeholder="${translate("О чём этот плейлист")}">` +
      esc(l.description) +
      "</textarea></label>" +
      btn("saveDetails", translate("Сохранить"), "wide primary"),
  );
  bindImageEditor();
  $("#listName").select();
  actions.saveDetails = async (_, el) => {
    const image = $("#chosenImage").dataset.image,
      title = $("#listName").value.trim(),
      description = $("#listInfo").value;
    if (!title) return toast(translate("Укажи название"));
    el.disabled = true;
    el.textContent = translate("Сохраняем…");
    try {
      const changed = title !== l.title,
        info = description !== (l.description || "");
      if (l.url && (changed || info || image)) {
        await editOnSite(l.url, {
          type: "editSet",
          title: changed ? title : undefined,
          description: info ? description : undefined,
          image,
        });
      }
      if (source === l.title) source = title;
      if (isMix(l)) l.mix = true;
      l.title = title;
      l.description = description;
      if (image) l.customArt = image;
      if (l.url && image) l.detailsPending = false;
      if (el.isConnected) closeSheet();
      save();
      render();
      toast(changed ? translate("Переименовали") : translate("Сохранено"));
    } finally {
      el.disabled = false;
      el.textContent = translate("Сохранить");
    }
  };
}
async function setLink(l) {
  if (!l.url) return toast(translate("Добавь трек, чтобы создать ссылку"));
  await navigator.clipboard.writeText(l.url);
  toast(translate("Ссылка скопирована"));
}
async function playOrQueue(l, how) {
  closeSheet();
  await loadSet(l);
  if (!l.ids?.length) return toast(translate("В плейлисте нет треков"));
  if (how === "queue") {
    queue.unshift(...l.ids);
    stageNext(queue[0]);
    right();
    save();
    toast(translate("Сыграет следующим"));
  } else playList(how === "mix" ? mixed(l.ids.slice()) : l.ids, 0, l.title);
}
function forgetList(l) {
  const pos = state.lists.indexOf(l);
  if (pos < 0) return;
  closeSheet();
  state.lists.splice(pos, 1);
  if (l.url) (state.hiddenSets ??= []).push(l.url);
  if (view.key === l.key) go("home");
  save();
  render();
  const remote = l.url && owns(l) && me?.site;
  const owner = state;
  function restore() {
    if (owner !== state) return;
    if (!state.lists.includes(l)) state.lists.splice(pos, 0, l);
    state.hiddenSets = state.hiddenSets?.filter((x) => x !== l.url);
    save();
    render();
  }
  const note = document.createElement("div");
  note.className = "removalNotice";
  note.textContent =
    (remote ? translate("Удаляем «") : translate("Убрали «")) + l.title + "»";
  const undo = document.createElement("button");
  undo.textContent = translate("Вернуть");
  note.append(undo);
  document.querySelector("#undoStack").append(note);
  const timer = setTimeout(async () => {
    note.remove();
    if (!remote || !ready || owner !== state) return;
    try {
      const data = await withSite((run) => run("deleteSet", l.url));
      if (!data.done) throw Error();
      toast(translate("Удалили «") + l.title + "»");
    } catch {
      restore();
      toast(translate("Не удалось подтвердить удаление. Обнови медиатеку."));
    }
  }, 9000);
  undo.onclick = () => {
    clearTimeout(timer);
    note.remove();
    restore();
  };
}
function confirmRemoval(l, el) {
  if (el.dataset.confirm === "yes") return forgetList(l);
  el.dataset.confirm = "yes";
  el.textContent = translate("Точно? Нажми ещё раз");
  el.classList.add("danger");
  if (l.url && owns(l)) {
    el.title = translate("Удалить из SoundCloud");
    el.innerHTML = `${translate("Точно? Нажми ещё раз")}<small>${translate("Удалится и в SoundCloud")}</small>`;
    el.classList.add("remoteDelete");
  } else el.title = translate("Убрать из медиатеки Snap");
}
function moreList(l) {
  const toggle = (op, title, value, iconName) =>
    row(
      op,
      iconName,
      title,
      "",
      '<i class="prefSwitch ' + (value ? "on" : "") + '"></i>',
    );
  sheet(
    '<div class="line">' +
      art(setCover(l), 52) +
      detail(
        l.title,
        l.ids
          ? count(l.ids.length) +
              " · " +
              Math.round(
                l.ids.reduce((s, id) => s + (tracks.get(id)?.seconds || 0), 0) /
                  60,
              ) +
              ` ${translate("мин")}`
          : translate("Плейлист"),
      ) +
      '</div><div class="actions">' +
      btn("listMix", ico("shuffle") + translate("Вперемешку"), "box") +
      btn("listAdd", ico("plus") + translate("Добавить"), "box") +
      btn("listQueue", ico("list-plus") + translate("В очередь"), "box") +
      btn("listCopy", ico("copy") + translate("Ссылка"), "box") +
      '</div><div class="group">' +
      (owns(l)
        ? row("listEdit", "pencil", translate("Название, обложка, описание"))
        : "") +
      toggle("listPin", translate("Закрепить в медиатеке"), l.pinned, "pin") +
      '</div><div class="group">' +
      row(
        "listAudio",
        "sliders-vertical",
        translate("Звук плейлиста"),
        translate("Эквалайзер"),
      ) +
      toggle(
        "listFade",
        translate("Плавные переходы"),
        l.fade ?? !!cfg.fade,
        "shuffle",
      ) +
      toggle("listTaste", translate("Учитывать во вкусе"), !l.exclude, "eye") +
      '</div><div class="group">' +
      (owns(l) && (l.url || l.draft)
        ? row(
            "listAccess",
            "earth",
            translate("Кто видит"),
            l.sharing === "public"
              ? translate("Открытый")
              : l.sharing === "private"
                ? translate("Приватный")
                : translate("Изменить"),
          )
        : "") +
      row("listDownload", "download", translate("Без интернета")) +
      "</div>" +
      row("listMerge", "list-end", translate("Объединить с другим")) +
      btn(
        "listRemove",
        ico("x") +
          (l.url && owns(l)
            ? translate("Удалить плейлист")
            : translate("Убрать из Snap")),
        "row danger",
      ),
  );
}
function mergeList(l) {
  const targets = state.lists.filter((x) => x !== l && owns(x));
  sheet(
    `<h2>${translate("Добавить треки в другой плейлист")}</h2>` +
      (targets
        .map((x) =>
          btn(
            "mergeInto:" + x.key,
            art(setCover(x)) +
              detail(
                x.title,
                x.ids ? count(x.ids.length) : translate("Плейлист"),
              ),
            "row",
          ),
        )
        .join("") || translate("Создай ещё один плейлист")),
  );
  actions.mergeInto = async (k) => {
    await loadSet(l);
    await append(getList(k), l.ids);
  };
}
function listActions(l) {
  Object.assign(actions, {
    listPlay: () => playOrQueue(l, "play"),
    listMix: () => playOrQueue(l, "mix"),
    listQueue: () => playOrQueue(l, "queue"),
    listCopy: () => setLink(l),
    listDownload: () => downloadSheet(l),
    listFolder: () => moveMix(l),
    listPin: () => {
      pinList(l);
      if (!$("#popup").hidden) moreList(l);
    },
    listEdit: () => renameList(l),
    listMore: () => moreList(l),
    listRemove: (_, el) => confirmRemoval(l, el),
    listAdd: async () => {
      if (!owns(l)) return mergeList(l);
      closeSheet();
      await lib(l.key);
      actions.addSongs();
    },
    listMerge: () => mergeList(l),
    listAudio: () => actions.sound(),
    listTaste: () => {
      l.exclude = !l.exclude;
      save();
      moreList(l);
    },
    listFade: () => {
      l.fade = !(l.fade ?? !!cfg.fade);
      save();
      moreList(l);
    },
    listAccess: () =>
      sheet(
        `<h2>${translate("Кто видит плейлист")}</h2>` +
          row("setSharing:private", "lock-keyhole", translate("Только я")) +
          row("setSharing:public", "earth", translate("Все в SoundCloud")),
      ),
    setSharing: async (k, el) => {
      el.disabled = true;
      try {
        if (l.url) await editOnSite(l.url, { type: "editSet", sharing: k });
        else if (l.draft)
          toast(translate("Доступ применится при добавлении первого трека"));
        else
          throw Error(
            translate("У локального плейлиста нет доступа по ссылке"),
          );
        l.sharing = k;
        save();
        moreList(l);
      } finally {
        el.disabled = false;
      }
    },
  });
}
window.addEventListener("snap-ready", () => {
  const notices = document.createElement("div");
  notices.id = "undoStack";
  document.body.append(notices);
  const menu = document.createElement("div");
  menu.id = "listMenu";
  menu.hidden = true;
  document.body.append(menu);
  const hide = () => (menu.hidden = true);
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!menu.contains(e.target)) hide();
    },
    true,
  );
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide();
  });
  window.addEventListener("resize", hide);
  menu.addEventListener("click", (e) => {
    const el = e.target.closest("button");
    if (el && (el.dataset.do !== "listRemove" || el.dataset.confirm)) hide();
  });
  document.addEventListener(
    "contextmenu",
    (e) => {
      const target = e.target.closest('#left [data-do^="lib:"]');
      const l = target && getList(target.dataset.do.split(":")[1]);
      const artist = e.target.closest('#left [data-do^="artist:"]');
      if (!l && !artist) return;
      e.preventDefault();
      e.stopPropagation();
      if (l) listActions(l);
      menu.innerHTML = artist
        ? artistMenu(keys[artist.dataset.do.split(":")[1]])
        : [
            ["listPlay", "play", translate("Слушать")],
            ["listMix", "shuffle", translate("Перемешать")],
            ["listQueue", "list-plus", translate("В очередь")],
            ["listCopy", "copy", translate("Скопировать ссылку")],
            ["listDownload", "download", translate("Без интернета")],
            [
              "listPin",
              "pin",
              l.pinned
                ? translate("Открепить")
                : translate("Закрепить наверху"),
            ],
            ...(isMix(l)
              ? [
                  [
                    "listFolder",
                    "folder-open",
                    inFolder(l)
                      ? translate("Убрать из папки")
                      : translate("Вернуть в Your Mix"),
                  ],
                ]
              : []),
            ...(owns(l)
              ? [["listEdit", "pencil", translate("Переименовать")]]
              : []),
            ["listMore", "ellipsis", translate("Ещё")],
            ["listRemove", "x", translate("Удалить")],
          ]
            .map(([a, i, t]) =>
              btn(
                a,
                ico(i, i === "play") + t,
                a === "listRemove" ? "danger" : "",
                a === "listRemove" && !owns(l)
                  ? translate("Удалить из Snap")
                  : t,
              ),
            )
            .join("");
      menu.hidden = false;
      menu.style.left =
        Math.max(6, Math.min(e.clientX, innerWidth - menu.offsetWidth - 8)) +
        "px";
      menu.style.top =
        Math.max(6, Math.min(e.clientY, innerHeight - menu.offsetHeight - 8)) +
        "px";
    },
    true,
  );
  actions.rename = () => renameList(getList(view.key));
  actions.offlineList = () => downloadSheet(getList(view.key));
});
let downloadCount = 0;
function downloadSheet(l) {
  const n = l.ids?.filter((id) => state.offline?.includes(id)).length || 0;
  const total = l.ids?.length || 0;
  const action = (op, title, sub) =>
    btn(
      op,
      '<span class="downloadIcon">' +
        ico("download") +
        "</span>" +
        detail(title, sub),
      "row downloadChoice",
    );
  sheet(
    `<h2>${translate("Скачать")}</h2><small>` +
      esc(l.title) +
      (l.ids ? " · " + count(total) : "") +
      "</small>" +
      (total === 0 || n < total
        ? action(
            "downloadAll",
            translate("На компьютер"),
            translate("Треки с разрешением автора появятся в «Скачанном»"),
          )
        : "") +
      (n
        ? action(
            "downloadRemove",
            translate("Убрать с компьютера"),
            `${translate("Скачано")} ` +
              n +
              ` ${translate("из")} ` +
              total +
              ` ${translate("· играет без интернета")}`,
          )
        : ""),
  );
  actions.downloadAll = () => downloadList(l);
  actions.downloadRemove = async () => {
    closeSheet();
    const remove = new Set(
      l.ids.filter(
        (id) =>
          !state.lists.some(
            (x) => x !== l && x.downloaded && x.ids?.includes(id),
          ),
      ),
    );
    l.downloaded = false;
    for (const id of state.offline.filter((x) => remove.has(x)))
      await store(offlineKey(id), null);
    state.offline = state.offline.filter((id) => !remove.has(id));
    await flush();
    render();
    toast(translate("Убрали загрузки плейлиста"));
  };
}
const offlineKey = (id) => "offline:" + scope + ":" + id;
async function downloadList(l) {
  if (downloadCount) return toast(translate("Загрузка уже идёт"));
  closeSheet();
  downloadCount++;
  const open = () => lib("offline");
  try {
    await loadSet(l);
    if (!l.ids?.length) return toast(translate("Плейлист пуст"));
    l.downloaded = true;
    state.offline ??= [];
    actionToast(
      translate("Скачиваем в «Скачанное»"),
      translate("Открыть"),
      open,
    );
    for (const id of l.ids) {
      if (!ready) return;
      if (state.offline.includes(id) || tracks.get(id)?.local) continue;
      try {
        const result = await requestSite("browserTask", {
          url: id,
          type: "download",
          handle: me.handle,
        });
        if (!ready || !/^[a-f0-9]{32}$/.test(result?.file || "")) continue;
        const r = await fetch("transfer/" + result.file);
        if (!r.ok) continue;
        const blob = await r.blob();
        if (!blob.size) continue;
        await store(offlineKey(id), blob);
        state.offline.push(id);
        save();
        sidebar();
        if (view.key === "offline") lib("offline");
      } catch {
        continue;
      }
    }
    const n = l.ids.filter((id) => state.offline.includes(id)).length;
    if (n)
      actionToast(
        `${translate("Скачано")} ` + n + ` ${translate("из")} ` + l.ids.length,
        translate("Открыть"),
        open,
      );
    else
      toast(
        translate(
          "Нет доступных файлов. Скачивание должно быть включено автором.",
        ),
      );
  } finally {
    downloadCount--;
    if (ready) sidebar();
  }
}

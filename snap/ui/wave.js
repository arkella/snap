"use strict";
const waveChoices = {
  mood: [
    "Настроение",
    "любое",
    "Спокойное",
    "Энергичное",
    "Грустное",
    "Романтичное",
  ],
  genre: [
    "Жанр",
    "любой",
    "Hip-hop",
    "Rock",
    "Pop",
    "Electronic",
    "Phonk",
    "Techno",
    "Jazz",
    "Indie",
  ],
  language: ["Язык", "любой", "Русский", "Английский"],
  from: ["Что играть", "весь вкус", "Лайки", "История", "Новое"],
};
let waveLyrics = false,
  waveEpoch = 0;
function musicOnly(id) {
  return (
    tracks.has(id) &&
    !state.hide.includes(id) &&
    !/^https:\/\/soundcloud\.com\/(popular|company|getstarted|pages|tags|discover|charts|you|about|settings|jobs|help|search|pro|go|stations|creators|community|terms-of-use|blog)\//i.test(
      id,
    )
  );
}
function selectionPool() {
  return unique([
    ...state.likes,
    ...state.history.filter(
      (id) => !state.lists.some((l) => l.exclude && l.ids?.includes(id)),
    ),
    ...["history", "feed", "discover"].flatMap((k) =>
      (catalog[k] || []).filter((c) => c.kind === "track").map((c) => c.id),
    ),
    ...state.lists.flatMap((l) => (l.exclude ? [] : l.ids || [])),
    ...start,
  ]).filter((id) => musicOnly(id) && !tracks.get(id).local);
}
function daily(offset = 0) {
  const day = new Date();
  day.setDate(day.getDate() - offset);
  const key = day.toDateString(),
    all = selectionPool();
  const known = state.daily?.[key]?.filter(musicOnly);
  if (
    known?.length &&
    (known.length >= 30 || known.length >= all.length || offset)
  )
    return known;
  const ids = all
    .map((id) => [id, hash(id + key + id.slice(-6))])
    .sort((a, b) => a[1] - b[1])
    .slice(0, 30)
    .map((a) => a[0]);
  if (known?.length)
    ids.splice(0, ids.length, ...unique([...known, ...ids]).slice(0, 30));
  if (state.likes.length || state.history.length) {
    state.daily ??= {};
    state.daily[key] = ids;
    for (const date of Object.keys(state.daily))
      if (Date.now() - Date.parse(date) > 3 * 86400000)
        delete state.daily[date];
  }
  return ids;
}
function dateBadge(offset = 0) {
  const dt = new Date();
  dt.setDate(dt.getDate() - offset);
  return (
    dt.toLocaleDateString(uiLanguage, { weekday: "short" }) +
    " · " +
    dt.toLocaleDateString(uiLanguage, { day: "2-digit", month: "2-digit" })
  );
}
function albumDeck(ids, offset = 0) {
  return `<span class="deck">${ids
    .slice(0, 3)
    .map(
      (id, i) =>
        `<span style="--l:${10 + i * 18}%;--r:${-13 + i * 14}deg">${art(id, "44%")}</span>`,
    )
    .join("")}<b>${dateBadge(offset)}</b><em>s<i>.</i></em></span>`;
}
function calendarVariant(d) {
  return (
    Math.floor(
      Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000,
    ) %
      2 ===
    0
  );
}
function heroes(ids) {
  const date = new Date(),
    alternate = calendarVariant(date),
    day = date.toLocaleDateString(uiLanguage, { weekday: "long" });
  const active = source === "Мой Поток",
    id = active ? now : ids[0] || now,
    d = daily();
  return `<div class="heroes">${btn("flow", `<span class="title ink">${translate("МОЙ ПОТОК")}</span>${art(id, "14.5cqw")}<span class="line"><span class="circle">${ico(active && (playing || starting) ? "pause" : "play", true)}</span><span class="grow"><strong class="cut">${esc(tracks.get(id)?.title || translate("Музыка под тебя"))} ${translate("и дальше")}</strong><small>${translate("из того, что ты слушаешь")}</small></span></span>`, "hero streamHero")}
 ${btn(
   "daily",
   (alternate
     ? `<small>${day[0].toUpperCase() + day.slice(1)} ${translate("· новый")}</small><span class="title ink">${translate("ПЛЕЙЛИСТ")}<br>${translate("ДНЯ")}</span><b class="dateNumber">${String(date.getDate()).padStart(2, "0")}</b>`
     : `<small>snap. daily<br>${translate("на сегодня")}</small>${albumDeck(d)}<h1>${uiLanguage === "en" ? "Daily" : "Плейлист"}<br>${translate("дня")}</h1>`) +
     `<span class="line"><span class="circle">${ico("play", true)}</span><span class="grow"><span class="cut">${esc(
       unique(d.map((x) => tracks.get(x)?.artist))
         .slice(0, 2)
         .join(", "),
     )} ${translate("и новое")}</span><small>${count(d.length)}</small></span></span>`,
   alternate ? "hero daily calendarDay" : "hero daily",
 )}</div>`;
}
function dailyPage() {
  const offset = view.offset || 0,
    ids = daily(offset),
    sec = ids.reduce((n, id) => n + (tracks.get(id)?.seconds || 0), 0);
  return `<div class="dayPage"><div class="dayWrap"><div class="line dayHead">${albumDeck(ids, offset)}<div><b>${translate("Плейлист дня ·")} ${dateBadge(offset)}</b><h1>${view.title}</h1><small>${count(ids.length)}${sec ? " · " + Math.round(sec / 60) + ` ${translate("мин")}` : ""}</small></div></div><p>${translate("По твоей музыке ·")} ${esc(
    unique(ids.map((x) => tracks.get(x).artist))
      .slice(0, 4)
      .join(", "),
  )}</p><div class="line dayActions">${btn("all", ico("play", true), "circle primary", translate("Слушать")) + icon("mixAll", "shuffle", translate("Перемешать")) + btn("saveDay", ico("plus") + translate("Сохранить"), "box") + btn("daily:" + (offset ? 0 : 1), offset ? translate("Сегодняшний") : translate("Вчерашний"), "box")}</div><div class="line tableHead"><span class="num">#</span><span class="grow">${translate("Трек")}</span>${ico("clock-3")}</div>${rows(ids)}</div></div>`;
}
function waveActive() {
  return !$("#wave").hidden;
}
function drawWave() {
  if (!waveActive()) return;
  const t = tracks.get(now),
    k = ref(now);
  $("#wave").innerHTML =
    `<div class="waveHead">${icon("exitWave", "x", translate("Закрыть"), "circle")}<span class="grow"></span>${btn("waveLyrics", ico("list-music") + translate("Текст"), "pill " + (waveLyrics ? "lit" : "")) + btn("tune", ico("sliders-vertical") + translate("Настроить"), "pill") + btn("shake", ico("shuffle") + translate("Встряхнуть"), "pill")}</div>
 <div class="waveLeft"><div id="waveWords"></div><h1 class="cut">${esc(t.title)}</h1><b class="cut" data-do="site:${ref(now)}">${esc(t.artist)}</b><p>${esc(state.waveReason?.split(" · ").map(translate).join(" · ") || translate("похоже на то, что ты слушаешь давно"))}</p></div>
 ${btn("menu:" + k, art(now, "100%"), "waveCover", translate("Действия с треком"))}
 <div class="waveBottom"><div class="waveControls">
 ${icon("hide:" + k, "thumbs-down", translate("Меньше такого"), "circle") + icon("prev", "skip-back", translate("Предыдущий"), "circle pale", true) + icon("toggle", playing || starting ? "pause" : "play", playing || starting ? translate("Пауза") : translate("Воспроизвести"), "circle pink", true) + icon("next", "skip-forward", translate("Следующий"), "circle pale", true) + likeBtn(now) + icon("wavePick", "list-plus", translate("В плейлист"), "circle") + btn("upNext", ico("list-music") + translate("Что дальше"), "pill")}
 <span class="waveVolume">${icon("mute", cfg.volume === 0 ? "volume-x" : "volume-2", translate("Громкость"))}<input type="range" min="0" max="1" step=".001" id="waveVol" aria-label="${translate("Громкость")}" value="${cfg.volume ?? 0.55}"></span></div>
 <div class="line waveSeek"><span id="waveTime"></span><input type="range" min="0" max="${t.seconds || 1}" step="any" aria-label="${translate("Время")}" id="waveSeek"><span id="waveTotal"></span></div></div>`;
  bindVolume($("#waveVol"));
  bindSeek($("#waveSeek"), $("#waveTime"));
  timeline();
  if (waveLyrics) getLyrics().then(waveTick);
}
function waveTick() {
  if (!waveActive() || !$("#waveSeek")) return;
  const total = clock(tracks.get(now)?.seconds || 0);
  if ($("#waveTotal").textContent !== total)
    $("#waveTotal").textContent = total;
  const box = $("#waveWords"),
    l = lyrics.get(now),
    i = lineAt(pos),
    key = waveLyrics ? i + "-" + !!l : "title";
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = !waveLyrics
    ? `<strong class="ink">${translate("МОЙ")}<br>${translate("ПОТОК")}</strong>`
    : !l
      ? translate("Ищем текст…")
      : !l.lines.length
        ? btn("manual", translate("Добавить текст"), "pill")
        : l.lines
            .slice(i, i + 3)
            .map((line, j) =>
              btn("line:" + (i + j), esc(line.text), "waveLine"),
            )
            .join("");
}
function waveQueue() {
  sheet(
    `<div class="waveList"><small>${translate("Сейчас играет · Мой Поток")}</small><div class="row currentWave">${art(now, 44) + detail(tracks.get(now).title, tracks.get(now).artist) + ico("audio-lines")}</div><div class="line">${icon("waveMix", "shuffle", translate("Перемешать"))}<span class="grow"></span>${icon("waveRepeat", cfg.repeat === 2 ? "repeat-1" : "repeat", translate("Повтор"), cfg.repeat ? "active" : "") + btn("sleep", ico("moon") + translate("Сон"), "box")}</div><small>${translate("Дальше")}</small>${
      queue
        .slice(0, 60)
        .map(
          (id, i) =>
            `<div class="row" data-do="waveJump:${i}">${art(id, 43) + detail(tracks.get(id).title, tracks.get(id).artist) + icon("waveUp:" + i, "equal", translate("Поднять выше")) + icon("waveDrop:" + i, "x", translate("Убрать"))}</div>`,
        )
        .join("") || btn("shake", translate("Встряхнуть"), "pill")
    }</div>`,
  );
}
function tune() {
  const f = (state.wave ??= {});
  sheet(
    `<div class="tunePane"><h2>${translate("Какой поток сейчас")}</h2><small>${esc(
      Object.entries(waveChoices)
        .map(([k]) => translate(f[k]))
        .filter(Boolean)
        .join(" · ") || translate("Сейчас весь твой вкус, без фильтров"),
    )}</small><div class="group">${Object.entries(waveChoices)
      .map(
        ([k, [name, ...opts]]) =>
          `<label class="row"><b class="grow">${translate(name)}</b><select data-wave="${k}">${opts.map((v, i) => `<option value="${i ? v : ""}" ${f[k] === v ? "selected" : ""}>${translate(v)}</option>`).join("")}</select></label>`,
      )
      .join(
        "",
      )}</div><div class="group">${[translate("Без лайкнутых"), translate("Без explicit")].map((x, i) => `<label class="row"><b class="grow">${x}<small>${i ? translate("без песен с пометкой E") : translate("только то, что ты ещё не лайкал")}</small></b><input type="checkbox" data-wave="skip${i}" ${f["skip" + i] ? "checked" : ""}></label>`).join("")}</div>${btn("applyWave", translate("Готово"), "pill wide")}</div>`,
  );
}
async function shake(seed, discover = false) {
  const rev = ++waveEpoch,
    f = state.wave || {},
    known = new Set(state.history),
    liked = new Set(state.likes);
  const filter = (id) => {
    const t = tracks.get(id);
    if (
      !t ||
      !musicOnly(id) ||
      t.local ||
      (f.skip0 && liked.has(id)) ||
      (f.skip1 && (t.explicit || /\bexplicit\b/i.test(t.title)))
    )
      return false;
    if (
      (f.from === "Лайки" && !liked.has(id)) ||
      (f.from === "История" && !known.has(id)) ||
      (f.from === "Новое" && (known.has(id) || liked.has(id)))
    )
      return false;
    if (
      f.language &&
      /[а-яё]/i.test(t.title + " " + t.artist) !== (f.language === "Русский")
    )
      return false;
    return true;
  };
  const mood = {
    Спокойное: "chill",
    Энергичное: "energy",
    Грустное: "sad",
    Романтичное: "love",
  }[f.mood];
  const query = [mood, f.genre].filter(Boolean).join(" ");
  let ids = mixed(selectionPool().filter(filter));
  if (query || f.from === "Новое" || !ids.length || (discover && !f.from)) {
    toast(translate("Подбираем музыку…"));
    try {
      const fresh = ingest(
        await remoteTracks(
          query ||
            tracks.get(ids.find((id) => liked.has(id) || known.has(id)) || now)
              .artist,
        ),
      ).filter(filter);
      if (query)
        ids = unique([
          ...fresh,
          ...ids.filter((id) =>
            (tracks.get(id).title + " " + tracks.get(id).artist)
              .toLowerCase()
              .includes(query.toLowerCase()),
          ),
        ]);
      else ids = unique([...fresh, ...ids]);
    } catch (e) {
      if (query) return warn(e);
    }
  }
  if (rev !== waveEpoch || !waveActive()) return;
  ids = mixed(ids.filter((x) => x !== now && x !== seed));
  if (seed) ids.unshift(seed);
  if (!ids.length)
    return toast(translate("Нет других треков. Измени фильтры потока."));
  state.waveReason = [f.mood, f.genre, f.language, f.from]
    .filter(Boolean)
    .join(" · ");
  playingCard = "";
  sourceKey = source = "Мой Поток";
  sourceSuffix = "";
  past = [];
  queue = ids.slice(1, 51);
  play(ids[0], 0, false);
}
function openWave(seed) {
  closeSheet();
  $("#wave").hidden = false;
  if (seed || source !== "Мой Поток") {
    drawWave();
    shake(seed);
  } else {
    drawWave();
    if (!playing && !starting) actions.toggle();
  }
}
window.addEventListener("snap-ready", () => {
  Object.assign(actions, {
    flow: () => openWave(),
    flowFrom: (k) => openWave(keys[k]),
    exitWave: () => {
      waveEpoch++;
      $("#wave").hidden = true;
      $("#wave").replaceChildren();
      render();
    },
    daily: (k) =>
      go("today", {
        offset: +k || 0,
        titleKey: +k ? "На вчера" : "На сегодня",
      }),
    saveDay: () => {
      editing = [...shown];
      songPicker(
        null,
        true,
        `${translate("Плейлист дня ·")} ` + dateBadge(view.offset),
      );
    },
    waveLyrics: () => {
      waveLyrics = !waveLyrics;
      drawWave();
    },
    tune,
    shake: () => {
      closeSheet();
      shake(undefined, true);
    },
    applyWave: () => {
      state.wave = Object.fromEntries(
        $$("[data-wave]").map((x) => [
          x.dataset.wave,
          x.type === "checkbox" ? x.checked : x.value,
        ]),
      );
      save();
      actions.shake();
    },
    wavePick: () => {
      editing = [now];
      picker();
    },
    upNext: waveQueue,
    waveMix: () => {
      queue = mixed(queue);
      stageNext(queue[0]);
      right();
      waveQueue();
      save();
    },
    waveRepeat: () => {
      actions.repeat();
      waveQueue();
    },
    waveJump: (k) => {
      closeSheet();
      actions.jump(k);
    },
    waveDrop: (k) => {
      actions.drop(k);
      waveQueue();
    },
    waveUp: (k) => {
      if (+k > 0) {
        queue.splice(+k - 1, 0, queue.splice(+k, 1)[0]);
        right();
        waveQueue();
        save();
      }
    },
  });
});
function makeGrain() {
  const c = document.createElement("canvas");
  c.width = c.height = 160;
  const ctx = c.getContext("2d"),
    im = ctx.createImageData(160, 160);
  for (let i = 0; i < im.data.length; i += 4) {
    const x = Math.random();
    im.data[i] = im.data[i + 1] = im.data[i + 2] = x > 0.5 ? 255 : 0;
    im.data[i + 3] = Math.random() > 0.68 ? 220 : 30;
  }
  ctx.putImageData(im, 0, 0);
  document.documentElement.style.setProperty(
    "--grain",
    "url(" + c.toDataURL() + ")",
  );
}
window.addEventListener("snap-ready", makeGrain);

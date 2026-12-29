const atmosphereNames = [
  "Выкл",
  "Снег",
  "Звёзды",
  "Сакура",
  "Метель",
  "Дождь",
  "Светлячки",
  "Искры",
  "Сердца",
  "Матрица",
  "Боке",
  "Галактика",
];
const trailNames = [
  "Выкл",
  "Радуга",
  "Сакура",
  "Снег",
  "Звёзды",
  "Комета",
  "Неон",
  "Сердца",
  "Галактика",
  "Пузыри",
];
function chooseEffect(key, names) {
  sheet(
    "<h2>" +
      (key === "trail" ? translate("След курсора") : translate("Частицы")) +
      "</h2>" +
      names
        .map((n, i) =>
          row(
            "effect:" + i,
            "sparkles",
            translate(n),
            (cfg[key] || 0) === i ? translate("Выбрано") : "",
          ),
        )
        .join(""),
  );
  actions.effect = (i) => {
    cfg[key] = +i;
    if (+i) cfg.lite = false;
    closeSheet();
    refreshStyle();
  };
}
let profileImages = {},
  statsSave = 0,
  wallUrl;
const themes = [
  ["Snap", "#0e0c0e", "#191618", "#f7eff3", "#ff2c62"],
  ["Мох", "#0b100c", "#17241a", "#dff8be", "#a6e66d"],
  ["Какао", "#170f0b", "#302018", "#f8dec8", "#f2a66c"],
  ["Сепия", "#eee2cc", "#faf3e6", "#38261a", "#965829"],
  ["Бетон", "#bdbebb", "#d7d8d6", "#141515", "#343434"],
  ["Лёд", "#e4eef6", "#f6fbff", "#142c44", "#2875d2"],
  ["Сирень", "#d9c6f7", "#ebdffc", "#2a164d", "#7d3dd0"],
  ["Ночь", "#030304", "#101012", "#f1f0eb", "#dddddd"],
];
const skins = [
  ["Молоко", "#f6d5df", "#230d18", "#ff2c62"],
  ["Белая", "#ffffff", "#151515", "#121212"],
  ["Чёрная", "#080808", "#f9f8f6", "#b0adaa"],
  ["Ночь", "#1c0911", "#ffeaf4", "#ff2c62"],
  ["Мята", "#d8f6e8", "#123926", "#169668"],
  ["Лёд", "#deebff", "#122445", "#366bff"],
];
const fonts = ["Snap", "Georgia", "Arial Black", "Consolas"];
function dayKey(offset = 0) {
  let d = new Date();
  d.setDate(d.getDate() - offset);
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}
function streak() {
  let i = state.stats.days[dayKey()] >= 600 ? 0 : 1,
    n = 0;
  while (state.stats.days[dayKey(i++)] >= 600) n++;
  return n;
}
function saveStats() {
  if (state) store("stats:" + scope, state.stats);
}
function recordTime(seconds) {
  if (!seconds || seconds < 0) return;
  let s = state.stats,
    date = dayKey();
  s.total += seconds;
  if (new Date().getHours() < 5) s.night += seconds;
  s.songs[now] = (s.songs[now] || 0) + seconds;
  s.days[date] = (s.days[date] || 0) + seconds;
  if (s.days[date] >= 600 && s.days[date] - seconds < 600)
    s.best = Math.max(s.best, streak());
  statsSave += seconds;
  if (statsSave >= 15) {
    statsSave = 0;
    saveStats();
  }
}
function topTracks() {
  return Object.keys(state.stats.songs)
    .filter((x) => tracks.has(x))
    .sort((a, b) => state.stats.songs[b] - state.stats.songs[a])
    .slice(0, 5);
}
function elapsed(seconds) {
  let m = Math.floor(seconds / 60);
  return (
    (m >= 60 ? Math.floor(m / 60) + ` ${translate("ч")} ` : "") +
    (m % 60) +
    ` ${translate("мин")}`
  );
}
function week() {
  const days = Array.from(
    { length: 7 },
    (_, i) => state.stats.days[dayKey(6 - i)] || 0,
  );
  return { days, sum: days.reduce((a, b) => a + b, 0) };
}
function prizes() {
  const s = state.stats,
    items = [];
  function group(names, goals, values, unit, desc, icons, series) {
    names.split("|").forEach((name, i) =>
      items.push({
        name,
        goal: goals[i],
        value: values,
        unit,
        desc: desc(goals[i]),
        n: icons.split(" ")[i],
        tag: series.split("|")[i],
      }),
    );
  }
  group(
    translate(
      "Первый час|Пять часов|Десять часов|Сутки в наушниках|Полсотни|Сотка|Насквозь|Без музыки никак|Тысяча часов",
    ),
    [1, 5, 10, 24, 50, 100, 250, 500, 1000],
    s.total / 3600,
    translate("ч"),
    (n) =>
      n === 1
        ? translate("Час музыки в Snap")
        : n + ` ${translate("ч музыки")}`,
    "disc-3 image smile headphones gift disc-2 shirt audio-waveform crown",
    translate(
      "Шмот|Тамблер|Ностальгия|Мультики|Ностальгия|Шмот|Лего|Мультики|Блёстки",
    ),
  );
  group(
    translate(
      "Огонёк|Неделя без пропусков|Две недели|Месяц подряд|Два месяца|Сто дней|Год без пропусков",
    ),
    [3, 7, 14, 30, 60, 100, 365],
    Math.max(s.best, streak()),
    translate("дн."),
    (n) => n + ` ${translate("дн. подряд, хотя бы по 10 минут")}`,
    "flame zap star medal sparkles trophy crown",
    translate("Странные|Скейт|Эмо|Скейт|Блёстки|Мультики|Город"),
  );
  group(
    translate("Ночной|Полуночник|Сова|Хозяин ночи"),
    [3, 10, 24, 100],
    s.night / 3600,
    translate("ч"),
    (n) => n + ` ${translate("ч музыки с полуночи до пяти утра")}`,
    "moon cloud eye camera",
    translate("Странные|Эмо|Странные|Плёнка"),
  );
  group(
    translate(
      "Полсотни треков|Сто треков|Пятьсот треков|Меломан|Бездонный плейлист",
    ),
    [50, 100, 500, 1000, 3000],
    Object.keys(s.songs).length,
    translate("тр."),
    (n) => n + ` ${translate("разных треков")}`,
    "mic radio image headphones library",
    translate("Ностальгия|Мультики|Постеры|Странные|Постеры"),
  );
  group(
    translate("Первый лайк|Тройка|В десятку|Своя подборка|Большая любовь"),
    [1, 3, 10, 25, 100],
    state.likes.length,
    translate("тр."),
    (n) => `${translate("В «Нравится» ·")} ` + count(n),
    "heart sparkle star disc-3 heart",
    "Snap|Snap|Snap|Snap|Snap",
  );
  group(
    translate("Первый плейлист|Три настроения|Своя волна|Десятка|Коллекционер"),
    [1, 3, 5, 10, 25],
    state.lists.length,
    translate("шт."),
    (n) => `${translate("Плейлистов в медиатеке ·")} ` + n,
    "list-music music-2 waves radio trophy",
    "Snap|Snap|Snap|Snap|Snap",
  );
  s.unlock ??= {};
  items.forEach((v, i) => {
    if (v.value >= v.goal && !s.unlock[i]) {
      s.unlock[i] = true;
      saveStats();
    }
    v.unlocked = s.unlock[i];
  });
  return items;
}
function badges() {
  const items = prizes(),
    sum = week().sum;
  return `<div class="narrow"><div class="spread"><span></span><h2 class="pageTitle">${translate("Ачивки")}</h2><small>${items.filter((x) => x.unlocked).length} / 35</small></div>
 <div class="group row badge">${ico("flame")}<div><h1>${streak()} <span style="font-size:15px">${uiLanguage === "en" && streak() === 1 ? "day in a row" : translate("дней подряд")}</span></h1><small>${translate("Слушай хотя бы 10 минут в день — загорится огонёк.")}</small></div></div>
 <div class="group pad"><b>${translate("Слушай — получай стикеры")}</b><h1>${elapsed(sum)}</h1><small>${translate("за последние 7 дней")}</small><br><progress value="${sum}" max="36000"></progress><div class="spread"><small>${translate("2 ч")}</small><small>${translate("5 ч")}</small><small>${translate("10 ч")}</small></div></div>
 ${items.map((v, i) => btn("sticker:" + i, `<span class="stamp">${ico(v.n)}${v.unlocked ? "" : ico("lock-keyhole")}</span><span class="grow"><b>${v.name}</b> <em>${v.tag}</em><small>${v.desc}</small><span class="line"><progress value="${v.unlocked ? v.goal : v.value}" max="${v.goal}"></progress><small>${Math.min(Math.floor(v.value), v.goal)} / ${v.goal} ${v.unit}</small></span></span>`, "row group badge " + (v.unlocked ? "earned" : ""))).join("")}</div>`;
}
async function loadPictures() {
  const keys = ["avatar", "banner", "wall"];
  const [stats, ...files] = await Promise.all([
    store("stats:" + scope),
    ...keys.map((key) => store((key === "wall" ? "" : scope) + key)),
  ]);
  state.stats = stats || state.stats;
  for (const [i, key] of keys.entries()) {
    const file = files[i];
    if (file) {
      profileImages[key] = URL.createObjectURL(file);
      if (key === "wall") wallUrl = file.type;
    }
  }
}
function picture(key) {
  const el = $("#upload");
  el.value = "";
  el.accept = key === "wall" ? "image/*,video/mp4,video/webm" : "image/*";
  el.onchange = async () => {
    const f = el.files[0];
    if (!f) return;
    if (
      !f.type.startsWith("image/") &&
      !(key === "wall" && f.type.startsWith("video/"))
    )
      return;
    await store((key === "wall" ? "" : scope) + key, f);
    if (profileImages[key]) URL.revokeObjectURL(profileImages[key]);
    profileImages[key] = URL.createObjectURL(f);
    if (key === "wall") {
      cfg.wall = 3;
      wallUrl = f.type;
      applyTheme();
      saveConfig();
    }
    render();
  };
  el.click();
}
function card() {
  const owner = me || { name: translate("Гость"), handle: "SoundCloud" };
  const p = state.profile,
    skin = skins[p.skin || 0],
    list = unique([...(p.top || []), ...pool(), ...start]);
  let radius = ["50%", "25%", "0"][p.shape || 0],
    reward = prizes()[p.sticker];
  return `<div class="profileCard mode${p.layout || 0} ${p.mono ? "mono" : ""} ${p.shadow === false ? "" : "shadow"}" style="--paper:${p.bg || skin[1]};--ink:${p.ink || skin[2]};--spot:${p.spot || skin[3]};--round:${radius};font-family:${fonts[p.font || 0]}">
 <div class="banner">${profileImages.banner ? `<img src="${profileImages.banner}">` : `<div>${Array.from({ length: 32 }, (_, i) => art(list[i % list.length], 58)).join("")}</div>`}</div>
 <div class="identity">${art(profileImages.avatar || owner.avatar, 82, "avatar")}<div class="grow"><h1 class="cut">${esc(owner.name)}</h1><small>${me ? "@" + esc(owner.handle) + (me.preview ? ` ${translate("· просмотр")}` : ` ${translate("· это ты")}`) : translate("Войди через SoundCloud")}</small></div>${reward?.unlocked ? ico(reward.n) : ""}</div>
 ${p.bio ? `<p>${esc(p.bio)}</p>` : ""}
 ${p.song ? btn("single:" + ref(p.song), ico("play", true) + esc(tracks.get(p.song)?.title), "pill wide") : ""}
 ${p.top?.length ? `<div class="line">${p.top.map((x) => btn("single:" + ref(x), art(x, 50))).join("")}</div>` : ""}</div>`;
}
function profile() {
  const { days, sum } = week(),
    pr = prizes(),
    best = topTracks();
  return `<div class="section columns prof ${state.profile.skin == null && !state.profile.bg ? "defaultCard" : ""}"><section><div class="spread"><span></span>${icon("settings", "settings", translate("Настройки"))}</div>${card()}
 <div style="position:relative"><div class="line">${btn("edit", ico("pencil") + translate("Изменить"), "primary pill grow") + (me ? btn("shareProfile", ico("send") + translate("Поделиться"), "pill grow") : btn("login", ico("cloud") + translate("Войти"), "pill grow"))}</div>
 <div class="drop group" id="edit" hidden>${row("design", "pencil", translate("Оформление")) + row("name", "user", translate("Имя и адрес профиля")) + row("profilePhoto", "camera", translate("Фото SoundCloud"))}</div></div>
 <div class="week" data-do="menu:${ref(now)}"><div class="line">${art(now, 60) + detail(tracks.get(now).title, playing ? translate("Играет") : translate("На паузе")) + ico("audio-lines")}</div><progress max="${tracks.get(now).seconds || 1}" value="${pos}"></progress></div>
 <h2>${translate("Чаще всего")}</h2><div class="line">${best.map((id) => btn("single:" + ref(id), `<span class="grow">${art(id, 52)}<small class="cut">${esc(tracks.get(id).title)}</small></span>`, "grow")).join("") || `<small>${translate("Здесь появятся любимые треки")}</small>`}</div>
 <h2>${translate("Плейлисты")}</h2>${state.lists.map((l) => btn("lib:" + l.key, art(setCover(l)) + detail(l.title, count(l.ids?.length ?? l.count)), "group row")).join("") || row("create", "plus", translate("Создать плейлист"))}</section>
 <section>${!me ? btn("webSignIn", ico("cloud") + translate("Войти через SoundCloud"), "wide primary pill joinSC") : me.preview ? row("login", "cloud", translate("Войти в свой аккаунт"), translate("Открыта копия")) : ""}<div class="week">${translate("За неделю")}<h1>${elapsed(sum)}</h1><div class="chart">${days.map((v, i) => `<div title="${elapsed(v)}"><i style="height:${Math.max(3, (68 * v) / Math.max(1, ...days))}px"></i>${new Date(Date.now() - (6 - i) * 86400000).toLocaleDateString(uiLanguage, { weekday: "short" })}</div>`).join("")}</div><br>${translate("Всего в Snap ·")} ${elapsed(state.stats.total)}</div>
 <div class="group">${row("badges", "flame", translate("Ачивки"), pr.filter((v) => v.unlocked).length + ` ${translate("из 35")}`) + row("design", "palette", translate("Оформление")) + (me ? row("profileSite", "external-link", translate("Профиль SoundCloud")) + row("sync", "refresh-cw", translate("Обновить медиатеку")) : "") + row("settings", "settings", translate("Настройки"))}</div></section></div>`;
}
function colorInput(k, c) {
  return `<input type="color" data-color="${k}" value="${c}" aria-label="${k}">`;
}
function design() {
  const p = state.profile,
    skin = skins[p.skin || 0];
  const variants = (key, choices) =>
    `<div class="variants">${choices.map((v, i) => btn(key + ":" + i, `<div class="sketch ${key}${i}"><i></i><b></b></div>${v}`, p[key] === i || (!p[key] && !i) ? "chosen" : "")).join("")}</div>`;
  return `<div class="narrow"><h2 class="pageTitle">${translate("Оформление")}</h2><div id="preview">${card()}</div>
 <div class="group">${row("stickers", "", translate("Стикеры"), translate("Наклей")) + row("badges", "", translate("Ачивки"), translate("За музыку"))}</div>
 <textarea maxlength="200" rows="2" placeholder="${translate("Пара слов о себе")}" id="bio" class="wide">${esc(p.bio)}</textarea>
 <h3>${translate("Тема")}</h3><div class="swatches">${skins.map(([n, c, ink, a], i) => btn("skin:" + i, `<span style="background:${c};color:${ink}">Aa<i style="background:${a}"></i></span>${translate(n)}`, i === (p.skin || 0) ? "sel" : "")).join("")}</div>
 <h3>${translate("Форма")}</h3>${variants("shape", [translate("Круглые"), translate("Мягкие"), translate("Квадратные")])}
 <h3>${translate("Компоновка")}</h3>${variants("layout", [translate("Классика"), translate("Постер"), translate("Центр")])}
 <div class="group">${switcher("shadow", translate("Тени"), p.shadow !== false)}</div>
 <h3>${translate("Мир профиля")}</h3><div class="group">${row("profilePhoto", "", translate("Фото SoundCloud"), profileImages.avatar ? translate("Своя картинка") : "SoundCloud")}
 <div class="row">${translate("Фон, ник и акцент")}<span class="grow"></span>${colorInput("bg", p.bg || skin[1]) + colorInput("ink", p.ink || skin[2]) + colorInput("spot", p.spot || skin[3])}</div>
 ${row("pickTop", "", translate("Витрина"), count(p.top?.length || 0)) + row("picture:banner", "", translate("Баннер"), profileImages.banner ? translate("Своя картинка") : translate("Из музыки")) + row("resetImages", "", translate("Вернуть фото и баннер по умолчанию")) + row("font", "", translate("Шрифт"), fonts[p.font || 0])}</div>
 <h3>${translate("Музыка")}</h3><div class="group">${row("pickSong", "", translate("Трек профиля"), tracks.get(p.song)?.title || translate("Не выбран")) + row("pickTop", "", translate("Любимые 4"), count(p.top?.length || 0)) + switcher("mono", translate("Ч/б баннер и обложки"), p.mono)}</div>
 ${btn("doneProfile", ico("check") + translate("Сохранить на этом ПК"), "wide primary pill")}</div>`;
}
function switcher(k, name, on) {
  return btn(
    "switch:" + k,
    `<span class="grow">${name}</span><i class="switch ${on ? "on" : ""}"></i>`,
    "row",
  );
}
function settings() {
  return `<div class="section"><h2 class="pageTitle">${translate("Настройки")}</h2><div class="columns"><div>
 <h2>${translate("Аккаунт")}</h2><div class="group">${me ? row("profile", "user", me.name, me.site ? translate("Сайт SoundCloud") : me.preview ? translate("Копия на ПК") : "OAuth") + (me.preview ? row("login", "cloud", translate("Сменить профиль или войти")) : me.site ? row("siteLibrary", "library", translate("Медиатека"), translate("Внутри Snap")) : "") + row("sync", "refresh-cw", translate("Обновить медиатеку")) + row("badges", "flame", translate("Ачивки")) : row("login", "cloud", translate("Войти в SoundCloud"))}</div>
 <h2>${translate("Музыка")}</h2><div class="group">${row("sound", "sliders-vertical", translate("Эквалайзер и Bass Boost")) + row("fade", "shuffle", translate("Переход между треками"), (cfg.fade || 0) + ` ${translate("с")}`) + switcher("shuffle", translate("Перемешивание"), cfg.shuffle) + row("sleep", "moon", translate("Таймер сна")) + row("lib:local", "inbox", translate("Мои файлы"), count(state.files.length)) + row("exportAll", "download", translate("Сохранить медиатеку списком")) + row("resetHide", "thumbs-down", translate("Вернуть скрытые треки"), String(state.hide.length))}</div>
 <h2>${translate("Приложение")}</h2><div class="group">${switcher("keys", translate("Горячие клавиши"), !cfg.noKeys) + row("shortcuts", "keyboard", translate("Список клавиш")) + row("connection", "cloud", translate("Подключение SoundCloud"), translate("Настроить Zapret"))}</div>
 </div><div><h2>${translate("Вид")}</h2><div class="group">
 ${switcher("light", translate("Светлая тема"), cfg.light)}
 <div class="pad">${translate("Цвета")}<div class="swatches">${themes.map(([name, bg, panel, ink, c], i) => btn("theme:" + i, `<span style="background:${panel};color:${ink}">s<i style="background:${c}"></i></span>${translate(name)}`, (cfg.theme || 0) === i ? "sel" : "")).join("")}</div></div>
 <div class="row">${translate("Акцент, фон и карточки")}<span class="grow"></span>${["accent", "bg", "panel"].map((k) => colorInput(k, document.documentElement.style.getPropertyValue("--" + k))).join("")}</div>
 </div><div class="group">${languageRow()}
 ${slider("scale", translate("Масштаб"), cfg.scale || 100, 75, 125, 5, "%") + slider("radius", translate("Скругление"), cfg.radius ?? 13, 0, 26, 1, " px") + switcher("lite", translate("Лёгкий режим"), cfg.lite !== false)}</div>
 <h2>${translate("Обои и эффекты")}</h2><div class="group">
 ${row("picture:wall", "image", translate("Выбрать обои"), translate("Фото, GIF, MP4, WebM")) + row("wall", "palette", translate("Встроенные фоны"), [translate("Выкл"), translate("Закат"), translate("Север"), translate("Свои"), translate("Киберпанк"), translate("Аметист")][cfg.wall || 0]) + slider("blur", translate("Размытие"), cfg.blur || 0, 0, 24, 1, " px") + slider("dim", translate("Затемнение"), cfg.dim ?? 20, 0, 95, 1, "%") + slider("opacity", translate("Плотность панелей"), cfg.opacity || 96, 30, 100, 1, "%") + row("particles", "sparkles", translate("Частицы"), translate(atmosphereNames[cfg.particles || 0])) + row("trail", "wand-sparkles", translate("След курсора"), translate(trailNames[cfg.trail || 0]))}
 <small class="pad">${translate("В лёгком режиме видео обоев и декоративные эффекты отключены.")}</small></div>
 </div></div>${me ? btn("logout", ico("log-out") + (me?.preview ? translate("Закрыть профиль") : translate("Выйти из аккаунта")), "wide pill active") : ""}<div class="hint">snap. 0.13 · Windows x64</div></div>`;
}
function applyTheme() {
  const [name, b, p, f, a] = themes[cfg.theme || 0];
  const root = document.documentElement,
    light = cfg.light;
  const vars = {
    bg: cfg.bg || (light ? "#f3dfe7" : b),
    panel: cfg.panel || (light ? "#fff5f9" : p),
    fg: light ? "#29111c" : f,
    accent: cfg.accent || a,
    rad: (cfg.radius ?? 13) + "px",
    opacity: (cfg.opacity || 96) + "%",
    on: [1, 2, 7].includes(cfg.theme) ? "#111" : "#fff",
  };
  for (let [k, v] of Object.entries(vars)) root.style.setProperty("--" + k, v);
  root.style.colorScheme =
    light || [3, 4, 5, 6].includes(cfg.theme) ? "light" : "dark";
  const zoom = Math.min(
    (cfg.scale || 100) / 100,
    Math.max(0.7, window.innerWidth / 900),
  );
  document.body.style.zoom = zoom;
  document.body.style.setProperty("--uiZoom", zoom);
  document.body.style.width = 100 / zoom + "dvw";
  document.body.style.height = 100 / zoom + "dvh";
  document.body.classList.toggle("lite", cfg.lite !== false);
  const wall = $("#wall"),
    url = profileImages.wall;
  wall.style.filter =
    "brightness(" +
    (100 - (cfg.dim ?? 20)) +
    "%) " +
    (cfg.blur ? "blur(" + cfg.blur + "px)" : "");
  const tag = [cfg.wall, url, cfg.lite].join("|");
  if (wall.dataset.tag !== tag) {
    wall.dataset.tag = tag;
    wall.replaceChildren();
    wall.style.backgroundImage = [
      "none",
      "linear-gradient(130deg,#301331,#b23155,#ffac74)",
      "linear-gradient(130deg,#093945,#008681,#572952)",
      "none",
      "linear-gradient(125deg,#221043,#050c3c,#dc198c,#087ca8)",
      "radial-gradient(ellipse at top,#8141b1,#180e23 85%)",
    ][cfg.wall || 0];
    if (url && cfg.wall === 3) {
      let video = wallUrl.startsWith("video");
      if (!video || cfg.lite === false) {
        let el = document.createElement(video ? "video" : "img");
        el.src = url;
        el.muted = true;
        el.loop = true;
        el.autoplay = true;
        wall.append(el);
      }
    }
  }
  atmosphere();
}
function atmosphere() {
  if (!document.body) return;
  let w = $("#weather"),
    video = $("#wall video"),
    on = cfg.lite === false && !document.hidden;
  if (video) on ? video.play().catch(() => {}) : video.pause();
  const k = (on && cfg.particles) || 0;
  if (w.dataset.kind === String(k)) return;
  w.dataset.kind = k;
  const glyph = ["", "❄", "✦", "❀", "❅", "│", "•", "✧", "♥", null, "●", "✶"][
      k
    ],
    color = [
      "",
      "#fff",
      "#fff",
      "#ffb8d5",
      "#e3eeff",
      "#c6d6ef",
      "#dcff64",
      "#ff7031",
      "#ff207c",
      "#17f878",
      "#bd8eff",
      "#929eff",
    ][k];
  w.innerHTML = !k
    ? ""
    : Array.from(
        { length: 42 },
        (_, i) =>
          `<i style="left:${i * 2.38}%;color:${color};font-size:${k === 10 ? 38 + (i % 6) * 6 : 12 + (i % 7)}px;filter:${k === 10 ? "blur(9px)" : "none"};animation-direction:${[6, 7, 8, 10].includes(k) ? "reverse" : "normal"};animation-duration:${k === 5 ? 1.2 + (i % 4) * 0.2 : k === 4 || k === 9 ? 3 + (i % 4) : 8 + (i % 7)}s;animation-delay:-${i % 13}s">${glyph ?? (i % 2 ? "1" : "0")}</i>`,
      ).join("");
}
let trailTime = 0;
document.addEventListener("pointermove", (e) => {
  if (cfg.lite !== false || !cfg.trail || performance.now() - trailTime < 40)
    return;
  trailTime = performance.now();
  let el = document.createElement("i");
  el.className = "trail";
  el.textContent = ["", "✦", "❀", "❄", "✦", "✸", "━", "♥", "✧", "◯"][
    cfg.trail
  ];
  el.style.color = [
    "",
    "hsl(" + (Math.floor(trailTime / 6) % 360) + " 90% 65%)",
    "#ffb0dd",
    "#f8fbff",
    "#f2d89e",
    "#ff5224",
    "var(--accent)",
    "#ff2965",
    "#9976ff",
    "#82defe",
  ][cfg.trail];
  el.style.left = e.clientX / document.body.style.zoom + "px";
  el.style.top = e.clientY / document.body.style.zoom + "px";
  document.body.append(el);
  setTimeout(() => el.remove(), 550);
});
function changeProfile() {
  save();
  render();
}
function pickSong(top) {
  const p = state.profile;
  sheet(
    "<h2>" +
      (top ? translate("Любимые 4") : translate("Трек профиля")) +
      "</h2>" +
      row("clearPick", "x", translate("Сбросить")) +
      pool()
        .slice(0, 150)
        .map((id) =>
          btn(
            "setSong:" + ref(id),
            art(id, 38) +
              detail(tracks.get(id).title, tracks.get(id).artist) +
              ico(
                (top ? p.top?.includes(id) : p.song === id) ? "check" : "plus",
              ),
            "row",
          ),
        )
        .join("") +
      btn("close", translate("Готово"), "wide pill primary"),
  );
  actions.clearPick = () => {
    if (top) p.top = [];
    else p.song = null;
    closeSheet();
    changeProfile();
  };
  actions.setSong = (k) => {
    let id = keys[k];
    if (top) {
      p.top ??= [];
      p.top = p.top.includes(id)
        ? p.top.filter((x) => x !== id)
        : unique([id, ...p.top]).slice(0, 4);
      pickSong(true);
    } else {
      p.song = id;
      closeSheet();
    }
    changeProfile();
  };
}
function refreshStyle() {
  saveConfig();
  applyTheme();
  render();
}
window.addEventListener("snap-ready", () => {
  window.addEventListener("resize", applyTheme);
  Object.assign(actions, {
    language: changeLanguage,
    badges: () => go("badges"),
    edit: () => ($("#edit").hidden = !$("#edit").hidden),
    design: () => go("design"),
    doneProfile: () => {
      save();
      go("profile");
    },
    name: profileEditor,
    siteLibrary: () => openSection("likes"),
    profileSite: () => openArtist(me.url),
    shareProfile: () => copy(me.url),
    picture,
    resetImages: async () => {
      for (const k of ["avatar", "banner"]) {
        await store(scope + k, null);
        if (profileImages[k]) URL.revokeObjectURL(profileImages[k]);
        delete profileImages[k];
      }
      render();
    },
    pickTop: () => pickSong(true),
    pickSong: () => pickSong(false),
    skin: (k) => {
      Object.assign(state.profile, {
        skin: +k,
        bg: null,
        spot: null,
        ink: null,
      });
      changeProfile();
    },
    shape: (k) => {
      state.profile.shape = +k;
      changeProfile();
    },
    layout: (k) => {
      state.profile.layout = +k;
      changeProfile();
    },
    font: () => {
      state.profile.font = ((state.profile.font || 0) + 1) % fonts.length;
      changeProfile();
    },
    stickers: () =>
      sheet(
        `<h2>${translate("Стикеры")}</h2>` +
          prizes()
            .map((p, i) => (p.unlocked ? row("sticker:" + i, p.n, p.name) : ""))
            .join("") +
          row("badges", "flame", translate("Как получить")) +
          row("sticker:none", "minus", translate("Убрать стикер")),
      ),
    sticker: (k) => {
      const v = prizes()[k];
      if (v && !v.unlocked) return toast(v.desc);
      state.profile.sticker = v ? +k : null;
      closeSheet();
      changeProfile();
      toast(
        v ? translate("Стикер добавлен в профиль") : translate("Стикер убран"),
      );
    },
    light: () => {
      cfg.light = !cfg.light;
      delete cfg.bg;
      delete cfg.panel;
      refreshStyle();
    },
    theme: (k) => {
      Object.assign(cfg, {
        theme: +k,
        light: false,
        bg: null,
        panel: null,
        accent: null,
      });
      refreshStyle();
    },
    switch: (k) => {
      if (["shadow", "mono"].includes(k)) {
        const p = state.profile;
        p[k] = !(p[k] ?? k === "shadow");
        changeProfile();
        return;
      }
      if (k === "light" || k === "shuffle") {
        actions[k]();
        render();
        return;
      }
      if (k === "keys") cfg.noKeys = !cfg.noKeys;
      else cfg.lite = cfg.lite === false;
      refreshStyle();
    },
    wall: () => {
      cfg.wall = { 0: 1, 1: 2, 2: 4, 3: 0, 4: 5, 5: 0 }[cfg.wall || 0];
      refreshStyle();
    },
    particles: () => chooseEffect("particles", atmosphereNames),
    trail: () => chooseEffect("trail", trailNames),
    exportAll: () =>
      saveFile(
        new Blob([
          JSON.stringify(
            {
              likes: state.likes,
              playlists: state.lists,
              files: state.files.map((x) => tracks.get(x)?.title),
            },
            null,
            2,
          ),
        ]),
        "snap-library.json",
      ),
    resetHide: () => {
      state.hide = [];
      save();
      toast(translate("Скрытые треки возвращены"));
    },
    shortcuts: () =>
      sheet(
        `<h2>${translate("Клавиши")}</h2><p>${translate("Пробел — воспроизведение или пауза")}<br>${translate("/ — поиск")}<br>${translate("← → — перемотка на 5 секунд")}<br>${translate("Ctrl + ← → — переключить трек")}<br>${translate("Ctrl + A — выделить всё")}<br>${translate("Ctrl или Shift + клик — выбрать несколько")}<br>${translate("Esc — закрыть или вернуться назад")}</p>`,
      ),
  });
});
document.addEventListener("input", (e) => {
  const el = e.target,
    k = el.dataset.color;
  if (el.id === "bio" || (k && view.page === "design")) {
    state.profile[k || "bio"] = el.value;
    save();
    $("#preview").innerHTML = card();
  } else if (k) {
    cfg[k] = el.value;
    applyTheme();
    queueConfigSave();
  }
  if (el.closest("#main") && el.dataset.slider && view.page === "settings") {
    cfg[el.dataset.slider] = +el.value;
    pct(el);
    el.nextElementSibling.textContent =
      el.value + el.nextElementSibling.dataset.unit;
    applyTheme();
    queueConfigSave();
  }
});

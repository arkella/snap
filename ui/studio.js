let lyrics = new Map(),
  fetching = new Set(),
  video = {
    ratio: 0,
    style: 0,
    color: 0,
    font: 0,
    from: 0,
    length: 15,
    offset: 0,
    grain: 0,
    blur: 0,
    always: false,
    inverse: false,
    custom: ["#af11fa", "#100221"],
  },
  recorder,
  runId = 0;
function parseLines(text, total) {
  const lines = text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  return lines
    .flatMap((line, i) => {
      const text = line.replace(/\[[^\]]+\]/g, "").trim();
      const times = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!text) return [];
      return times.length
        ? times.map((m) => ({ s: +m[1] * 60 + Number(m[2]), text }))
        : [{ s: (i * (total || 180)) / lines.length, text }];
    })
    .sort((a, b) => a.s - b.s);
}
let releaseCaptions, captionId;
function stopCaptions() {
  releaseCaptions?.();
  releaseCaptions = null;
  if (iframe?.signed && captionId) widget("captions", false);
  captionId = null;
}
function startCaptions() {
  const l = lyrics.get(now);
  if (!l?.automatic || captionId === now) return;
  const id = now;
  if (iframe?.signed) widget("captions", true);
  else if (deck && fx) {
    const player = deck;
    releaseCaptions = captionTap(
      fx.input,
      () => (player.el.paused ? null : player.el.currentTime),
      (chunk) => processCaptions(id, chunk),
    );
  } else return;
  captionId = id;
}
function redrawText() {
  if (view.page === "lyrics") $("#main").innerHTML = lyricsPage();
  if (tab === "lyrics") right();
  if (typeof waveActive === "function" && waveActive()) drawWave();
  highlightLyrics(true);
}
async function processCaptions(id, chunk) {
  const l = lyrics.get(id);
  if (
    !l?.automatic ||
    id !== now ||
    l.working ||
    !Number.isFinite(chunk?.offset) ||
    typeof chunk?.pcm !== "string" ||
    chunk.pcm.length > 800000
  )
    return;
  l.working = true;
  try {
    const output = await call("captions", { pcm: chunk.pcm });
    if (l !== lyrics.get(id)) return;
    const batch = parseLines(output, 15).filter((r) => r.text && r.s <= 16);
    if (!batch.length) {
      l.status = "Пока не удалось разобрать слова";
      return;
    }
    const next = batch.map((r) => ({ ...r, s: chunk.offset + r.s }));
    l.lines = l.lines
      .filter((r) => r.s < chunk.offset || r.s >= chunk.offset + 15)
      .concat(next)
      .sort((a, b) => a.s - b.s);
    l.text = l.lines
      .map(
        (r) =>
          "[" +
          Math.floor(r.s / 60) +
          ":" +
          (r.s % 60).toFixed(2).padStart(5, "0") +
          "] " +
          r.text,
      )
      .join("\n");
    await store("ai:" + scope + ":" + id, l.text);
  } catch {
    l.status = "Не удалось распознать слова на этом компьютере";
  } finally {
    l.working = false;
    if (now === id && l === lyrics.get(id)) redrawText();
  }
}
async function lyricsLookup(t) {
  const clean = (s) =>
    s
      .replace(
        /\s*[\[(](?:official|audio|lyrics|music video|prod\.?|feat\.?|ft\.?|explicit|video)[^\])]*[\])]/gi,
        "",
      )
      .trim();
  const title = clean(t.title),
    artist = t.artist.trim();
  const split = title.split(/\s+[-–—]\s+/);
  const names = [[artist, title]];
  if (split.length > 1) names.unshift([split[0], split.slice(1).join(" - ")]);
  if (artist.includes("·")) names.push([artist.split("·")[0].trim(), title]);
  if (t.title !== title) names.push([artist, t.title]);
  for (const [a, s] of names) {
    const data = await call("lyrics", {
      title: s,
      artist: a,
      seconds: t.seconds,
    });
    if (data) return data;
  }
  for (const [a, s] of names.slice(0, 2)) {
    const data = await call("lyrics", {
      title: s,
      artist: a,
      seconds: t.seconds,
      broad: true,
    });
    if (data) return data;
  }
}
async function getLyrics() {
  const id = now,
    t = tracks.get(id);
  if (lyrics.has(id)) {
    if (lyrics.get(id).retryAt < Date.now()) lyrics.delete(id);
    else return startCaptions();
  }
  if (fetching.has(id)) return;
  fetching.add(id);
  let text = await store("lrc:" + id),
    isUser = !!text,
    automatic = false,
    status = "",
    retryAt;
  try {
    if (!text) {
      const data = await lyricsLookup(t);
      text = data?.synced || data?.plain;
      if (data?.instrumental && !text) status = "Инструментальная запись";
      else if (!text && window.ipc?.captions !== false) {
        const plays =
          t.local && !t.offlineKey ? 0 : await call("playCount", { url: id });
        if (Number.isFinite(plays) && plays < 100000) {
          automatic = true;
          text = await store("ai:" + scope + ":" + id);
          status = "Включи трек. Распознавание идёт во время прослушивания.";
        }
      }
    }
  } catch {
    retryAt = Date.now() + 30000;
    status = "Сервис текстов временно недоступен";
  }
  const lines = parseLines(text || "", t.seconds);
  if (lyrics.size > 12) lyrics.delete(lyrics.keys().next().value);
  lyrics.set(id, {
    text,
    lines,
    automatic,
    status,
    retryAt,
    source: isUser ? "Свой текст" : automatic ? "Whisper" : "LRCLIB",
    synced: /\[\d+:/.test(text || ""),
  });
  fetching.delete(id);
  if (now === id) {
    startCaptions();
    redrawText();
  }
}
function lyricView(big) {
  const l = lyrics.get(now);
  return `<div class="line lyricTools">${big ? icon("full", "maximize-2", translate("На весь экран")) : icon("lyricsBig", "maximize", translate("Развернуть"))}${btn("manual", translate("Свой текст"), "box")}${l?.automatic ? `<span class="aiTag" tabindex="0" data-tip="${translate("эти суб титры сделала нейросеть, могут быть ошибки")}">✦ AI Subtitles</span>` : ""}${l?.lines.length ? btn("studio", ico("video") + translate("Видео"), "box") : ""}</div>
 <div class="lyrics">${!l ? `<p class="hint">${translate("Ищем текст…")}</p>` : !l.lines.length ? '<p class="hint">' + esc(translate(l.status) || translate("Текст не найден. Можно добавить свой текст или LRC с отметками времени.")) + "</p>" : l.lines.map((line, i) => btn("line:" + i, esc(line.text), "verse")).join("")}</div>
 ${l?.lines.length ? `<small>${translate(l.source)}${l.synced ? "" : ` ${translate("· время строк приблизительное")}`}</small>` : ""}`;
}
function lyricsPage() {
  const t = tracks.get(now);
  return `<div class="expanded"><div class="glow">${art(now, "100%")}</div><div class="words">${lyricView(true)}</div><div class="album">${btn("menu:" + ref(now), art(now, "100%"))}<h2>${esc(t.title)}</h2>${esc(t.artist)}</div></div>`;
}
function lineAt(s) {
  return Math.max(
    0,
    (lyrics.get(now)?.lines || []).findLastIndex((x) => x.s <= s),
  );
}
function highlightLyrics(force = false) {
  if (!lyrics.has(now)) return;
  let i = lineAt(pos);
  for (const box of $$(".lyrics")) {
    if (!force && box.dataset.i === String(i)) continue;
    box.dataset.i = i;
    box.querySelector(".lit")?.classList.remove("lit");
    const line = box.children[i];
    if (!line) continue;
    line.classList.add("lit");
    box.scrollTo({
      top: line.offsetTop - box.clientHeight * 0.38,
      behavior: cfg.lite === false ? "smooth" : "instant",
    });
  }
}

const ratios = [
    [9, 16],
    [3, 4],
    [4, 5],
    [1, 1],
    [4, 3],
    [16, 9],
    [21, 9],
  ],
  paints = [
    ["#f9f8f2", "#111111"],
    ["#08080a", "#ffffff"],
    ["#f5b7cd", "#27111a"],
    ["#920520", "#ffddd1"],
    ["#1629d4", "#ffffff"],
    ["#dfff39", "#112712"],
    ["#eee3cc", "#413628"],
    ["#d1ebfa", "#183244"],
    ["#c7aeff", "#251341"],
    ["#244629", "#ddfbab"],
    ["#ffddec", "#a91755"],
    ["#070908", "#36ef83"],
    ["#fa531e", "#181109"],
    ["#9d9e9a", "#131313"],
    ["#260b11", "#f21d4e"],
    ["#412318", "#ffe8ca"],
  ],
  styles = [
    translate("По буквам"),
    translate("По словам"),
    translate("Слово крупно"),
    translate("Караоке"),
  ],
  videoFonts = ["Snap", "Georgia", "Consolas"];
function clipDuration() {
  return Math.max(1, Math.floor(tracks.get(now).seconds || 180));
}
function boundClip() {
  const total = clipDuration();
  video.from = Math.max(0, Math.min(video.from, total - 1));
  video.length = Math.max(1, Math.min(video.length, total - video.from));
}
function timeRange() {
  return (
    clock(video.from) +
    " — " +
    clock(video.from + video.length) +
    " · " +
    video.length +
    ` ${translate("с")}`
  );
}
function palette() {
  let pair = video.color === 16 ? video.custom : paints[video.color];
  return video.inverse ? [pair[1], pair[0]] : pair;
}
function persistVideo() {
  const { length, from, ...style } = video;
  cfg.studio = style;
  saveConfig();
}
function repaintStudio() {
  persistVideo();
  let scroll = $(".videoSettings")?.scrollTop || 0;
  $("#main").innerHTML = studioPage();
  initStudio();
  $(".videoSettings").scrollTop = scroll;
}
function studioPage() {
  boundClip();
  const total = clipDuration(),
    t = tracks.get(now);
  return `<div class="studio"><section class="videoPreview"><div class="line">${icon("back", "chevron-left", translate("Назад")) + detail(t.title, translate("Видео · WebM"))}</div>
 <div class="stage"><canvas id="screen"></canvas></div>
 <div class="line">${icon("clipPreview", "play", translate("Просмотреть отрезок"), "primary circle", true)}<div class="scrub" id="clipbar"><div></div><i></i></div><small>${clock(total)}</small></div>
 ${slider("from", translate("Начало"), video.from, 0, Math.max(1, total - 1), 1, ` ${translate("с")}`) + slider("length", translate("Длина"), video.length, 1, total - video.from, 1, ` ${translate("с")}`)}
 </section><section class="group videoSettings"><div class="spread">${translate("Отрезок")}<small id="clipRange">${timeRange()}</small></div>
 <div class="choices">${[translate("Весь трек"), translate("Припев"), translate("15 с"), translate("30 с"), translate("60 с")].map((n, i) => btn("clip:" + i, n, "box")).join("")}</div>
 ${row("sound", "sliders-vertical", translate("Звук"), translate("Эффекты"))}
 <h3>${translate("Субтитры")}</h3>${slider("offset", translate("Сдвиг"), video.offset, -5, 5, 0.1, ` ${translate("с")}`)}
 <div class="vStyles">${styles.map((n, i) => btn("vStyle:" + i, n, "box " + (video.style === i ? "on" : ""))).join("")}</div>
 <h3>${translate("Формат")}</h3><div class="choices">${ratios.map(([a, b], i) => btn("ratio:" + i, `<i style="aspect-ratio:${a}/${b};${a > b ? "width:20px" : "height:20px"}"></i>${a}:${b}`, "box ratio " + (video.ratio === i ? "on" : ""))).join("")}</div>
 <div class="spread"><h3>${translate("Цвета")}</h3>${btn("invert", ico("arrow-up-down") + translate("Наоборот"), "dim")}</div>
 <div class="inks">${paints.map(([c, ink], i) => btn("paint:" + i, `<span style="background:${c};color:${ink}">Aa</span>`, video.color === i ? "picked" : "", `${translate("Цвет")} ` + (i + 1))).join("")}</div>
 <div class="line customInk">${btn("paint:16", translate("Свои"), "box " + (video.color === 16 ? "on" : ""))}<small>${translate("Фон")}</small><input type="color" id="vBg" value="${video.custom[0]}"><small>${translate("Текст")}</small><input type="color" id="vFg" value="${video.custom[1]}"></div>
 <h3>${translate("Шрифт")}</h3><div class="choices">${[translate("Гротеск"), translate("Антиква"), translate("Моно")].map((f, i) => btn("videoFont:" + i, f, "box " + (video.font === i ? "on" : ""))).join("")}</div>
 ${slider("blur", translate("Блюр"), video.blur, 0, 15, 1, " px")}<div class="tabs">${btn("blurMode:0", translate("Появление"), video.always ? "" : "selected") + btn("blurMode:1", translate("Всегда"), video.always ? "selected" : "")}</div>
 ${slider("grain", translate("Шум"), video.grain, 0, 100, 1, "%")}
 <small>${t.local ? translate("Со звуком локального файла.") : translate("Для SoundCloud экспортируется текст без аудио.")} ${translate("Сборка идёт в реальном времени.")}</small>
 <div class="exportBar">${btn("record", ico("video") + translate("Собрать видео"), "primary pill wide")}</div></section></div>`;
}
function chorus() {
  const lines = lyrics.get(now).lines;
  const first = new Map();
  let best = -1,
    score = 0;
  for (let i = 0; i < lines.length; i++) {
    const key = lines[i].text.trim().toLowerCase();
    if (!first.has(key)) {
      first.set(key, i);
      continue;
    }
    let j = first.get(key),
      n = 0;
    while (
      j + n < i &&
      i + n < lines.length &&
      lines[j + n].text.toLowerCase() === lines[i + n].text.toLowerCase()
    )
      n++;
    if (n > score) {
      best = j;
      score = n;
    }
  }
  if (best < 0) return toast(translate("Повторяющиеся строки не найдены"));
  video.from = Math.floor(lines[best].s);
  video.length = Math.max(
    5,
    Math.round((lines[best + score]?.s || video.from + 20) - video.from),
  );
  repaintStudio();
}
let grainPattern;
function drawGrain(ctx, w, h) {
  if (!grainPattern) {
    grainPattern = document.createElement("canvas");
    grainPattern.width = grainPattern.height = 160;
    let c = grainPattern.getContext("2d"),
      d = c.createImageData(160, 160);
    for (let i = 0; i < d.data.length; i += 4) {
      d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.random() * 255;
      d.data[i + 3] = 255;
    }
    c.putImageData(d, 0, 0);
  }
  ctx.save();
  ctx.globalAlpha = video.grain * 0.0025;
  ctx.fillStyle = ctx.createPattern(grainPattern, "repeat");
  ctx.translate(-Math.random() * 160, -Math.random() * 160);
  ctx.fillRect(0, 0, w + 160, h + 160);
  ctx.restore();
}
function drawFrame(s, canvas) {
  const ctx = canvas.getContext("2d"),
    [bg, ink] = palette(),
    w = canvas.width,
    h = canvas.height,
    unit = Math.min(w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  if (video.grain) drawGrain(ctx, w, h);
  ctx.fillStyle = ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "800 " + unit * 0.035 + "px Snap";
  ctx.fillText("snap.   " + tracks.get(now).artist, w / 2, h * 0.11, w * 0.82);
  ctx.font = "600 " + unit * 0.026 + "px Snap";
  ctx.fillText(tracks.get(now).title, w / 2, h * 0.9, w * 0.82);
  s -= video.offset;
  const lines = lyrics.get(now)?.lines;
  if (!lines?.length || s < lines[0].s) return;
  const i = lineAt(s),
    line = lines[i],
    words = line.text.split(/\s+/),
    next = lines[i + 1]?.s || tracks.get(now).seconds || line.s + 4;
  const progress = Math.min(
    0.999,
    Math.max(0, (s - line.s) / Math.max(0.01, next - line.s)),
  );
  const at = Math.floor(progress * words.length);
  let size = unit * (video.style === 2 ? 0.18 : 0.091),
    rows;
  const displayed = video.style === 2 ? [words[at]] : words;
  do {
    ctx.font = "700 " + size + "px " + videoFonts[video.font];
    rows = [[]];
    for (const word of displayed) {
      const row = rows.at(-1);
      if (
        row.length &&
        ctx.measureText([...row, word].join(" ")).width > w * 0.84
      )
        rows.push([word]);
      else row.push(word);
    }
    if (
      (rows.length * size * 1.17 < h * 0.67 &&
        rows.every((r) => ctx.measureText(r.join(" ")).width < w * 0.85)) ||
      size < 12
    )
      break;
    size *= 0.88;
  } while (true);
  ctx.save();
  ctx.textAlign = "left";
  if (video.blur)
    ctx.filter =
      "blur(" +
      (video.always
        ? video.blur
        : video.blur * Math.max(0, 1 - (s - line.s) * 4)) +
      "px)";
  let cursor = 0,
    chars = Math.ceil([...line.text].length * Math.min(1, progress * 1.25));
  rows.forEach((row, n) => {
    const y = h / 2 + size * 1.15 * (n - (rows.length - 1) / 2);
    let x = (w - ctx.measureText(row.join(" ")).width) / 2;
    for (let word of row) {
      const piece =
        video.style === 0
          ? [...word].slice(0, Math.max(0, chars)).join("")
          : word;
      ctx.globalAlpha = video.style === 3 && cursor > at ? 0.25 : 1;
      if (video.style !== 1 || cursor <= at) ctx.fillText(piece, x, y);
      cursor++;
      chars -= [...word].length + 1;
      x += ctx.measureText(word + " ").width;
    }
  });
  ctx.restore();
}
let clipStarted = 0;
function initStudio() {
  const canvas = $("#screen"),
    [w, h] = ratios[video.ratio];
  canvas.width = Math.floor((960 * w) / Math.max(w, h) / 2) * 2;
  canvas.height = Math.floor((960 * h) / Math.max(w, h) / 2) * 2;
  function marker() {
    const bar = $("#clipbar div");
    bar.style.left = (100 * video.from) / clipDuration() + "%";
    bar.style.width = (100 * video.length) / clipDuration() + "%";
    $("#clipRange").textContent = timeRange();
    const r = $('.studio [data-slider="length"]');
    r.max = clipDuration() - video.from;
    r.value = video.length;
    pct(r);
    r.nextElementSibling.textContent = video.length + ` ${translate("с")}`;
  }
  marker();
  rangeActions((k, v) => {
    video[k] = v;
    boundClip();
    clipStarted = 0;
    marker();
    drawFrame(video.from, canvas);
    persistVideo();
  });
  for (const [i, key] of ["#vBg", "#vFg"].entries())
    $(key).oninput = (e) => {
      video.custom[i] = e.target.value;
      video.color = 16;
      drawFrame(video.from, canvas);
      persistVideo();
    };
  const id = ++runId;
  let last;
  const loop = () => {
    if (!canvas.isConnected || id !== runId) return;
    if (!document.hidden && !recorder) {
      const previewTime = clipStarted
        ? (performance.now() - clipStarted) / 1000
        : 0;
      if (previewTime > video.length) clipStarted = 0;
      const t = clipStarted
        ? video.from + previewTime
        : playing
          ? pos
          : video.from;
      if (t !== last) {
        drawFrame(t, canvas);
        $("#clipbar i").style.left =
          Math.min(100, (t / clipDuration()) * 100) + "%";
        last = t;
      }
    }
    setTimeout(loop, clipStarted || playing ? 80 : 280);
  };
  drawFrame(video.from, canvas);
  loop();
}
async function record(_, el) {
  if (recorder) {
    recorder.stop();
    return;
  }
  let canvas = $("#screen"),
    id = now,
    local = tracks.get(now).local;
  if (local && (!deck || starting))
    return toast(translate("Сначала запусти локальный трек"));
  if (local) {
    seek(video.from);
    await deck.el.play();
  }
  clipStarted = 0;
  let studio = canvas.closest(".studio");
  studio.classList.add("encoding");
  const start = performance.now(),
    stream = canvas.captureStream(24),
    chunks = [];
  if (local) {
    recordDest = audioCtx.createMediaStreamDestination();
    fxDest.connect(recordDest);
    stream.addTrack(recordDest.stream.getAudioTracks()[0]);
  }
  const deckAtStart = deck;
  let rec = (recorder = new MediaRecorder(stream, {
    mimeType: "video/webm",
    videoBitsPerSecond: 1800000,
  }));
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = () => {
    recorder = null;
    if (recordDest) {
      fxDest.disconnect(recordDest);
      recordDest = null;
    }
    stream.getTracks().forEach((t) => t.stop());
    studio.classList.remove("encoding");
    if (
      chunks.length &&
      ((canvas.isConnected && id === now) || (local && deckAtStart?.el.ended))
    )
      saveFile(new Blob(chunks, { type: "video/webm" }), "snap.webm");
    el.textContent = translate("Собрать видео");
  };
  rec.start();
  const timer = setInterval(() => {
    const elapsed = (performance.now() - start) / 1000;
    if (rec.state === "inactive") {
      clearInterval(timer);
      return;
    }
    if (
      !canvas.isConnected ||
      id !== now ||
      (local && deck !== deckAtStart) ||
      elapsed >= video.length
    ) {
      clearInterval(timer);
      rec.stop();
      return;
    }
    el.textContent =
      `${translate("Завершить ·")} ` +
      Math.round((elapsed / video.length) * 100) +
      " %";
    drawFrame(local ? deck.el.currentTime : video.from + elapsed, canvas);
  }, 1000 / 24);
}
window.addEventListener("snap-ready", () =>
  Object.assign(actions, {
    lyrics: () => {
      tab = "lyrics";
      document.body.classList.remove("noRight");
      right();
      getLyrics();
    },
    lyricsBig: () => go("lyrics"),
    line: (i) => seek(lyrics.get(now).lines[i].s),
    full: () => {
      document.body.classList.toggle("full");
      win("full");
    },
    manual: () =>
      sheet(
        `<h2>${translate("Свой текст или LRC")}</h2><textarea rows="12" class="wide" id="manual" placeholder="${translate("[00:12.50] Первая строка")}">${esc(lyrics.get(now)?.text)}</textarea>${btn("saveLines", translate("Сохранить"), "primary pill wide")}`,
      ),
    saveLines: async () => {
      const text = $("#manual").value.trim();
      await store("lrc:" + now, text || null);
      stopCaptions();
      lyrics.delete(now);
      closeSheet();
      getLyrics();
    },
    studio: () => {
      Object.assign(video, cfg.studio || {});
      clipStarted = 0;
      video.from = Math.floor(pos);
      video.length = 15;
      go("studio");
    },
    vStyle: (k) => {
      video.style = +k;
      repaintStudio();
    },
    ratio: (k) => {
      video.ratio = +k;
      repaintStudio();
    },
    paint: (k) => {
      video.color = +k;
      repaintStudio();
    },
    videoFont: (k) => {
      video.font = +k;
      repaintStudio();
    },
    blurMode: (k) => {
      video.always = Boolean(+k);
      repaintStudio();
    },
    invert: () => {
      video.inverse = !video.inverse;
      repaintStudio();
    },
    clipPreview: () => {
      clipStarted = clipStarted ? 0 : performance.now();
    },
    clip: (k) => {
      if (k === "1") return chorus();
      if (k === "0") video.from = 0;
      video.length = [clipDuration(), 0, 15, 30, 60][k];
      repaintStudio();
    },
    record,
  }),
);

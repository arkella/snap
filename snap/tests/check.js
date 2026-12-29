if (window.top === window) {
  window.addEventListener("snap-entry", () => {
    authenticate = async () => null;
  });
  const issues = [],
    checks = [];
  const final = () =>
    window.ipc.postMessage(
      JSON.stringify({ id: 0, op: "report", args: { issues, checks } }),
    );
  window.addEventListener("error", (e) =>
    issues.push(e.message + " @ " + e.filename + ":" + e.lineno),
  );
  window.addEventListener("unhandledrejection", (e) =>
    issues.push(String(e.reason)),
  );
  setTimeout(() => {
    issues.push("timeout " + document.body?.innerText.slice(0, 200));
    final();
  }, 145000);
  let events = 0;
  window.addEventListener("message", (e) => {
    if (e.origin !== "https://w.soundcloud.com" || events++ > 12000) return;
    const m = JSON.parse(e.data);
    if (m.method === "playProgress") return;
    checks.push(
      m.method +
        " " +
        (m.method === "getCurrentSound"
          ? m.value?.policy + " " + m.value?.title
          : JSON.stringify(m.value)?.slice(0, 100)),
    );
  });
  window.addEventListener("snap-ready", async () => {
    const wait = (t) => new Promise((r) => setTimeout(r, t));
    function test(label, ok) {
      (ok ? checks : issues).push(label);
    }
    try {
      await wait(5000);
      test("home", document.querySelectorAll(".station").length >= 6);
      const began = performance.now();
      for (let n = 0; n < 10; n++) {
        actions.settings();
        actions.home();
      }
      checks.push("20 renders ms " + Math.round(performance.now() - began));
      await actions.lib("likes");
      test("likes", $(".collection"));
      actions.menu(ref(now));
      test("menu", $(".sheet .actions"));
      closeSheet();
      actions.sound();
      test("equalizer", $$(".eq label").length === 10);
      const pointer = (el, type, x = 1) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 1,
            button: 0,
            clientX: x,
          }),
        );
      pointer($(".sheet input[type=range]"), "pointerdown");
      pointer($("#popup"), "click", 520);
      test("drag does not close dialog", !$("#popup").hidden);
      pointer($("#popup"), "pointerdown", 520);
      pointer($("#popup"), "click", 521);
      test("intentional backdrop click", $("#popup").hidden);
      resizeLibrary(285, false);
      test(
        "grid stays intact",
        getComputedStyle(document.body).display === "grid",
      );
      test("resize", Math.abs($("#left").offsetWidth - 285) <= 1);
      test(
        "grip position",
        Math.abs(
          $("#sizer").getBoundingClientRect().left -
            $("#left").getBoundingClientRect().right,
        ) < 3,
      );
      resizeLibrary(72, false);
      test("collapse", $("#left").offsetWidth === 72);
      test(
        "seven cards at wide center",
        (() => {
          actions.home();
          return (
            $("#main").clientWidth < 1120 ||
            $$(".home .station").filter((el) => el.offsetWidth).length === 7
          );
        })(),
      );
      resizeLibrary(265, false);
      actions.fade();
      closeSheet();
      actions.profile();
      test(
        "avatar opens editor navigation",
        $(".profileCard") && $("[data-do=edit]"),
      );
      actions.edit();
      test("edit menu", !$("#edit").hidden);
      actions.design();
      test("guest design", $("#preview"));
      actions.home();
      $("#tools [data-do=avatar]").click();
      test(
        "account menu",
        !$("#avatarMenu").hidden &&
          $("#avatarMenu [data-do='section:messages']") &&
          $("#avatarMenu [data-do='section:notifications']") &&
          !$("#tools [data-do=settings]"),
      );
      $("#avatarMenu [data-do='hub:overview']").click();
      test(
        "library tabs",
        $$(".scTabs button").length === 8 && $("#avatarMenu").hidden,
      );
      test(
        "sign in",
        $("#enter").innerText.includes("SoundCloud") && $("#sitePanel").hidden,
      );
      actions.home();
      const doc = document.createElement("section");
      doc.innerHTML =
        '<a href="https://soundcloud.com/other">Someone else</a><div class="userNav"><a class="userNav__button" href="https://soundcloud.com/my-profile">Me</a></div><div class="soundList"><div class="sound"><a href="https://soundcloud.com/artist/song" class="soundTitle__title">Track</a></div></div>';
      document.body.appendChild(doc);
      test("signed-in header only", signedInLink(doc) === "my-profile");
      test("library card", visibleLikes(doc)[0]?.path === "/artist/song");
      doc.innerHTML +=
        '<main><h2>Mixed for me</h2><li><a href="https://soundcloud.com/discover/sets/a">Mix 1</a></li><li class="sound"><a href="https://soundcloud.com/artist/song">Song</a></li><li><a href="https://evil.invalid/foo/bar">Spam</a></li></main>';
      const cards = musicCards(doc, "/discover");
      test(
        "discover cards",
        cards.length === 2 &&
          cards[0].kind === "mix" &&
          cards[0].section === "Mixed for me" &&
          cards[1].kind === "track",
      );
      doc.innerHTML =
        '<main><li class="sound"><span class="sc-artwork"><i style="background-image:url(https://i1.sndcdn.com/artworks-test-large.jpg)"></i></span><a href="https://soundcloud.com/artist/sets/first">1337</a><a href="https://soundcloud.com/tags/music">Music</a></li></main>';
      const collectionCards = musicCards(doc, "/you/sets");
      doc.innerHTML =
        '<main><h2>More of what you like</h2><li><a href="https://soundcloud.com/a/b">A</a></li><h2>Recently Played</h2><li><a href="https://soundcloud.com/a/b">A</a></li></main>';
      test(
        "same track in two shelves",
        musicCards(doc, "/discover").length === 2,
      );
      test(
        "nested artwork and numeric title",
        collectionCards.length === 1 &&
          collectionCards[0].art.includes("test-large") &&
          collectionCards[0].title === "1337",
      );
      doc.innerHTML =
        '<div class="userNav"><a href="https://soundcloud.com/my-profile">Me</a></div><div class="notificationListItem"><a href="https://soundcloud.com/artist">Artist</a><p>started following you</p></div><div class="conversationListItem"><a href="https://soundcloud.com/messages/42">Artist</a><p class="conversationListItem__message">hi</p></div><div class="listenEngagement"><button class="sc-button-like"></button></div>';
      const fake = (type, extra = {}) =>
        siteAction(
          {
            type,
            handle: "my-profile",
            url: "https://soundcloud.com/artist/song",
            ...extra,
          },
          doc,
          { pathname: "/artist/song" },
        );
      test(
        "native notifications",
        (await fake("notifications")).items[0]?.name === "Artist",
      );
      test("native inbox", (await fake("messages")).items[0]?.body === "hi");
      test(
        "inbox redirect",
        (
          await siteAction(
            {
              type: "messages",
              handle: "my-profile",
              url: "https://soundcloud.com/messages",
            },
            doc,
            { pathname: "/messages/42" },
          )
        ).items[0]?.body === "hi",
      );
      const priv = document.createElement("section");
      priv.innerHTML =
        '<div class="userNav"><a href="https://soundcloud.com/my-profile">Me</a></div><div class="listenEngagement"><button class="sc-button-edit">Edit</button></div><div class="modal__modal"><input name="title"><label><input type="radio" name="p">Private</label><button>Save changes</button></div>';
      document.body.append(priv);
      const f = priv.querySelector(".modal__modal");
      f.querySelector("button").onclick = () => f.remove();
      const privacyResult = await siteAction(
        {
          type: "editSet",
          sharing: "private",
          handle: "my-profile",
          url: "https://soundcloud.com/my-profile/sets/test",
        },
        priv,
        { pathname: "/my-profile/sets/test" },
      );
      test(
        "private by label",
        privacyResult.done && f.querySelector("[type=radio]").checked,
      );
      priv.remove();
      const likeEl = doc.querySelector("button");
      likeEl.onclick = () => likeEl.classList.toggle("sc-button-selected");
      test(
        "like confirmation",
        (await fake("like", { value: true })).done &&
          likeEl.classList.contains("sc-button-selected"),
      );
      const checkLike = await fake("readLike", { value: true });
      test("read back like without toggle", checkLike.done && checkLike.liked);
      test(
        "wrong account blocked",
        await fake("like", { value: false, handle: "other" }).then(
          () => false,
          () => true,
        ),
      );
      const testProfile = document.createElement("section");
      document.body.append(testProfile);
      testProfile.innerHTML =
        '<div class="userNav"><a href="https://soundcloud.com/my-profile">Me</a></div><div class="profileHeader"><button class="sc-button-edit">Edit</button></div><div class="modal__modal"><input name="username"><input name="permalink"><input type="file"><button>Save changes</button></div>';
      const fakeForm = testProfile.querySelector(".modal__modal");
      fakeForm.querySelector("button").onclick = () => fakeForm.remove();
      const savedProfile = await siteAction(
        {
          type: "editProfile",
          handle: "my-profile",
          url: "https://soundcloud.com/my-profile",
          name: "Test user",
          newHandle: "new-profile",
          image: "data:image/jpeg;base64,QQ==",
        },
        testProfile,
        { pathname: "/my-profile" },
      );
      test(
        "edit name slug and avatar",
        savedProfile.done &&
          fakeForm.querySelector("[name=username]").value === "Test user" &&
          fakeForm.querySelector("[name=permalink]").value === "new-profile" &&
          fakeForm.querySelector("[type=file]").files.length === 1,
      );
      testProfile.remove();
      doc.querySelector(".listenEngagement").innerHTML =
        '<button class="sc-button-addtoset"></button>';
      doc.innerHTML +=
        '<div class="modal__modal"><input name="title"><input type="radio" value="private"><button>Save</button></div>';
      const box = doc.querySelector(".modal__modal");
      box.querySelector("button").onclick = () =>
        (box.innerHTML =
          '<li><a href="https://soundcloud.com/my-profile/sets/test">Test</a><button>Added</button></li>');
      const created = await fake("create", { title: "Test" });
      test("playlist confirmation", created.path === "/my-profile/sets/test");
      const setBtn = box.querySelector("button");
      setBtn.onclick = () =>
        (setBtn.textContent = setBtn.textContent === "Added" ? "Add" : "Added");
      test(
        "remove track from set",
        (await fake("remove", { path: created.path })).done &&
          setBtn.textContent === "Add",
      );
      test(
        "append track to set",
        (await fake("append", { path: created.path })).done &&
          setBtn.textContent === "Added",
      );
      doc.remove();
      actions.daily();
      test("daily page", view.page === "today" && shown.length > 0);
      actions.home();
      $("#wave").hidden = false;
      drawWave();
      actions.tune();
      test("wave settings", $$("[data-wave]").length === 6);
      closeSheet();
      actions.upNext();
      test("wave queue", $(".waveList .currentWave"));
      closeSheet();
      actions.exitWave();
      test("wave exit", $("#wave").hidden);
      const queryTrack = { title: "Моё лето", artist: "Дождь" };
      test(
        "title filter",
        scoreTrack(queryTrack, "мое лето", true) === 120 &&
          scoreTrack(queryTrack, "дождь", true) < 0,
      );
      queryTrack.title = "Дождь";
      test(
        "refresh updated titles",
        scoreTrack(queryTrack, "дождь", true) === 120,
      );
      const q = $("#query");
      q.value = "Меня зовут Василий";
      updateFinder();
      for (let i = 0; i < 60 && !finderItems.length; i++) await wait(150);
      test(
        "Cyrillic dropdown",
        tracks.get(finderItems[0])?.title.toLowerCase() ===
          q.value.toLowerCase(),
      );
      test("artwork", !!$(".hit img"));
      q.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }),
      );
      test("arrow keys", !!$(".marked"));
      q.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
      );
      test("escape closes search", $("#finder").hidden);
      await search("Smells Like Teen Spirit");
      test(
        "exact title first",
        tracks.get(shown[0])?.title.toLowerCase() === "smells like teen spirit",
      );
      rememberHit(shown[0]);
      q.value = "";
      updateFinder();
      test("history", finderItems[0] === shown[0]);
      actions.clearFind();
      test("clear history", finderItems.length === 0);
      dismissFinder();
      actions.home();
      test("isolated logout", await call("browserClear"));
      const site = await Promise.race([
        panel("Вход в SoundCloud"),
        wait(16000),
      ]);
      test("SoundCloud sign-in page " + site, site === "qa:signin");
      test("dismiss login session", await call("browserClear"));
      const controlsCheck = call("browserScan", {
        url: "https://soundcloud.com/odesza/a-moment-apart",
      });
      const publicPage = await Promise.race([
        call("browserScan", { url: "https://soundcloud.com/odesza/likes" }),
        wait(15500),
      ]);
      test(
        "SoundCloud public collection " + JSON.stringify(publicPage),
        /^qa:tracks [1-9]/.test(publicPage),
      );
      const controlsResult = await Promise.race([controlsCheck, wait(10000)]);
      test(
        "Public controls " + JSON.stringify(controlsResult),
        controlsResult === "qa:like and more",
      );
      const taskResult = await Promise.race([
        call("browserTask", {
          url: "https://soundcloud.com/odesza/a-moment-apart",
          type: "probeControls",
          handle: "qa",
        }),
        wait(16500),
      ]);
      test(
        "isolated task " + JSON.stringify(taskResult),
        taskResult === "qa:task ready",
      );
      const lyricsCheck = lyricsLookup({
        title: "Love Sosa",
        artist: "ChiefKeef",
        seconds: 246,
      }).catch((e) => ({ error: e.message }));
      const origPlayerEvent = window.snapPlayerEvent;
      const guestProfile = me;
      me = { id: "qa", name: "QA", handle: "qa-public", site: true };
      let requiresLogin = false;
      window.snapPlayerEvent = (id, data) => {
        if (data.method === "error" && data.value === "login")
          requiresLogin = true;
        origPlayerEvent(id, data);
      };
      volume(0);
      queue = [];
      await play(start[0]);
      for (let i = 0; i < 96 && pos < 0.25; i++) await wait(250);
      test(
        "site playback " + (iframe?.signed ? "native" : "fallback") + " " + pos,
        playing && pos > 0 && (iframe?.signed || requiresLogin),
      );
      stopAudio();
      discardStage();
      me = guestProfile;
      window.snapPlayerEvent = origPlayerEvent;
      const textCheck = await lyricsCheck;
      test(
        "LRCLIB Love Sosa " + (textCheck?.error || ""),
        !!(textCheck?.synced || textCheck?.plain),
      );

      const guest = state;
      state = structuredClone(state);
      state.previewLikes = [];
      state.likes = [];
      state.lists = [];
      state.hiddenSets = [];
      me = { id: "qa", name: "Тест", handle: "test", site: true };
      const item = {
        id: start[1],
        kind: "track",
        title: tracks.get(start[1]).title,
        section: "Daily Drops",
      };
      const invokeSite = withSite;
      try {
        let complete;
        withSite = () => new Promise((resolve) => (complete = resolve));
        const first = like(start[3]);
        test("immediate cloud like", state.likes.includes(start[3]));
        const second = like(start[3]);
        test("immediate second toggle", !state.likes.includes(start[3]));
        const finish = complete;
        finish({ done: true });
        await wait(5);
        complete({ done: true });
        await Promise.all([first, second]);
        test(
          "ordered like writes",
          !state.likes.includes(start[3]) && complete !== finish,
        );
        withSite = async () => {
          throw Error("unavailable");
        };
        await like(start[3]);
        test("failed like rollback", !state.likes.includes(start[3]));
      } finally {
        withSite = invokeSite;
      }
      const set = {
        id: "https://soundcloud.com/test/sets/first",
        kind: "set",
        title: "Test",
      };
      mergeSection("likes", [item]);
      mergeSection("likes", [item]);
      mergeSection("sets", [set]);
      mergeSection("sets", [set]);
      mergeSection("history", [item]);
      mergeSection("discover", [item]);
      mergeSection("following", [
        { kind: "artist", id: "https://soundcloud.com/test", title: "Artist" },
      ]);
      test(
        "library merge",
        state.likes.filter((i) => i === item.id).length === 1 &&
          state.lists.filter((l) => l.url === set.id).length === 1 &&
          libraryItems("history").some((c) => c.id === item.id),
      );
      state.likes = state.likes.filter((i) => i !== item.id);
      mergeSection("likes", [item]);
      test("local removal retained", !state.likes.includes(item.id));
      test(
        "personal sections",
        personalShelves().includes("Daily Drops") &&
          !personalShelves().includes("artistLikes"),
      );
      sidebar();
      test("artist sidebar", !!$("#left [data-do^='artist:']"));
      const perf = artistData("https://soundcloud.com/test");
      perf.top = start;
      perf.latest = start;
      perf.updated = Date.now();
      openArtist(perf.id);
      test("artist top 5", $$(".singerSong.row").length === 5);
      actions.expandSongs();
      test(
        "expand songs",
        $$(".singerSong.row").length === Math.min(start.length, 35),
      );
      actions.aTab("new");
      test("artist new", !!$(".singerSong.row"));
      actions.home();
      catalog = {};
      me = await call("publicProfile", { handle: "odesza" });
      test("public profile", me.preview && me.name === "ODESZA");
      actions.profile();
      test("profile", $(".profileCard"));
      actions.design();
      test("design", $("#preview"));
      actions.shape(2);
      actions.layout(2);
      test("profile edit", $(".mode2"));
      actions.badges();
      test("35 badges", $$("button.badge").length === 35);
      recordTime(605);
      test("streak", streak() > 0);
      me = null;
      state = guest;
      actions.home();
      await like(start[2]);
      test("like", state.likes.includes(start[2]));
      await like(start[2]);
      await put(null, [start[0]], "TEST");
      await lib(state.lists[0].key);
      test("playlist", $$(".track").length === 1);
      const sample = state.lists[0];
      sample.title = "Your Mix 11";
      state.mixOpen = false;
      sidebar();
      test("mix folder", !!$("#left [data-do='lib:mixFolder']"));
      await lib("mixFolder");
      const side = $("#left [data-do='lib:" + sample.key + "']");
      side.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
      test(
        "right click menu",
        !$("#listMenu").hidden && $("#listMenu button[data-do=listPin]"),
      );
      $("#listMenu [data-do=listPin]").click();
      test(
        "pin below likes",
        $$("#left .row")[1].dataset.do === "lib:" + sample.key,
      );
      actions.listMore();
      test("more menu", !!$(".prefSwitch"));
      closeSheet();
      actions.listEdit();
      $("#listName").value = "Edited";
      $("#listInfo").value = "Description";
      await actions.saveDetails("", $("#popup [data-do=saveDetails]"));
      test(
        "rename",
        sample.title === "Edited" && sample.description === "Description",
      );
      actions.listDownload();
      test("offline menu", !!$(".downloadChoice"));
      closeSheet();
      $("#left [data-do='lib:" + sample.key + "']").dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true }),
      );
      const remove = $("#listMenu [data-do=listRemove]");
      remove.click();
      remove.click();
      test("confirm removal", !state.lists.includes(sample));
      $("#undoStack button").click();
      test("undo removal", state.lists.includes(sample));
      state.lists.shift();
      lyrics.set(now, {
        lines: parseLines("[00:01.00] A\n[00:04.30] B", 10),
        text: "A",
        synced: true,
      });
      lyrics.get(now).automatic = true;
      test("Whisper badge", lyricView(false).includes("AI Subtitles"));
      lyrics.get(now).automatic = false;
      test(
        "manual lyrics unmarked",
        !lyricView(false).includes("AI Subtitles"),
      );
      actions.lyricsBig();
      test("LRC", lineAt(5) === 1);
      actions.studio();
      test("editor", $("#screen")?.width > 100);
      actions.ratio(6);
      actions.vStyle(3);
      actions.paint(4);
      test(
        "21:9",
        Math.abs($("#screen").width / $("#screen").height - 21 / 9) < 0.02,
      );
      test("karaoke", video.style === 3);
      const download = saveFile;
      let movieBlob;
      saveFile = (b) => (movieBlob = b);
      video.length = 1;
      await record(null, $('[data-do="record"]'));
      for (let i = 0; i < 45 && !movieBlob; i++) await wait(100);
      test("WebM output", movieBlob?.size > 300);
      if (movieBlob) checks.push("WebM bytes " + movieBlob.size);
      saveFile = download;
      actions.ratio(0);
      actions.vStyle(0);
      actions.paint(0);

      actions.home();
      volume(0);
      const song = start.find((x) => x.includes("shelter"));
      const until = async (fn, ms = 8000) => {
        const end = performance.now() + ms;
        while (performance.now() < end && !fn()) await wait(45);
        return fn();
      };
      queue = [start.find((x) => x.includes("flume")) || start[1]];
      const before = performance.now();
      await play(song);
      test("real playback", await until(() => playing && pos > 0));
      checks.push("cold ms " + Math.round(performance.now() - before));
      await wait(1100);
      cfg.audio = { ...defaults(), speed: 1.15, bass: 7 };
      applyAudio();
      await wait(300);
      checks.push("actual audio " + JSON.stringify(liveFx));
      test(
        "widget EQ and speed",
        liveFx?.eq && liveFx.rate === 1.15 && liveFx.bass === 7,
      );
      cfg.audio = defaults();
      applyAudio();
      for (let j = 0; j < 2; j++) {
        $("#controls [data-do=toggle]").click();
        const at = pos;
        await wait(600);
        test(
          "paused " + j,
          !playing &&
            !starting &&
            pos === at &&
            $("#controls [data-do=toggle]").title === "Воспроизвести",
        );
        $("#controls [data-do=toggle]").click();
        test(
          "resumed " + j,
          await until(() => playing && pos > at + 0.1, 3000),
        );
      }
      test("one queued player", await until(() => staged?.ready, 5000));
      const nextAt = performance.now();
      actions.next();
      widget("getCurrentSound");
      test("queued track", await until(() => playing && pos > 0));
      checks.push("queued ms " + Math.round(performance.now() - nextAt));
      for (const id of [start[1], start[2], start[4]]) {
        stageNext(id, 0);
        await until(() => staged?.id === id && staged.ready, 5000);
        const startTime = performance.now();
        await play(id);
        widget("getCurrentSound");
        await until(() => playing && pos > 0, 5800);
        test(
          "started or player fallback " + id,
          playing || (!starting && !!$("#stream.waiting [data-do=widgetSite]")),
        );
        checks.push(
          "time " +
            id +
            " " +
            Math.round(performance.now() - startTime) +
            " " +
            pos,
        );
      }
      stopAudio();
      discardStage();
      graph();
      test("audio graph", fx.eq.length === 13);
      let buf = new ArrayBuffer(44100 * 4 + 44),
        dv = new DataView(buf);
      function word(i, t) {
        for (let j = 0; j < t.length; j++) dv.setUint8(i + j, t.charCodeAt(j));
      }
      word(0, "RIFF");
      dv.setUint32(4, buf.byteLength - 8, true);
      word(8, "WAVEfmt ");
      dv.setUint32(16, 16, true);
      dv.setUint16(20, 1, true);
      dv.setUint16(22, 1, true);
      dv.setUint32(24, 44100, true);
      dv.setUint32(28, 88200, true);
      dv.setUint16(32, 2, true);
      dv.setUint16(34, 16, true);
      word(36, "data");
      dv.setUint32(40, buf.byteLength - 44, true);
      const id = "file:qa";
      await store(id, new Blob([buf], { type: "audio/wav" }));
      ingest([{ id, local: true, artist: "test", title: "test" }]);
      cfg.fade = 0;
      await play(id);
      await wait(850);
      test("local wav", pos > 0 && playing);
      actions.toggle();
      await wait(200);
      test("local pause", !playing);
      actions.toggle();
      await wait(240);
      test("local resume", playing);
      seek(1);
      actions.preset(2);
      test("EQ preset", cfg.audio.bass === 8);
      const result = await decodeFX(await encodeFX("Тест", cfg.audio));
      test("SC1", result[0] === "Тест" && result[1].bass === 8);
      closeSheet();
      const id2 = "file:qa2";
      await store(id2, new Blob([buf], { type: "audio/wav" }));
      ingest([{ id: id2, local: true, artist: "test", title: "second" }]);
      queue = [id2];
      state.transitions = { [id + "|" + id2]: { curve: 2, fade: 0.5 } };
      seek(1.48);
      await wait(750);
      test("crossfade", now === id2 && playing);
      stopAudio();
      delete state.transitions;
      await store(id2, null);
      await store(id, null);
      now = start[0];
      state.history = state.history.filter((x) => x !== id && x !== id2);
      await flush();
    } catch (e) {
      issues.push(e.stack);
    }
    final();
  });
}

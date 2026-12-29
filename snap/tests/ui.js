// Local DOM fixtures only. No account access. Playback fixtures contain silence only.
window.addEventListener("snap-entry", () => {
  // No speculative network access from the fixture profile.
  canPrefetch = () => false;
  const entry = authenticate;
  authenticate = async () => {
    cfg.rememberSession = true;
    cfg.lastAccount = { handle: "test", name: "Test" };
    const signed = await entry();
    window.savedEntry =
      signed.profile.handle === "test" && $("#welcome").hidden;
    delete cfg.rememberSession;
    delete cfg.lastAccount;
    return null;
  };
});
window.addEventListener("snap-ready", async () => {
  const issues = [],
    checks = [],
    test = (s, ok) => (ok ? checks : issues).push(s);
  const final = () =>
    window.ipc.postMessage(
      JSON.stringify({ id: 0, op: "report", args: { issues, checks } }),
    );
  try {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const logo = $("#launch .wordmark");
    test(
      "launch snap with dot",
      logo?.textContent === "snap." && logo.children.length === 5,
    );
    test(
      "launch stagger",
      reducedMotion() || logo?.getAnimations({ subtree: true }).length === 5,
    );
    await wait(100);
    test("cached account skips login", window.savedEntry);
    actions.connection();
    test(
      "network dialog",
      $("#connection").open && !!$("#copyDomains").onclick,
    );
    $("#connection").close();
    const root = await navigator.storage.getDirectory();
    const snapTest = await root.getDirectoryHandle("snap-network-qa", {
      create: true,
    });
    const lists = await snapTest.getDirectoryHandle("lists", { create: true });
    await lists.getFileHandle("list-general.txt", { create: true });
    const userList = await lists.getFileHandle("list-general-user.txt", {
      create: true,
    });
    const stream = await userList.createWritable();
    const previous = "# пример\r\nkeep.example\r\nSOUNDCLOUD.com";
    await stream.write(previous);
    await stream.close();
    await configureDomains(snapTest);
    const updated = await (await userList.getFile()).text();
    test(
      "user list preserved",
      updated.startsWith(previous + "\r\n") && !missingDomains(updated).length,
    );
    await configureDomains(lists);
    test(
      "domain integration idempotent",
      updated === (await (await userList.getFile()).text()) &&
        !updated.includes("soundcloud.com"),
    );
    test(
      "native picker available",
      typeof window.showDirectoryPicker === "function",
    );
    test(
      "image deduplication",
      (() => {
        const before = warmImages.size;
        prefetchArt("https://i1.sndcdn.com/artworks-qa-large.jpg");
        prefetchArt("https://i1.sndcdn.com/artworks-qa-t500x500.jpg");
        prefetchArt("https://example.org/image");
        const added = warmImages.size - before;
        warmImages.clear();
        return added === 1;
      })(),
    );
    const request = requestSite;
    try {
      const snapshot = (...ids) => ({
        handle: "test",
        complete: true,
        tracks: ids.map((id) => ({ id })),
      });
      let replies = [snapshot("a"), snapshot("a", "b")];
      requestSite = async () => replies.shift();
      const scan = await scanLibrary("test", ["a", "b"]);
      test("partial list retried", scan.tracks.length === 2);
      replies = [snapshot("b"), snapshot("a")];
      test(
        "inconsistent list preserved",
        !(await scanLibrary("test", ["a", "b"])).complete,
      );
    } finally {
      requestSite = request;
    }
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
      '<main><li class="sound"><div class="commentForm"><span class="sc-artwork" style="background-image:url(https://i1.sndcdn.com/avatars-user-large.jpg)"></span></div><a href="https://soundcloud.com/artist/song">Song</a></li></main>';
    test(
      "never use comment avatars",
      musicCards(doc, "/artist/tracks")[0].art === "",
    );
    doc
      .querySelector(".sound")
      .insertAdjacentHTML(
        "beforeend",
        '<span class="sc-artwork" style="background-image:url(https://i1.sndcdn.com/artworks-song-large.jpg)"></span>',
      );
    test(
      "track artwork",
      musicCards(doc, "/artist/tracks")[0].art.endsWith(
        "artworks-song-large.jpg",
      ),
    );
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
    const nested = document.implementation.createHTMLDocument();
    nested.body.innerHTML =
      '<main><aside><button aria-label="Like"></button></aside><button aria-label="Unlike"></button></main>';
    for (const b of nested.querySelectorAll("button"))
      b.getClientRects = () => [{}];
    const fakeDoc = {
      querySelector: (s) =>
        s.includes("webiIframe") ? { contentDocument: nested } : null,
    };
    test(
      "nested player excludes recommendations",
      actionLabel(trackControl(fakeDoc, /^(?:like|unlike)$/i)) === "Unlike",
    );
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
      '<div role="dialog" hidden><input name="title"></div><div class="modal__modal"><div class="addToPlaylist"><input type="text"><input type="text"><input type="radio" name="visibility" value="public" checked><input type="radio" name="visibility" value="private"><button>Save</button></div></div>';
    const box = doc.querySelector(".modal__modal");
    const selectedPrivate = box.querySelector("[value=private]"),
      newTitle = box.querySelector("input");
    box.querySelector("button").onclick = () =>
      (box.innerHTML =
        '<li><a href="https://soundcloud.com/my-profile/sets/test">Test</a><button>Added</button></li>');
    const created = await fake("create", { title: "Test" });
    test(
      "private by default",
      selectedPrivate.checked && newTitle.value === "Test",
    );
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
      let writes = 0,
        reads = 0;
      withSite = async (callback) =>
        callback(async (type, id, args) => {
          if (type === "like") {
            writes++;
            return { done: true };
          }
          reads++;
          return { done: true, liked: reads > 1 };
        });
      await like(start[3]);
      test(
        "retry only on explicit conflicting like",
        state.likes.includes(start[3]) && writes === 2 && reads === 2,
      );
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
    test(
      "daily alternates",
      calendarVariant(new Date(2026, 11, 31)) !==
        calendarVariant(new Date(2027, 0, 1)),
    );
    test(
      "inline icons",
      !!document.getElementById("snap-i-play") && !!$("#nav use"),
    );
    test(
      "window width",
      $("#shell").getBoundingClientRect().right <= innerWidth + 1,
    );
    const beforeWarm = now;
    canPrefetch = () => true;
    const originalFrame = siteFrame,
      oldQueue = queue;
    try {
      const fakeViews = [];
      siteFrame = (id) => {
        const el = {
          signed: true,
          target: "mock" + fakeViews.length,
          removed: false,
          remove() {
            this.removed = true;
          },
        };
        fakeViews.push(el);
        return el;
      };
      now = start[1];
      queue = [start[2]];
      stageNext(now, 0);
      await wait(50);
      test(
        "startup warms current silently",
        staged?.id === now && !playing && !desired,
      );
      discardStage();
      fakeViews.length = 0;
      stageNext(queue[0], 0);
      await wait(50);
      stageNext(start[3], 0);
      await wait(50);
      if (reserved)
        window.snapPlayerEvent(reserved.el.target, { method: "ready" });
      test(
        "queue survives hover",
        reserved?.id === start[2] &&
          reserved.ready &&
          staged?.id === start[3] &&
          !fakeViews[0]?.removed,
      );
      discardStage();
      test(
        "warm views released",
        fakeViews.length === 2 && fakeViews.every((el) => el.removed),
      );
      const pad = document.createElement("section");
      pad.style.cssText =
        "position:fixed;inset:0;z-index:2147483647;background:var(--bg)";
      const card = document.createElement("div");
      card.className = "playlistTile";
      card.style.cssText =
        "position:absolute;left:300px;top:200px;width:150px;height:150px";
      const fixture = state.lists[0];
      const savedIds = fixture.ids;
      fixture.ids = [start[3], start[4]];
      card.innerHTML =
        btn("lib:" + fixture.key, "QA", "tileOpen") +
        btn("listenList:" + fixture.key, "QA", "tilePlay");
      card.querySelector(".tileOpen").style.cssText = "height:100%;width:100%";
      pad.appendChild(card);
      document.body.appendChild(pad);
      const realArt = prioritizeArt,
        requestedArt = [];
      const realCall = call;
      prioritizeArt = (ids) => requestedArt.push(ids);
      const at = async (delta) => {
        const box = card.getBoundingClientRect();
        document.dispatchEvent(
          new PointerEvent("pointermove", {
            pointerType: "mouse",
            clientX: box.left - delta,
            clientY: box.top + 40,
          }),
        );
        await wait(425);
      };
      try {
        queue = [start[2], start[4], start[5], start[6], start[7], start[0]];
        cfg.repeat = 0;
        planAhead();
        await wait(250);
        test(
          "queue priority next five",
          JSON.stringify(requestedArt[0]) ===
            JSON.stringify([now, ...queue.slice(0, 5)]),
        );
        test("queue player kept separately", reserved?.id === queue[0]);
        await at(approachRadius + 7);
        test("outside radius stays cold", !staged);
        await at(approachRadius - 4);
        const first = staged;
        test(
          "before hover first playlist track",
          first?.id === start[3] &&
            requestedArt.some((ids) => ids[0] === start[3]) &&
            !desired,
        );
        await at(-20);
        test(
          "cover and control share a player",
          nearby?.el === card && staged === first,
        );
        await at(2 * approachRadius);
        test("inside outer ring retains player", !!first && first === staged);
        await at(leaveRadius + 4);
        test(
          "leaving outer ring closes only pointer player",
          first?.el.removed && !staged && reserved?.id === queue[0],
        );
        card.className = "track";
        card.dataset.ref = ref(start[0]);
        card.innerHTML = "";
        await at(12);
        test(
          "near track stages its own player",
          !!staged && staged.id === start[0],
        );
        const warmed = staged?.el;
        test("prepared frame exists", !!warmed);
        if (warmed) {
          embed(start[0]);
          resetProximity();
          test(
            "click reuses warm player",
            iframe === warmed && !warmed.removed,
          );
          call = async () => null;
          stopAudio();
        }
        const url = "https://soundcloud.com/test/sets/fixture";
        card.className = "playlistTile";
        card.innerHTML = btn("listenCard:" + ref(url), "QA", "tilePlay");
        const actionsSeen = [];
        let complete;
        call = (op, args) => {
          actionsSeen.push(op);
          if (op === "browserScan") {
            serial++;
            return new Promise((ok) => (complete = ok));
          }
          return Promise.resolve(null);
        };
        await at(10);
        if (complete) {
          window.snapPreview(serial, {
            handle: "test",
            tracks: [{ kind: "track", id: start[3] }],
          });
          await wait(60);
          test("first scan preview warms player", staged?.id === start[3]);
          const joined = readCollection(url);
          resetProximity();
          complete({
            handle: "test",
            complete: true,
            tracks: [{ kind: "track", id: start[3] }],
          });
          test(
            "click adopts scan",
            (await joined)[0]?.id === start[3] &&
              actionsSeen.join() === "browserScan",
          );
          await at(12);
          await at(leaveRadius + 4);
          complete({
            handle: "test",
            complete: true,
            tracks: [{ kind: "track", id: start[3] }],
          });
          await wait(40);
          test(
            "cancelled scan cannot restage",
            actionsSeen.includes("browserClose") && !staged,
          );
        } else test("uncached playlist lookup", false);
      } finally {
        resetProximity();
        discardStage();
        fixture.ids = savedIds;
        prioritizeArt = realArt;
        call = realCall;
        pad.remove();
      }
    } finally {
      discardStage();
      now = beforeWarm;
      canPrefetch = () => false;
      siteFrame = originalFrame;
      queue = oldQueue;
    }
    const realListPlay = playList,
      originalView = view,
      realMode = searchMode;
    try {
      const fixture = state.lists[0];
      fixture.ids = [start[1], start[3]];
      const plays = [];
      playList = (ids, index) => plays.push(ids[index]);
      render();
      const album = $(".albumStrip .playlistTile");
      test(
        "playlist two buttons",
        !!album?.querySelector(".tileOpen") &&
          !!album?.querySelector(".tilePlay"),
      );
      const station = $(".stations .station");
      test(
        "station separate play",
        !!station.querySelector('[data-do^="listenRadio:"]') &&
          !!station.querySelector('[data-do^="radio:"]'),
      );
      const samples = document.createElement("section");
      samples.innerHTML = shelf(
        "Mix",
        [
          { ...item, action: "radio:" + ref(item.id) },
          item,
          { ...item, kind: "set" },
        ],
        true,
      );
      test(
        "lower shelves play",
        samples.querySelectorAll(".tilePlay").length === 3,
      );
      for (const [name, node] of [
        ["quick", $(".quick .playlistTile")],
        ["album", album],
        ["radio", station],
      ]) {
        const control = node.querySelector(".tilePlay");
        const rect = control.getBoundingClientRect();
        const face = node.querySelector(".tile,.art").getBoundingClientRect();
        test(
          name + " round play bounds",
          rect.width >= 30 &&
            Math.abs(rect.width - rect.height) < 1 &&
            rect.right <= node.getBoundingClientRect().right &&
            rect.bottom <= face.bottom + 1 &&
            rect.top >= face.top - 1,
        );
        const symbol = control.querySelector("svg").getBoundingClientRect();
        test(
          name + " centered icon",
          symbol.width > 9 &&
            Math.abs(symbol.x + symbol.width / 2 - rect.x - rect.width / 2) <
              2 &&
            Math.abs(symbol.y + symbol.height / 2 - rect.y - rect.height / 2) <
              2,
        );
      }
      const stationPlay = station.querySelector(".tilePlay");
      playingCard = stationPlay.dataset.do;
      playing = true;
      syncCardButtons();
      test(
        "active station stays visible",
        getComputedStyle(stationPlay).opacity === "1" &&
          getComputedStyle(stationPlay).pointerEvents === "auto" &&
          !!stationPlay.querySelector('use[href="#snap-i-pause"]'),
      );
      playing = false;
      playingCard = "";
      syncCardButtons();
      album.querySelector(".tilePlay").click();
      test(
        "play without navigating",
        plays[0] === start[1] && view === originalView,
      );
      const oldStage = stageNext;
      stageNext = () => {};
      try {
        nearby = { el: album, id: fixture.ids[0] };
        let disposed = false;
        staged = {
          intent: nearby,
          id: fixture.ids[0],
          el: {
            remove() {
              disposed = true;
            },
          },
        };
        album.querySelector(".tileOpen").click();
        test(
          "opening playlist retains first player",
          !disposed && staged?.id === fixture.ids[0] && !staged.intent,
        );
        discardHover();
        test(
          "open without playing",
          view.key === fixture.key && plays.length === 1,
        );
        searchMode = "local";
        const query = $("#query");
        query.focus();
        query.value = "song";
        updateFinder();
        const key = new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        });
        query.dispatchEvent(key);
        test(
          "enter opens search not flow",
          key.defaultPrevented &&
            view.page === "search" &&
            view.title === "song" &&
            !$("#search button:not([type=button])"),
        );
        query.value = "";
      } finally {
        stageNext = oldStage;
      }
    } finally {
      searchMode = realMode;
      view = originalView;
      playList = realListPlay;
      render();
    }
    test("clean search", !$("#search #radio, #search kbd") && !!$("#mag"));
    {
      const currentView = view,
        currentTrack = now,
        original = uiLanguage;
      const title = tracks.get(now).title;
      try {
        view = { page: "settings" };
        render();
        changeLanguage("ru");
        $('[data-do="language:en"]').click();
        test(
          "English switch and persistence",
          $("#main .pageTitle").textContent === "Settings" &&
            document.documentElement.lang === "en" &&
            JSON.parse(localStorage.settings).language === "en" &&
            $(".languageSwitch [aria-pressed=true]").textContent === "en",
        );
        test(
          "English settings labels",
          !/[а-яё]/i.test($("#main").textContent.replace(me?.name || "", "")),
        );
        test(
          "English shell, player and profile menu",
          $("#query").placeholder === "What do you want to play?" &&
            $("#seek").getAttribute("aria-label") === "Seek" &&
            $("#avatarMenu").textContent.includes("Settings") &&
            $("#controls [data-do=next]").title === "Next" &&
            $("#enter").textContent.includes("Sign in"),
        );
        test(
          "English counts and flow",
          count(1) === "1 track" &&
            count(21) === "21 tracks" &&
            heroes(start).includes("MY FLOW"),
        );
        test(
          "switch preserves title and current track",
          now === currentTrack && tracks.get(now).title === title,
        );
        test(
          "localized navigation and user playlist names",
          pageHeading({ titleKey: "Нравится" }) === "Liked songs" &&
            pageHeading({ titleKey: "Радио ·", titleSuffix: " Музыка" }) ===
              "Radio · Музыка" &&
            pageHeading({ title: "Музыка" }) === "Музыка",
        );
        const sw = $(".languageSwitch");
        test(
          "language switch fits settings",
          sw.scrollWidth <= sw.clientWidth + 1 &&
            sw.getBoundingClientRect().right <=
              $("#main").getBoundingClientRect().right,
        );
        test(
          "English profile and achievements",
          profile().includes("Most played") &&
            badges().includes("Achievements"),
        );
        tune();
        test(
          "English flow filter keeps stored values",
          $('[data-wave=language] option[value="Русский"]')?.textContent ===
            "Russian",
        );
        closeSheet();
        soundSheet();
        test(
          "English equalizer",
          $("#popup").textContent.includes("Clean bass") &&
            $("#popup").textContent.includes("Speed"),
        );
        closeSheet();
        actions.connection();
        test(
          "English connection dialog",
          $("#connection h2").textContent === "SoundCloud connection" &&
            $("#setDomains").textContent === "Select Zapret folder",
        );
        $("#connection").close();
        $('[data-do="language:ru"]').click();
        test(
          "Russian restored",
          $("#main .pageTitle").textContent === "Настройки" &&
            $("#query").placeholder === "Что хочешь включить?" &&
            $("#seek").getAttribute("aria-label") === "Перемотка",
        );
      } finally {
        changeLanguage(original);
        view = currentView;
        render();
      }
    }
    {
      const vol = $("#vol"),
        seekBar = $("#seek"),
        before = cfg.volume;
      volume(0.2);
      const speaker = $("#extras [data-do=mute] use");
      for (let i = 1; i <= 88; i++) {
        vol.value = i / 100;
        vol.dispatchEvent(new Event("input", { bubbles: true }));
      }
      test(
        "volume updates without rebuilding the speaker",
        speaker === $("#extras [data-do=mute] use") &&
          vol.style.getPropertyValue("--pct") === "88%" &&
          JSON.parse(localStorage.settings).volume === 0.2,
      );
      vol.dispatchEvent(new Event("change"));
      footer();
      test(
        "volume survives footer refresh",
        vol === $("#vol") && JSON.parse(localStorage.settings).volume === 0.88,
      );
      volume(before ?? 0.55);
      test(
        "larger slider hit areas",
        [vol, seekBar].every(
          (r) => parseFloat(getComputedStyle(r).height) >= 18,
        ),
      );
      seekBar.max = 100;
      seekBar.value = 42.25;
      seekBar.dispatchEvent(new Event("input"));
      timeline();
      test(
        "seek drag wins over player updates",
        +seekBar.value === 42.25 && $("#pos").textContent === "0:42",
      );
      seekBar.dispatchEvent(new Event("pointercancel"));
      test("seek cancellation", !dragSeek);
      const oldWidget = widget,
        oldFrame = iframe;
      let sent = [];
      try {
        iframe = { signed: true };
        widget = (method, v) => {
          if (method === "setVolume") sent.push(v);
        };
        for (let i = 1; i <= 95; i++) volume(i / 100, true);
        test(
          "volume input burst queued once",
          sent.length === 0 && volumeFrame && +vol.value === 0.95,
        );
        await wait(100);
        test(
          "volume burst sends latest value",
          sent.length === 1 && sent[0] === 48,
        );
        volume(0, true);
        test("mute bypasses batching", sent.at(-1) === 0);
      } finally {
        iframe = oldFrame;
        widget = oldWidget;
        volume(before ?? 0.55);
      }
      if (!deck && !playing) {
        displaySample(3, 1000);
        const half = displayPosition(1500);
        displaySample(3, 1700);
        test(
          "smooth progress, repeated samples and buffering cap",
          half > 3 &&
            half < 4 &&
            displayPosition(3100) === 4 &&
            sampleTime === 1000,
        );
        resetDisplayClock();
        const beforePos = pos;
        const beforeSec = tracks.get(now).seconds;
        const positions = new Set();
        const observer = new MutationObserver(() =>
          positions.add(+seekBar.value),
        );
        observer.observe(seekBar, {
          attributes: true,
          attributeFilter: ["style"],
        });
        try {
          tracks.get(now).seconds = 60;
          playing = true;
          pos = 2;
          displaySample(pos, performance.now());
          await wait(260);
          test(
            "WebView paints between progress messages",
            positions.size > 1 && +seekBar.value > 2 && pos === 2,
          );
        } finally {
          observer.disconnect();
          playing = false;
          pos = beforePos;
          tracks.get(now).seconds = beforeSec;
          resetDisplayClock();
          timeline();
        }
      }
    }
    const beforeVolume = cfg.volume;
    volume(0);
    test("mute icon", !!$('[data-do="mute"] use[href="#snap-i-volume-x"]'));
    $("#vol").value = 0.4;
    $("#vol").dispatchEvent(new Event("input"));
    test(
      "drag restores speaker",
      !!$('[data-do="mute"] use[href="#snap-i-volume-2"]') &&
        outputLevel() === 0.2,
    );
    volume(1);
    test("master headroom", outputLevel() === 0.5);
    volume(beforeVolume ?? 0.55);
    const prevWidget = widget;
    try {
      const calls = [];
      widget = (method) => calls.push(method);
      iframe = { signed: true, remove() {} };
      desired = true;
      starting = true;
      widgetReady = true;
      actions.toggle();
      playerMessage("play", { currentPosition: 50 });
      playerMessage("playProgress", { currentPosition: 500 });
      test(
        "pause blocks late playback",
        !desired &&
          !playing &&
          !starting &&
          calls.filter((m) => m === "pause").length >= 2,
      );
      stopAudio();
    } finally {
      widget = prevWidget;
    }
    const originalPlay = play,
      oldRepeat = cfg.repeat,
      oldPast = past,
      oldNow = now,
      oldSeconds = tracks.get(start[1]).seconds;
    const played = [];
    try {
      play = (id, fade, remember, restart) => {
        played.push([id, restart]);
      };
      const issueEnd = () => {
        iframe = { remove() {} };
        desired = playing = true;
        starting = awaitingPlay = false;
        pos = tracks.get(now).seconds = 61;
      };
      now = start[1];
      queue = [start[2], start[3]];
      past = [];
      cfg.repeat = 0;
      issueEnd();
      pos = 0;
      playing = false;
      starting = awaitingPlay = true;
      playerMessage("finish");
      test(
        "no skip on empty finish",
        played.length === 0 && queue[0] === start[2] && !playing,
      );
      issueEnd();
      pos = 0.25;
      playerMessage("finish");
      test(
        "no skip on early finish",
        played.length === 0 && queue.length === 2,
      );
      issueEnd();
      playerMessage("pause", { currentPosition: 61000 });
      playerMessage("finish");
      playerMessage("finish");
      await wait(240);
      test(
        "pause then finish advances once",
        played.length === 1 &&
          played[0][0] === start[2] &&
          queue[0] === start[3],
      );
      issueEnd();
      cfg.repeat = 2;
      playerMessage("pause", { currentPosition: 60950 });
      await wait(300);
      test(
        "terminal pause repeats one",
        played[1]?.[0] === now && played[1][1] && queue.length === 1,
      );
      cfg.repeat = 1;
      issueEnd();
      queue = [];
      past = [start[0]];
      playerMessage("finish");
      test(
        "repeat queue wraps",
        played[2]?.[0] === start[0] && past.length === 0 && queue[0] === now,
      );
      issueEnd();
      widgetReady = false;
      pauseWidget();
      playerMessage("finish");
      test("explicit pause at end stays paused", played.length === 3);
    } finally {
      iframe = null;
      stopAudio();
      pos = 0;
      tracks.get(start[1]).seconds = oldSeconds;
      play = originalPlay;
      cfg.repeat = oldRepeat;
      now = oldNow;
      past = oldPast;
      queue = oldQueue;
    }
    const artist = performerRows()[0][0];
    const firstList = state.lists[0];
    test(
      "drag artist above playlist",
      moveLibraryItem(artist, firstList.key, false) &&
        sidebarLists().findIndex((r) => r[0] === artist) <
          sidebarLists().findIndex((r) => r[0] === firstList.key),
    );
    firstList.pinned = 1;
    test(
      "pins stay above",
      !moveLibraryItem(artist, firstList.key, false) &&
        sidebarLists()[0][0] === firstList.key,
    );
    state.artistPins = { [libraryKey(artist)]: 1 };
    test(
      "pin order",
      moveLibraryItem(artist, firstList.key, false) &&
        sidebarLists()[0][0] === artist,
    );
    delete firstList.pinned;
    delete state.artistPins;
    delete state.sidebarOrder;
    const prevShown = shown,
      prevOffset = view.offset;
    shown = start.slice(0, 30);
    view.offset = 0;
    actions.saveDay();
    test(
      "daily title enables create",
      !$("[data-do=commitPicks]").disabled &&
        $("#listName").value.startsWith("Плейлист дня"),
    );
    closeSheet();
    shown = prevShown;
    view.offset = prevOffset;
    const originalScan = scanLibrary,
      originalRead = readCollection;
    try {
      const fixture = Array.from({ length: 30 }, (_, i) => ({
        id: scRoot + "/mock/song-" + i,
        kind: "track",
        title: "Song " + i,
        artist: "Mock",
      }));
      const ids = ingest(fixture),
        saved = [];
      let createCount = 0,
        interrupted = true;
      withSite = (callback) =>
        callback(async (type, id, args) => {
          if (type === "create") {
            createCount++;
            test("daily cloud private", args.sharing === "private");
          }
          if (saved.length === 4 && interrupted) throw Error("offline");
          saved.push(id);
          return { done: true, path: "/test/sets/daily" };
        });
      readCollection = async () => fixture.slice(0, saved.length);
      scanLibrary = async () => ({
        handle: "test",
        complete: true,
        tracks: fixture.slice(0, saved.length),
      });
      await createPrivateSet(ids, "Daily mock").catch(() => {});
      const draft = state.lists[0];
      test(
        "partial day retained",
        draft.pendingSet?.done === 4 && draft.ids.length === 30,
      );
      interrupted = false;
      await resumeSet(draft);
      test(
        "resume all 30 without duplicate create",
        !draft.pendingSet &&
          draft.url === scRoot + "/test/sets/daily" &&
          saved.join() === ids.join() &&
          createCount === 1,
      );
      state.lists.shift();
    } finally {
      withSite = invokeSite;
      scanLibrary = originalScan;
      readCollection = originalRead;
    }
    await wait(50);
    const beforeScale = cfg.scale;
    for (const scale of [85, 100, 120]) {
      cfg.scale = scale;
      applyTheme();
      const bounds = $("#right").getBoundingClientRect();
      test(
        "player fits " + scale,
        bounds.width > 0 &&
          bounds.right <= innerWidth + 1 &&
          $("footer").getBoundingClientRect().bottom <= innerHeight + 1,
      );
    }
    cfg.scale = beforeScale;
    applyTheme();
    const cacheArt = "https://al.sndcdn.com/labs-test.jpg";
    const fixtures = [
      {
        ...item,
        title: "Weekly Wave",
        kind: "mix",
        art: cacheArt,
        section: "Made for you",
      },
      { ...item, title: "51 followers", section: "Artist" },
      {
        ...item,
        title: "Recommendation",
        section: "New crew, suggested for you",
      },
    ];
    catalog.discover = fixtures;
    const shelfPreview = personalShelves();
    test(
      "real mixes only",
      shelfPreview.includes(cacheArt) &&
        !shelfPreview.includes("51 followers") &&
        !shelfPreview.includes("New crew"),
    );
    catalog.discover = [item];
    const originalTitle = tracks.get(start[1]).title;
    tracks.get(start[1]).title = "Artist song";
    $("#query").value = "Artist";
    hitList([start[1]], "", { terms: ["artist search"] });
    test(
      "search artist track query",
      finderChoices.map((c) => c.kind).join() === "artist,track,query",
    );
    tracks.get(start[1]).title = originalTitle;
    $("#query").value = "";
    dismissFinder();
    editing = [];
    nameForm();
    test("playlist cover picker", !!$(".songChoice .art") && !$("#firstTrack"));
    actions.choosePick(ref(start[1]));
    test("multiselect playlist", !!$(".songChoice.chosen"));
    closeSheet();
    const l = state.lists[0];
    l.ids = [start[1]];
    songPicker(l);
    test(
      "exclude existing tracks",
      !$(".songChoice[data-do='choosePick:" + ref(start[1]) + "']"),
    );
    closeSheet();
    let done;
    const pending = scheduleSet(
      l,
      null,
      () => new Promise((resolve) => (done = resolve)),
    );
    let parallel = false;
    await scheduleSet(null, "Other", () => {
      parallel = true;
    });
    test("independent playlist writes", parallel && busy);
    done();
    await pending;
    const saved = withSite;
    try {
      withSite = async (callback) => callback(async () => ({ done: true }));
      const id = scRoot + "/test-other";
      const task = followArtist(id);
      test("optimistic follow", isFollowed(id) && performerRows().length === 2);
      await task;
      withSite = async () => {
        throw Error("offline");
      };
      await followArtist(id).catch(() => {});
      test("failed unfollow rollback", isFollowed(id));
    } finally {
      withSite = saved;
    }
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
    test("artist new rows", $$(".singerSong.row").length === start.length);
    test("artist tabs", $$(".singerTabs button").length === 6);
    perf.reposts = [start[0]];
    perf.sets = [set];
    perf.albums = [{ ...set, id: set.id + "-album" }];
    actions.aTab("reposts");
    test("artist reposts", $$(".singerSong.row").length === 1);
    actions.aTab("albums");
    test("artist albums", $$(".releases .scCard").length === 1);
    actions.aTab("sets");
    test("artist playlists", $$(".releases .scCard").length === 1);
    actions.aTab("popular");
    test(
      "artist popular tracks",
      $$(".singerSong.row").length === start.length,
    );
    const custom = document.createElement("canvas").toDataURL("image/jpeg");
    state.lists[0].customArt = custom;
    actions.profile();
    test("custom cover in profile", $("#main .group img")?.src === custom);
    // Exercise WebView2's real HTMLAudioElement ended event with silent PCM.
    const silent = new ArrayBuffer(44 + 8000);
    const wav = new DataView(silent);
    for (const [offset, label] of [
      [0, "RIFF"],
      [8, "WAVEfmt "],
      [36, "data"],
    ]) {
      for (let j = 0; j < label.length; j++)
        wav.setUint8(offset + j, label.charCodeAt(j));
    }
    for (const [offset, n] of [
      [4, silent.byteLength - 8],
      [16, 16],
      [24, 8000],
      [28, 16000],
      [40, 8000],
    ])
      wav.setUint32(offset, n, true);
    for (const [offset, n] of [
      [20, 1],
      [22, 1],
      [32, 2],
      [34, 16],
    ])
      wav.setUint16(offset, n, true);
    const file = "qa-silence";
    await store(file, new Blob([silent], { type: "audio/wav" }));
    const localIds = ingest(
      [1, 2].map((n) => ({
        id: file + n,
        local: true,
        offlineKey: file,
        title: "QA " + n,
        artist: "Test",
      })),
    );
    const untilPlaying = async (check) => {
      for (let n = 0; n < 100; n++) {
        if (check()) return true;
        await wait(35);
      }
      return false;
    };
    try {
      queue = [];
      now = start[2];
      cfg.repeat = 2;
      warmLocal(localIds[1]);
      const discarded = localBuffers.get(localIds[1]);
      await discarded.ready;
      trimLocalBuffers();
      test(
        "drop unused blob and decoder",
        !localBuffers.has(localIds[1]) && !discarded.el.hasAttribute("src"),
      );
      warmLocal(localIds[0]);
      const prepared = localBuffers.get(localIds[0]);
      await prepared.ready;
      test(
        "silent preload really buffered",
        await untilPlaying(
          () =>
            prepared.el.buffered.length &&
            prepared.el.paused &&
            prepared.el.currentTime === 0,
        ),
      );
      await playList(localIds, 0, "QA");
      const first = deck?.el;
      test("local playback reuses buffered media", first === prepared.el);
      const repeats = await untilPlaying(
        () => deck?.el && deck.el !== first && now === localIds[0] && playing,
      );
      test("real silent file repeats", repeats);
      cfg.repeat = 0;
      test(
        "real silent file advances",
        await untilPlaying(() => now === localIds[1] && playing),
      );
      test("one launch overlay dismissed", !$("#launch"));
    } finally {
      stopAudio();
      await store(file, null);
    }
  } catch (e) {
    issues.push(e.message + " " + e.stack);
  } finally {
    final();
  }
});

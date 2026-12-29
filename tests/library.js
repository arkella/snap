// Opt-in check. Only metadata and signed-in UI state, without account changes.
window.addEventListener("snap-entry", () => {
  authenticate = async () => {
    const report = {},
      finish = () =>
        window.ipc.postMessage(
          JSON.stringify({ id: 0, op: "report", args: report }),
        );
    setTimeout(finish, 100000);
    try {
      const start = Date.now(),
        profile = await requestSite("browserProbe");
      report.login = !!profile?.handle;
      report.loginMs = Date.now() - start;
      if (!report.login) return;
      const scan = (k) => scanLibrary(scRoot + scPages[k][1]);
      const input = $("#query");
      input.value = "feofilovx";
      input.focus();
      input.setSelectionRange(9, 9);
      let blurred = false;
      window.addEventListener(
        "blur",
        () => {
          blurred = true;
        },
        { once: true },
      );
      const focusBefore =
        document.hasFocus() && document.activeElement === input;
      input.setRangeText("", 8, 9, "end");
      const suggestions = await requestSite("browserTask", {
        url: scRoot + "/search/people?q=feofilov",
        type: "suggest",
        handle: profile.handle,
        query: "feofilov",
      });
      report.artists = suggestions?.artists?.length;
      report.terms = suggestions?.terms?.length;
      input.setRangeText("!", input.selectionStart, input.selectionEnd, "end");
      report.focus = {
        focusBefore,
        blurred,
        after: document.hasFocus() && document.activeElement === input,
        position: input.selectionStart,
        edited: input.value === "feofilov!",
      };
      me = { site: true, handle: profile.handle };
      ready = true;
      const begin = Date.now();
      const discovery = await scanLibrary(
        scRoot + "/discover",
        [],
        false,
        () => {
          report.previewMs = Date.now() - begin;
        },
      );
      report.fullMs = Date.now() - begin;
      const cards = discovery?.tracks || [];
      report.discovery = cards.length;
      const more = cards.filter((t) =>
        /more of what you like/i.test(t.section),
      );
      report.more = more.length;
      report.moreCovers = more.filter((t) => t.art).length;
      report.made = cards
        .filter((t) => /made for you/i.test(t.section))
        .map((t) => [t.kind, !!t.art]);
      const likes = await scan("likes"),
        sets = await scan("sets"),
        history = await scan("history");
      const songs = likes?.tracks?.filter((x) => x.kind === "track") || [];
      report.likes = songs.length;
      report.history = history?.tracks?.length;
      report.complete = likes?.complete;
      report.avatarMatches = songs.filter(
        (x) =>
          x.art &&
          x.art.split("-large")[0] === profile.avatar?.split("-large")[0],
      ).length;
      const lists = sets?.tracks?.filter((t) => t.kind === "set") || [];
      report.sets = lists.length;
      if (songs.length) {
        const r = await requestSite("browserTask", {
          url: (songs[1] || songs[0]).id,
          handle: profile.handle,
          type: "readLike",
          value: true,
        });
        report.readLike = r?.liked ?? false;
      }
      report.sizes = [];
      report.allCards = sets?.tracks?.length;
      for (const item of lists
        .filter((t) =>
          t.id.startsWith(scRoot + "/" + profile.handle + "/sets/"),
        )
        .slice(0, 3)) {
        const s = await requestSite("browserScan", { url: item.id });
        report.sizes.push([s?.tracks?.length, !!s?.complete]);
      }
    } catch {
      report.error = true;
    } finally {
      finish();
      await new Promise(() => {});
    }
  };
});

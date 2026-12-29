// Read the signed-in navigation link, never a profile displayed in the page body.
function signedInLink(doc) {
  const anchors = doc.querySelectorAll(
    ".header__userNavItem a[href], a.header__userNavButton[href], a.userNav__button[href], .header__userNav a[href], .userNav a[href], a.userNav__avatar[href], header a[href]:has(.sc-artwork), .header a[href]:has(.sc-artwork)",
  );
  for (const a of anchors) {
    if (
      a.closest(".userNav__menuList, .dropdownMenu") ||
      !a.getClientRects().length
    )
      continue;
    const url = new URL(a.href);
    if (
      url.origin !== "https://soundcloud.com" ||
      !/^\/[\w-]+\/?$/.test(url.pathname)
    )
      continue;
    const handle = url.pathname.split("/")[1];
    if (
      !/^(you|discover|stream|upload|search|settings|messages|notifications|signin|logout|feed|pro|go|stations|charts)$/i.test(
        handle,
      )
    )
      return handle;
  }
}
// The site may render the content in a same-origin Webi frame while
// account navigation and playback controls stay in the top document.
function musicDocument(doc) {
  const child = (
    doc.querySelector("iframe.webiIframe.crossfade-iframe-active") ||
    doc.querySelector("iframe.webiIframe")
  )?.contentDocument;
  return child?.querySelector("main") ? child : doc;
}
function actionLabel(node) {
  return (
    node?.getAttribute("aria-label") ||
    node?.title ||
    node?.textContent ||
    ""
  ).trim();
}
function trackControl(doc, re) {
  const inner = musicDocument(doc);
  if (inner === doc) return null;
  const main = inner.querySelector("main");
  for (const b of main?.querySelectorAll("button") || []) {
    if (
      !re.test(actionLabel(b)) ||
      !b.getClientRects().length ||
      b.closest("aside,li,[role=listitem],footer,nav,[role=dialog]")
    )
      continue;
    return b;
  }
  return null;
}
function visibleLikes(doc) {
  const rows = [];
  for (const a of doc.querySelectorAll(
    "main a.soundTitle__title, #content a.soundTitle__title, .collection__section a.soundTitle__title, .collectionTrackList a.trackItem__trackTitle, .soundList a.soundTitle__title",
  )) {
    if (
      a.closest(".sidebar,.playControls,.listenEngagement") ||
      !a.getClientRects().length
    )
      continue;
    const link = new URL(a.href);
    if (
      link.origin !== "https://soundcloud.com" ||
      !/^\/[^/]+\/[^/]+$/.test(link.pathname)
    )
      continue;
    const row = a.closest(".sound, .soundList__item, .trackItem, li");
    const art = recordingCover(row, link.pathname);
    rows.push({
      path: link.pathname,
      title: a.innerText.trim(),
      artist: row
        ?.querySelector(".soundTitle__username,.trackItem__username")
        ?.innerText.trim(),
      art,
    });
    if (rows.length >= 200) break;
  }
  return rows;
}
function coverIn(node) {
  const img = node?.querySelector(
    ".sc-artwork[style*='sndcdn.com'], [style*='sndcdn.com'], img[src*='sndcdn.com']",
  );
  return (
    (img?.src || img?.style.backgroundImage || "").match(
      /https:\/\/[\w.-]+\.sndcdn\.com\/[^"')\s]+/,
    )?.[0] || ""
  );
}
// An activity card may contain pictures for comments, likes and reposts.
// Only take art belonging to this specific recording.
function recordingCover(tile, path) {
  if (!tile) return "";
  for (const node of tile.querySelectorAll(
    ".sound__coverArt,.sound__artwork,.trackItem__artwork,.playableTile__artwork,.soundBadge__artwork,.compactTrack__artwork,.sc-artwork,img",
  )) {
    if (
      node.closest(
        ".commentItem,.commentForm,.avatar,.sc-avatar,.sound__footer,.userBadge,.sound__comments,.sound__waveform",
      )
    )
      continue;
    const owner = node.closest("a[href]");
    if (owner && new URL(owner.href).pathname.replace(/\/$/, "") !== path)
      continue;
    if (
      !owner &&
      tile.querySelectorAll(
        ".soundTitle__title,.trackItem__trackTitle,.compactTrack__title",
      ).length > 1
    )
      continue;
    const src =
      coverIn(node) ||
      (node.src || node.style.backgroundImage || "").match(
        /https:\/\/[\w.-]+\.sndcdn\.com\/[^"')\s]+/,
      )?.[0];
    if (src && /^https:\/\/[\w.-]+\.sndcdn\.com\/artworks-/i.test(src))
      return src;
  }
  return "";
}
function musicKey(route, c) {
  return route === "/discover" ? c.section + "|" + c.path : c.path;
}
function musicCards(doc, route) {
  const cards = new Map();
  const playlist = route.includes("/sets/");
  const trackRows =
    ".trackItem,.trackList__item,.playlistTrack,.compactTrack,.trackList li,.playlistTrackList li,.systemPlaylistTrackList li";
  const restrict = playlist && doc.querySelector(trackRows);
  let section = "";
  const text = (node) => (node?.innerText || node?.textContent || "").trim();
  const content = doc.querySelector("#content,main,.l-main") || doc.body || doc;
  for (const a of content.querySelectorAll(
    "h2,h3,[role=heading],.mixedSelection__title,a[href]",
  )) {
    if (
      a.closest(
        "header,nav,footer,.sidebar,.playControls,.listenEngagement,.l-sidebar,.userNav,.dropdownMenu,.header",
      ) ||
      !a.getClientRects().length
    )
      continue;
    if (a.tagName !== "A") {
      if (!a.closest(".sound,.trackItem,.soundBadge,.playableTile"))
        section = text(a).split("\n")[0].slice(0, 160);
      continue;
    }
    const link = new URL(a.href, "https://soundcloud.com");
    const path = link.pathname.replace(/\/$/, "");
    if (
      link.origin !== "https://soundcloud.com" ||
      /^\/(topics|transparency-reports|popular|company|getstarted|blog|creators|help|about|community|tags|tag|search|charts-top|artists|people|comments|groups|events|jobs|terms-of-use|you|pro|go|upload|settings|messages|notifications|feed|pages|logout|signin|stream|terms|imprint|mobile|popular-tracks)(\/|$)/i.test(
        path,
      )
    )
      continue;
    let kind;
    if (/^\/stations\//.test(path)) kind = "station";
    else if (/^\/discover\/sets\//.test(path)) kind = "mix";
    else if (/^\/[^/]+\/sets\/[^/]+$/.test(path))
      kind =
        route === "/you/albums" || /album|альбом/i.test(section)
          ? "album"
          : "set";
    else if (
      path === "/charts" ||
      /^\/(discover|charts|genres)\//.test(path) ||
      /^\/[^/]+\/(comments|likes|sets|tracks|albums|reposts|popular-tracks|followers|following)$/.test(
        path,
      )
    )
      kind = "page";
    else if (/^\/[\w-]+\/[^/]+$/.test(path)) kind = "track";
    else if (
      /^\/[\w-]+$/.test(path) &&
      (route === "/you/following" ||
        a.closest(
          ".userBadge,.userTile,.userItem,.userListItem,.userCard,.userFeatured",
        ))
    )
      kind = "artist";
    else continue;
    if (route === "/you/following" && kind !== "artist") continue;
    if (route === "/you/sets" && !["mix", "set", "album"].includes(kind))
      continue;
    if (["/you/history", "/you/likes"].includes(route) && kind !== "track")
      continue;
    if (route === "/you/sets" && kind === "album") kind = "set";
    if (path === route.replace(/\/$/, "")) continue;
    if (
      kind === "track" &&
      a.closest(
        ".commentItem,.soundDescription,.trackList__comment,.listenDetails__description,.userDescription",
      )
    )
      continue;
    if (
      playlist &&
      (kind !== "track" ||
        (restrict && !a.closest(trackRows)) ||
        a.closest(
          ".relatedSounds,.soundComments,.listenDetails__comments,.listenDetails__description",
        ))
    )
      continue;
    if (route === "/discover" || route.includes("charts")) {
      const shelf =
        a.closest(".mixedSelectionModule") ||
        a.closest(
          ".mixedSelection,.carousel,.tileGallery,.selection,.discover__section,section",
        );
      const title = text(
        shelf?.querySelector(
          ".mixedSelectionModule__titleText,.mixedSelection__title,h2,h3,[role=heading]",
        ),
      ).split("\n")[0];
      if (
        title &&
        content.contains(shelf) &&
        shelf.querySelectorAll("h2").length <= 1
      )
        section = title.slice(0, 160);
    }
    const tile =
      a.closest(
        ".soundBadge,.playableTile,.userBadge,.userTile,.trackItem,.sound,.userItem,.userListItem,.userCard,.soundList__item,.chartTrack,.compactTrack,.collectionItem,.audibleTile,.tileGallery__sliderPanel,li,article",
      ) || a.parentElement;
    const heading = tile.querySelector(
      ".playableTile__mainHeading,.soundTitle__title,.soundBadge__titleLink,.trackItem__trackTitle,.userBadge__title,.compactTrack__title",
    );
    const title = (
      text(heading) ||
      text(a) ||
      a.title ||
      a.getAttribute("aria-label") ||
      a.querySelector("img")?.alt ||
      ""
    )
      .split("\n")[0]
      .trim();
    if (
      !title ||
      title.length > 790 ||
      /^(latest comments|likes?|comments?|reposts?|share|more|play|pause|лайки|ещё)$/i.test(
        title,
      )
    )
      continue;
    const artist = text(
      tile.querySelector(
        ".soundTitle__username,.trackItem__username,.playableTile__usernameHeading,.soundBadge__username,.compactTrack__user,.playableTile__secondaryHeading",
      ),
    ).slice(0, 240);
    const time = text(
      tile.querySelector(
        ".timeIndicator__total,.trackItem__duration,.compactTrack__duration",
      ),
    ).match(/\d{1,3}:\d\d(?::\d\d)?/);
    const seconds = time
      ? time[0].split(":").reduce((v, x) => v * 60 + Number(x), 0)
      : 0;
    const key = musicKey(route, { section, path });
    const prev = cards.get(key);
    const art =
      (kind === "track"
        ? recordingCover(tile, path)
        : coverIn(
            tile.querySelector(
              ".playableTile__artwork,.sound__coverArt,.soundBadge__artwork",
            ) || tile,
          )) ||
      prev?.art ||
      "";
    if (!prev || heading || text(a))
      cards.set(key, {
        path,
        title,
        kind,
        section,
        artist,
        art,
        seconds,
        plays: text(
          tile.querySelector(
            ".sc-ministats-plays,.soundStats__plays,.playbackCount",
          ),
        ).slice(0, 24),
        album: text(
          tile.querySelector(".soundTitle__album,.trackItem__album"),
        ).slice(0, 160),
      });
  }
  return [...cards.values()];
}
if (window === top && location.origin === "https://soundcloud.com") {
  const decorate = () => {
    const style = document.createElement("style");
    style.textContent =
      ".sc-button-cta,.sc-button-active.sc-button-like,.sc-button-primary{background-color:#ff2c62!important;border-color:#ff2c62!important;color:white!important;border-radius:20px!important}.sc-artwork,.sc-artwork-placeholder,.messageListItem,.conversationListItem,.notificationListItem{border-radius:11px!important}.modal__modal{border-radius:18px!important;overflow:hidden}html{scrollbar-color:#62545c transparent}";
    if (mode === "browserLogin")
      style.textContent += `
      body #app > .header,body .header,body .playControls,body .webiIframe,body #content:not(:has(.webAuthContainerWrapper)){visibility:hidden!important;pointer-events:none!important}
      body .webAuthContainerWrapper,body .webAuthContainerWrapper iframe{visibility:visible!important;pointer-events:auto!important}
      body .webAuthContainerWrapper{z-index:99999!important}
      html,body,.modal,.modal__modal{min-width:0!important;background:#181518!important}
      .modal{position:fixed!important;inset:0!important;overflow:auto!important;padding:0!important}
      .modal__modal{width:min(450px,100vw)!important;margin:0 auto!important;top:0!important;left:auto!important;transform:none!important}
      html:has(.webAuthContainerWrapper),body:has(.webAuthContainerWrapper){overflow:hidden!important;margin:0!important;padding:0!important}
      body *:has(.webAuthContainerWrapper){transform:none!important;contain:none!important;filter:none!important;perspective:none!important;overflow:visible!important}
      .webAuthContainerWrapper{position:fixed!important;inset:0!important;transform:none!important;padding:0!important;width:100%!important;height:100%!important;display:grid!important;justify-content:center!important;align-content:start!important;overflow:auto!important;background:#181518!important;z-index:99999!important}
      .webAuthContainerWrapper iframe{position:static!important;max-width:100vw!important;margin:0!important;transform:none!important;display:block!important}
        body:has(.webAuthContainerWrapper) .modal__modal{padding:0!important;margin:0 auto!important;position:fixed!important;inset:0!important;overflow:auto!important;max-height:100vh!important}
        body:has(.webAuthContainerWrapper) .webAuthContainerWrapper{max-height:100vh!important;justify-items:center!important;align-content:start!important}
      body:has(.webAuthContainerWrapper iframe) .playControls{display:none!important}
      body:has(.modal iframe) .playControls{display:none!important}
    `;
    document.head.append(style);
  };
  document.addEventListener("DOMContentLoaded", decorate, { once: true });
  if (["browserLogin", "browserProbe", "browserScan"].includes(mode)) {
    let previewSent = false;
    let seen = 0,
      form = false,
      stable = 0,
      steps = 0,
      misses = 0,
      nudged = false;
    const cards = new Map();
    function finish(data) {
      clearInterval(timer);
      window.ipc.postMessage(
        typeof data === "string" ? data : JSON.stringify(data),
      );
    }
    const timer = setInterval(
      () => {
        const handle = signedInLink(document);
        if (!handle) {
          const button = document.querySelector(
            "button.header__login,button.header__loginButton,.header__loginWrapper button.loginButton,.header .loginButton,button.loginButton",
          );
          if (mode === "browserLogin") {
            if (
              !form &&
              button &&
              !document.querySelector(
                ".webAuthContainerWrapper iframe,.modal iframe,.modal .loginForm,.modal .signinForm",
              )
            ) {
              form = true;
              button.click();
            }
          } else if (button && ++misses >= 24) finish("signed-out");
          return;
        }
        const nav = document.querySelector(
          ".header__userNavItem,.header__userNav,.userNav",
        );
        const name =
          nav
            ?.querySelector(
              ".userNav__username,.userNav__usernameLink,.userNav__text",
            )
            ?.innerText?.trim() || "";
        const user = { handle, name, avatar: coverIn(nav) };
        if (mode !== "browserScan")
          return finish({
            ...user,
            tracks:
              location.pathname === "/you/likes" ? visibleLikes(document) : [],
          });
        // Only index music pages, including after a redirect.
        if (
          /^\/(messages|notifications|settings|signin|logout)(\/|$)/.test(
            location.pathname,
          )
        )
          return finish("failed");
        if (!seen) seen = Date.now();
        const surface = musicDocument(document);
        const old = cards.size;
        const collection =
          [
            "/you/sets",
            "/you/likes",
            "/you/history",
            "/you/following",
          ].includes(location.pathname) || location.pathname.includes("/sets/");
        let advanced = false;
        const discovery =
          location.pathname === "/discover" ||
          location.pathname.includes("charts");
        let settle = collection ? 14 : discovery ? 9 : 7;
        if (discovery) {
          for (const strip of surface.querySelectorAll(
            ".tileGallery__slider,.tileGallery__sliderPanel,.carousel__slider,[class*=carousel] [class*=scroll]",
          )) {
            if (
              strip.scrollWidth > strip.clientWidth + strip.scrollLeft + 5 &&
              strip.clientWidth
            ) {
              const x = strip.scrollLeft;
              strip.scrollLeft += strip.clientWidth * 0.8;
              advanced ||= x !== strip.scrollLeft;
            }
          }
          if (steps % 3 === 2 && steps < 23) {
            for (const next of surface.querySelectorAll(
              ".tileGallery__slideForwardButton,.tileGallery__sliderButtonNext,.tileGallery__nextButton,.carousel__next,.tileGallery button[title='Next'],.mixedSelection button[aria-label='Next']",
            )) {
              if (
                !next.closest(
                  ".tileGallery,.mixedSelectionModule,.carousel,.mixedSelection",
                ) ||
                next.disabled ||
                next.matches("[aria-disabled=true],.disabled,.m-disabled") ||
                !next.getClientRects().length
              )
                continue;
              next.click();
              advanced = true;
            }
          }
        }
        for (const c of musicCards(surface, location.pathname)) {
          const key = musicKey(location.pathname, c);
          cards.set(key, { ...c, art: c.art || cards.get(key)?.art || "" });
        }
        if (
          location.pathname.includes("/sets/") &&
          typeof expected !== "undefined" &&
          Array.isArray(expected) &&
          expected.length &&
          expected.every((path) => cards.has(path))
        )
          settle = 2;
        // A partial page is display-only, never evidence for likes, subscriptions or edits.
        if (
          !previewSent &&
          cards.size &&
          (location.pathname.includes("/sets/") ||
            location.pathname.startsWith("/stations/") ||
            /\/(tracks|popular-tracks|albums|reposts|sets)$/.test(
              location.pathname,
            ) ||
            ["/discover", "/discover/charts", "/feed"].includes(
              location.pathname,
            ))
        ) {
          const first = [...cards.values()]
            .filter((c) => c.kind !== "page")
            .slice(0, 40);
          if (first.length) {
            previewSent = true;
            window.ipc.postMessage(
              "preview:" +
                JSON.stringify({ ...user, tracks: first, complete: false }),
            );
          }
        }
        const root = surface.scrollingElement || document.scrollingElement;
        const bottom =
          root.scrollHeight <= root.scrollTop + root.clientHeight + 6;
        const pending = [
          ...surface.querySelectorAll(
            ".trackItem.m-loading,.trackList__item .loading,.trackItem__placeholder,.collection__loading,.lazyLoadingList__loading,.trackList__item .skeleton,.trackList [aria-busy=true]",
          ),
        ].some((n) => n.getClientRects().length);
        const missingRows =
          location.pathname.includes("/sets/") &&
          surface.querySelectorAll(".trackList__item,.playlistTrackList li")
            .length > cards.size;
        stable =
          !advanced &&
          cards.size === old &&
          bottom &&
          ((!missingRows && !pending) || steps > 55)
            ? stable + 1
            : 0;
        if (
          (stable >= settle &&
            ([...cards.values()].some((x) => x.kind !== "page") ||
              Date.now() - seen > 8500)) ||
          ++steps >= 133 ||
          cards.size >= 5000
        )
          return finish({
            ...user,
            followers:
              document.querySelector(".infoStats__statLink[href$='/followers']")
                ?.title || "",
            tracks: [...cards.values()].slice(0, 5000),
            complete:
              stable >= settle && cards.size < 5000 && !missingRows && !pending,
            empty:
              !cards.size &&
              !!document
                .querySelector(
                  "#content .emptyState,.collection__empty,.collection .empty,.collection__emptyState,.collection .sc-empty",
                )
                ?.getClientRects().length,
          });
        if (
          bottom &&
          stable === 4 &&
          collection &&
          !nudged &&
          root.scrollTop > 0
        ) {
          nudged = true;
          root.scrollBy(0, -180);
        } else root.scrollBy(0, Math.max(300, root.clientHeight * 0.68));
      },
      mode === "browserProbe" ? 160 : mode === "browserScan" ? 235 : 400,
    );
  }
}

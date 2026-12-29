(() => {
  if (top === window && location.origin === "https://soundcloud.com") {
    if (window.testMode === "browserPlayer") return;
    let n = 0;
    const test = setInterval(() => {
      let status;
      if (
        window.testMode === "browserTask" &&
        document.querySelector(".listenEngagement .sc-button-like")
      ) {
        status = "qa:task ready";
      } else if (window.testMode === "browserScan") {
        const items = window.testCards(document, location.pathname);
        const tracks = items.filter((c) => c.kind === "track");
        if (
          tracks.length &&
          n >= 10 &&
          location.pathname !== "/odesza/a-moment-apart"
        )
          status =
            "qa:tracks " +
            tracks.length +
            " covers " +
            tracks.filter((c) => c.art).length +
            " sample " +
            tracks[0].path +
            " title " +
            tracks[0].title.slice(0, 40);
        if (
          location.pathname === "/odesza/a-moment-apart" &&
          document.querySelector(".listenEngagement .sc-button-like") &&
          document.querySelector(".listenEngagement .sc-button-more")
        )
          status = "qa:like and more";
      } else if (window.testMode === "browserLogin") {
        const frame =
          document.querySelector(".webAuthContainerWrapper iframe") ||
          document.querySelector(".modal iframe,[role=dialog] iframe");
        const r = frame?.getBoundingClientRect();
        if (
          r &&
          r.width >= 300 &&
          r.height >= 300 &&
          r.left >= -2 &&
          r.top >= -2 &&
          r.right <= innerWidth + 2 &&
          document.elementFromPoint(r.left + r.width / 2, r.top + 120) === frame
        )
          status = "qa:signin";
      }
      if (status || ++n > 22) {
        clearInterval(test);
        window.ipc.postMessage(
          status ||
            "qa:timeout " +
              location.pathname +
              " button " +
              !!document.querySelector(".header__login,button.loginButton") +
              " modal " +
              !!document.querySelector(".modal") +
              " mode " +
              window.testMode +
              " overlay " +
              document.elementFromPoint(innerWidth / 2, 200)?.className +
              " frames " +
              [...document.querySelectorAll("iframe")].map((f) => [
                f.parentElement.className,
                f.clientWidth,
                f.clientHeight,
                f.getBoundingClientRect().left,
                f.getBoundingClientRect().top,
                innerWidth,
                innerHeight,
              ]),
        );
      }
    }, 450);
  }
})();

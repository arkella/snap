// Only act on the signed-in site's normal controls for the command the user selected.
async function siteAction(task, doc = document, page = location) {
  const { type, handle } = task;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const one = (sel, root = doc) => root.querySelector(sel);
  const all = (sel, root = doc) => [...root.querySelectorAll(sel)];
  const text = (el) => (el?.innerText || el?.textContent || "").trim();
  const until = async (fn, tries = 26) => {
    for (let n = 0; n < tries * 2.5; n++) {
      const result = fn();
      if (result) return result;
      await wait(100);
    }
    throw Error("Страница SoundCloud не подтвердила действие");
  };
  const pathOf = (a) => {
    try {
      const u = new URL(a?.href);
      return u.origin === "https://soundcloud.com"
        ? u.pathname.replace(/\/$/, "")
        : "";
    } catch {
      return "";
    }
  };
  const check = () => {
    if (
      signedInLink(doc) !== handle ||
      (!(
        type === "messages" &&
        new URL(task.url).pathname === "/messages" &&
        /^\/messages\/(?:[\w:-]|%3A)+\/?$/i.test(page.pathname)
      ) &&
        page.pathname.replace(/%3A/gi, ":").replace(/\/$/, "") !==
          new URL(task.url).pathname.replace(/%3A/gi, ":").replace(/\/$/, ""))
    )
      throw Error("Проверь аккаунт и адрес страницы");
  };
  const button = (el) => {
    check();
    if (!el || el.disabled) throw Error("Действие недоступно");
    el.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        buttons: 1,
        view: window,
      }),
    );
    el.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, button: 0, view: window }),
    );
    el.click();
  };
  const fill = (el, s) => {
    check();
    if (!el || el.type === "password" || el.disabled)
      throw Error("Поле недоступно");
    if (el.isContentEditable) el.textContent = s;
    else
      Object.getOwnPropertyDescriptor(
        el.tagName === "TEXTAREA"
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype,
        "value",
      ).set.call(el, s);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  await until(() => signedInLink(doc), 70);
  check();
  if (type === "suggest") {
    const q = String(task.query || "")
      .trim()
      .slice(0, 120);
    if (q.length < 2) return { done: true, artists: [], terms: [] };
    const selector = ".headerSearch__input,header input[type=search]";
    await until(() => one(selector));
    const key = q.slice(-1),
      code = key.toUpperCase().charCodeAt(0);
    let tries = 0;
    await until(() => {
      if (one(".searchAutocomplete .sc-media-type-query")) return true;
      const field = one(selector);
      if (field && ++tries % 10 === 1) {
        check();
        field.focus({ preventScroll: true });
        if (field.value === q) {
          fill(field, "");
          field.dispatchEvent(
            new KeyboardEvent("keyup", {
              key: "Backspace",
              keyCode: 8,
              which: 8,
              bubbles: true,
            }),
          );
        }
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set.call(field, q);
        for (const type of ["keydown", "input", "change", "keyup"])
          field.dispatchEvent(
            new KeyboardEvent(type, {
              bubbles: true,
              key,
              keyCode: code,
              which: code,
            }),
          );
      }
    }, 18).catch(() => {});
    await wait(320);
    check();
    const artists = [],
      terms = [];
    for (const node of all(".searchAutocomplete .autocompleteItem")) {
      const a = one("a[href]", node);
      const title = text(one(".autocompleteItem__title", node) || a)
        .split("\n")[0]
        .trim();
      if (!title || title.length > 160) continue;
      const path = pathOf(a);
      if (one(".sc-media-type-query", node) || path === "/search") {
        if (title.toLowerCase() !== q.toLowerCase()) terms.push(title);
      } else if (
        /^\/[\w-]+$/.test(path) &&
        !/^\/(search|discover|charts|you|feed)$/.test(path)
      ) {
        artists.push({
          id: "https://soundcloud.com" + path,
          title,
          art: coverIn(node),
          kind: "artist",
        });
      }
    }
    const surface = musicDocument(doc);
    for (const a of all(
      ".userBadge__title a[href],.userBadge__usernameLink,.userBadge a[href],.userItem a[href],.searchList__item a[href],main li a[href]",
      surface,
    )) {
      const path = pathOf(a),
        title = text(a).split("\n")[0].trim();
      if (
        !/^\/[\w-]+$/.test(path) ||
        !title ||
        !title.toLowerCase().includes(q.toLowerCase())
      )
        continue;
      const id = "https://soundcloud.com" + path;
      if (artists.some((c) => c.id === id)) continue;
      artists.push({
        id,
        title,
        art: coverIn(a.closest(".userBadge,.userItem,li") || a),
        kind: "artist",
      });
      if (artists.length >= 4) break;
    }
    return {
      done: true,
      artists: artists.slice(0, 4),
      terms: [...new Set(terms)].slice(0, 5),
    };
  }
  if (type === "similar") {
    await until(() =>
      one(
        ".relatedSounds .soundBadge,.relatedSounds .soundTitle,.sidebarModule .soundBadge",
      ),
    );
    const items = new Map();
    for (const a of all(
      ".relatedSounds .soundBadge__username a,.soundBadge a.soundBadge__username,.relatedSounds .soundTitle__username",
    )) {
      if (/^\/[\w-]+$/.test(pathOf(a)) && text(a))
        items.set(a.href, {
          id: page.origin + pathOf(a),
          title: text(a),
          art: coverIn(a.closest(".soundBadge,.sound")),
          kind: "artist",
        });
    }
    return { items: [...items.values()] };
  }
  if (type === "follow" || type === "readFollow") {
    if (!/^\/[\w-]+$/.test(page.pathname) || page.pathname === "/" + handle)
      throw Error("Нужна страница артиста");
    const find = () =>
      one(
        ".userInfoBar .sc-button-follow,.profileHeader .sc-button-follow,.userInfoBar button[title^='Follow'],.userInfoBar button[title^='Unfollow']",
      ) ||
      trackControl(
        doc,
        /^(follow|following|unfollow|подписаться|отписаться)$/i,
      ) ||
      all(".sc-button-follow").find(
        (b) =>
          !b.closest(
            "li,aside,.sidebar,.l-sidebar,.sound,.userBadge,.userSuggestion",
          ) && b.getClientRects().length,
      );
    const following = () =>
      find()?.matches(
        ".sc-button-selected,.sc-button-active,[aria-pressed=true],.m-following",
      ) ||
      /^(unfollow|following|отписаться|подписан)/i.test(actionLabel(find()));
    await until(find);
    await wait(550);
    if (type === "follow" && !!following() !== task.value) button(find());
    await until(() => find() && !!following() === task.value);
    await wait(500);
    check();
    if (!find() || !!following() !== task.value)
      throw Error("Не удалось изменить подписку");
    return { done: true };
  }
  if (type === "notifications" || type === "messages" || type === "thread") {
    const thread = type === "thread",
      notices = type === "notifications";
    const selector = notices
      ? ".notificationList__item,.notificationListItem,.notificationItem,.notification,.notifications__item,.notificationList li,.notificationsList li,.notificationListItem__content,.activityList__item,.notificationsStream li,main li:has(time),#content li:has(time),.l-main li:has(.relativeTime),.l-main .activityItem,main article:has(time)"
      : thread
        ? "[class*='messageList'] li,[class*='conversationMessages'] li,.message__content,.message__text,.messageList__item,.messageListItem,.conversation__message,.messageItem,.conversation .message,.conversation__messages li,.conversation__messageList li,.conversationMessages li,.messageList li,.conversation__messageItem,.conversation__messages [class*=messageItem],.messages__conversation li"
        : "[class*='conversationList'] li,[class*='conversationListItem__username'],.messages__conversations li,.inbox__conversations li,.conversationList__item,.conversationListItem,.conversationItem,.conversations__item,.conversationList li,#content a[href*='/messages/'],.l-main a[href*='/messages/'],.conversationList a[href^='/messages/'],main a[href^='/messages/'],#content a[href^='/messages/']";
    function read() {
      const items = [],
        seen = new Set();
      const surface = musicDocument(doc);
      for (const node of all(selector, surface)) {
        if (!node.getClientRects().length || node.closest(".header,header"))
          continue;
        const el = node.closest("li") || node;
        const a = el.matches("a")
          ? el
          : all("a[href]", el).find((link) =>
              pathOf(link).startsWith("/messages/"),
            );
        let url = notices ? pathOf(one("a[href]", el)) : pathOf(a);
        if (
          !thread &&
          !notices &&
          !url &&
          (el.matches(
            ".selected,.active,.m-selected,.m-active,[aria-current]",
          ) ||
            all(selector, surface).length === 1)
        )
          url = page.pathname;
        if (!thread && !notices && !url.startsWith("/messages/")) continue;
        const date = one("time,.relativeTime,.sc-timestamp,[datetime]", el);
        const rows = text(el)
          .split("\n")
          .map((x) => x.trim())
          .filter(
            (x) =>
              x &&
              !/^(follow back|follow|following|report|block|delete|mark as unread)$/i.test(
                x,
              ),
          );
        const name =
          text(
            one(
              ".sc-link-dark,.conversationListItem__username,.message__username,.notification__username,.notificationListItem__username,a[href]:not([href^='/messages/'])",
              el,
            ),
          ) ||
          rows[0] ||
          "SoundCloud";
        const when = date?.getAttribute("datetime") || text(date);
        const body =
          text(
            one(
              ".message__content,.message__text,.conversationListItem__message,.messageListItem__body,.conversationListItem__lastMessage",
              el,
            ),
          ) || rows.filter((x) => x !== name && x !== text(date)).join("\n");
        const key = thread || notices ? name + when + body : url;
        if (!rows.length || seen.has(key)) continue;
        seen.add(key);
        items.push({
          name: name.slice(0, 140),
          body: body.slice(0, 8000),
          when: when.slice(0, 120),
          art: coverIn(el),
          path: url,
        });
        if (items.length >= 120) break;
      }
      if (
        !thread &&
        !notices &&
        !items.length &&
        page.pathname.startsWith("/messages/")
      ) {
        const node = one(
          ".conversation .message,.messageListItem,.message__content,.message__text,[class*='messageList'] li,.conversation__messages li",
        );
        const title = one(
          ".conversation__header a,.conversation__title,.conversationHeader a,.message__username,.conversation h2",
        );
        if (node)
          items.push({
            path: page.pathname,
            name: text(title) || text(node).split("\n")[0],
            body: text(node).slice(0, 8000),
            art: coverIn(node),
            when: "",
          });
      }
      return items;
    }
    for (let i = 0; i < 45; i++) {
      await wait(180);
      const items = read();
      if (items.length) {
        check();
        return { items };
      }
    }
    return {
      items: [],
      empty: !!one(
        ".emptyState,.emptyNetwork,.sc-empty,.network__empty,.emptyContent,.empty,.emptyMessage,.emptyList,.messages__empty,.notifications__empty",
      ),
    };
  }
  if (type === "reply") {
    if (!/^\/messages\/[^/]+/.test(page.pathname) || !task.text?.trim())
      throw Error("Нет получателя");
    const el = await until(() =>
      one(
        ".messageForm textarea,.composeMessage textarea,.conversation textarea,.messageComposer textarea,#content textarea",
        musicDocument(doc),
      ),
    );
    fill(el, task.text);
    const form =
      el.closest("form,.messageForm,.composeMessage,.messageComposer") ||
      el.parentElement.parentElement;
    button(
      await until(() =>
        all("button", form).find(
          (x) => !x.disabled && /^(send|отправить)$/i.test(text(x)),
        ),
      ),
    );
    await until(
      () =>
        !el.value &&
        all(
          ".messageList,.conversation__messages,.conversationMessages",
          musicDocument(doc),
        ).some((n) => text(n).includes(task.text)),
    );
    return { done: true };
  }
  if (type === "deleteSet") {
    if (
      !page.pathname.startsWith("/" + handle + "/sets/") ||
      !/^\/[\w-]+\/sets\/[^/]+$/.test(page.pathname)
    )
      throw Error("Можно удалить только свой плейлист");
    const bar = await until(() =>
      one(".listenEngagement,.listenDetails .soundActions"),
    );
    const find = () =>
      one(
        ".sc-button-delete,button[title='Delete'],button[aria-label='Delete']",
        bar,
      ) || one(".dropdownMenu .sc-button-delete");
    if (!find()) button(one(".sc-button-more,button[title='More']", bar));
    button(await until(find));
    const modal = await until(() => one(".modal__modal,[role=dialog]"));
    const remove = await until(() =>
      all("button", modal).find((b) =>
        /^(delete( playlist)?|удалить( плейлист)?)$/i.test(text(b)),
      ),
    );
    button(remove);
    await until(() => !modal.isConnected || !modal.getClientRects().length);
    await wait(900);
    if (one(".sc-notification-error"))
      throw Error("Не удалось удалить плейлист");
    return { done: true };
  }
  function choice(root, value) {
    const re =
      value === "private"
        ? /^(private|приватн\w*|закрытый|приватный|только я)(?:\s|$)/i
        : /^(public|открытый|публичный|все)(?:\s|$)/i;
    const radio = one('input[type=radio][value="' + value + '"]', root);
    const label = all(
      "label,[role=radio],.sc-radio,button,[class*=privacy] span,[class*=sharing] span",
      root,
    ).find((x) => re.test(text(x) || x.ariaLabel || ""));
    const input =
      radio ||
      label?.control ||
      label?.querySelector("input") ||
      label?.closest("label,[role=radio],.sc-radio")?.querySelector("input") ||
      label;
    if (!input) return null;
    return {
      input,
      checked:
        input.checked === true ||
        [input, label, input.closest("[role=radio],.sc-radio")].some((n) =>
          n?.matches(
            "[aria-checked=true],[aria-pressed=true],.selected,.m-selected,.m-checked,.sc-radio-checked,.sc-button-selected",
          ),
        ),
    };
  }
  async function sharing(root, value) {
    const target = await until(() => choice(root, value));
    if (!target.checked) button(target.input);
    await until(() => choice(root, value)?.checked);
  }
  if (["editProfile", "editSet", "checkSet"].includes(type)) {
    const profile = type === "editProfile";
    if (
      profile
        ? page.pathname !== "/" + handle
        : !page.pathname.startsWith("/" + handle + "/sets/")
    )
      throw Error("Изменить можно только свой профиль или плейлист");
    const edit = await until(
      () =>
        one(
          profile
            ? ".profileHeader .sc-button-edit,.userInfoBar .sc-button-edit,.userInfoBar__editButton,.profileHeader__editButton,.userInfoBar button[title^='Edit'],.profileHeader button[aria-label^='Edit']"
            : ".listenEngagement .sc-button-edit,.listenEngagement button[title='Edit'],.listenEngagement button[aria-label='Edit'],.listenDetails .sc-button-edit",
        ) ||
        all(
          ".userInfoBar button,.profileHeader button,.listenEngagement button",
        ).find((b) => /^(edit( profile)?|редактировать)$/i.test(text(b))),
    );
    button(edit);
    const form = await until(() =>
      all(
        ".modal__modal,.editProfile,.profileSettings,.editSound,.editPlaylist,[role=dialog]",
      ).find(
        (f) =>
          f.getClientRects().length &&
          one(
            "input[type=text],input:not([type]),input[type=url],textarea,[contenteditable=true]",
            f,
          ) &&
          (profile
            ? /display name|отображаемое имя|profile url|имя профиля/i.test(
                text(f),
              ) ||
              one(
                "input[name=username],input[name=displayName],input[name='user[username]'],.profileSettings__username",
                f,
              )
            : true),
      ),
    );
    const field = (selector, label) => {
      const direct = one(selector, form);
      if (direct) return direct;
      const inputs =
        "input:not([type]),input[type=text],input[type=url],textarea,[contenteditable=true]";
      for (const lab of all("label,legend,[class*=label],span", form)) {
        if (text(lab).length > 65 || !label.test(text(lab))) continue;
        if (lab.control?.matches(inputs)) return lab.control;
        for (let p = lab; p && p !== form; p = p.parentElement) {
          const group = all(inputs, p);
          if (group.length === 1) return group[0];
          if (group.length > 1) break;
        }
      }
      return all(inputs, form).find((x) =>
        label.test([x.placeholder, x.ariaLabel, x.name, x.id].join(" ")),
      );
    };
    const set = (el, value) => {
      if (value != null && el?.value !== value) fill(el, value);
    };
    if (profile) {
      if (task.name)
        set(
          await until(
            () =>
              field(
                'input[name="user[username]"],input[name=display_name],input[name="username"],.profileSettings__username input,.editProfile__username input,.profileSettings__displayName input,input[name="displayName"]',
                /display[ _-]?name|отображаемое имя|имя профиля/i,
              ) ||
              all("input[type=text],input:not([type])", form).find(
                (x) =>
                  task.previousName &&
                  x.value === task.previousName &&
                  x !== field("input[name=permalink]", /profile url/i),
              ),
          ),
          task.name,
        );
      if (task.newHandle && handle !== task.newHandle) {
        const slug = () =>
          field(
            'input[name="user[permalink]"],input[name="permalink"],.permalinkForm input,.permalinkField input,.profileSettings__permalink input,input[name="profileUrl"]',
            /profile url|адрес профиля/i,
          );
        if (!slug())
          button(
            one(
              ".permalinkForm button,.permalinkField button,.profileSettings__permalink button",
              form,
            ),
          );
        set(await until(slug), task.newHandle);
      }
    } else {
      set(
        field(
          'input[name="title"],.editPlaylist__title input,.editSound__title input',
          /title|название/i,
        ),
        task.title,
      );
      set(
        field(
          'textarea[name="description"],.editPlaylist__description textarea,.editSound__description textarea',
          /description|описание/i,
        ),
        task.description,
      );
      if (type === "checkSet") {
        await until(() => choice(form, task.sharing)?.checked);
        return { done: true };
      }
      if (task.sharing) await sharing(form, task.sharing);
    }
    if (task.image) {
      const input = await until(
        () =>
          one('input[type=file][accept*="image"],input[type=file]', form) ||
          one(
            profile
              ? ".profileHeader__avatar input[type=file]"
              : ".listenArtwork input[type=file]",
          ),
      );
      if (!input || !task.image.startsWith("data:image/jpeg;base64,"))
        throw Error("Не удалось выбрать изображение");
      const data = Uint8Array.from(atob(task.image.split(",")[1]), (s) =>
        s.charCodeAt(0),
      );
      const files = new DataTransfer();
      files.items.add(new File([data], "image.jpg", { type: "image/jpeg" }));
      input.files = files.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(800);
      const crop = all(
        ".imageCropper button,.imageEditor button,.cropImage button",
      ).find((b) => /^(save|apply|done|сохранить|готово)$/i.test(text(b)));
      if (crop) button(crop);
      await wait(600);
    }
    await wait(400);
    const error = () =>
      one(
        ".sc-form-error,.sc-input-error,.errorMessage,.sc-notification-error,[role=alert]",
        form,
      );
    const save = await until(() => {
      if (error() && text(error())) throw Error(text(error()).slice(0, 120));
      return all("button,input[type=submit]", form).find(
        (b) =>
          !b.disabled &&
          /^(save( changes)?|сохранить( изменения)?)$/i.test(
            text(b) || b.value,
          ),
      );
    });
    button(save);
    await until(() => {
      if (form.isConnected && error() && text(error()))
        throw Error(text(error()).slice(0, 120));
      return !form.isConnected || !form.getClientRects().length;
    }, 45);
    await wait(500);
    if (one(".sc-notification-error")) throw Error("Изменения не сохранены");
    return {
      done: true,
      name: profile
        ? text(one(".profileHeaderInfo__userName,.profileHeader h2", doc))
        : "",
      art: coverIn(
        one(
          profile
            ? ".profileHeader__avatar,.profileHeader"
            : ".listenArtwork,.listenHero__artwork",
        ),
      ),
    };
  }
  if (!/^\/[\w-]+\/[^/]+$/.test(page.pathname))
    throw Error("Нужна страница трека");
  if (type === "download") {
    const bar = await until(() =>
      one(".listenEngagement,.listenDetails .soundActions"),
    );
    const find = () =>
      all(
        ".listenEngagement button,.listenEngagement a,.dropdownMenu button,.dropdownMenu a,.moreActions button,.moreActions a",
      ).find(
        (x) =>
          x.matches(".sc-button-download") ||
          /^(download file|скачать файл)$/i.test(
            text(x) || x.title || x.ariaLabel,
          ),
      );
    if (!find()) {
      const more = one(
        ".sc-button-more,.moreActions,button[title=More],button[aria-label=More]",
        bar,
      );
      if (more) button(more);
      await wait(550);
    }
    const download = find();
    if (!download) return { done: true, unavailable: true };
    button(download);
    // Completion is reported by WebView2 after the official file download.
    return new Promise(() => {});
  }
  if (type === "like" || type === "readLike") {
    const control = () =>
      (task.playing &&
        pathOf(one("a.playbackSoundBadge__titleLink")) === page.pathname &&
        one(".playbackSoundBadge__like,.playbackSoundBadge .sc-button-like")) ||
      trackControl(
        doc,
        /^(?:like|liked|unlike|remove from likes|нравится|убрать из понравившихся)$/i,
      ) ||
      one(
        ".listenEngagement .sc-button-like,.listenEngagement__actions .likeButton,.listenEngagement .likeButton,.listenDetails .sc-button-like,.listenEngagement button[title='Like'],.listenEngagement button[title='Unlike'],.listenEngagement button[aria-label='Like'],.listenEngagement button[aria-label='Unlike'],.listenEngagement [class*='likeButton'],.listenDetails button[title='Like'],.listenDetails button[title='Unlike']",
      );
    const has = (el) =>
      !!el &&
      (el.matches(
        ".sc-button-selected,.sc-button-active,.m-active,.m-liked,.m-selected,.sc-button-like-active,[aria-pressed=true],[data-active=true]",
      ) ||
        /^(unlike|liked|remove from likes|убрать из понравившихся|больше не нравится)/i.test(
          actionLabel(el),
        ));
    await until(control, 35);
    if (!task.playing) await wait(type === "readLike" ? 550 : 600);
    const el = control();
    if (type === "readLike") {
      if (has(el) !== task.value) await wait(850);
      check();
      if (!control()) throw Error("Не удалось прочитать состояние лайка");
      return { done: true, liked: has(control()) };
    }
    if (!el) throw Error("Кнопка лайка пока недоступна");
    if (has(el) !== task.value) button(el);
    await until(() => control() && has(control()) === task.value);
    await wait(850);
    check();
    if (
      !control() ||
      has(control()) !== task.value ||
      one(".sc-notification-error,.notification.m-error")
    )
      throw Error("Лайк не сохранён");
    return { done: true };
  }
  if (!["create", "append", "remove"].includes(type))
    throw Error("Команда не поддерживается");
  const addSel =
    ".sc-button-addtoset,.sc-button-addToPlaylist,.sc-button-addtoplaylist,button[aria-label='Add to playlist'],.sc-button-addToSet,button[title='Add to playlist']";
  const bar = await until(
    () =>
      trackControl(doc, /^add to playlist$/i) ||
      one(".listenEngagement,.listenDetails .soundActions"),
  );
  let add = bar.matches("button") ? bar : one(addSel, bar);
  if (!add) {
    button(
      one(
        ".sc-button-more,.moreActions,button[title=More],button[aria-label=More]",
        bar,
      ),
    );
    add = await until(
      () =>
        one(
          ".dropdownMenu .sc-button-addtoset,.moreActions .sc-button-addtoset",
        ) ||
        all("button,.dropdownMenu a").find((x) =>
          /^(add to (a )?playlist|добавить в плейлист)$/i.test(text(x)),
        ),
    );
  }
  const dialogRoot = () =>
    all(".modal__modal,.addToPlaylist,.addToSet,[role=dialog]").find(
      (dialog) =>
        dialog.getClientRects().length &&
        one(
          ".addToPlaylist,.addToSet,.createPlaylist,input[name=title],a[href*='/sets/'],[role=tab],.tabs",
          dialog,
        ),
    );
  let attempts = 0;
  const box = await until(() => {
    const dialog = dialogRoot();
    if (dialog) return dialog;
    // The site can replace the track toolbar during hydration. Reopen only
    // the dialog, never retry the save button.
    if (
      attempts++ % 14 === 0 &&
      !all("[role=dialog],.modal__modal").some((n) => n.getClientRects().length)
    ) {
      const trigger =
        trackControl(doc, /^add to playlist$/i) ||
        (add.isConnected
          ? add
          : one(
              addSel,
              one(".listenEngagement,.listenDetails .soundActions") || doc,
            ));
      if (trigger && !trigger.disabled) button(trigger);
    }
  }, 42);
  if (type === "create") {
    const visible = (x) =>
      x.getClientRects().length && !x.disabled && !x.readOnly;
    const formTitle = () =>
      all(
        'input[name="title"],.createPlaylist input[type=text],.createSet input[type=text],.createPlaylist__title input,input[name="playlist[title]"],input[placeholder*="title" i],input[aria-label*="title" i]',
        box,
      ).find(visible) ||
      (choice(box, "private") &&
        all("input[type=text]", box).find(
          (x) => visible(x) && !x.closest(".permalinkForm,.permalinkField"),
        ));
    const tab = await until(
      () =>
        all("a,button,[role=tab]", box).find(
          (x) =>
            visible(x) &&
            /create (a )?(new )?playlist|создать.*плейлист/i.test(text(x)),
        ) || (formTitle() && choice(box, "private") ? true : null),
    );
    if (tab !== true) {
      if (
        all('a[href*="/sets/"]', box).some(
          (a) =>
            pathOf(a).startsWith("/" + handle + "/sets/") &&
            text(a) === task.title,
        )
      )
        throw Error("Плейлист с таким названием уже есть");
      button(tab);
    }
    const name = await until(formTitle);
    fill(name, task.title);
    const access = task.sharing || "private";
    await sharing(box, access);
    const submit = await until(() =>
      all("button", box).find(
        (x) => visible(x) && /^(save|сохранить)$/i.test(text(x)),
      ),
    );
    if (
      !name.isConnected ||
      name.value !== task.title ||
      !choice(box, access)?.checked
    )
      throw Error("Проверь название и доступ плейлиста");
    button(submit);
    const link = await until(() =>
      all('a[href*="/sets/"]', doc).find(
        (x) =>
          pathOf(x).startsWith("/" + handle + "/sets/") &&
          text(x) === task.title,
      ),
    );
    return { done: true, path: pathOf(link) };
  }
  const entry = await until(() =>
    all('a[href*="/sets/"]', box).find((a) => pathOf(a) === task.path),
  );
  const row =
    entry.closest(
      "li,.addToPlaylistItem,.addToSetItem,.playlistItem,.addToPlaylist__item",
    ) || entry.parentElement.parentElement;
  await until(() => one("button", row));
  const status = () =>
    all("button", row).find(
      (b) =>
        /^(added|remove|добавлено|удалить|убрать)/i.test(
          text(b) || b.title || b.ariaLabel,
        ) ||
        b.matches("[aria-pressed=true],.m-added") ||
        b.classList.contains("sc-button-selected"),
    );
  const want = type === "append";
  if (!!status() !== want)
    button(
      want
        ? all("button", row).find((b) =>
            /^(add|добавить)/i.test(text(b) || b.title || b.ariaLabel),
          )
        : status(),
    );
  await until(() => row.isConnected && !!status() === want);
  await wait(300);
  check();
  if (!row.isConnected || !!status() !== want)
    throw Error("Изменения не подтверждены");
  return { done: true };
}

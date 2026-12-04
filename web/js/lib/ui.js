/** 通用 UI：卡片、图片、骨架、空状态、Toast、收藏按钮同步。 */

import { h, clear } from "./dom.js";
import { icon } from "./icons.js";
import { mediaUrl } from "./config.js";
import { favorites } from "./store.js";
import { clamp, formatCount, hashString } from "./util.js";

const CARD_SIZES =
  "(min-width: 1400px) 300px, (min-width: 1000px) 24vw, (min-width: 680px) 31vw, 46vw";

export function aspectFor(item) {
  let ratio = 0;
  if (item.width > 0 && item.height > 0) {
    ratio = item.height / item.width;
  }
  if (!ratio) {
    const bucket = hashString(`${item.id}:${item.thumb || item.url}`) % 100;
    if (bucket < 14) ratio = 0.72 + (bucket % 5) * 0.05;
    else if (bucket < 28) ratio = 0.96 + (bucket % 4) * 0.04;
    else ratio = 1.24 + (bucket % 42) / 100;
  }
  return clamp(ratio, 0.62, 1.9);
}

export function lazyImage(raw, {
  width = 400,
  eager = false,
  alt = "",
  sizes = CARD_SIZES,
  className = "",
} = {}) {
  const small = mediaUrl(raw, { width });
  const large = mediaUrl(raw, { width: Math.max(width * 2, 800) });
  const img = h("img", {
    class: `media__img ${className}`.trim(),
    alt,
    loading: eager ? "eager" : "lazy",
    decoding: "async",
  });
  const markLoaded = () => img.classList.add("is-loaded");
  const markFailed = () => {
    img.classList.add("is-failed");
    img.closest(".wall-card, .topic-card, .hero__frame, .topic-hero, .category-card, .cat-tile")?.classList.add("has-failed-img");
  };
  img.addEventListener("load", markLoaded, { once: true });
  img.addEventListener("error", markFailed, { once: true });
  if (small !== large) {
    img.srcset = `${small} ${width}w, ${large} ${Math.max(width * 2, 800)}w`;
    img.sizes = sizes;
  }
  if (eager) img.fetchPriority = "high";
  img.src = small;
  if (img.complete) {
    if (img.naturalWidth > 0) markLoaded();
    else markFailed();
  }
  return img;
}

export function avatar(user, { size = 32, eager = false } = {}) {
  const name = user?.name || "壁纸多多";
  const wrap = h("span", {
    class: "avatar",
    style: { width: `${size}px`, height: `${size}px` },
    "aria-hidden": "true",
  });
  if (user?.pic) {
    wrap.append(lazyImage(user.pic, { width: Math.max(size * 2, 80), eager, alt: name, sizes: `${size}px`, className: "avatar__img" }));
  } else {
    wrap.textContent = name.slice(0, 1);
  }
  return wrap;
}

export function favoriteButton(item, { className = "" } = {}) {
  const button = h("button", {
    type: "button",
    class: `icon-btn fav-btn ${className}`.trim(),
    "aria-label": "收藏这张壁纸",
    "aria-pressed": "false",
    "data-fav-id": item.id,
    onclick: (event) => {
      event.preventDefault();
      event.stopPropagation();
      const saved = favorites.toggle(item);
      window.dispatchEvent(new CustomEvent("toast", {
        detail: { message: saved ? "已收进你的画册" : "已从画册移除" },
      }));
    },
  });
  paintFavorite(button, favorites.has(item.id));
  return button;
}

export function paintFavorite(button, saved) {
  button.classList.toggle("is-active", saved);
  button.setAttribute("aria-pressed", saved ? "true" : "false");
  button.replaceChildren(icon(saved ? "heart-fill" : "heart", { size: 18 }));
}

export function syncFavoriteButtons(root = document) {
  for (const button of root.querySelectorAll("[data-fav-id]")) {
    paintFavorite(button, favorites.has(button.dataset.favId));
  }
}

function authorName(item) {
  return item.user?.name || item.sourceName || item.className || "壁纸多多";
}

export function wallCard(item, { index = 0, onOpen, eager = false } = {}) {
  const ratio = aspectFor(item);
  const card = h("article", {
    class: [
      "wall-card",
      item.isVideo ? "wall-card--video" : "",
      ratio < 1 ? "wall-card--landscape" : "",
    ].filter(Boolean).join(" "),
    dataset: { ar: String(ratio), id: String(item.id) },
    style: { "--i": String(index % 12) },
  });

  const media = h("div", { class: "wall-card__media" });
  media.append(
    lazyImage(item.thumb || item.url, {
      width: 400,
      eager,
      alt: item.title || `${authorName(item)} 的壁纸`,
    }),
  );

  const openButton = h("button", {
    type: "button",
    class: "wall-card__open",
    "aria-label": item.isVideo ? "播放这段动态壁纸" : "查看这张壁纸",
    onclick: () => onOpen?.(item),
  });

  const top = h("div", { class: "wall-card__top" },
    h("span", { class: "wall-card__index" }, String(index + 1).padStart(3, "0")),
    item.isVideo
      ? h("span", { class: "wall-card__badge" }, [icon("play", { size: 12 }), "动态"])
      : null,
  );

  const bottom = h("div", { class: "wall-card__bottom" },
    h("span", { class: "wall-card__author" }, authorName(item)),
    h("span", { class: "wall-card__stat" }, [
      icon("eye", { size: 13 }),
      formatCount(item.view || item.down || 0),
    ]),
  );

  card.append(
    media,
    h("div", { class: "wall-card__veil" }),
    openButton,
    top,
    bottom,
    favoriteButton(item, { className: "wall-card__fav" }),
  );
  return card;
}

export function noteCard({ kicker = "NOTE", title, text, href, action, tone = "" }) {
  const card = h("article", { class: `wall-card note-card ${tone}`.trim() });
  card.append(
    h("div", { class: "note-card__inner" },
      h("span", { class: "note-card__kicker" }, kicker),
      h("h3", { class: "note-card__title" }, title),
      text ? h("p", { class: "note-card__text" }, text) : null,
      href
        ? h("a", { class: "note-card__link", href }, [action || "继续", icon("arrow-right", { size: 16 })])
        : null,
    ),
  );
  return card;
}

export function skeletonCards(count = 8) {
  const list = [];
  for (let i = 0; i < count; i += 1) {
    const ratio = 0.8 + ((i * 37) % 80) / 100;
    list.push(
      h("div", {
        class: "wall-card skeleton-card",
        dataset: { ar: String(ratio) },
        "aria-hidden": "true",
      },
        h("div", { class: "skeleton-card__shine" }),
      ),
    );
  }
  return list;
}

export function topicCard(topic, { index = 0, eager = false, compact = false } = {}) {
  const card = h("a", {
    class: `topic-card ${compact ? "topic-card--compact" : ""}`.trim(),
    href: `#/topic/${topic.id}`,
  });
  const media = h("div", { class: "topic-card__media" });
  if (topic.headerPic) {
    media.append(lazyImage(topic.headerPic, {
      width: 800,
      eager,
      alt: topic.name,
      sizes: compact ? "300px" : "(min-width: 1100px) 25vw, (min-width: 700px) 33vw, 50vw",
    }));
  }
  card.append(
    media,
    h("div", { class: "topic-card__veil" }),
    h("div", { class: "topic-card__top" },
      h("span", { class: "topic-card__index" }, String(index + 1).padStart(2, "0")),
      topic.className ? h("span", { class: "topic-card__class" }, topic.className) : null,
    ),
    h("div", { class: "topic-card__body" },
      h("h3", { class: "topic-card__name" }, topic.name),
      h("p", { class: "topic-card__meta" }, [
        `${formatCount(topic.picCnt)} 图`,
        topic.videoCnt ? ` · ${formatCount(topic.videoCnt)} 视频` : "",
        ` · ${formatCount(topic.viewcnt)} 浏览`,
      ]),
    ),
  );
  return card;
}

export function pageHeader({ index = "", kicker = "", title, lede = "", actions = null }) {
  return h("header", { class: "page-head" },
    h("div", { class: "page-head__main" },
      h("p", { class: "kicker" },
        index ? h("span", { class: "kicker__index" }, index) : null,
        h("span", {}, kicker),
      ),
      h("h1", { class: "page-head__title" }, title),
    ),
    h("div", { class: "page-head__aside" },
      lede ? h("p", { class: "page-head__lede" }, lede) : null,
      actions,
    ),
  );
}

export function sectionHead({ kicker = "", title, action = null, id = "" }) {
  return h("div", { class: "section-head", id },
    h("div", { class: "section-head__text" },
      kicker ? h("p", { class: "section-head__kicker" }, kicker) : null,
      h("h2", { class: "section-head__title" }, title),
    ),
    action,
  );
}

export function emptyState({ glyph = "空", title = "这里还是空的", text = "", action = null } = {}) {
  return h("div", { class: "state-panel" },
    h("div", { class: "state-panel__glyph", "aria-hidden": "true" }, glyph),
    h("h3", { class: "state-panel__title" }, title),
    text ? h("p", { class: "state-panel__text" }, text) : null,
    action,
  );
}

export function errorState({ title = "网络走神了", text = "上游没有回应，稍后再试一次。", onRetry } = {}) {
  return h("div", { class: "state-panel state-panel--error" },
    h("div", { class: "state-panel__glyph", "aria-hidden": "true" }, "!"),
    h("h3", { class: "state-panel__title" }, title),
    h("p", { class: "state-panel__text" }, text),
    onRetry
      ? h("button", { type: "button", class: "btn btn--primary", onclick: onRetry }, [
          icon("refresh", { size: 16 }),
          "再试一次",
        ])
      : null,
  );
}

export function loadingRow(text = "加载中") {
  return h("div", { class: "loading-row" },
    h("span", { class: "loading-row__dot" }),
    h("span", { class: "loading-row__dot" }),
    h("span", { class: "loading-row__dot" }),
    h("span", { class: "loading-row__text" }, text),
  );
}

export function endRow(text = "到底了", href, action) {
  return h("div", { class: "end-row" },
    h("span", { class: "end-row__line" }),
    h("span", { class: "end-row__text" }, text),
    href
      ? h("a", { class: "end-row__link", href }, [action || "继续探索", icon("arrow-right", { size: 14 })])
      : null,
    h("span", { class: "end-row__line" }),
  );
}

export function segmented({ options, value, onChange, label = "" }) {
  const group = h("div", {
    class: "segmented",
    role: "group",
    "aria-label": label || "切换",
  });
  for (const option of options) {
    const button = h("button", {
      type: "button",
      class: `segmented__item ${option.value === value ? "is-active" : ""}`.trim(),
      "aria-pressed": option.value === value ? "true" : "false",
      onclick: () => {
        if (option.value === value) return;
        onChange?.(option.value);
      },
    }, [
      option.icon ? icon(option.icon, { size: 15 }) : null,
      option.label,
      option.count !== undefined ? h("span", { class: "segmented__count" }, formatCount(option.count)) : null,
    ]);
    group.append(button);
  }
  return group;
}

export function textButton(text, onClick, { iconName = "", className = "" } = {}) {
  return h("button", {
    type: "button",
    class: `text-btn ${className}`.trim(),
    onclick: onClick,
  }, [iconName ? icon(iconName, { size: 15 }) : null, text]);
}

export function chip({ label, active = false, onClick, count, avatarUrl, title } = {}) {
  const button = h("button", {
    type: "button",
    class: `chip ${active ? "is-active" : ""}`.trim(),
    "aria-pressed": active ? "true" : "false",
    title: title || label,
    onclick: onClick,
  });
  if (avatarUrl) {
    button.append(
      h("span", { class: "chip__avatar" },
        lazyImage(avatarUrl, { width: 80, sizes: "24px", alt: "" }),
      ),
    );
  }
  button.append(h("span", { class: "chip__label" }, label));
  if (count !== undefined) button.append(h("span", { class: "chip__count" }, formatCount(count)));
  return button;
}

export function statRow(item) {
  const stats = [];
  if (item.view || item.down) stats.push({ iconName: "eye", value: item.view || item.down, label: "浏览" });
  if (item.down) stats.push({ iconName: "download", value: item.down, label: "下载" });
  if (item.praise) stats.push({ iconName: "heart", value: item.praise, label: "点赞" });
  return h("div", { class: "stat-row" },
    stats.map((stat) =>
      h("span", { class: "stat-row__item", title: stat.label }, [
        icon(stat.iconName, { size: 14 }),
        formatCount(stat.value),
      ]),
    ),
  );
}

export function toast(message, { duration = 2200 } = {}) {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const node = h("div", { class: "toast", role: "status" }, message);
  root.append(node);
  while (root.children.length > 3) root.firstElementChild.remove();
  requestAnimationFrame(() => node.classList.add("is-in"));
  setTimeout(() => {
    node.classList.remove("is-in");
    setTimeout(() => node.remove(), 260);
  }, duration);
}

export { clear };

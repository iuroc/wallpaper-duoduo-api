/** 全屏壁纸查看器：滑动切换、双击/双指缩放、下滑关闭、下载与收藏。 */

import { h, clear } from "./dom.js";
import { icon } from "./icons.js";
import { mediaUrl, config } from "./config.js";
import { favorites } from "./store.js";
import { avatar, favoriteButton, statRow, toast } from "./ui.js";
import { clamp, formatDate, isTouchDevice } from "./util.js";

const ZOOM_MAX = 4;
const SWIPE_X = 64;
const SWIPE_CLOSE_Y = 112;

let viewer;
let stage;
let anim;
let canvas;
let mediaHost;
let topBar;
let bottomBar;
let counterCurrent;
let counterTotal;
let metaHost;
let actionHost;
let favHost;
let closeButton;
let hint;

const state = {
  open: false,
  items: [],
  index: 0,
  scale: 1,
  tx: 0,
  ty: 0,
  pointers: new Map(),
  pointerStart: null,
  pinch: null,
  moved: false,
  lastTapAt: 0,
  tapTimer: 0,
  switching: false,
  chromeHidden: false,
  trigger: null,
  mediaEl: null,
  wheelAt: 0,
  closeTimer: 0,
};

function build() {
  if (viewer) return;
  viewer = h("div", {
    class: "viewer",
    id: "viewer",
    role: "dialog",
    "aria-modal": "true",
    "aria-label": "壁纸预览",
    hidden: true,
  });

  stage = h("div", { class: "viewer__stage" });
  anim = h("div", { class: "viewer__anim" });
  canvas = h("div", { class: "viewer__canvas" });
  mediaHost = h("div", { class: "viewer__media" });
  canvas.append(mediaHost);
  anim.append(canvas);
  stage.append(anim);

  closeButton = h("button", {
    type: "button",
    class: "viewer__btn",
    "aria-label": "关闭预览",
    onclick: closeViewer,
  }, icon("close", { size: 20 }));

  counterCurrent = h("span", { class: "viewer__counter-current" }, "1");
  counterTotal = h("span", {}, "1");
  topBar = h("header", { class: "viewer__top" },
    closeButton,
    h("div", { class: "viewer__counter", "aria-live": "polite" }, [
      counterCurrent,
      h("span", { class: "viewer__slash" }, "/"),
      counterTotal,
    ]),
    h("div", { class: "viewer__fav", ref: (el) => { favHost = el; } }),
  );

  metaHost = h("div", { class: "viewer__meta" });
  actionHost = h("div", { class: "viewer__actions" });
  bottomBar = h("div", { class: "viewer__bottom" },
    metaHost,
    actionHost,
  );

  hint = h("div", { class: "viewer__hint" },
    isTouchDevice()
      ? "左右滑动切换 · 双击放大 · 下滑关闭"
      : "← → 切换 · 双击放大 · Esc 关闭",
  );

  viewer.append(
    h("div", { class: "viewer__backdrop", onclick: closeViewer }),
    stage,
    topBar,
    bottomBar,
    hint,
    h("button", {
      type: "button",
      class: "viewer__nav viewer__nav--prev",
      "aria-label": "上一张",
      onclick: () => go(-1),
    }, icon("arrow-left", { size: 22 })),
    h("button", {
      type: "button",
      class: "viewer__nav viewer__nav--next",
      "aria-label": "下一张",
      onclick: () => go(1),
    }, icon("arrow-right", { size: 22 })),
  );

  document.body.append(viewer);
  bindEvents();
}

function bindEvents() {
  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerup", onPointerUp);
  stage.addEventListener("pointercancel", onPointerUp);
  viewer.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("favorites:change", () => {
    if (state.open) renderFavorite();
  });
  window.addEventListener("hashchange", () => {
    if (state.open) closeViewer();
  });
}

function current() {
  return state.items[state.index] || null;
}

function isVideo(item = current()) {
  return Boolean(item?.isVideo);
}

function onPointerDown(event) {
  if (!state.open || isVideo() || event.button > 0) return;
  if (event.target.closest("button, a, video")) return;
  clearTimeout(state.tapTimer);
  stage.setPointerCapture?.(event.pointerId);
  state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  state.moved = false;

  if (state.pointers.size === 2) {
    const [a, b] = [...state.pointers.values()];
    state.pinch = {
      startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      startScale: state.scale,
      startTx: state.tx,
      startTy: state.ty,
    };
    state.pointerStart = null;
    return;
  }

  if (state.pointers.size === 1) {
    state.pointerStart = {
      x: event.clientX,
      y: event.clientY,
      tx: state.tx,
      ty: state.ty,
      at: performance.now(),
    };
  }
}

function onPointerMove(event) {
  if (!state.pointers.has(event.pointerId)) return;
  state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (state.pointers.size === 2 && state.pinch) {
    const [a, b] = [...state.pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const nextScale = clamp(
      state.pinch.startScale * (dist / state.pinch.startDist),
      1,
      ZOOM_MAX,
    );
    const rect = stage.getBoundingClientRect();
    const midX = (a.x + b.x) / 2 - (rect.left + rect.width / 2);
    const midY = (a.y + b.y) / 2 - (rect.top + rect.height / 2);
    const k = nextScale / state.pinch.startScale;
    state.scale = nextScale;
    state.tx = midX * (1 - k) + state.pinch.startTx * k;
    state.ty = midY * (1 - k) + state.pinch.startTy * k;
    clampPan();
    applyTransform(false);
    state.moved = true;
    return;
  }

  if (!state.pointerStart || state.pointers.size !== 1) return;
  const dx = event.clientX - state.pointerStart.x;
  const dy = event.clientY - state.pointerStart.y;
  if (Math.abs(dx) + Math.abs(dy) > 6) state.moved = true;

  if (state.scale > 1) {
    state.tx = state.pointerStart.tx + dx;
    state.ty = state.pointerStart.ty + dy;
    clampPan();
    applyTransform(false);
    return;
  }

  if (Math.abs(dx) > Math.abs(dy)) {
    anim.style.transition = "none";
    anim.style.transform = `translate3d(${dx * 0.38}px, 0, 0)`;
  } else if (dy > 0) {
    anim.style.transition = "none";
    anim.style.transform = `translate3d(0, ${dy * 0.5}px, 0) scale(${1 - Math.min(dy / 1600, 0.08)})`;
    viewer.classList.add("is-pulling-down");
  }
}

function onPointerUp(event) {
  if (!state.pointers.has(event.pointerId)) return;
  state.pointers.delete(event.pointerId);

  if (state.pinch) {
    if (state.pointers.size < 2) {
      state.pinch = null;
      if (state.scale <= 1.02) resetZoom(true);
      else applyTransform(true);
      if (state.pointers.size === 1) {
        const [point] = [...state.pointers.values()];
        state.pointerStart = {
          x: point.x,
          y: point.y,
          tx: state.tx,
          ty: state.ty,
          at: performance.now(),
        };
      }
    }
    return;
  }

  if (!state.pointerStart) return;
  const start = state.pointerStart;
  state.pointerStart = null;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  const dt = performance.now() - start.at;

  viewer.classList.remove("is-pulling-down");

  if (state.scale > 1) {
    applyTransform(true);
    return;
  }

  if (Math.abs(dx) > SWIPE_X && Math.abs(dx) > Math.abs(dy) * 1.2) {
    go(dx < 0 ? 1 : -1);
    return;
  }
  if (dy > SWIPE_CLOSE_Y && Math.abs(dy) > Math.abs(dx) * 1.4) {
    closeViewer();
    return;
  }

  anim.style.transition = "transform .24s cubic-bezier(.22,.8,.3,1)";
  anim.style.transform = "";

  if (!state.moved && dt < 350) {
    const now = performance.now();
    if (now - state.lastTapAt < 300) {
      clearTimeout(state.tapTimer);
      state.lastTapAt = 0;
      toggleZoom(event.clientX, event.clientY);
    } else {
      state.lastTapAt = now;
      clearTimeout(state.tapTimer);
      state.tapTimer = setTimeout(() => {
        if (!state.moved) toggleChrome();
      }, 300);
    }
  }
}

function onWheel(event) {
  if (!state.open || isVideo()) return;
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.16 : 0.86;
    zoomAt(event.clientX, event.clientY, clamp(state.scale * factor, 1, ZOOM_MAX));
    return;
  }
  if (state.scale > 1) return;
  if (Math.abs(event.deltaY) < 12) return;
  const now = performance.now();
  if (now - state.wheelAt < 420) return;
  state.wheelAt = now;
  event.preventDefault();
  go(event.deltaY > 0 ? 1 : -1);
}

function onKeyDown(event) {
  if (!state.open) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeViewer();
    return;
  }
  if (event.key === "Tab") {
    trapFocus(event);
    return;
  }
  const item = current();
  switch (event.key) {
    case "ArrowLeft":
      event.preventDefault();
      go(-1);
      break;
    case "ArrowRight":
      event.preventDefault();
      go(1);
      break;
    case "+":
    case "=":
      event.preventDefault();
      zoomAt(window.innerWidth / 2, window.innerHeight / 2, clamp(state.scale * 1.25, 1, ZOOM_MAX));
      break;
    case "-":
    case "_":
      event.preventDefault();
      zoomAt(window.innerWidth / 2, window.innerHeight / 2, clamp(state.scale / 1.25, 1, ZOOM_MAX));
      break;
    case "0":
      resetZoom(true);
      break;
    case "f":
    case "F":
      if (item) {
        const saved = favorites.toggle(item);
        toast(saved ? "已收进你的画册" : "已从画册移除");
      }
      break;
    case "d":
    case "D":
      if (item) download(item);
      break;
    default:
      break;
  }
}

function trapFocus(event) {
  const focusable = [...viewer.querySelectorAll("button, a, video, [tabindex='0']")].filter(
    (el) => !el.hidden && el.offsetParent !== null,
  );
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function clampPan() {
  if (state.scale <= 1) {
    state.tx = 0;
    state.ty = 0;
    return;
  }
  const rect = stage.getBoundingClientRect();
  const maxX = (rect.width * (state.scale - 1)) / 2;
  const maxY = (rect.height * (state.scale - 1)) / 2;
  state.tx = clamp(state.tx, -maxX, maxX);
  state.ty = clamp(state.ty, -maxY, maxY);
}

function applyTransform(animated) {
  canvas.style.transition = animated
    ? "transform .26s cubic-bezier(.22,.8,.3,1)"
    : "none";
  canvas.style.transform = `translate3d(${state.tx.toFixed(2)}px, ${state.ty.toFixed(2)}px, 0) scale(${state.scale.toFixed(4)})`;
}

function resetZoom(animated) {
  state.scale = 1;
  state.tx = 0;
  state.ty = 0;
  applyTransform(animated);
}

function zoomAt(clientX, clientY, nextScale) {
  const rect = stage.getBoundingClientRect();
  const cx = clientX - (rect.left + rect.width / 2);
  const cy = clientY - (rect.top + rect.height / 2);
  const k = nextScale / state.scale;
  state.tx = cx * (1 - k) + state.tx * k;
  state.ty = cy * (1 - k) + state.ty * k;
  state.scale = nextScale;
  clampPan();
  applyTransform(true);
}

function toggleZoom(clientX, clientY) {
  if (state.scale > 1.05) resetZoom(true);
  else zoomAt(clientX, clientY, 2.3);
}

function toggleChrome() {
  state.chromeHidden = !state.chromeHidden;
  viewer.classList.toggle("is-chrome-hidden", state.chromeHidden);
}

function renderFavorite() {
  if (!favHost) return;
  clear(favHost);
  const item = current();
  if (item) favHost.append(favoriteButton(item));
}

function renderMeta(item) {
  clear(metaHost);
  const name = item.user?.name || item.sourceName || item.className || "壁纸多多";
  metaHost.append(
    h("div", { class: "viewer__author" },
      avatar(item.user, { size: 38 }),
      h("div", { class: "viewer__author-text" },
        h("span", { class: "viewer__name" }, name),
        h("span", { class: "viewer__sub" }, [
          item.className || item.sourceName || "壁纸多多",
          item.date ? ` · ${formatDate(item.date)}` : "",
        ]),
      ),
    ),
    statRow(item),
  );
  if (item.labels?.length) {
    metaHost.append(
      h("div", { class: "viewer__labels" },
        item.labels.slice(0, 5).map((label) => h("span", { class: "viewer__label" }, label)),
      ),
    );
  }
}

function renderActions(item) {
  clear(actionHost);
  actionHost.append(
    h("button", {
      type: "button",
      class: "btn btn--light",
      onclick: () => download(item),
    }, [icon("download", { size: 17 }), item.isVideo ? "下载视频" : "下载原图"]),
    h("button", {
      type: "button",
      class: "btn btn--ghost-light",
      onclick: () => share(item),
    }, [icon("share", { size: 17 }), "分享"]),
  );
}

function render() {
  const item = current();
  if (!item) return;
  clear(mediaHost);
  state.mediaEl = null;
  resetZoom(false);
  anim.style.transition = "none";
  anim.style.transform = "";
  viewer.classList.remove("is-chrome-hidden");
  state.chromeHidden = false;

  if (item.thumb) {
    mediaHost.append(
      h("div", {
        class: "viewer__placeholder",
        style: {
          backgroundImage: `url("${mediaUrl(item.thumb, { width: 400 }).replace(/"/g, "%22")}")`,
        },
      }),
    );
  }

  if (item.isVideo) {
    const video = h("video", {
      class: "viewer__video",
      controls: true,
      autoplay: true,
      loop: true,
      muted: true,
      playsInline: true,
      preload: "metadata",
    });
    video.addEventListener("loadeddata", () => video.classList.add("is-loaded"), { once: true });
    video.addEventListener("error", () => showMediaError(), { once: true });
    video.poster = mediaUrl(item.thumb, { width: 800 });
    video.src = mediaUrl(item.url);
    mediaHost.append(video);
    state.mediaEl = video;
    stage.classList.add("is-video");
  } else {
    stage.classList.remove("is-video");
    const img = h("img", {
      class: "viewer__image",
      alt: item.title || "壁纸预览",
      draggable: false,
    });
    const markLoaded = () => img.classList.add("is-loaded");
    img.addEventListener("load", markLoaded, { once: true });
    img.addEventListener("error", () => showMediaError(), { once: true });
    img.src = mediaUrl(item.url);
    if (img.complete) {
      if (img.naturalWidth > 0) markLoaded();
      else showMediaError();
    }
    mediaHost.append(img);
    state.mediaEl = img;
    preloadNeighbors();
  }

  counterCurrent.textContent = String(state.index + 1);
  counterTotal.textContent = String(state.items.length);
  renderFavorite();
  renderMeta(item);
  renderActions(item);
  hint.textContent = item.isVideo
    ? isTouchDevice()
      ? "使用视频控件播放 · 左上角关闭"
      : "视频控件播放 · ← → 切换 · Esc 关闭"
    : isTouchDevice()
      ? "左右滑动切换 · 双击放大 · 下滑关闭"
      : "← → 切换 · 双击放大 · Esc 关闭";

  const hasPrev = state.index > 0;
  const hasNext = state.index < state.items.length - 1;
  viewer.querySelector(".viewer__nav--prev").disabled = !hasPrev;
  viewer.querySelector(".viewer__nav--next").disabled = !hasNext;
}

function showMediaError() {
  if (mediaHost.querySelector(".viewer__error")) return;
  const box = h("div", { class: "viewer__error" },
    h("span", {}, "这张图暂时加载失败"),
    h("a", { href: current()?.url || "#", target: "_blank", rel: "noopener" }, "在新窗口打开原图"),
  );
  mediaHost.append(box);
}

function preloadNeighbors() {
  for (const delta of [-1, 1]) {
    const item = state.items[state.index + delta];
    if (!item || item.isVideo) continue;
    const img = new Image();
    img.src = mediaUrl(item.thumb, { width: 800 });
  }
}

function go(delta) {
  if (state.switching || !state.open) return;
  const next = state.index + delta;
  if (next < 0 || next >= state.items.length) {
    anim.style.transition = "transform .18s";
    anim.style.transform = `translate3d(${delta > 0 ? -26 : 26}px, 0, 0)`;
    setTimeout(() => {
      anim.style.transform = "";
    }, 180);
    return;
  }
  state.switching = true;
  const dir = delta > 0 ? -1 : 1;
  anim.style.transition = "transform .18s ease, opacity .18s ease";
  anim.style.transform = `translate3d(${dir * 46}px, 0, 0)`;
  anim.style.opacity = "0";
  setTimeout(() => {
    state.index = next;
    render();
    anim.style.transition = "none";
    anim.style.transform = `translate3d(${-dir * 46}px, 0, 0)`;
    anim.style.opacity = "0";
    requestAnimationFrame(() => {
      anim.style.transition = "transform .26s cubic-bezier(.22,.8,.3,1), opacity .26s";
      anim.style.transform = "";
      anim.style.opacity = "1";
      setTimeout(() => {
        state.switching = false;
      }, 280);
    });
  }, 175);
}

function fileName(item) {
  const ext = (item.url.match(/\.(jpe?g|png|webp|mp4|gif)(?:\?|$)/i) || [])[1] ||
    (item.isVideo ? "mp4" : "jpg");
  return `duoduo-${item.id}.${ext.toLowerCase()}`;
}

function download(item) {
  const url = mediaUrl(item.url, { download: true, name: fileName(item) });
  if (config.proxyAvailable) {
    const link = h("a", { href: url, download: fileName(item), hidden: true });
    document.body.append(link);
    link.click();
    link.remove();
    toast("开始下载原图");
  } else {
    window.open(item.url, "_blank", "noopener");
  }
}

async function share(item) {
  const data = {
    title: `多多画廊 · ${item.user?.name || item.sourceName || "壁纸"}`,
    text: "发现一张好看的壁纸",
    url: location.href,
  };
  if (navigator.share) {
    try {
      await navigator.share(data);
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(location.href);
    toast("链接已复制");
  } catch {
    const input = document.createElement("textarea");
    input.value = location.href;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.append(input);
    input.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    input.remove();
    toast(copied ? "链接已复制" : "复制失败，请手动复制地址栏");
  }
}

export function openViewer(items, index, { trigger } = {}) {
  build();
  if (!Array.isArray(items) || items.length === 0) return;
  state.items = items;
  state.index = clamp(index, 0, items.length - 1);
  state.open = true;
  state.trigger = trigger || document.activeElement;
  state.moved = false;
  state.lastTapAt = 0;
  clearTimeout(state.closeTimer);
  state.pointers.clear();
  state.pointerStart = null;
  state.pinch = null;
  viewer.hidden = false;
  viewer.setAttribute("aria-hidden", "false");
  document.documentElement.classList.add("is-viewer-open");
  requestAnimationFrame(() => {
    viewer.classList.add("is-open");
    render();
    closeButton.focus({ preventScroll: true });
  });
}

export function closeViewer() {
  if (!state.open) return;
  state.open = false;
  viewer.classList.remove("is-open", "is-pulling-down", "is-chrome-hidden");
  document.documentElement.classList.remove("is-viewer-open");
  stage.classList.remove("is-video");
  if (state.mediaEl?.tagName === "VIDEO") {
    state.mediaEl.pause();
    state.mediaEl.removeAttribute("src");
    state.mediaEl.load();
  }
  const trigger = state.trigger;
  state.trigger = null;
  clearTimeout(state.closeTimer);
  state.closeTimer = setTimeout(() => {
    viewer.hidden = true;
    viewer.setAttribute("aria-hidden", "true");
    clear(mediaHost);
    state.mediaEl = null;
    trigger?.focus?.({ preventScroll: true });
  }, 240);
}

export function initViewer() {
  build();
}

export function viewerIsOpen() {
  return state.open;
}

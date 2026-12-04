/** 应用外壳：侧栏 / 底栏导航、收藏角标、数据源状态、全局快捷键。 */

import { h, qs } from "./lib/dom.js";
import { icon } from "./lib/icons.js";
import { favorites } from "./lib/store.js";
import { toast, syncFavoriteButtons } from "./lib/ui.js";
import { initViewer } from "./lib/viewer.js";
import { initHScroll } from "./lib/hscroll.js";
import { raf } from "./lib/dom.js";
import { startRouter, renderRoute } from "./router.js";

const NAV = [
  { key: "home", label: "发现", en: "DISCOVER", href: "#/", icon: "home" },
  { key: "categories", label: "分类", en: "CATEGORIES", href: "#/categories", icon: "grid" },
  { key: "topics", label: "专题", en: "TOPICS", href: "#/topics", icon: "layers" },
  { key: "search", label: "搜索", en: "SEARCH", href: "#/search", icon: "search" },
  { key: "saved", label: "收藏", en: "SAVED", href: "#/saved", icon: "heart" },
];

function buildNavigation() {
  const rail = document.getElementById("rail-nav");
  const tabbar = document.getElementById("tabbar");
  if (rail) {
    for (const [index, item] of NAV.entries()) {
      rail.append(
        h("a", {
          class: "rail-link",
          href: item.href,
          dataset: { nav: item.key },
        },
          h("span", { class: "rail-link__index" }, String(index + 1).padStart(2, "0")),
          h("span", { class: "rail-link__icon" }, icon(item.icon, { size: 18 })),
          h("span", { class: "rail-link__label" },
            h("b", {}, item.label),
            h("small", {}, item.en),
          ),
          item.key === "saved"
            ? h("span", { class: "rail-link__count", "data-fav-count": "" }, "0")
            : h("span", { class: "rail-link__arrow" }, icon("arrow-up-right", { size: 14 })),
        ),
      );
    }
  }
  if (tabbar) {
    for (const item of NAV) {
      const link = h("a", {
        class: "tab",
        href: item.href,
        dataset: { nav: item.key },
      },
        h("span", { class: "tab__icon" }, icon(item.icon, { size: 22 })),
        h("span", { class: "tab__label" }, item.label),
        item.key === "saved"
          ? h("span", { class: "tab__badge", "data-fav-count": "" }, "0")
          : null,
      );
      tabbar.append(link);
    }
  }
}

function updateFavoriteCounts() {
  const count = favorites.count();
  for (const node of document.querySelectorAll("[data-fav-count]")) {
    node.textContent = String(count);
    node.classList.toggle("is-empty", count === 0);
  }
}

function markActive(nav) {
  for (const link of document.querySelectorAll("[data-nav]")) {
    const active = link.dataset.nav === nav;
    link.classList.toggle("is-active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function registerEvents() {
  window.addEventListener("route:change", (event) => {
    markActive(event.detail.nav);
  });

  window.addEventListener("favorites:change", () => {
    updateFavoriteCounts();
    syncFavoriteButtons();
  });

  window.addEventListener("toast", (event) => {
    toast(event.detail?.message || "");
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    const editable =
      target instanceof HTMLElement &&
      (target.matches("input, textarea, select") || target.isContentEditable);
    if (event.key === "/" && !editable) {
      event.preventDefault();
      if (location.hash === "#/search") {
        qs(".search-field input")?.focus();
      } else {
        location.hash = "#/search";
        setTimeout(() => qs(".search-field input")?.focus(), 180);
      }
    }
  });

  window.addEventListener("api:state", (event) => {
    const text = document.getElementById("live-text");
    const dot = document.getElementById("live-dot");
    if (!text || !dot) return;
    const state = event.detail?.state || "idle";
    dot.dataset.state = state;
    text.textContent =
      state === "loading" ? "连接中" : state === "ok" ? "在线" : state === "error" ? "异常" : "待连接";
  });

  const progress = document.getElementById("scroll-progress");
  if (progress) {
    const update = raf(() => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const value = max > 0 ? window.scrollY / max : 0;
      progress.style.transform = `scaleX(${Math.min(1, Math.max(0, value))})`;
    });
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    update();
  }
}

function setDate() {
  const node = document.getElementById("rail-date");
  if (!node) return;
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  node.textContent = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`;
}

function boot() {
  buildNavigation();
  updateFavoriteCounts();
  registerEvents();
  setDate();
  initViewer();
  initHScroll();
  startRouter();

  // 让底部导航在内容变化时保持正确角标
  window.addEventListener("load", updateFavoriteCounts);
  if (location.hash === "#/") {
    // 首次进入时把焦点留在文档，避免移动端键盘弹出
    document.activeElement?.blur?.();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}

// 供导航栏 logo / 离线调试使用
export { renderRoute };

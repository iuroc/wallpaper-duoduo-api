/** Hash 路由。视图模块导出 mount(root, ctx)，可返回 cleanup 函数。 */

import { buildHash, parseHash } from "./lib/util.js";
import { errorState } from "./lib/ui.js";
import { h } from "./lib/dom.js";

const ROUTES = [
  {
    pattern: /^\/$/,
    nav: "home",
    title: "发现",
    load: () => import("./views/home.js"),
  },
  {
    pattern: /^\/categories$/,
    nav: "categories",
    title: "分类",
    load: () => import("./views/categories.js"),
  },
  {
    pattern: /^\/class\/(\d+)$/,
    nav: "categories",
    title: "分类",
    keys: ["classId"],
    load: () => import("./views/category.js"),
  },
  {
    pattern: /^\/topics$/,
    nav: "topics",
    title: "专题",
    load: () => import("./views/topics.js"),
  },
  {
    pattern: /^\/topic\/(\d+)$/,
    nav: "topics",
    title: "专题",
    keys: ["topicId"],
    load: () => import("./views/topic.js"),
  },
  {
    pattern: /^\/search$/,
    nav: "search",
    title: "搜索",
    load: () => import("./views/search.js"),
  },
  {
    pattern: /^\/saved$/,
    nav: "saved",
    title: "收藏",
    load: () => import("./views/saved.js"),
  },
];

let cleanup = null;
let controller = null;
let token = 0;
let started = false;

function matchRoute(path) {
  for (const route of ROUTES) {
    const result = route.pattern.exec(path);
    if (!result) continue;
    const params = {};
    (route.keys || []).forEach((key, index) => {
      params[key] = result[index + 1];
    });
    return { route, params };
  }
  return null;
}

function setRouting(on) {
  document.documentElement.classList.toggle("is-routing", on);
}

function announce(path, matched) {
  window.dispatchEvent(
    new CustomEvent("route:change", {
      detail: {
        path,
        nav: matched?.route.nav || "",
        title: matched?.route.title || "",
      },
    }),
  );
}

export async function renderRoute() {
  const parsed = parseHash();
  const matched = matchRoute(parsed.path);
  const main = document.getElementById("main");
  if (!main) return;

  const current = ++token;
  cleanup?.();
  cleanup = null;
  controller?.abort();
  controller = new AbortController();
  setRouting(true);

  main.classList.remove("view-enter");
  main.replaceChildren();
  void main.offsetWidth;

  if (!matched) {
    const { emptyState } = await import("./lib/ui.js");
    main.append(
      emptyState({
        glyph: "404",
        title: "这条小路还没有壁纸",
        text: "地址可能写错了，回到发现页继续逛。",
        action: h("a", { class: "btn btn--primary", href: "#/" }, "回到发现"),
      }),
    );
    document.title = "页面不存在 · 多多画廊";
    announce(parsed.path, null);
    setRouting(false);
    return;
  }

  datasetNav(matched.route.nav);
  document.title = `${matched.route.title} · 多多画廊`;
  announce(parsed.path, matched);
  window.scrollTo(0, 0);

  try {
    const module = await matched.route.load();
    if (current !== token) return;
    const result = module.mount(main, {
      params: matched.params,
      query: parsed.query,
      signal: controller.signal,
      path: parsed.path,
    });
    const maybeCleanup = result instanceof Promise ? await result : result;
    if (current !== token) {
      if (typeof maybeCleanup === "function") maybeCleanup();
      return;
    }
    cleanup = typeof maybeCleanup === "function" ? maybeCleanup : null;
    main.classList.add("view-enter");
  } catch (error) {
    if (current !== token) return;
    if (controller.signal.aborted) return;
    main.replaceChildren(
      errorState({
        title: "页面加载失败",
        text: error?.message || "未知错误",
        onRetry: () => renderRoute(),
      }),
    );
  } finally {
    if (current === token) setRouting(false);
  }
}

function datasetNav(nav) {
  document.documentElement.dataset.nav = nav || "";
}

export function startRouter() {
  if (started) return;
  started = true;
  if (!location.hash) history.replaceState(null, "", "#/");
  window.addEventListener("hashchange", () => renderRoute());
  renderRoute();
}

export function navigate(path, { replace = false } = {}) {
  const hash = path.startsWith("#") ? path : `#${path}`;
  if (replace) {
    history.replaceState(null, "", hash);
    renderRoute();
  } else {
    location.hash = hash;
  }
}

/** 只替换当前地址栏的 query，不重新渲染（用于标签/排序切换）。 */
export function replaceQuery(path, query) {
  history.replaceState(null, "", buildHash(path, query));
}

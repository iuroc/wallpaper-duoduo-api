import { h } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { api, normalizeWallpaper } from "../lib/api.js";
import { findClass, seedClasses } from "../lib/catalog.js";
import { createFeedGrid } from "../lib/feed-grid.js";
import { PagedEngine } from "../lib/feed.js";
import {
  chip,
  emptyState,
  lazyImage,
  segmented,
} from "../lib/ui.js";
import { formatCount } from "../lib/util.js";
import { replaceQuery } from "../router.js";

function normalizeList(items) {
  return Array.isArray(items) ? items.map((item) => ({ ...item })) : [];
}

export function mount(root, { params, query, signal }) {
  const classId = Number(params.classId);
  const cls = findClass(seedClasses, classId);

  if (!cls) {
    root.append(
      emptyState({
        glyph: "404",
        title: "没有找到这个分类",
        text: "它可能被下线了，回分类页看看。",
        action: h("a", { class: "btn btn--primary", href: "#/categories" }, "回到分类"),
      }),
    );
    return;
  }

  let labels = normalizeList(cls.labels);
  const requestedLabelId = query.get("label")
    ? String(query.get("label"))
    : null;
  // 快照可能滞后于线上（尤其是 9999 热门引用标签）：
  // 请求的 label 不在快照里时先记下来，等 live labels 回来再决定。
  let pendingRequestedLabel =
    requestedLabelId && !labels.some((label) => String(label.id) === requestedLabelId)
      ? requestedLabelId
      : null;
  let activeLabel =
    labels.find((label) => String(label.id) === requestedLabelId) ||
    labels.find((label) => label.isAll) ||
    labels[0] ||
    null;
  let res = query.get("res") === "video" ? "video" : "pic";
  let sort = query.get("sort") === "new" ? "new" : "";

  document.title = `${cls.name} · 分类 · 多多画廊`;

  const back = h("a", { class: "back-link", href: "#/categories" }, [
    icon("arrow-left", { size: 16 }),
    "全部分类",
  ]);

  const title = h("h1", { class: "detail-title" }, cls.name);
  const kicker = h("p", { class: "kicker" }, [
    h("span", { class: "kicker__index" }, "05"),
    cls.isHot ? "AGGREGATE / 9999" : `CATEGORY / ${cls.id}`,
  ]);
  const lede = h("p", { class: "detail-lede" });

  const art = h("div", { class: `detail-art ${cls.isHot ? "detail-art--hot" : ""}`.trim() },
    cls.icon
      ? lazyImage(cls.icon, { width: 400, alt: "", sizes: "170px", eager: true, className: "detail-art__img" })
      : h("span", { class: "detail-art__glyph", "aria-hidden": "true" }, cls.name.slice(0, 1)),
    h("span", { class: "detail-art__frame", "aria-hidden": "true" }),
  );

  const head = h("header", { class: "detail-head" },
    h("div", { class: "detail-head__copy" }, kicker, title, lede),
    art,
  );
  root.append(back, head);

  const chipHost = h("div", {
    class: "chip-bar",
    role: "group",
    "aria-label": "标签",
    "data-hscroll": "wheel",
  });
  const countEl = h("span", { class: "feed-count" }, "正在铺开");
  const resHost = h("div", { class: "segmented-host" });
  const sortButton = h("button", {
    type: "button",
    class: "sort-btn",
    title: "切换排序",
    onclick: () => setSort(sort === "new" ? "" : "new"),
  });
  const controls = h("div", { class: "controls-row" },
    resHost,
    sortButton,
    h("span", { class: "controls-row__spacer" }),
    countEl,
  );
  const sticky = h("div", { class: "sticky-controls" }, chipHost, controls);
  root.append(sticky);

  const feedRoot = h("div", { class: "feed-host", id: "feed-root" });
  root.append(feedRoot);

  let feed = null;

  function countsFor() {
    return {
      pic: activeLabel?.picCount || 0,
      video: activeLabel?.videoCount || 0,
    };
  }

  function updateLede() {
    const counts = countsFor();
    lede.textContent = activeLabel
      ? `当前「${activeLabel.name}」· 图片 ${formatCount(counts.pic)} / 视频 ${formatCount(counts.video)}`
      : "这个分类暂时没有公开标签。";
  }

  function centerActiveChip() {
    const active = chipHost.querySelector(".chip.is-active");
    if (!active) return;
    requestAnimationFrame(() => {
      const target =
        active.offsetLeft - (chipHost.clientWidth - active.offsetWidth) / 2;
      chipHost.scrollLeft = Math.max(0, target);
    });
  }

  function updateChips() {
    chipHost.replaceChildren(
      ...labels.map((label) =>
        chip({
          label: label.name,
          count: res === "pic" ? label.picCount : label.videoCount,
          active: activeLabel && label.id === activeLabel.id,
          avatarUrl: label.pic || "",
          onClick: () => setLabel(label.id),
        }),
      ),
    );
    centerActiveChip();
  }

  function updateRes() {
    const counts = countsFor();
    resHost.replaceChildren(
      segmented({
        label: "资源类型",
        value: res,
        options: [
          { value: "pic", label: "图片", icon: "image", count: counts.pic },
          { value: "video", label: "视频", icon: "video", count: counts.video },
        ],
        onChange: (value) => setRes(value),
      }),
    );
  }

  function updateSort() {
    sortButton.replaceChildren(
      icon("sort", { size: 15 }),
      sort === "new" ? "最新" : "热门",
    );
    sortButton.dataset.sort = sort || "hot";
  }

  function syncQuery() {
    const params = new URLSearchParams();
    if (pendingRequestedLabel) {
      params.set("label", pendingRequestedLabel);
    } else if (activeLabel && (!labels.find((label) => label.isAll) || !activeLabel.isAll)) {
      params.set("label", String(activeLabel.id));
    }
    if (res !== "pic") params.set("res", res);
    if (sort === "new") params.set("sort", "new");
    replaceQuery(`/class/${classId}`, params);
  }

  function rebuildFeed() {
    feed?.destroy();
    feedRoot.replaceChildren();
    if (!activeLabel) {
      feedRoot.append(
        emptyState({
          glyph: "空",
          title: "这个分类没有公开标签",
          text: "换一个分类看看。",
          action: h("a", { class: "btn btn--primary", href: "#/categories" }, "回到分类"),
        }),
      );
      countEl.textContent = "0 张";
      return;
    }
    countEl.textContent = "正在铺开";
    const labelId = activeLabel.id;
    const labelName = activeLabel.name;
    const currentRes = res;
    const currentSort = sort;
    feed = createFeedGrid({
      mount: feedRoot,
      signal,
      createEngine: () =>
        new PagedEngine(
          async (pg) => {
            const page = await api.listPage(
              labelId,
              { res: currentRes, pg, sort: currentSort },
              { signal },
            );
            return {
              items: page.items.map((item) =>
                normalizeWallpaper(item, {
                  sourceName: labelName,
                  className: cls.name,
                  labelId,
                }),
              ),
              hasmore: page.hasmore,
            };
          },
          { startPage: 0, signal },
        ),
      onCount: (count) => {
        countEl.textContent = count ? `${String(count).padStart(3, "0")} 张` : "0 张";
      },
      empty: {
        title: currentRes === "video" ? "这个标签还没有动态壁纸" : "这个标签还没有图片",
        text: currentRes === "video" ? "切回图片看看。" : "也许视频里有内容。",
        action: h("button", {
          type: "button",
          class: "btn btn--primary",
          onclick: () => setRes(currentRes === "video" ? "pic" : "video"),
        }, currentRes === "video" ? "看图片" : "看视频"),
      },
      done: {
        text: "这个标签到底了 · 换一个分类继续",
        href: "#/categories",
        action: "换一个分类",
      },
    });
  }

  function setLabel(id) {
    const next = labels.find((label) => String(label.id) === String(id));
    if (!next) return;
    pendingRequestedLabel = null;
    if (activeLabel && next.id === activeLabel.id) return;
    activeLabel = next;
    updateLede();
    updateChips();
    updateRes();
    syncQuery();
    rebuildFeed();
    feedRoot.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function setRes(value) {
    if (value === res) return;
    res = value;
    updateChips();
    updateRes();
    syncQuery();
    rebuildFeed();
  }

  function setSort(value) {
    if (value === sort) return;
    sort = value;
    updateSort();
    syncQuery();
    rebuildFeed();
  }

  updateLede();
  updateChips();
  updateRes();
  updateSort();
  syncQuery();
  rebuildFeed();

  (async () => {
    try {
      const live = await api.labels(classId, { signal });
      if (signal.aborted || !live.length) return;
      labels = live;
      const requested = pendingRequestedLabel
        ? labels.find((label) => String(label.id) === pendingRequestedLabel)
        : null;
      const stillThere = activeLabel
        ? labels.find((label) => String(label.id) === String(activeLabel.id))
        : null;
      const nextActive =
        requested ||
        stillThere ||
        labels.find((label) => label.isAll) ||
        labels[0] ||
        null;
      const changed = !activeLabel || !nextActive || nextActive.id !== activeLabel.id;
      pendingRequestedLabel = null;
      activeLabel = nextActive;
      updateLede();
      updateChips();
      updateRes();
      syncQuery();
      if (changed) {
        rebuildFeed();
      }
    } catch {
      /* 快照标签已足够用 */
    }
  })();

  return () => {
    feed?.destroy();
  };
}

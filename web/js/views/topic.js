import { h } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { api, normalizeWallpaper } from "../lib/api.js";
import { seedTopics } from "../lib/catalog.js";
import { createFeedGrid } from "../lib/feed-grid.js";
import { PagedEngine } from "../lib/feed.js";
import { emptyState, lazyImage, segmented } from "../lib/ui.js";
import { formatCount, formatDate } from "../lib/util.js";
import { replaceQuery } from "../router.js";

export function mount(root, { params, query, signal }) {
  const topicId = Number(params.topicId);
  const topic = seedTopics.find((item) => item.id === topicId);

  if (!topic) {
    root.append(
      emptyState({
        glyph: "404",
        title: "没有找到这个专题",
        text: "它可能已经下线，去专题列表看看别的。",
        action: h("a", { class: "btn btn--primary", href: "#/topics" }, "全部专题"),
      }),
    );
    return;
  }

  let res = query.get("res") === "video" ? "video" : "pic";
  let sort = query.get("sort") === "hot" ? "hot" : "new";

  document.title = `${topic.name} · 专题 · 多多画廊`;

  const back = h("a", { class: "back-link", href: "#/topics" }, [
    icon("arrow-left", { size: 16 }),
    "全部专题",
  ]);

  const chipsHost = h("div", { class: "topic-hero__chips" });
  if (topic.classId) {
    chipsHost.append(
      h("a", {
        class: "hero-chip",
        href: `#/class/${topic.classId}`,
      }, [icon("grid", { size: 13 }), topic.className || "所属分类"]),
    );
  }

  const media = h("div", { class: "topic-hero__media" });
  if (topic.headerPic) {
    media.append(
      lazyImage(topic.headerPic, {
        width: 1200,
        eager: true,
        alt: topic.name,
        sizes: "100vw",
        className: "topic-hero__img",
      }),
    );
  } else {
    media.append(h("span", { class: "topic-hero__glyph", "aria-hidden": "true" }, topic.name.slice(0, 1)));
  }

  const meta = h("p", { class: "topic-hero__meta" }, [
    `${formatCount(topic.picCnt)} 张图片`,
    topic.videoCnt ? ` · ${formatCount(topic.videoCnt)} 段视频` : "",
    ` · ${formatCount(topic.viewcnt)} 次浏览`,
    topic.updateDate ? ` · 更新于 ${formatDate(topic.updateDate)}` : "",
  ]);

  const hero = h("figure", { class: "topic-hero" },
    media,
    h("div", { class: "topic-hero__shade" }),
    h("div", { class: "topic-hero__content" },
      h("p", { class: "kicker kicker--light" }, [
        h("span", { class: "kicker__index" }, "04"),
        `TOPIC / ${topic.id}`,
      ]),
      h("h1", { class: "topic-hero__title" }, topic.name),
      meta,
      chipsHost,
    ),
    h("span", { class: "topic-hero__corner", "aria-hidden": "true" }, "CURATED"),
    h("span", { class: "topic-hero__no", "aria-hidden": "true" }, `NO.${String(topic.id).slice(-3)}`),
  );

  root.append(back, hero);

  const countEl = h("span", { class: "feed-count" }, "正在铺开");
  const resHost = h("div", { class: "segmented-host" });
  const sortHost = h("div", { class: "segmented-host" });
  const sticky = h("div", { class: "sticky-controls" },
    h("div", { class: "controls-row" },
      resHost,
      sortHost,
      h("span", { class: "controls-row__spacer" }),
      countEl,
    ),
  );
  root.append(sticky);

  const feedRoot = h("div", { class: "feed-host", id: "feed-root" });
  root.append(feedRoot);

  const foot = h("p", { class: "page-foot" },
    "专题条目来自 get_topic_list；pg=0 首屏与后续分页不重叠，站点已按完整顺序合并。",
  );
  root.append(foot);

  let feed = null;

  function syncQuery() {
    const params = new URLSearchParams();
    if (res !== "pic") params.set("res", res);
    if (sort !== "new") params.set("sort", sort);
    replaceQuery(`/topic/${topicId}`, params);
  }

  function renderControls() {
    resHost.replaceChildren(
      segmented({
        label: "资源类型",
        value: res,
        options: [
          { value: "pic", label: "图片", icon: "image", count: topic.picCnt },
          { value: "video", label: "视频", icon: "video", count: topic.videoCnt },
        ],
        onChange: (value) => {
          if (value === res) return;
          res = value;
          renderControls();
          syncQuery();
          rebuild();
        },
      }),
    );
    sortHost.replaceChildren(
      segmented({
        label: "专题排序",
        value: sort,
        options: [
          { value: "new", label: "最新" },
          { value: "hot", label: "热门" },
        ],
        onChange: (value) => {
          if (value === sort) return;
          sort = value;
          renderControls();
          syncQuery();
          rebuild();
        },
      }),
    );
  }

  function updateHeroLinks(page) {
    const labels = Array.isArray(page?.classLabels) ? page.classLabels : [];
    const circles = Array.isArray(page?.circlesTags) ? page.circlesTags : [];
    const classInfo = page?.classInfo;
    if (!labels.length && !classInfo && !circles.length) return;
    const nodes = [];
    for (const label of labels.slice(0, 4)) {
      if (!label?.id) continue;
      nodes.push(
        h("a", {
          class: "hero-chip",
          href: `#/class/${label.class_id || classInfo?.id}?label=${label.id}`,
        }, [icon("arrow-up-right", { size: 12 }), label.name]),
      );
    }
    if (!labels.length && classInfo?.id) {
      nodes.push(
        h("a", { class: "hero-chip", href: `#/class/${classInfo.id}` },
          [icon("grid", { size: 13 }), classInfo.name || "所属分类"]),
      );
    }
    for (const circle of circles.slice(0, 2)) {
      if (!circle?.name) continue;
      nodes.push(h("span", { class: "hero-chip hero-chip--ghost" }, circle.name));
    }
    if (nodes.length) chipsHost.replaceChildren(...nodes);
  }

  function rebuild() {
    feed?.destroy();
    feedRoot.replaceChildren();
    countEl.textContent = "正在铺开";
    const currentRes = res;
    const currentSort = sort;
    feed = createFeedGrid({
      mount: feedRoot,
      signal,
      createEngine: () =>
        new PagedEngine(
          async (pg) => {
            const page = await api.topicPage(
              topicId,
              { pg, st: currentSort, res: currentRes },
              { signal },
            );
            return {
              items: page.items.map((item) =>
                normalizeWallpaper(item, {
                  sourceName: topic.name,
                  className: topic.className,
                  topicId,
                  title: Array.isArray(item.labels) ? item.labels.join(" / ") : topic.name,
                }),
              ),
              hasmore: page.hasmore,
              classInfo: page.classInfo,
              classLabels: page.classLabels,
              circlesTags: page.circlesTags,
              missing: page.missing,
            };
          },
          { startPage: 0, signal },
        ),
      onCount: (count) => {
        countEl.textContent = count ? `${String(count).padStart(3, "0")} 张` : "0 张";
      },
      onPage: (page, { first }) => {
        if (first) updateHeroLinks(page);
      },
      empty: {
        title: currentRes === "video" ? "这个专题还没有动态壁纸" : "这个专题还没有图片",
        text: currentRes === "video" ? "切回图片看看。" : "也许视频里有内容。",
        action: h("button", {
          type: "button",
          class: "btn btn--primary",
          onclick: () => {
            res = currentRes === "video" ? "pic" : "video";
            renderControls();
            syncQuery();
            rebuild();
          },
        }, currentRes === "video" ? "看图片" : "看视频"),
      },
      done: {
        text: "这个专题到底了 · 去发现更多策展",
        href: "#/topics",
        action: "更多专题",
      },
    });
  }

  renderControls();
  syncQuery();
  rebuild();

  return () => {
    feed?.destroy();
  };
}

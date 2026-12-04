import { h } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { api, normalizeWallpaper } from "../lib/api.js";
import {
  featuredSources,
  mergeClasses,
  mergeTopics,
  seedClasses,
  seedTopics,
} from "../lib/catalog.js";
import { createFeedGrid } from "../lib/feed-grid.js";
import { MultiEngine } from "../lib/feed.js";
import {
  lazyImage,
  noteCard,
  sectionHead,
  topicCard,
} from "../lib/ui.js";
import { formatCount } from "../lib/util.js";

function issueNumber() {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  const day = Math.ceil((now - start) / 86_400_000);
  return `${now.getFullYear()} · NO.${String(day).padStart(3, "0")}`;
}

function heroSection(topics) {
  const feature = topics[0];
  const withPics = topics.filter((topic) => topic.headerPic);
  const frames = [withPics[0], withPics[1], withPics[5] || withPics[2]].filter(Boolean);
  const hero = h("section", { class: "hero" });

  const copy = h("div", { class: "hero__copy" },
    h("p", { class: "kicker hero__kicker" }, [
      h("span", { class: "kicker__dot", "aria-hidden": "true" }),
      "WALLPAPER DAILY",
      h("span", { class: "kicker__sep" }, "/"),
      issueNumber(),
    ]),
    h("h1", { class: "hero__title" }, [
      "让屏幕，",
      h("br"),
      h("span", { class: "hero__accent" }, "先美一步。"),
    ]),
    h("p", { class: "hero__lede" },
      "从壁纸多多的 17 个分类、185 个策展专题里，挑一张今天的心情。全屏预览、滑动切换、双击放大，像原生相册一样顺手。",
    ),
    h("div", { class: "hero__actions" },
      h("a", { class: "btn btn--primary", href: "#/categories" }, [
        "开始漫游",
        icon("arrow-right", { size: 17 }),
      ]),
      h("a", { class: "btn btn--ghost", href: feature ? `#/topic/${feature.id}` : "#/topics" }, [
        "今日专题",
        icon("sparkles", { size: 16 }),
      ]),
    ),
    h("div", { class: "hero__meta" },
      h("span", {}, [h("b", {}, "17"), " 分类"]),
      h("span", { class: "hero__meta-sep", "aria-hidden": "true" }, "/"),
      h("span", {}, [h("b", {}, "185"), " 专题"]),
      h("span", { class: "hero__meta-sep", "aria-hidden": "true" }, "/"),
      h("span", {}, [h("b", {}, "250+"), " 标签"]),
    ),
  );

  const collage = h("div", { class: "hero__collage" });
  frames.forEach((topic, index) => {
    const figure = h("a", {
      class: `hero__frame hero__frame--${"abc"[index]}`,
      href: `#/topic/${topic.id}`,
      "aria-label": `打开专题：${topic.name}`,
    },
      topic.headerPic
        ? lazyImage(topic.headerPic, {
            width: 800,
            eager: index === 0,
            alt: topic.name,
            sizes: "(min-width: 1100px) 30vw, 60vw",
          })
        : h("span", { class: "hero__frame-fallback" }, topic.name),
      h("span", { class: "hero__frame-caption" }, [
        h("b", {}, topic.name),
        h("span", {}, `${formatCount(topic.picCnt)} 张`),
      ]),
    );
    collage.append(figure);
  });
  collage.append(
    h("span", { class: "hero__stamp", "aria-hidden": "true" }, [
      h("span", {}, "多多"),
      h("span", {}, "画廊"),
      h("small", {}, "EST. 2026"),
    ]),
    h("span", { class: "hero__figure-no", "aria-hidden": "true" }, "FIG. 01 — CURATED BY WPLIST.PHP"),
  );

  hero.append(copy, collage);
  return hero;
}

function tickerSection(topics) {
  const names = topics.slice(0, 6).map((topic) => topic.name);
  const chunks = [
    "每日更新",
    ...names,
    "长按保存",
    "双击放大",
    "左右滑动",
    "没有广告",
    "只有壁纸",
  ];
  const line = h("span", { class: "ticker__line" });
  for (let i = 0; i < 3; i += 1) {
    for (const chunk of chunks) {
      line.append(h("span", { class: "ticker__item" }, chunk));
      line.append(h("span", { class: "ticker__star", "aria-hidden": "true" }, "✦"));
    }
  }
  return h("div", { class: "ticker", "aria-hidden": "true" }, line);
}

function categoryTile(cls, index) {
  const labels = (cls.labels || []).filter((label) => !label.isAll).length;
  const tile = h("a", {
    class: `cat-tile ${cls.icon ? "" : "cat-tile--plain"}`.trim(),
    href: `#/class/${cls.id}`,
    "aria-label": `进入分类：${cls.name}`,
  });
  if (cls.icon) {
    tile.append(
      lazyImage(cls.icon, {
        width: 400,
        alt: "",
        sizes: "180px",
        className: "cat-tile__img",
      }),
    );
  } else {
    tile.append(h("span", { class: "cat-tile__glyph", "aria-hidden": "true" }, cls.name.slice(0, 1)));
  }
  tile.append(
    h("span", { class: "cat-tile__veil" }),
    h("span", { class: "cat-tile__index" }, String(index + 1).padStart(2, "0")),
    h("span", { class: "cat-tile__body" },
      h("b", { class: "cat-tile__name" }, cls.name),
      h("span", { class: "cat-tile__count" }, `${labels} 个标签`),
    ),
    h("span", { class: "cat-tile__arrow" }, icon("arrow-up-right", { size: 16 })),
  );
  return tile;
}

function categoryRail(classes) {
  const rail = h("div", {
    class: "cat-rail",
    "data-rail": "categories",
    "data-hscroll": "true",
  });
  const list = classes.filter((cls) => !cls.isHot).slice(0, 10);
  list.forEach((cls, index) => rail.append(categoryTile(cls, index)));
  return rail;
}

function topicRail(topics) {
  const rail = h("div", {
    class: "topic-rail",
    "data-rail": "topics",
    "data-hscroll": "true",
  });
  const list = [...topics].sort((a, b) => (b.viewcnt || 0) - (a.viewcnt || 0)).slice(0, 10);
  list.forEach((topic, index) => rail.append(topicCard(topic, { index, compact: true, eager: index < 2 })));
  return rail;
}

function noteFor(seed) {
  const notes = [
    {
      kicker: "CURATOR'S NOTE",
      title: "壁纸不是背景，是每天第一眼的风景。",
      text: "向下滚动，或去分类里按心情翻。",
      href: "#/categories",
      action: "按分类漫游",
    },
    {
      kicker: "GESTURE",
      title: "双击放大，下滑收起。",
      text: "手机上也能像原生相册一样看大图。",
      tone: "note-card--accent",
    },
    {
      kicker: "TOPIC",
      title: "专题，是别人替你策好的一整面墙。",
      text: "185 个合集，从星空到水逆。",
      href: "#/topics",
      action: "打开专题",
    },
    {
      kicker: "SAVED",
      title: "喜欢的，先放进画册。",
      text: "收藏只存在你的浏览器里，不上传。",
      href: "#/saved",
      action: "打开画册",
    },
  ];
  return notes[seed % notes.length];
}

export function mount(root, { signal }) {
  const sorted = [...seedTopics].sort((a, b) => (b.viewcnt || 0) - (a.viewcnt || 0));

  root.append(heroSection(sorted));
  root.append(tickerSection(sorted));

  const categorySection = h("section", { class: "home-section" },
    sectionHead({
      kicker: "BROWSE / 分类",
      title: "按分类，找到你的那一挂",
      action: h("a", { class: "link-arrow", href: "#/categories" }, ["全部分类", icon("arrow-right", { size: 15 })]),
    }),
    categoryRail(seedClasses),
  );
  root.append(categorySection);

  const topicSection = h("section", { class: "home-section" },
    sectionHead({
      kicker: "CURATED / 专题",
      title: "策展专题，一整面墙的灵感",
      action: h("a", { class: "link-arrow", href: "#/topics" }, ["全部专题", icon("arrow-right", { size: 15 })]),
    }),
    topicRail(sorted),
  );
  root.append(topicSection);

  const countEl = h("span", { class: "feed-count" }, "正在铺开");
  const feedSection = h("section", { class: "home-section home-section--feed" },
    sectionHead({
      kicker: "ENDLESS / 灵感瀑布",
      title: "向下滚动，遇见下一张",
      action: h("span", { class: "live-badge" }, [
        h("span", { class: "live-badge__dot", "aria-hidden": "true" }),
        countEl,
      ]),
    }),
  );
  root.append(feedSection);

  const engine = () =>
    new MultiEngine({
      signal,
      sources: featuredSources.map((source) => ({
        labelId: source.labelId,
        title: source.title,
        className: source.className,
      })),
      fetchPage: async (source, pg) => {
        const page = await api.listPage(
          source.labelId,
          { res: "pic", pg, sort: "" },
          { signal },
        );
        return {
          items: page.items.map((item) =>
            normalizeWallpaper(item, {
              sourceName: source.title,
              className: source.className,
              labelId: source.labelId,
            }),
          ),
          hasmore: page.hasmore,
        };
      },
    });

  const feed = createFeedGrid({
    mount: feedSection,
    createEngine: engine,
    signal,
    noteEvery: 18,
    noteBuilder: (count) => noteCard(noteFor(count / 18 - 1)),
    onCount: (count) => {
      countEl.textContent = count ? `已铺开 ${String(count).padStart(3, "0")} 张` : "正在铺开";
    },
    done: {
      text: "瀑布到底了 · 去分类里继续逛",
      href: "#/categories",
      action: "继续探索",
    },
    empty: {
      title: "灵感暂时没接上",
      text: "上游可能正在打盹，刷新试试。",
    },
  });

  (async () => {
    try {
      const [liveClasses, liveTopics] = await Promise.all([
        api.classes({ signal }),
        api.topics({ signal }),
      ]);
      if (signal.aborted) return;
      const classes = mergeClasses(liveClasses);
      const topics = mergeTopics(liveTopics);
      const catRail = categorySection.querySelector('[data-rail="categories"]');
      const topicRailEl = topicSection.querySelector('[data-rail="topics"]');
      if (catRail) catRail.replaceWith(categoryRail(classes));
      if (topicRailEl) topicRailEl.replaceWith(topicRail(topics));
    } catch {
      /* 首屏已有快照，不打断浏览 */
    }
  })();

  return () => {
    feed.destroy();
  };
}

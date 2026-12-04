import { h } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { api } from "../lib/api.js";
import { mergeClasses, seedClasses } from "../lib/catalog.js";
import { lazyImage, pageHeader } from "../lib/ui.js";
import { toRandom } from "../lib/nav.js";

function classCard(cls, index) {
  const labelCount = (cls.labels || []).filter((label) => !label.isAll).length;
  const card = h("a", {
    class: `category-card ${cls.icon ? "" : "category-card--plain"}`.trim(),
    href: `#/class/${cls.id}`,
  });
  const media = h("div", { class: "category-card__media" });
  if (cls.icon) {
    media.append(
      lazyImage(cls.icon, {
        width: 400,
        alt: cls.name,
        sizes: "(min-width: 1200px) 24vw, (min-width: 760px) 31vw, 46vw",
      }),
    );
  } else {
    media.append(
      h("span", { class: "category-card__glyph", "aria-hidden": "true" }, cls.name.slice(0, 1)),
    );
  }
  media.append(h("span", { class: "category-card__veil" }));
  card.append(
    media,
    h("div", { class: "category-card__body" },
      h("span", { class: "category-card__index" }, String(index + 1).padStart(2, "0")),
      h("div", { class: "category-card__text" },
        h("h2", { class: "category-card__name" }, cls.name),
        h("span", { class: "category-card__meta" }, `${labelCount} 个标签`),
      ),
      h("span", { class: "category-card__arrow" }, icon("arrow-up-right", { size: 18 })),
    ),
  );
  return card;
}

function hotCard(cls) {
  const names = (cls.labels || []).slice(0, 12).map((label) => label.name);
  return h("a", { class: "hot-card", href: `#/class/${cls.id}` },
    h("div", { class: "hot-card__main" },
      h("span", { class: "hot-card__kicker" }, "AGGREGATE / 9999"),
      h("div", { class: "hot-card__title" },
        h("span", { class: "hot-card__cn" }, "热门"),
        h("span", { class: "hot-card__en" }, "THE HOT LIST"),
      ),
      h("p", { class: "hot-card__lede" }, "30 个正在被反复保存的标签，跨分类混排。"),
    ),
    h("div", { class: "hot-card__side" },
      h("div", { class: "hot-card__chips" },
        names.map((name) => h("span", { class: "hot-card__chip" }, name)),
      ),
    ),
    h("span", { class: "hot-card__arrow" }, icon("arrow-up-right", { size: 22 })),
  );
}

function grid(classes) {
  const host = h("div", { class: "category-grid" });
  const normal = classes.filter((cls) => !cls.isHot);
  normal.forEach((cls, index) => host.append(classCard(cls, index)));
  return host;
}

export function mount(root, { signal }) {
  root.append(
    pageHeader({
      index: "02",
      kicker: "CATALOG / 分类",
      title: ["按心情，", h("br"), "挑一张。"],
      lede: "17 个一级分类，250 多个公开标签。先选一个大方向，再沿着标签往里走。",
      actions: h("div", { class: "head-actions" },
        h("button", {
          type: "button",
          class: "btn btn--primary",
          onclick: () => toRandom(),
        }, [icon("shuffle", { size: 16 }), "手气不错"]),
        h("a", { class: "btn btn--ghost", href: "#/topics" }, [icon("layers", { size: 16 }), "看专题"]),
      ),
    }),
  );

  const hot = seedClasses.find((cls) => cls.isHot);
  if (hot) root.append(hotCard(hot));

  const note = h("div", { class: "catalog-note" },
    h("span", { class: "catalog-note__mark" }, "“"),
    h("p", {}, "分类是入口，标签才是真正的房间。每个分类里都有一个「全部」标签，先从那扇门进。"),
  );
  root.append(note);

  const gridHost = h("div", { class: "category-grid-host" });
  gridHost.append(grid(seedClasses));
  root.append(gridHost);

  const foot = h("p", { class: "page-foot" }, "分类结构来自 getcatev2；数据快照 2026-12-04，线上会继续变化。");
  root.append(foot);

  (async () => {
    try {
      const live = await api.classes({ signal });
      if (signal.aborted) return;
      gridHost.replaceChildren(grid(mergeClasses(live)));
    } catch {
      /* 快照已可用 */
    }
  })();
}

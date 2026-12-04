import { h } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { api } from "../lib/api.js";
import { mergeTopics, seedTopics } from "../lib/catalog.js";
import { chip, emptyState, pageHeader, segmented, topicCard } from "../lib/ui.js";
import { debounce, formatCount } from "../lib/util.js";
import { replaceQuery } from "../router.js";

const SORTS = [
  { value: "hot", label: "最热" },
  { value: "new", label: "最新" },
  { value: "name", label: "按名" },
];

function applyFilters(topics, { q, sort, classId }) {
  const text = q.trim().toLowerCase();
  let list = topics.filter((topic) => {
    if (classId !== "all") {
      if (classId === "none" && topic.classId) return false;
      if (classId !== "none" && String(topic.classId) !== String(classId)) return false;
    }
    if (text && !topic.name.toLowerCase().includes(text)) return false;
    return true;
  });
  list = [...list];
  if (sort === "new") {
    list.sort((a, b) => String(b.updateDate).localeCompare(String(a.updateDate)));
  } else if (sort === "name") {
    list.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  } else {
    list.sort((a, b) => (b.viewcnt || 0) - (a.viewcnt || 0));
  }
  return list;
}

export function mount(root, { query, signal }) {
  let topics = seedTopics;
  let q = query.get("q") || "";
  let sort = ["new", "name"].includes(query.get("sort")) ? query.get("sort") : "hot";
  let classId = query.get("class") || "all";

  document.title = "专题 · 多多画廊";

  root.append(
    pageHeader({
      index: "03",
      kicker: "CURATED / 专题",
      title: ["185 个专题，", h("br"), "替你先策好。"],
      lede: "专题是别人替你翻过一遍的墙。按热度、更新时间或分类筛选，找到一整面想换的屏幕。",
      actions: h("div", { class: "head-actions" },
        h("button", {
          type: "button",
          class: "btn btn--primary",
          onclick: () => {
            const list = applyFilters(topics, { q, sort, classId });
            const pick = (list.length ? list : topics)[Math.floor(Math.random() * Math.max(1, (list.length ? list : topics).length))];
            if (pick) location.hash = `#/topic/${pick.id}`;
          },
        }, [icon("shuffle", { size: 16 }), "随机一个"]),
        h("a", { class: "btn btn--ghost", href: "#/categories" }, [icon("grid", { size: 16 }), "按分类"]),
      ),
    }),
  );

  const onInput = debounce((event) => {
    q = event.target.value;
    syncQuery();
    renderGrid();
  }, 140);

  const searchInput = h("input", {
    type: "search",
    class: "filter-input",
    placeholder: "搜专题名，比如「星空」",
    value: q,
    "aria-label": "搜索专题",
    autocomplete: "off",
    oninput: onInput,
  });

  const clearButton = h("button", {
    type: "button",
    class: "filter-clear",
    "aria-label": "清空搜索",
    onclick: () => {
      q = "";
      searchInput.value = "";
      searchInput.focus();
      syncQuery();
      renderGrid();
    },
  }, icon("close", { size: 15 }));

  const sortHost = h("div", { class: "sort-host" });
  const classChips = h("div", {
    class: "chip-bar chip-bar--filter",
    role: "group",
    "aria-label": "按分类筛选",
    "data-hscroll": "wheel",
  });
  const countEl = h("span", { class: "feed-count" }, "");

  const toolbar = h("div", { class: "sticky-controls topics-toolbar" },
    h("div", { class: "topics-toolbar__row" },
      h("div", { class: "filter-field" },
        icon("search", { size: 17 }),
        searchInput,
        clearButton,
      ),
      sortHost,
      countEl,
    ),
    classChips,
  );
  root.append(toolbar);

  const gridHost = h("div", { class: "topic-grid-host" });
  root.append(gridHost);

  root.append(
    h("p", { class: "page-foot" },
      "专题数据来自 all_topic_lists；热度与更新时间会变化。快照 2026-12-04。",
    ),
  );

  function syncQuery() {
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (sort !== "hot") params.set("sort", sort);
    if (classId !== "all") params.set("class", classId);
    replaceQuery("/topics", params);
  }

  function renderSort() {
    sortHost.replaceChildren(
      segmented({
        label: "专题排序",
        value: sort,
        options: SORTS,
        onChange: (value) => {
          sort = value;
          syncQuery();
          renderSort();
          renderGrid();
        },
      }),
    );
  }

  function renderClassChips() {
    const mapped = topics.filter((topic) => topic.classId);
    const classMap = new Map();
    for (const topic of mapped) {
      if (!classMap.has(topic.classId)) {
        classMap.set(topic.classId, topic.className || String(topic.classId));
      }
    }
    const options = [
      { id: "all", name: "全部" },
      ...[...classMap.entries()]
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "zh-CN"))
        .map(([id, name]) => ({ id, name })),
      { id: "none", name: "未归类" },
    ];
    classChips.replaceChildren(
      ...options.map((option) =>
        chip({
          label: option.name,
          active: String(classId) === String(option.id),
          onClick: () => {
            classId = String(option.id);
            syncQuery();
            renderClassChips();
            renderGrid();
          },
        }),
      ),
    );
    const active = classChips.querySelector(".chip.is-active");
    if (active) {
      requestAnimationFrame(() => {
        classChips.scrollLeft = Math.max(
          0,
          active.offsetLeft - (classChips.clientWidth - active.offsetWidth) / 2,
        );
      });
    }
  }

  function renderGrid() {
    const list = applyFilters(topics, { q, sort, classId });
    countEl.textContent = `${list.length} / ${topics.length} 个专题`;
    clearButton.hidden = !q;
    gridHost.replaceChildren();
    if (!list.length) {
      gridHost.append(
        emptyState({
          glyph: "空",
          title: "没有匹配的专题",
          text: "换个关键词，或点「全部」再试试。",
          action: h("button", {
            type: "button",
            class: "btn btn--primary",
            onclick: () => {
              q = "";
              classId = "all";
              searchInput.value = "";
              syncQuery();
              renderClassChips();
              renderGrid();
            },
          }, "重置筛选"),
        }),
      );
      return;
    }
    const grid = h("div", { class: "topic-grid" });
    list.forEach((topic, index) => grid.append(topicCard(topic, { index, eager: index < 8 })));
    gridHost.append(grid);
  }

  renderSort();
  renderClassChips();
  renderGrid();

  (async () => {
    try {
      const live = await api.topics({ signal });
      if (signal.aborted || !live.length) return;
      topics = mergeTopics(live);
      renderClassChips();
      renderGrid();
    } catch {
      /* 快照已可用 */
    }
  })();

  return () => {
    onInput.cancel?.();
    searchInput.oninput = null;
  };
}

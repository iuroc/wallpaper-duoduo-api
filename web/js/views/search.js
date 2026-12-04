import { h, clear } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { api, normalizeWallpaper } from "../lib/api.js";
import { searchCatalog, seedClasses, seedTopics } from "../lib/catalog.js";
import { createFeedGrid } from "../lib/feed-grid.js";
import { PagedEngine } from "../lib/feed.js";
import { recentSearches } from "../lib/store.js";
import { SEED_HOT_KEYWORDS } from "../lib/seed.js";
import { chip, lazyImage, pageHeader } from "../lib/ui.js";
import { debounce, formatCount } from "../lib/util.js";
import { replaceQuery } from "../router.js";

const POPULAR_TOPICS = [...seedTopics]
  .sort((a, b) => (b.viewcnt || 0) - (a.viewcnt || 0))
  .slice(0, 6);

export function mount(root, { query, signal }) {
  let currentQ = (query.get("q") || "").trim();
  let hotKeywords = SEED_HOT_KEYWORDS;
  let suggestions = [];
  let suggestIndex = -1;
  let feed = null;
  let searchController = null;
  let mode = currentQ ? "results" : "discover";

  document.title = "搜索 · 多多画廊";

  root.append(
    pageHeader({
      index: "06",
      kicker: "SEARCH / 搜索",
      title: ["找一张，", h("br"), "恰好现在。"],
      lede: "先输入一个词。可以搜壁纸，也可以搜专题、分类和标签；本地建议即时出现，按下 Enter 再去线上翻。",
    }),
  );

  const input = h("input", {
    type: "search",
    class: "search-input",
    placeholder: "星空、动漫、JK、猫咪……",
    value: currentQ,
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": "搜索关键词",
  });

  const clearButton = h("button", {
    type: "button",
    class: "search-clear",
    "aria-label": "清空关键词",
    hidden: !currentQ,
    onclick: () => clearSearch(),
  }, icon("close", { size: 16 }));

  const submitButton = h("button", {
    type: "submit",
    class: "btn btn--primary search-submit",
  }, [icon("search", { size: 17 }), "搜索"]);

  const form = h("form", {
    class: "search-field",
    role: "search",
    onsubmit: (event) => {
      event.preventDefault();
      if (event.submitter !== submitButton && suggestIndex >= 0 && suggestions[suggestIndex]) {
        openSuggestion(suggestions[suggestIndex]);
        return;
      }
      submitSearch(input.value);
    },
  },
    icon("search", { size: 19, className: "search-field__icon" }),
    input,
    clearButton,
    submitButton,
  );

  const bar = h("div", { class: "search-bar-wrap" }, form);
  root.append(bar);

  const discoveryHost = h("div", { class: "discovery" });
  const suggestHost = h("div", { class: "search-suggest", hidden: true });
  const resultsHost = h("div", { class: "search-results", hidden: true });
  root.append(discoveryHost, suggestHost, resultsHost);

  function showMode(next) {
    mode = next;
    discoveryHost.hidden = next !== "discover";
    suggestHost.hidden = next !== "suggest";
    resultsHost.hidden = next !== "results";
  }

  function syncQuery() {
    const params = new URLSearchParams();
    if (currentQ) params.set("q", currentQ);
    replaceQuery("/search", params);
  }

  function submitSearch(raw) {
    const text = String(raw || "").trim();
    if (!text) {
      input.focus();
      return;
    }
    input.value = text;
    clearButton.hidden = false;
    currentQ = text;
    recentSearches.add(text);
    syncQuery();
    closeSuggestions();
    runLiveSearch(text);
  }

  function clearSearch() {
    currentQ = "";
    input.value = "";
    clearButton.hidden = true;
    searchController?.abort();
    searchController = null;
    feed?.destroy();
    feed = null;
    resultsHost.replaceChildren();
    suggestHost.hidden = true;
    syncQuery();
    renderDiscovery();
    showMode("discover");
    input.focus();
  }

  function openSuggestion(hit) {
    recentSearches.add(hit.name);
    location.hash = hit.route;
  }

  function closeSuggestions() {
    suggestHost.hidden = true;
    suggestions = [];
    suggestIndex = -1;
    if (mode === "suggest") {
      if (feed && currentQ) showMode("results");
      else showMode("discover");
    }
  }

  function renderSuggestions(value) {
    const hits = searchCatalog(value, { limit: 9, classes: seedClasses });
    suggestions = hits;
    suggestIndex = -1;
    clear(suggestHost);
    if (!hits.length) {
      suggestHost.append(
        h("div", { class: "search-suggest__empty" },
          h("p", {}, `本地没有匹配「${value}」。`),
          h("button", {
            type: "button",
            class: "btn btn--ghost",
            onclick: () => submitSearch(value),
          }, [icon("search", { size: 15 }), "直接搜索线上壁纸"]),
        ),
      );
      showMode("suggest");
      return;
    }
    const head = h("div", { class: "search-suggest__head" },
      h("span", { class: "kicker" }, "LOCAL SUGGESTIONS"),
      h("span", { class: "search-suggest__hint" }, "↑↓ 选择 · Enter 打开"),
    );
    suggestHost.append(head);
    hits.forEach((hit, index) => {
      const row = h("button", {
        type: "button",
        class: "suggest-row",
        dataset: { index: String(index) },
        onclick: () => openSuggestion(hit),
        onmouseenter: () => setSuggestIndex(index),
      },
        h("span", { class: "suggest-row__media" },
          hit.image
            ? lazyImage(hit.image, { width: 200, sizes: "56px", alt: "" })
            : h("span", { class: "suggest-row__glyph" }, hit.name.slice(0, 1)),
        ),
        h("span", { class: "suggest-row__text" },
          h("b", {}, hit.name),
          h("small", {}, hit.sub),
        ),
        h("span", { class: "suggest-row__type" }, hit.type === "topic" ? "专题" : hit.type === "label" ? "标签" : "分类"),
        icon("arrow-up-right", { size: 15 }),
      );
      suggestHost.append(row);
    });
    suggestHost.append(
      h("button", {
        type: "button",
        class: "suggest-live",
        onclick: () => submitSearch(value),
      }, [icon("search", { size: 16 }), `在线上搜索「${value}」`, icon("arrow-right", { size: 15 })]),
    );
    showMode("suggest");
  }

  function setSuggestIndex(index) {
    const rows = [...suggestHost.querySelectorAll(".suggest-row")];
    if (!rows.length) return;
    suggestIndex = Math.max(-1, Math.min(index, rows.length - 1));
    rows.forEach((row, i) => row.classList.toggle("is-active", i === suggestIndex));
    if (suggestIndex >= 0) rows[suggestIndex].scrollIntoView({ block: "nearest" });
  }

  function renderDiscovery() {
    clear(discoveryHost);

    const recent = recentSearches.list();
    if (recent.length) {
      const block = h("section", { class: "search-block" },
        h("div", { class: "search-block__head" },
          h("h2", { class: "search-block__title" }, "最近搜过"),
          h("button", {
            type: "button",
            class: "text-btn",
            onclick: () => {
              recentSearches.clear();
            },
          }, "清空"),
        ),
        h("div", { class: "chip-row", "data-hscroll": "wheel" },
          recent.map((word) =>
            h("button", {
              type: "button",
              class: "chip",
              onclick: () => submitSearch(word),
            }, [icon("clock", { size: 14 }), word]),
          ),
        ),
      );
      discoveryHost.append(block);
    }

    discoveryHost.append(
      h("section", { class: "search-block" },
        h("div", { class: "search-block__head" },
          h("h2", { class: "search-block__title" }, "大家在搜"),
          h("span", { class: "search-block__hint" }, "gethotkeyword · 实时"),
        ),
        h("div", { class: "chip-row chip-row--wrap" },
          hotKeywords.slice(0, 18).map((word) =>
            chip({
              label: word,
              onClick: () => submitSearch(word),
            }),
          ),
        ),
      ),
    );

    discoveryHost.append(
      h("section", { class: "search-block" },
        h("div", { class: "search-block__head" },
          h("h2", { class: "search-block__title" }, "热门专题"),
          h("a", { class: "link-arrow", href: "#/topics" }, ["全部专题", icon("arrow-right", { size: 14 })]),
        ),
        h("div", { class: "popular-list" },
          POPULAR_TOPICS.map((topic, index) =>
            h("a", { class: "popular-row", href: `#/topic/${topic.id}` },
              h("span", { class: "popular-row__index" }, String(index + 1).padStart(2, "0")),
              h("span", { class: "popular-row__media" },
                topic.headerPic
                  ? lazyImage(topic.headerPic, { width: 200, sizes: "58px", alt: topic.name })
                  : h("span", { class: "popular-row__glyph" }, topic.name.slice(0, 1)),
              ),
              h("span", { class: "popular-row__text" },
                h("b", {}, topic.name),
                h("small", {}, [
                  topic.className || "策展专题",
                  ` · ${formatCount(topic.picCnt)} 图`,
                  topic.videoCnt ? ` · ${formatCount(topic.videoCnt)} 视频` : "",
                ]),
              ),
              icon("arrow-up-right", { size: 15 }),
            ),
          ),
        ),
      ),
    );

    discoveryHost.append(
      h("section", { class: "search-block" },
        h("div", { class: "search-block__head" },
          h("h2", { class: "search-block__title" }, "从分类开始"),
          h("a", { class: "link-arrow", href: "#/categories" }, ["全部分类", icon("arrow-right", { size: 14 })]),
        ),
        h("div", { class: "chip-row chip-row--wrap" },
          seedClasses.filter((cls) => !cls.isHot).map((cls) =>
            h("a", { class: "chip", href: `#/class/${cls.id}` }, cls.name),
          ),
        ),
      ),
    );
  }

  function runLiveSearch(keyword) {
    searchController?.abort();
    searchController = new AbortController();
    const searchSignal = searchController.signal;
    const onViewAbort = () => searchController?.abort();
    signal.addEventListener("abort", onViewAbort, { once: true });

    feed?.destroy();
    feed = null;
    clear(resultsHost);

    const headCount = h("span", { class: "feed-count" }, "正在找");
    resultsHost.append(
      h("div", { class: "search-results__head" },
        h("div", {},
          h("p", { class: "kicker" }, "RESULTS / 线上搜索"),
          h("h2", { class: "search-results__title" }, `「${keyword}」`),
        ),
        headCount,
      ),
    );
    const feedMount = h("div", { class: "feed-host" });
    resultsHost.append(feedMount);
    showMode("results");

    feed = createFeedGrid({
      mount: feedMount,
      signal: searchSignal,
      createEngine: () =>
        new PagedEngine(
          async (pg) => {
            const page = await api.search(
              keyword,
              { pg, res: "pic" },
              { signal: searchSignal },
            );
            return {
              items: page.items.map((item) =>
                normalizeWallpaper(item, {
                  sourceName: `搜索 · ${keyword}`,
                  title: keyword,
                }),
              ),
              hasmore: page.hasmore,
            };
          },
          { startPage: 1, signal: searchSignal },
        ),
      onCount: (count) => {
        headCount.textContent = count ? `${count} 张` : "没有结果";
      },
      empty: {
        title: `没有找到「${keyword}」`,
        text: "试试更短的关键词，或者从下面的热搜里挑一个。",
        action: h("button", {
          type: "button",
          class: "btn btn--primary",
          onclick: () => clearSearch(),
        }, "换个词"),
      },
      done: {
        text: "搜索结果到底了 · 试试另一个词",
        href: "#/topics",
        action: "逛专题",
      },
    });
  }

  const onInput = debounce(() => {
    const value = input.value.trim();
    clearButton.hidden = !value;
    if (!value) {
      currentQ = "";
      searchController?.abort();
      searchController = null;
      feed?.destroy();
      feed = null;
      resultsHost.replaceChildren();
      syncQuery();
      closeSuggestions();
      showMode("discover");
      return;
    }
    renderSuggestions(value);
  }, 150);

  input.addEventListener("input", onInput);
  input.addEventListener("focus", () => {
    const value = input.value.trim();
    if (value && mode !== "suggest") renderSuggestions(value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSuggestIndex(suggestIndex + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSuggestIndex(suggestIndex - 1);
    } else if (event.key === "Escape") {
      closeSuggestions();
      input.blur();
    }
  });

  const onRecentChange = () => {
    if (mode === "discover") renderDiscovery();
  };
  window.addEventListener("recent:change", onRecentChange);

  renderDiscovery();
  showMode(currentQ ? "results" : "discover");
  if (currentQ) {
    runLiveSearch(currentQ);
  } else if (window.matchMedia("(pointer: fine)").matches) {
    setTimeout(() => input.focus({ preventScroll: true }), 120);
  }

  (async () => {
    try {
      const words = await api.hotKeywords({ signal });
      if (signal.aborted || !words.length) return;
      hotKeywords = words;
      if (mode === "discover") renderDiscovery();
    } catch {
      /* 使用内置热搜 */
    }
  })();

  return () => {
    onInput.cancel?.();
    window.removeEventListener("recent:change", onRecentChange);
    searchController?.abort();
    feed?.destroy();
  };
}

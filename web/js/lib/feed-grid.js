/** 瀑布流信息流的通用视图：骨架屏、首屏、加载更多、空/错状态、查看器联动。 */

import { h } from "./dom.js";
import { Masonry } from "./masonry.js";
import { openViewer } from "./viewer.js";
import {
  wallCard,
  skeletonCards,
  loadingRow,
  endRow,
  emptyState,
  errorState,
  toast,
} from "./ui.js";

export function createFeedGrid({
  mount,
  createEngine,
  signal,
  empty = { title: "这里还没有内容", text: "换个标签或分类看看。" },
  done = {},
  noteEvery = 0,
  noteBuilder = null,
  onCount = null,
  onPage = null,
  skeletonCount = 8,
  className = "",
  masonryOptions = {},
}) {
  const section = h("section", { class: `feed ${className}`.trim() });
  const grid = h("div", { class: "masonry" });
  const status = h("div", { class: "feed-status", "aria-live": "polite" });
  const sentinel = h("div", { class: "feed-sentinel", "aria-hidden": "true" });
  section.append(grid, status, sentinel);
  mount.append(section);

  const masonry = new Masonry(grid, { gap: 14, target: 248, maxCols: 5, ...masonryOptions });
  masonry.set(skeletonCards(skeletonCount));

  const items = [];
  let engine = createEngine();
  let loading = false;
  let doneFlag = false;
  let started = false;
  let mounted = true;
  let failed = false;

  const open = (item) => {
    const index = items.findIndex(
      (entry) => String(entry.id) === String(item.id) && entry.url === item.url,
    );
    openViewer(items, Math.max(0, index), { trigger: document.activeElement });
  };

  function makeCards(pageItems) {
    const cards = [];
    for (const item of pageItems) {
      cards.push(
        wallCard(item, {
          index: items.length,
          onOpen: open,
          eager: items.length < 6,
        }),
      );
      items.push(item);
      if (
        noteEvery > 0 &&
        noteBuilder &&
        items.length > 0 &&
        items.length % noteEvery === 0
      ) {
        const note = noteBuilder(items.length, item);
        if (note) {
          if (!note.dataset.ar) note.dataset.ar = "0.92";
          cards.push(note);
        }
      }
    }
    return cards;
  }

  function showEmpty() {
    masonry.clear();
    grid.hidden = true;
    sentinel.hidden = true;
    status.replaceChildren(emptyState(empty));
  }

  function resetEngine() {
    engine.destroy?.();
    engine = createEngine();
    items.length = 0;
    doneFlag = false;
    started = false;
    loading = false;
    grid.hidden = false;
    sentinel.hidden = false;
    status.replaceChildren();
    masonry.set(skeletonCards(skeletonCount));
  }

  async function load(first = false) {
    if (loading || doneFlag || !mounted || signal?.aborted) return;
    if (!first && !started) return;
    if (first) started = true;
    loading = true;
    if (!first) status.replaceChildren(loadingRow("继续加载"));
    try {
      const page = first ? await engine.first() : await engine.loadMore();
      if (!mounted || signal?.aborted) return;
      failed = false;
      const pageItems = Array.isArray(page?.items) ? page.items : [];
      const cards = makeCards(pageItems);
      if (first) masonry.set(cards);
      else masonry.append(cards);
      masonry.layout();
      onCount?.(items.length);
      onPage?.(page, { first });
      status.replaceChildren();

      if (first && items.length === 0) {
        doneFlag = true;
        showEmpty();
        return;
      }
      if (page?.hasmore === false || engine.exhausted) {
        doneFlag = true;
        sentinel.hidden = true;
        status.replaceChildren(
          endRow(
            done.text || `已经到底了 · 共 ${items.length} 张`,
            done.href,
            done.action,
          ),
        );
      }
    } catch (error) {
      if (!mounted || signal?.aborted) return;
      failed = true;
      if (first || items.length === 0) {
        doneFlag = true;
        masonry.clear();
        grid.hidden = true;
        sentinel.hidden = true;
        status.replaceChildren(
          errorState({
            title: "这一屏没加载出来",
            text: error.message || "上游没有回应。",
            onRetry: () => {
              resetEngine();
              load(true);
            },
          }),
        );
      } else {
        status.replaceChildren(
          errorState({
            title: "加载更多失败",
            text: error.message || "稍后再试。",
            onRetry: () => {
              status.replaceChildren();
              load(false);
            },
          }),
        );
        toast("加载更多失败");
      }
    } finally {
      loading = false;
    }
  }

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        if (!started) return;
        load(false);
      }
    },
    { rootMargin: "800px 0px" },
  );
  observer.observe(sentinel);
  load(true);

  return {
    section,
    grid,
    items,
    reload() {
      resetEngine();
      load(true);
    },
    destroy() {
      mounted = false;
      observer.disconnect();
      masonry.destroy();
      engine.destroy?.();
    },
  };
}

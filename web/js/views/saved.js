import { h } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { favorites } from "../lib/store.js";
import { Masonry } from "../lib/masonry.js";
import { openViewer } from "../lib/viewer.js";
import { emptyState, pageHeader, wallCard } from "../lib/ui.js";

export function mount(root) {
  document.title = "收藏 · 多多画廊";

  root.append(
    pageHeader({
      index: "05",
      kicker: "SAVED / 收藏",
      title: ["你的私人画册。"],
      lede: "喜欢的壁纸会留在这台设备的浏览器里，不上传、不登录、不同步。清理浏览器数据前记得先下载。",
      actions: h("div", { class: "head-actions" },
        h("a", { class: "btn btn--primary", href: "#/categories" }, [icon("compass", { size: 16 }), "去逛逛"]),
      ),
    }),
  );

  const countEl = h("span", { class: "feed-count" }, "");
  const clearButton = h("button", {
    type: "button",
    class: "text-btn text-btn--danger",
    onclick: () => {
      if (!clearButton.dataset.armed) {
        clearButton.dataset.armed = "1";
        clearButton.textContent = "再点一次确认清空";
        setTimeout(() => {
          if (!clearButton.isConnected) return;
          delete clearButton.dataset.armed;
          clearButton.textContent = "清空画册";
        }, 3200);
      } else {
        favorites.clear();
      }
    },
  }, "清空画册");

  const toolbar = h("div", { class: "saved-toolbar" },
    h("div", { class: "saved-toolbar__left" },
      h("span", { class: "kicker" }, "YOUR COLLECTION"),
      countEl,
    ),
    clearButton,
  );
  root.append(toolbar);

  const grid = h("div", { class: "masonry" });
  const gridHost = h("div", { class: "saved-grid-host" }, grid);
  root.append(gridHost);

  const footnote = h("p", { class: "page-foot" }, "收藏保存在 localStorage（duoduo.favorites.v1）。");
  root.append(footnote);

  const masonry = new Masonry(grid, { gap: 14, target: 248, maxCols: 5 });
  let emptyNode = null;

  function render() {
    const items = favorites.list();
    countEl.textContent = items.length ? `${items.length} 张` : "还没有收藏";
    clearButton.hidden = items.length === 0;
    delete clearButton.dataset.armed;
    clearButton.textContent = "清空画册";
    emptyNode?.remove();
    emptyNode = null;

    if (!items.length) {
      grid.hidden = true;
      gridHost.hidden = true;
      footnote.hidden = true;
      emptyNode = emptyState({
        glyph: "♡",
        title: "画册还是空的",
        text: "看到喜欢的壁纸，点一下右下角的心。",
        action: h("a", { class: "btn btn--primary", href: "#/categories" }, "去挑几张"),
      });
      toolbar.after(emptyNode);
      masonry.clear();
      return;
    }

    grid.hidden = false;
    gridHost.hidden = false;
    footnote.hidden = false;
    const cards = items.map((item, index) =>
      wallCard(item, {
        index,
        eager: index < 8,
        onOpen: (target) => {
          const position = favorites.list().findIndex((entry) => String(entry.id) === String(target.id));
          openViewer(favorites.list(), Math.max(0, position), { trigger: document.activeElement });
        },
      }),
    );
    masonry.set(cards);
  }

  render();

  const onChange = () => render();
  window.addEventListener("favorites:change", onChange);

  return () => {
    window.removeEventListener("favorites:change", onChange);
    masonry.destroy();
    emptyNode?.remove();
  };
}

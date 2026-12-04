/** 定高瀑布流：按卡片 dataset.ar（高 / 宽）把卡片放进最短的列。 */

import { clamp } from "./util.js";

export class Masonry {
  constructor(container, { gap = 14, target = 250, maxCols = 5 } = {}) {
    this.el = container;
    this.gap = gap;
    this.target = target;
    this.maxCols = maxCols;
    this.cards = [];
    this.frame = 0;
    this.onResize = () => this.schedule();
    window.addEventListener("resize", this.onResize, { passive: true });
    window.addEventListener("orientationchange", this.onResize, { passive: true });
  }

  set(cards) {
    this.cards = cards;
    this.el.replaceChildren(...cards);
    this.schedule();
  }

  append(cards) {
    if (!cards.length) return;
    this.cards.push(...cards);
    this.el.append(...cards);
    this.schedule();
  }

  clear() {
    this.cards = [];
    this.el.replaceChildren();
    this.el.style.height = "0px";
  }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.layout();
    });
  }

  layout() {
    const width = this.el.clientWidth;
    if (!width) return;
    const target = width < 480 ? 150 : width < 900 ? 182 : this.target;
    const cols = Math.max(
      1,
      Math.min(
        this.maxCols,
        Math.floor((width + this.gap) / (target + this.gap)),
      ),
    );
    const colWidth = (width - this.gap * (cols - 1)) / cols;
    const heights = new Array(cols).fill(0);

    for (const card of this.cards) {
      const ratio = clamp(parseFloat(card.dataset.ar) || 1.4, 0.55, 2.2);
      const cardHeight = Math.round(colWidth * ratio);
      let col = 0;
      for (let i = 1; i < cols; i += 1) {
        if (heights[i] < heights[col]) col = i;
      }
      const x = Math.round(col * (colWidth + this.gap));
      const y = Math.round(heights[col]);
      card.style.width = `${colWidth.toFixed(2)}px`;
      card.style.height = `${cardHeight}px`;
      card.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      card.dataset.col = String(col);
      heights[col] = y + cardHeight + this.gap;
    }

    const total = this.cards.length ? Math.max(...heights) - this.gap : 0;
    this.el.style.height = `${Math.max(0, total)}px`;
    this.el.dataset.cols = String(cols);
    this.el.classList.add("is-ready");
  }

  destroy() {
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("orientationchange", this.onResize);
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.cards = [];
  }
}

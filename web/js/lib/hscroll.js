/**
 * 横向滚动容器增强：
 *   - [data-hscroll]        ：桌面鼠标拖拽 + 可见滚动条
 *   - [data-hscroll="wheel"]：额外把纵向滚轮转成横向滚动（到边界后交还给页面）
 * 触摸端保持浏览器原生的横向滑动，不拦截。
 */

const DRAG_THRESHOLD = 5;
const CLICK_SUPPRESS_MS = 140;

let drag = null;
let suppressUntil = 0;
let suppressTarget = null;

function scrollerFrom(target) {
  return target instanceof Element ? target.closest("[data-hscroll]") : null;
}

function canScroll(el) {
  return el && el.scrollWidth > el.clientWidth + 1;
}

function onWheel(event) {
  if (event.ctrlKey) return;
  if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  const el = scrollerFrom(event.target);
  if (!el || el.dataset.hscroll !== "wheel" || !canScroll(el)) return;

  const max = el.scrollWidth - el.clientWidth;
  const atStart = el.scrollLeft <= 0;
  const atEnd = el.scrollLeft >= max - 1;
  if ((event.deltaY < 0 && atStart) || (event.deltaY > 0 && atEnd)) return;

  event.preventDefault();
  el.scrollLeft += event.deltaY;
}

function onPointerDown(event) {
  if (event.pointerType !== "mouse" || event.button !== 0) return;
  const el = scrollerFrom(event.target);
  if (!canScroll(el)) return;
  drag = {
    el,
    id: event.pointerId,
    startX: event.clientX,
    startLeft: el.scrollLeft,
    moved: false,
  };
  el.classList.add("is-dragging");
  // 注意：不要在 pointerdown 时立刻 setPointerCapture。
  // 那会把后续 click 的 target 重定向到容器，导致药丸按钮的 onclick 不触发。
}

function onPointerMove(event) {
  if (!drag || event.pointerId !== drag.id) return;
  const dx = event.clientX - drag.startX;
  if (!drag.moved && Math.abs(dx) > DRAG_THRESHOLD) {
    drag.moved = true;
    try {
      drag.el.setPointerCapture(event.pointerId);
    } catch {
      /* 部分浏览器不支持 */
    }
  }
  if (!drag.moved) return;
  event.preventDefault();
  drag.el.scrollLeft = drag.startLeft - dx;
}

function finishDrag(event) {
  if (!drag || event.pointerId !== drag.id) return;
  const { el, moved } = drag;
  el.classList.remove("is-dragging");
  try {
    el.releasePointerCapture(event.pointerId);
  } catch {
    /* ignore */
  }
  if (moved) {
    suppressUntil = performance.now() + CLICK_SUPPRESS_MS;
    suppressTarget = el;
  }
  drag = null;
}

function onClickCapture(event) {
  if (performance.now() > suppressUntil) return;
  const el = scrollerFrom(event.target);
  if (!el || el !== suppressTarget) return;
  event.preventDefault();
  event.stopPropagation();
}

export function initHScroll() {
  document.addEventListener("wheel", onWheel, { passive: false });
  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("pointermove", onPointerMove);
  document.addEventListener("pointerup", finishDrag);
  document.addEventListener("pointercancel", finishDrag);
  document.addEventListener("click", onClickCapture, true);
}

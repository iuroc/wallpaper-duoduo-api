export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function formatCount(value) {
  const n = Number(value) || 0;
  if (n >= 100_000_000) {
    return `${trimZero((n / 100_000_000).toFixed(1))}亿`;
  }
  if (n >= 10_000) {
    return `${trimZero((n / 10_000).toFixed(1))}万`;
  }
  return n.toLocaleString("zh-CN");
}

function trimZero(text) {
  return text.replace(/\.0$/, "");
}

export function formatDate(value) {
  if (!value) return "";
  const m = String(value).match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : String(value).slice(0, 10);
}

export function hashString(value) {
  const text = String(value ?? "");
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function debounce(fn, wait = 200) {
  let timer = 0;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

export function uniqueBy(items, key) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const value = typeof key === "function" ? key(item) : item[key];
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(item);
  }
  return out;
}

export function parseHash(hash = location.hash) {
  const raw = (hash || "").replace(/^#/, "");
  const [pathPart, queryPart = ""] = raw.split("?");
  const path = pathPart.startsWith("/") ? pathPart : `/${pathPart}`;
  return {
    path: path === "/" ? "/" : path.replace(/\/+$/, ""),
    query: new URLSearchParams(queryPart),
    raw,
  };
}

export function buildHash(path, query) {
  const params = query instanceof URLSearchParams ? query : new URLSearchParams(query || {});
  const text = params.toString();
  return `#${path}${text ? `?${text}` : ""}`;
}

export function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isTouchDevice() {
  return window.matchMedia("(pointer: coarse)").matches;
}

export function nextFrame(fn) {
  requestAnimationFrame(() => requestAnimationFrame(fn));
}

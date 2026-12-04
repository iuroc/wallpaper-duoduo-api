const FAV_KEY = "duoduo.favorites.v1";
const RECENT_KEY = "duoduo.recent.v1";
const RECENT_LIMIT = 8;

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 隐私模式 / 配额满时静默失败 */
  }
}

function emit(name, detail) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

export function slimItem(item) {
  if (!item) return null;
  return {
    id: item.id,
    url: item.url,
    thumb: item.thumb || item.url,
    isVideo: Boolean(item.isVideo),
    width: item.width || 0,
    height: item.height || 0,
    user: item.user || null,
    labels: Array.isArray(item.labels) ? item.labels.slice(0, 6) : [],
    date: item.date || "",
    sourceName: item.sourceName || "",
    className: item.className || "",
    title: item.title || "",
    savedAt: Date.now(),
  };
}

export const favorites = {
  list() {
    const list = read(FAV_KEY, []);
    return Array.isArray(list) ? list : [];
  },
  has(id) {
    return this.list().some((item) => String(item.id) === String(id));
  },
  toggle(item) {
    const list = this.list();
    const index = list.findIndex((entry) => String(entry.id) === String(item.id));
    let saved;
    if (index >= 0) {
      list.splice(index, 1);
      saved = false;
    } else {
      const slim = slimItem(item);
      if (slim) list.unshift(slim);
      saved = true;
    }
    write(FAV_KEY, list.slice(0, 500));
    emit("favorites:change", { saved, id: item.id });
    return saved;
  },
  remove(id) {
    const list = this.list().filter((entry) => String(entry.id) !== String(id));
    write(FAV_KEY, list);
    emit("favorites:change", { saved: false, id });
  },
  clear() {
    write(FAV_KEY, []);
    emit("favorites:change", { saved: false, id: null });
  },
  count() {
    return this.list().length;
  },
};

export const recentSearches = {
  list() {
    const list = read(RECENT_KEY, []);
    return Array.isArray(list) ? list : [];
  },
  add(keyword) {
    const text = String(keyword || "").trim();
    if (!text) return;
    const list = this.list().filter((entry) => entry !== text);
    list.unshift(text);
    write(RECENT_KEY, list.slice(0, RECENT_LIMIT));
    emit("recent:change", {});
  },
  remove(keyword) {
    write(
      RECENT_KEY,
      this.list().filter((entry) => entry !== keyword),
    );
    emit("recent:change", {});
  },
  clear() {
    write(RECENT_KEY, []);
    emit("recent:change", {});
  },
};

window.addEventListener("storage", (event) => {
  if (event.key === FAV_KEY) emit("favorites:change", { external: true });
  if (event.key === RECENT_KEY) emit("recent:change", { external: true });
});

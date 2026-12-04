/** wplist.php 的浏览器侧封装：请求、缓存、归一化。 */

import { config } from "./config.js";

export class ApiError extends Error {
  constructor(message, { status = 0, payload = null, cause = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
    this.cause = cause;
  }
}

const cache = new Map();
const inFlight = new Map();

function remember(key, value) {
  if (cache.size > 220) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
  cache.set(key, { at: Date.now(), value });
}

function cached(key, ttl, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit.value);
  if (inFlight.has(key)) return inFlight.get(key);

  const promise = loader()
    .then((value) => {
      remember(key, value);
      inFlight.delete(key);
      return value;
    })
    .catch((error) => {
      inFlight.delete(key);
      throw error;
    });
  inFlight.set(key, promise);
  return promise;
}

function stateEvent(state) {
  window.dispatchEvent(new CustomEvent("api:state", { detail: { state } }));
}

function timedSignal(external, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("request timeout")), ms);
  const onAbort = () => controller.abort(external.reason);
  if (external) {
    if (external.aborted) controller.abort(external.reason);
    else external.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      external?.removeEventListener("abort", onAbort);
    },
  };
}

async function requestText(params, { signal, timeout = 20_000 } = {}) {
  const url = new URL(config.apiBase, location.href);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, String(value));
  }

  const timed = timedSignal(signal, timeout);
  try {
    stateEvent("loading");
    const response = await fetch(url, {
      method: "GET",
      signal: timed.signal,
      headers: { accept: "application/json, text/xml, */*" },
      cache: "no-store",
    });
    const text = await response.text();
    if (!response.ok) {
      stateEvent("error");
      throw new ApiError(`HTTP ${response.status}`, {
        status: response.status,
        payload: text.slice(0, 300),
      });
    }
    stateEvent("ok");
    return text;
  } catch (error) {
    if (error.name === "AbortError" && signal?.aborted) throw error;
    stateEvent("error");
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      error.name === "AbortError" ? "请求超时" : "网络连接失败",
      { cause: error },
    );
  } finally {
    timed.cleanup();
  }
}

async function wp(params, options = {}) {
  const text = await requestText(params, options);
  if (!text.trim()) return null;
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new ApiError("上游返回的不是 JSON", {
      payload: text.slice(0, 300),
      cause: error,
    });
  }
  if (body && typeof body === "object" && "err" in body && Number(body.err) !== 0) {
    throw new ApiError(body.prompt || `接口错误 ${body.err}`, {
      payload: body,
    });
  }
  return body;
}

/* ------------------------------ 归一化 ------------------------------ */

export function normalizeClass(raw) {
  return {
    id: Number(raw.id),
    name: raw.name || "",
    rank: raw.rank ?? null,
    icon: raw.icon || "",
    isHot: Number(raw.id) === 9999,
  };
}

export function normalizeLabel(raw) {
  return {
    id: Number(raw.id),
    classId: Number(raw.class_id ?? raw.classId ?? 0),
    name: raw.name || "",
    pic: raw.pic || "",
    picCount: Number(raw.pic_count ?? raw.picCount ?? 0),
    videoCount: Number(raw.video_count ?? raw.videoCount ?? 0),
    isAll: raw.name === "全部" || Boolean(raw.is_all ?? raw.isAll),
    hidden: Boolean(raw.hidden),
  };
}

export function normalizeWallpaper(raw, meta = {}) {
  const url = raw.url || "";
  const isVideo =
    raw.video === 1 ||
    raw.video === "1" ||
    /\.(mp4|m3u8)(\?|$)/i.test(url);
  const labels = Array.isArray(raw.labels)
    ? raw.labels.map((entry) => (typeof entry === "string" ? entry : entry?.name)).filter(Boolean)
    : [];
  return {
    id: raw.id,
    url,
    thumb: raw.thumb || url,
    isVideo,
    width: Number(raw.width) || 0,
    height: Number(raw.height) || 0,
    view: Number(raw.view ?? raw.down ?? 0),
    down: Number(raw.down ?? 0),
    set: Number(raw.set ?? 0),
    praise: Number(raw.praise ?? 0),
    favorite: Number(raw.favorate ?? 0),
    comment: Number(raw.comment ?? raw.commentnum ?? 0),
    user: raw.user || null,
    labels,
    date: raw.date || "",
    intro: Array.isArray(raw.intro) ? raw.intro.filter(Boolean) : [],
    sourceName: meta.sourceName || "",
    className: meta.className || "",
    title: meta.title || "",
    topicId: meta.topicId ?? null,
    labelId: meta.labelId ?? null,
  };
}

export function normalizeTopic(raw) {
  return {
    id: Number(raw.id),
    name: raw.name || "",
    updateDate: raw.update_date || raw.updateDate || "",
    viewcnt: Number(raw.viewcnt ?? raw.viewCnt ?? 0),
    picCnt: Number(raw.pic_cnt ?? raw.picCnt ?? 0),
    videoCnt: Number(raw.video_cnt ?? raw.videoCnt ?? 0),
    headerPic: raw.header_pic || raw.headerPic || "",
    classId: raw.class_id ?? raw.classId ?? null,
    className: raw.class_name || raw.className || "",
  };
}

/* ------------------------------- 接口 ------------------------------- */

export const api = {
  classes({ signal } = {}) {
    return cached("classes", 10 * 60_000, async () => {
      const body = await wp({ type: "getcatev2" }, { signal });
      return (body?.data || []).map(normalizeClass);
    });
  },

  labels(classid, { signal } = {}) {
    return cached(`labels:${classid}`, 5 * 60_000, async () => {
      const body = await wp(
        { type: "get_class_label", classid, admin: 0 },
        { signal },
      );
      return (body?.data || []).map(normalizeLabel);
    });
  },

  listPage(labelid, { res = "pic", pg = 0, sort = "" } = {}, { signal } = {}) {
    const key = `list:${labelid}:${res}:${pg}:${sort || "hot"}`;
    return cached(key, 90_000, async () => {
      const body = await wp(
        {
          type: "get_class_list",
          labelid,
          res,
          pg,
          ...(sort ? { sort } : {}),
        },
        { signal },
      );
      const block = body?.data?.[res] || {};
      return {
        items: Array.isArray(block.res) ? block.res : [],
        hasmore: Boolean(block.hasmore),
        num: Number(block.num ?? block.res?.length ?? 0),
      };
    });
  },

  topics({ signal } = {}) {
    return cached("topics", 5 * 60_000, async () => {
      const body = await wp(
        { type: "all_topic_lists", pg: 0, pc: 200 },
        { signal },
      );
      const list = body?.lists || body?.data?.lists || [];
      return list.map(normalizeTopic);
    });
  },

  topicPage(listid, { pg = 0, st = "new", res = "pic" } = {}, { signal } = {}) {
    const key = `topic:${listid}:${res}:${pg}:${st}`;
    return cached(key, 90_000, async () => {
      const body = await wp(
        { type: "get_topic_list", listid, st, pg },
        { signal },
      );
      const data = body?.data || {};
      const block = data?.[res] || null;
      return {
        items: Array.isArray(block?.res) ? block.res : [],
        hasmore: Boolean(block?.hasmore),
        missing: !block,
        classInfo: data.class_info || null,
        classLabels: data.class_labels || [],
        circlesTags: data.circles_tags || [],
      };
    });
  },

  search(keyword, { pg = 1, res = "pic" } = {}, { signal } = {}) {
    const key = `search:${keyword}:${res}:${pg}`;
    return cached(key, 60_000, async () => {
      const body = await wp(
        { type: "searchv2", keyword, pg, res },
        { signal },
      );
      const data = body?.data || {};
      return {
        items: Array.isArray(data.hit) ? data.hit : [],
        hasmore: Boolean(data.hasmore),
      };
    });
  },

  async hotKeywords({ signal } = {}) {
    return cached("hot-keywords", 30 * 60_000, async () => {
      const text = await requestText({ type: "gethotkeyword" }, { signal });
      const doc = new DOMParser().parseFromString(text, "application/xml");
      if (doc.querySelector("parsererror")) {
        throw new ApiError("热搜词解析失败");
      }
      return [...doc.querySelectorAll("key")]
        .map((node) => node.getAttribute("txt") || "")
        .filter(Boolean);
    });
  },
};

export function clearApiCache() {
  cache.clear();
  inFlight.clear();
}

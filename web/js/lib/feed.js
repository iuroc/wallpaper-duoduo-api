/** 分页/多来源信息流控制器。 */

export class PagedFeed {
  constructor({
    loadPage,
    startPage = 0,
    onItems,
    onLoading,
    onError,
    onDone,
    signal,
  }) {
    this.loadPage = loadPage;
    this.pg = startPage;
    this.onItems = onItems;
    this.onLoading = onLoading;
    this.onError = onError;
    this.onDone = onDone;
    this.signal = signal;
    this.loading = false;
    this.done = false;
    this.first = true;
    this.emptyStreak = 0;
    this.destroyed = false;
  }

  async next() {
    if (this.loading || this.done || this.destroyed) return;
    if (this.signal?.aborted) return;
    this.loading = true;
    this.onLoading?.(true, this.first);
    try {
      const page = await this.loadPage(this.pg);
      if (this.destroyed) return;
      this.pg += 1;
      const items = Array.isArray(page?.items) ? page.items : [];
      this.emptyStreak = items.length ? 0 : this.emptyStreak + 1;
      const hasmore = Boolean(page?.hasmore);
      this.onItems?.(items, {
        first: this.first,
        hasmore,
        page,
        pg: this.pg - 1,
      });
      this.first = false;
      if (!hasmore || this.emptyStreak >= 2) {
        this.done = true;
        this.onDone?.(page);
      }
    } catch (error) {
      if (this.signal?.aborted) return;
      this.onError?.(error);
    } finally {
      this.loading = false;
      this.onLoading?.(false, false);
    }
  }

  destroy() {
    this.destroyed = true;
  }
}

/** FeedGrid 用：单资源分页。loadPage(pg) -> {items, hasmore} */
export class PagedEngine {
  constructor(loadPage, { startPage = 0, signal } = {}) {
    this.loadPage = loadPage;
    this.pg = startPage;
    this.signal = signal;
    this.hasmore = true;
  }

  async first() {
    return this.loadMore();
  }

  async loadMore() {
    if (!this.hasmore) return { items: [], hasmore: false };
    const page = await this.loadPage(this.pg);
    this.pg += 1;
    this.hasmore = Boolean(page?.hasmore);
    const { items = [], hasmore = false, ...rest } = page || {};
    return {
      items: Array.isArray(items) ? items : [],
      hasmore: Boolean(hasmore),
      ...rest,
    };
  }

  get exhausted() {
    return !this.hasmore;
  }

  destroy() {}
}

/** FeedGrid 用：多来源混排。 */
export class MultiEngine {
  constructor({ sources, fetchPage, signal }) {
    this.feed = new MultiFeed({ sources, fetchPage, signal });
    this.signal = signal;
  }

  async first() {
    const items = await this.feed.prime();
    return { items, hasmore: !this.feed.exhausted };
  }

  async loadMore() {
    const items = await this.feed.next(20);
    return { items, hasmore: !this.feed.exhausted };
  }

  get exhausted() {
    return this.feed.exhausted;
  }

  destroy() {
    this.feed.destroy();
  }
}

export class MultiFeed {
  constructor({ sources, fetchPage, signal }) {
    this.sources = sources.map((source) => ({
      ...source,
      pg: 0,
      hasmore: true,
      loading: false,
      buffer: [],
    }));
    this.fetchPage = fetchPage;
    this.signal = signal;
    this.seen = new Set();
    this.destroyed = false;
  }

  async pull(source) {
    if (source.loading || !source.hasmore || this.destroyed) return [];
    source.loading = true;
    try {
      const page = await this.fetchPage(source, source.pg);
      if (this.destroyed) return [];
      source.pg += 1;
      source.hasmore = Boolean(page?.hasmore);
      const items = Array.isArray(page?.items) ? page.items : [];
      source.buffer.push(...items);
      return items;
    } catch (error) {
      if (!this.signal?.aborted) source.hasmore = false;
      return [];
    } finally {
      source.loading = false;
    }
  }

  async prime() {
    await Promise.allSettled(this.sources.map((source) => this.pull(source)));
    return this.take(30);
  }

  take(count) {
    const out = [];
    let guard = 0;
    while (out.length < count && guard < count * 12) {
      guard += 1;
      let picked = false;
      for (const source of this.sources) {
        while (source.buffer.length) {
          const item = source.buffer.shift();
          const key = `${item.id}:${item.url}`;
          if (this.seen.has(key)) continue;
          this.seen.add(key);
          out.push({ ...item, sourceName: source.title, className: source.className });
          picked = true;
          break;
        }
        if (out.length >= count) break;
      }
      if (!picked) break;
    }
    return out;
  }

  get exhausted() {
    return this.sources.every(
      (source) => !source.hasmore && source.buffer.length === 0,
    );
  }

  async next(count = 20) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const items = this.take(count);
      if (items.length > 0) return items;
      if (this.exhausted) return [];
      const empty = this.sources.filter(
        (source) => source.hasmore && !source.loading && source.buffer.length === 0,
      );
      if (empty.length === 0) break;
      await Promise.allSettled(empty.map((source) => this.pull(source)));
    }
    return this.take(count);
  }

  destroy() {
    this.destroyed = true;
  }
}

/** 把线上结构与本地快照合并，并给搜索提供本地索引。 */

import { SEED } from "./seed.js";

export const seedClasses = SEED.classes;
export const seedTopics = SEED.topics;
export const featuredSources = SEED.featured;

const seedClassMap = new Map(seedClasses.map((item) => [item.id, item]));
const seedTopicMap = new Map(seedTopics.map((item) => [item.id, item]));

export function mergeClasses(live) {
  if (!Array.isArray(live) || live.length === 0) return seedClasses;
  const seen = new Set();
  const out = [];
  for (const raw of live) {
    const seed = seedClassMap.get(raw.id) || {};
    seen.add(raw.id);
    out.push({
      ...seed,
      ...raw,
      labels: seed.labels || [],
      allLabelId: seed.allLabelId ?? null,
      rank: raw.rank ?? seed.rank ?? null,
      icon: raw.icon || seed.icon || "",
    });
  }
  for (const seed of seedClasses) {
    if (!seen.has(seed.id)) out.push(seed);
  }
  return out;
}

export function mergeTopics(live) {
  if (!Array.isArray(live) || live.length === 0) return seedTopics;
  const seen = new Set();
  const out = [];
  for (const raw of live) {
    const seed = seedTopicMap.get(raw.id) || {};
    seen.add(raw.id);
    out.push({
      ...seed,
      ...raw,
      classId: raw.classId ?? seed.classId ?? null,
      className: raw.className || seed.className || "",
      headerPic: raw.headerPic || seed.headerPic || "",
      updateDate: raw.updateDate || seed.updateDate || "",
    });
  }
  for (const seed of seedTopics) {
    if (!seen.has(seed.id)) out.push(seed);
  }
  return out;
}

export function findClass(classes, id) {
  const numeric = Number(id);
  return (
    (Array.isArray(classes) ? classes : seedClasses).find(
      (item) => Number(item.id) === numeric,
    ) || null
  );
}

export function labelsForClass(classes, classId) {
  const cls = findClass(classes, classId);
  return cls?.labels || [];
}

export function labelById(classes, labelId) {
  const numeric = Number(labelId);
  for (const cls of Array.isArray(classes) ? classes : seedClasses) {
    const label = (cls.labels || []).find((entry) => Number(entry.id) === numeric);
    if (label) return { label, cls };
  }
  return null;
}

export function classLabelMap(classes) {
  const map = new Map();
  for (const cls of Array.isArray(classes) ? classes : seedClasses) {
    for (const label of cls.labels || []) {
      if (!map.has(label.id)) map.set(label.id, { label, cls });
    }
  }
  return map;
}

/**
 * 本地搜索：专题、分类、标签的名称匹配，用于搜索框的即时建议。
 * 返回 { type, id, name, sub, route, image }。
 */
export function searchCatalog(query, { limit = 10, classes = seedClasses } = {}) {
  const text = String(query || "").trim().toLowerCase();
  if (!text) return [];
  const hits = [];
  const seenLabels = new Set();

  for (const topic of seedTopics) {
    if (topic.name.toLowerCase().includes(text)) {
      hits.push({
        type: "topic",
        id: topic.id,
        name: topic.name,
        sub: topic.className || "专题",
        route: `#/topic/${topic.id}`,
        image: topic.headerPic,
        score: topic.name.toLowerCase().startsWith(text) ? 0 : 1,
        weight: topic.viewcnt || 0,
      });
    }
  }

  for (const cls of classes) {
    if (cls.isHot) continue;
    if (cls.name.toLowerCase().includes(text)) {
      hits.push({
        type: "class",
        id: cls.id,
        name: cls.name,
        sub: `${(cls.labels || []).filter((l) => !l.isAll).length} 个标签`,
        route: `#/class/${cls.id}`,
        image: cls.icon,
        score: cls.name.toLowerCase().startsWith(text) ? 0 : 1,
        weight: 0,
      });
    }
  }

  const seenNames = new Set();
  for (const cls of classes) {
    if (cls.isHot) continue;
    for (const label of cls.labels || []) {
      if (label.isAll || label.hidden) continue;
      if (!label.name.toLowerCase().includes(text)) continue;
      if (seenLabels.has(label.id)) continue;
      seenLabels.add(label.id);
      const key = `${label.name}:${cls.id}`;
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      hits.push({
        type: "label",
        id: label.id,
        name: label.name,
        sub: cls.name,
        route: `#/class/${cls.id}?label=${label.id}`,
        image: cls.icon,
        score: label.name.toLowerCase().startsWith(text) ? 0 : 1,
        weight: (label.picCount || 0) + (label.videoCount || 0),
      });
    }
  }

  hits.sort((a, b) => a.score - b.score || b.weight - a.weight);
  return hits.slice(0, limit);
}

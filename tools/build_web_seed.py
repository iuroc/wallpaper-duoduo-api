#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_web_seed.py —— 从 docs/data 快照生成 web/js/lib/seed.js

用途：
    网站首屏需要分类、标签、专题的骨架数据，先渲染再向线上接口刷新。
    数据来源仍是 docs/data/categories.json 与 docs/data/topics.json，
    本脚本只做字段裁剪，不改变内容。

用法（仓库根目录）：
    python tools/build_web_seed.py
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs" / "data"
OUT = ROOT / "web" / "js" / "lib" / "seed.js"

# 首页「灵感瀑布」的种子标签来源。挑分类风格差异大的几个，避免首屏同质化。
FEATURED_CLASS_IDS = [1005, 1009, 1000, 1007, 1001, 1013]
# 热门聚合类里的引用标签，作为额外的灵感来源。
FEATURED_HOT_LABEL_IDS = [1241, 1089]

HOT_KEYWORDS = [
    "王者荣耀", "动漫", "风景", "原神", "火影忍者", "治愈壁纸",
    "可爱", "二次元", "头像", "黑色", "粉色", "清新壁纸",
    "帅哥", "美女", "星空", "猫咪", "简约", "游戏",
]


def load(name: str) -> dict[str, Any]:
    with (SRC / name).open("r", encoding="utf-8") as fh:
        return json.load(fh)


def trim_class(raw: dict[str, Any]) -> dict[str, Any]:
    labels = []
    all_label_id = None
    for label in raw.get("labels") or []:
        if label.get("hidden"):
            continue
        item = {
            "id": label["id"],
            "name": label.get("name") or "",
            "classId": label.get("class_id"),
            "picCount": label.get("pic_count") or 0,
            "videoCount": label.get("video_count") or 0,
            "isAll": bool(label.get("is_all")),
        }
        if item["isAll"] and all_label_id is None:
            all_label_id = item["id"]
        labels.append(item)
    return {
        "id": raw["id"],
        "name": raw.get("name") or "",
        "rank": raw.get("rank"),
        "icon": raw.get("icon"),
        "isHot": bool(raw.get("is_hot_aggregate")),
        "allLabelId": all_label_id,
        "labels": labels,
    }


def trim_topic(raw: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": raw["id"],
        "name": raw.get("name") or "",
        "updateDate": raw.get("update_date") or "",
        "viewcnt": raw.get("viewcnt") or 0,
        "picCnt": raw.get("pic_cnt") or 0,
        "videoCnt": raw.get("video_cnt") or 0,
        "headerPic": raw.get("header_pic"),
        "classId": raw.get("class_id"),
        "className": raw.get("class_name"),
    }


def build_featured(classes: list[dict[str, Any]], topics: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_id = {c["id"]: c for c in classes}
    featured = []
    for class_id in FEATURED_CLASS_IDS:
        cls = by_id.get(class_id)
        if not cls or not cls.get("allLabelId"):
            continue
        featured.append({
            "labelId": cls["allLabelId"],
            "title": cls["name"],
            "className": cls["name"],
            "classId": class_id,
            "kind": "class",
        })
    hot = by_id.get(9999)
    if hot:
        hot_labels = {l["id"]: l for l in hot["labels"]}
        for label_id in FEATURED_HOT_LABEL_IDS:
            label = hot_labels.get(label_id)
            if not label:
                continue
            source = by_id.get(label.get("classId")) or {}
            featured.append({
                "labelId": label_id,
                "title": label["name"],
                "className": source.get("name") or "热门",
                "classId": label.get("classId"),
                "kind": "hot",
            })
    return featured


def js(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def main() -> int:
    categories = load("categories.json")
    topics_doc = load("topics.json")

    classes = [trim_class(c) for c in categories.get("classes") or []]
    topics = [trim_topic(t) for t in topics_doc.get("topics") or []]
    topics.sort(key=lambda t: t.get("viewcnt") or 0, reverse=True)

    featured = build_featured(classes, topics)
    generated = date.today().isoformat()
    snapshot = categories.get("generated_at") or topics_doc.get("generated_at") or ""

    lines = [
        "// 此文件由 tools/build_web_seed.py 生成，请勿手改。",
        f"// 数据快照日期：{snapshot}；生成日期：{generated}。",
        "// 来源：docs/data/categories.json、docs/data/topics.json。",
        "",
        f"export const SEED_DATE = {js(generated)};",
        f"export const SNAPSHOT_DATE = {js(snapshot)};",
        "",
        f"export const SEED_CLASSES = {js(classes)};",
        "",
        f"export const SEED_TOPICS = {js(topics)};",
        "",
        f"export const SEED_FEATURED = {js(featured)};",
        "",
        f"export const SEED_HOT_KEYWORDS = {js(HOT_KEYWORDS)};",
        "",
        "export const SEED = {",
        "  date: SEED_DATE,",
        "  snapshot: SNAPSHOT_DATE,",
        "  classes: SEED_CLASSES,",
        "  topics: SEED_TOPICS,",
        "  featured: SEED_FEATURED,",
        "  hotKeywords: SEED_HOT_KEYWORDS,",
        "};",
        "",
    ]

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(lines), encoding="utf-8", newline="\n")

    size = OUT.stat().st_size
    print(f"wrote {OUT.relative_to(ROOT)} ({size} bytes)")
    print(f"classes={len(classes)} labels={sum(len(c['labels']) for c in classes)} "
          f"topics={len(topics)} featured={len(featured)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

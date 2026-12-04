#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_repo.py —— 仓库维护纪律的自动检查

用法（从仓库根目录）：
    python tools/check_repo.py

检查项：
    1. 根目录必需文件
    2. .gitignore 是否覆盖 artifacts/、probe/、__pycache__/
    3. Markdown 相对链接是否可打开
    4. docs/README.md 是否索引了 docs/ 下所有 .md
    5. docs/data/*.json 是否有 generated_at / source / summary
    6. artifacts/、probe/ 之外是否有 >5 MB 文件
    7. 根目录/ docs/ / tools/ 是否有 tmp_* 临时文件
    8. tools/*.py 语法是否通过（compile，不生成 __pycache__）
    9. bridge/ 与 web/ 的 Node 语法、web 必需文件与配置占位

只依赖标准库，适配本机精简 Python（可用 python -I 运行）。
"""

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXCLUDE_DIRS = {"artifacts", "probe", ".git", "__pycache__", ".venv", "venv"}
REQUIRED = [
    "README.md",
    "CLAUDE.md",
    "CONTRIBUTING.md",
    ".gitignore",
    "docs/README.md",
    "tools/README.md",
    "tools/requirements.txt",
    "bridge/README.md",
    "bridge/package.json",
    "bridge/server.js",
]
LINK_RE = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
MAX_TRACKED_BYTES = 5 * 1024 * 1024

errors = []
checks = []


def ok(msg):
    checks.append(("OK", msg))


def fail(msg):
    errors.append(msg)
    checks.append(("FAIL", msg))


def iter_files():
    for dirpath, dirnames, filenames in os.walk(ROOT):
        rel_parts = Path(dirpath).relative_to(ROOT).parts
        dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
        for name in filenames:
            yield Path(dirpath) / name


def read_text(path):
    return path.read_text(encoding="utf-8", errors="replace")


def check_required():
    for rel in REQUIRED:
        p = ROOT / rel
        if p.exists():
            ok(f"required file: {rel}")
        else:
            fail(f"missing required file: {rel}")


def check_gitignore():
    p = ROOT / ".gitignore"
    if not p.exists():
        return
    text = read_text(p)
    for entry in ("artifacts/", "probe/", "__pycache__/"):
        if entry in text:
            ok(f".gitignore covers {entry}")
        else:
            fail(f".gitignore missing entry: {entry}")


def check_links():
    for path in iter_files():
        if path.suffix.lower() != ".md":
            continue
        text = read_text(path)
        for m in LINK_RE.finditer(text):
            raw = m.group(1).strip()
            if not raw or raw.startswith(("#", "http://", "https://", "mailto:")):
                continue
            target = raw.split("#")[0].strip()
            if not target:
                continue
            resolved = (path.parent / target).resolve()
            try:
                resolved.relative_to(ROOT)
            except ValueError:
                fail(f"link escapes repo: {path.relative_to(ROOT)} -> {raw}")
                continue
            if resolved.exists():
                continue
            fail(f"broken link: {path.relative_to(ROOT)} -> {raw}")
    ok("markdown links checked")


def check_docs_index():
    index = ROOT / "docs" / "README.md"
    if not index.exists():
        return
    text = read_text(index)
    for path in sorted((ROOT / "docs").glob("*.md")):
        if path.name == "README.md":
            continue
        if path.name not in text:
            fail(f"docs/README.md does not index: {path.name}")
    ok("docs index checked")


def check_data_json():
    data_dir = ROOT / "docs" / "data"
    if not data_dir.exists():
        fail("missing docs/data directory")
        return
    for path in sorted(data_dir.glob("*.json")):
        try:
            doc = json.loads(read_text(path))
        except Exception as e:
            fail(f"invalid JSON: {path.relative_to(ROOT)}: {e}")
            continue
        missing = [k for k in ("generated_at", "source", "summary") if k not in doc]
        if missing:
            fail(f"{path.relative_to(ROOT)} missing top-level: {', '.join(missing)}")
    ok("data json checked")


def check_large_files():
    for path in iter_files():
        try:
            size = path.stat().st_size
        except OSError:
            continue
        if size > MAX_TRACKED_BYTES:
            fail(f"large file outside artifacts/: {path.relative_to(ROOT)} ({size} bytes)")
    ok("large files checked")


def check_tmp_files():
    for path in iter_files():
        if path.name.startswith("tmp_"):
            fail(f"temporary file outside artifacts/: {path.relative_to(ROOT)}")
    ok("tmp files checked")


def check_tool_syntax():
    tools = ROOT / "tools"
    if not tools.exists():
        return
    for path in sorted(tools.glob("*.py")):
        try:
            compile(read_text(path), str(path), "exec")
        except SyntaxError as e:
            fail(f"syntax error: {path.relative_to(ROOT)}: {e}")
    ok("tools syntax checked")


def check_bridge():
    bridge = ROOT / "bridge"
    if not bridge.exists():
        return
    pkg = bridge / "package.json"
    if pkg.exists():
        try:
            json.loads(read_text(pkg))
        except Exception as e:
            fail(f"invalid bridge/package.json: {e}")
    node = shutil.which("node")
    for path in sorted(bridge.rglob("*.js")):
        if not node:
            fail(f"node not found; cannot syntax-check {path.relative_to(ROOT)}")
            continue
        proc = subprocess.run(
            [node, "--check", str(path)],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            fail(f"node syntax error: {path.relative_to(ROOT)}: {proc.stderr.strip()}")
    ok("bridge checked")


def check_web():
    web = ROOT / "web"
    if not web.exists():
        fail("missing web/ directory")
        return
    required = [
        "index.html",
        "css/app.css",
        "server.js",
        "package.json",
        "README.md",
        "js/app.js",
        "js/lib/seed.js",
    ]
    for rel in required:
        if (web / rel).exists():
            ok(f"web required file: {rel}")
        else:
            fail(f"missing web file: web/{rel}")
    pkg = web / "package.json"
    if pkg.exists():
        try:
            data = json.loads(read_text(pkg))
            if data.get("type") != "module":
                fail("web/package.json should declare \"type\": \"module\"")
        except Exception as e:
            fail(f"invalid web/package.json: {e}")
    index = web / "index.html"
    if index.exists() and "<!--WD_CONFIG-->" not in read_text(index):
        fail("web/index.html missing <!--WD_CONFIG--> placeholder")
    node = shutil.which("node")
    for path in sorted(web.rglob("*.js")):
        if not node:
            fail(f"node not found; cannot syntax-check {path.relative_to(ROOT)}")
            continue
        proc = subprocess.run(
            [node, "--check", str(path)],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            fail(f"node syntax error: {path.relative_to(ROOT)}: {proc.stderr.strip()}")
    ok("web checked")


def main():
    for fn in (
        check_required,
        check_gitignore,
        check_links,
        check_docs_index,
        check_data_json,
        check_large_files,
        check_tmp_files,
        check_tool_syntax,
        check_bridge,
        check_web,
    ):
        try:
            fn()
        except Exception as e:
            fail(f"{fn.__name__} crashed: {e}")

    for status, msg in checks:
        if status == "FAIL":
            print(f"[FAIL] {msg}")
    if errors:
        print(f"\n{len(errors)} error(s).")
        return 1
    print(f"OK: {len(checks)} checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

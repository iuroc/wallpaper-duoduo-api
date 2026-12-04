#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fix_dex_checksum.py —— 修复 DEX 文件头 checksum（以及可选的 SHA-1 签名）

背景：
    有些内存 dump / 脱壳工具写出的 .dex，文件头里的 checksum 字段被写成了
    大端（正常 DEX 是小端）。jadx / baksmali 会直接报：
        Bad dex file checksum: 0xb2067e86, expected: 0x867e06b2
    此时文件内容本身没坏，只需要把 adler32 写回 offset 8（小端）即可。

用法：
    python3 tools/fix_dex_checksum.py classes1.dex
    python3 tools/fix_dex_checksum.py dex_dir/ -o fixed/
    python3 tools/fix_dex_checksum.py classes*.dex -o fixed/ --sha1

默认不覆盖输入，输出到 ./fixed/。--sha1 会同时重算 offset 12 的 20 字节签名。
"""

import argparse
import glob
import hashlib
import os
import struct
import sys
import zlib


def fix_dex(data: bytearray):
    """返回 (stored, adler, sha_ok, changed)。不修改输入。"""
    if len(data) < 112 or data[:4] != b"dex\n":
        raise ValueError("不是有效的 DEX 文件（magic 不是 dex\\n）")

    stored = struct.unpack_from("<I", data, 8)[0]
    adler = zlib.adler32(bytes(data[12:])) & 0xFFFFFFFF

    # 正常 DEX 的签名是 SHA-1(offset 32 之后)，checksum 是 adler32(offset 12 之后)
    sha_ok = hashlib.sha1(bytes(data[32:])).digest() == bytes(data[12:32])

    changed = stored != adler
    if changed:
        struct.pack_into("<I", data, 8, adler)
    return stored, adler, sha_ok, changed


def collect(inputs):
    out = []
    for p in inputs:
        if os.path.isdir(p):
            out.extend(sorted(glob.glob(os.path.join(p, "*.dex"))))
        else:
            out.append(p)
    return out


def main():
    ap = argparse.ArgumentParser(description="修复 DEX 文件头 checksum")
    ap.add_argument("inputs", nargs="+", help=".dex 文件或包含 .dex 的目录")
    ap.add_argument("-o", "--out-dir", default="fixed", help="输出目录（默认 ./fixed）")
    ap.add_argument("--sha1", action="store_true", help="同时重算 SHA-1 签名")
    args = ap.parse_args()

    files = collect(args.inputs)
    if not files:
        sys.exit("没有找到 .dex 文件")

    os.makedirs(args.out_dir, exist_ok=True)
    bad = 0
    for path in files:
        try:
            data = bytearray(open(path, "rb").read())
            stored, adler, sha_ok, changed = fix_dex(data)
        except Exception as e:
            print(f"[!] {path}: {e}")
            bad += 1
            continue

        if args.sha1:
            # 先修 checksum 不参与签名；签名的覆盖范围是 offset 32 之后
            data[12:32] = hashlib.sha1(bytes(data[32:])).digest()
            # 签名变了，checksum 也要跟着重算（adler 覆盖 offset 12 之后）
            struct.pack_into("<I", data, 8, zlib.adler32(bytes(data[12:])) & 0xFFFFFFFF)

        out_path = os.path.join(args.out_dir, os.path.basename(path))
        with open(out_path, "wb") as f:
            f.write(data)

        flag = "patched" if changed else "ok"
        sha = "sha1-ok" if sha_ok else "sha1-bad"
        print(f"[{flag:7s}] {path}  stored=0x{stored:08x} adler=0x{adler:08x} {sha} -> {out_path}")

    if bad:
        sys.exit(1)


if __name__ == "__main__":
    main()

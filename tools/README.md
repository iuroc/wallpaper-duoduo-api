# tools

## check_repo.py

仓库纪律自检：

```bash
python check_repo.py
```

检查根目录必需文件、`.gitignore`、Markdown 链接、`docs/README.md` 索引、`docs/data/*.json` 顶层字段、>5 MB 文件、`tmp_*` 临时文件和工具语法。只依赖标准库。

## git-hooks/pre-commit

版本化的本地钩子，提交前自动跑 `check_repo.py`：

```bash
git config core.hooksPath tools/git-hooks
```

跳过：`SKIP_REPO_CHECK=1 git commit ...`。

## build_web_seed.py

从 `docs/data/categories.json`、`docs/data/topics.json` 生成站点的首屏种子：

```bash
python tools/build_web_seed.py
# -> web/js/lib/seed.js
```

只裁剪字段，不改内容；快照更新后跑一次。站点说明见 [`../web/README.md`](../web/README.md)。

## hotlink-test/index.html

纯静态图片防盗链检测页：直接用原始图片 URL 加载 4 种 `referrerpolicy` 场景，不走桥接/代理。

```bash
python -m http.server 8000 --bind 127.0.0.1
# 浏览器打开 http://127.0.0.1:8000/tools/hotlink-test/
```

判定口径、局限与 2026-12-05 实测结论见 [`hotlink-test/README.md`](hotlink-test/README.md)。

## key_extract.py

从壁纸多多的 `.so` / APK 里自动抠 `NativeDES` 的 DES key。原理和三条提取路线见
[`../docs/壁纸多多-DES密钥提取指南.md`](../docs/壁纸多多-DES密钥提取指南.md)。

```bash
pip install -r requirements.txt

# 整个 APK：自动扫所有 .so（assets/libs 优先）
python3 key_extract.py --apk base.apk   # Windows 无 python3 时用 python

# 单个 so
python3 key_extract.py --so libbizhi_url_encode.so

# 用一条真实 dddata / 响应密文验证
python3 key_extract.py --so libbizhi_url_encode.so -d "<密文>"

# 打印模拟过程
python3 key_extract.py --so libbizhi_url_encode.so --debug
```

当前已知 key：壁纸/通用 `ghFmpkF8`，铃声 `hikmpuF9`。

已在 7.4.3.0 APK（versionCode 70007430）上验证：两个 so 位于 `lib/arm64-v8a/`；脚本只模拟 ARM64，当前 APK 正好是 `arm64-v8a`。复测细节见 [`../docs/壁纸多多-APK验证记录.md`](../docs/壁纸多多-APK验证记录.md)。

> 本机 Python 是精简版（无 pip/venv、isolated/no-site），标准 `pip install` 不可用；依赖已装在 `../artifacts/pylibs`，运行方式见验证记录第 7 节。

## fix_dex_checksum.py

有些内存 dump 工具会把 DEX 文件头的 checksum 写成大端，jadx 会报
`Bad dex file checksum`。这个脚本重算 adler32 并写回小端，默认输出到 `fixed/`：

```bash
python3 fix_dex_checksum.py ../artifacts/probe/dex_extract/cookie_dump/ -o ../artifacts/probe/dex_fixed/
```

`--sha1` 会同时重算 SHA-1 签名。

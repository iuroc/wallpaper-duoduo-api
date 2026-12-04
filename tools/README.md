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

## frida_http_logger.js

Android Frida hook：打印壁纸多多 App 的 HTTP(S) 请求与响应，辅助定位视频无水印等链路。覆盖 OkHttp3（`Request$Builder.build`、`RealInterceptorChain.proceed`）、`java.net.URL` / `HttpURLConnection`；同时尝试打印 `NativeDES` 的 String 加解密明文。

```bash
# 启动 App 并注入
frida -U -f com.shoujiduoduo.wallpaper -l tools/frida_http_logger.js --no-pause

# 或 attach 已运行的 App
frida -U com.shoujiduoduo.wallpaper -l tools/frida_http_logger.js
```

- 过滤输出：`[HTTP]` / `[DES]`。
- **安全模式（默认）**：
  - 不 hook `HttpURLConnection` 的 `getInputStream` / `getOutputStream` 等流方法。2026-12-05 实测这些 hook 会让 GDTMobSDK 启动阶段把 App 带走；需要响应码/响应体时再把 `HOOK_HUC_STREAMS` 改成 `true`。
  - 不读取请求 body（`LOG_REQUEST_BODY=false`），避免消费一次性流。
  - 已知广告/统计域名（GDT、Kuaishou/gifshow、yumao/puata 等）完全跳过，不打印也不 peek 响应。
  - 如果页面切换仍闪退，先把 `HOOK_OKHTTP` 改成 `false`，退化成只打印 URL 的被动模式。
- **推荐操作顺序**：先手动打开 App 并切到目标专题/视频页，再 attach，然后播放视频；这样不会 hook 到页面切换时的广告/统计 SDK 请求。
- 请求头、body 和响应体可能包含 token、Cookie、设备标识；分享前先脱敏。
- 加固/混淆包若找不到 `okhttp3` 类，会退化到 `java.net.URL` / `HttpURLConnection`；若完全没有日志，考虑用 `frida-trace` 或 mitmproxy 辅助。
- 只在设备上运行；本仓库环境只做了 `node --check` 语法检查。

## frida_url_only.js

比 `frida_http_logger.js` 更小的 URL-only 版本：只 hook `okhttp3.Request$Builder.build`，打印接口/视频 URL（含 `dddata` 密文），不碰 body、响应体和 NativeDES，尽量降低 App 闪退概率。

```bash
# 先切到目标页面，再 attach；播放视频后尽快退出
frida -H 127.0.0.1:39393 -F -l tools/frida_url_only.js
```

- 跳过 GDT、Kuaishou/gifshow、yumao/puata 等广告/统计域名和图片请求。
- 如果这个脚本也导致闪退，基本是 App 的 Frida 检测/加固问题，建议换 stealth frida-server 或 mitmproxy。
- `dddata` 密文可以用 `key_extract.py -d` 或已知 key `ghFmpkF8` 离线解密。
- **不要实际播放视频**：2026-12-05 实测，Frida 附加时播放视频会在 `CodecLooper` 触发 `SIGSEGV`，随后主进程被 `SIGALRM` watchdog 杀掉。打开视频详情页就会发出 `res_detail` 请求，抓到 URL 后直接退出即可。

## frida_dddata_plain.js

专用观测脚本：打印请求 URL，并把 query 里的 `dddata` 还原成明文。只读取，不修改返回值，不主动调用任何接口。

```bash
# 建议先 attach，再切页面/播放视频，这样能捕获到加密调用
frida -H 127.0.0.1:39393 -F -l tools/frida_dddata_plain.js
```

- 输出：`[DDDATA]` 请求地址 + `dddata plain`；`[DES]` 是 `NativeDES` 的 in/out。
- 明文来源优先级：
  1. 拦截 `NativeDES.Encrypt` 时缓存“密文 → 入参明文”；
  2. 如果类里有 `Decrypt(String)`，直接用 URL 中的密文调用它；
  3. 都失败时打印密文，可用 `python tools/key_extract.py -d "<密文>"` 离线解。
- 只 hook OkHttp `Request$Builder.build`、`java.net.URL(String)` 和 `NativeDES` 的 String 方法；不碰 HttpURLConnection 流和响应体，尽量降低闪退概率。
- `LOG_REQUEST_BODY=false` 默认不读 body；要看 `original_order` 的 JSON body 时改成 `true`。
- 壁纸模块的 key 是 `ghFmpkF8`；脚本本身不需要硬编码 key，明文来自 App 自己的加解密调用。
- 请求 URL 可能含 `utoken` / `suid` / 设备标识，分享前先脱敏。
- 如果这个脚本也导致闪退，先退回 `frida_url_only.js`，或换 stealth frida-server。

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

# CLAUDE.md

本文件给 Claude Code 提供项目上下文。用户全局 `~/.claude/CLAUDE.md` 仍然生效。

## 项目背景

围绕 Android 应用 **壁纸多多**（`com.shoujiduoduo.wallpaper`）的线上接口做两件事：

1. **已完成**：探明 `https://serv.wallpapercdn.com/wallpaper/wplist.php` 的分类、标签、壁纸列表、专题、首页/搜索等能力。文档在 `docs/`，数据快照在 `docs/data/`。
2. **桥接 v0.1**：`bridge/` 提供一层最小透传。调用方用精简参数、无需加解密拿到服务端原始 JSON；只剔除 `native_des` / `dddata`，其余参数和响应原样转发。
3. **Web 画廊**：`web/` 是基于这些接口的响应式壁纸站（静态前端 + 零依赖 Node 服务器）。手机/桌面自适应，分类/标签/专题/搜索/收藏、瀑布流、全屏手势查看器。默认直接读 CDN，HTTPS 部署用 `IMAGE_PROXY=1` 走同源 `/img`。

接口文档的 `type` / 参数来自 **6.8.9.0** 的运行时 DEX dump；**7.4.3.0** APK 已单独验证原生库、两把 DES key、dddata 格式和工具脚本，见 `docs/壁纸多多-APK验证记录.md`。7.4.3.0 是加固包（`classes.dex` 只有 StubApp），业务 DEX 不可直接反编译。

用户会渐进补充更多接口路径和参数。新发现先写进 `docs/`；桥接保持 v0.1 的透传语义，新增能力优先加文档和测试。

## 目录结构

```text
docs/                         接口文档、DES key 指南、分类标签清单、数据快照
  data/categories.json        17 分类 / 559 条标签记录
  data/topics.json            185 个专题 + 分类/标签映射
tools/
  key_extract.py              从 .so / APK 自动抠 NativeDES 的 DES key
  fix_dex_checksum.py         修复 dump 出来的 DEX 文件头 checksum
  check_repo.py               仓库纪律自检（链接、索引、大文件、数据字段、Python/Node 语法）
  git-hooks/pre-commit        提交前自动跑 check_repo.py
  hotlink-test/               纯静态图片防盗链检测页（原始 URL，4 种 referrerpolicy）
  requirements.txt            key_extract.py 依赖
bridge/                       最小透传桥接（Node，零依赖）
  server.js                   GET /wp 转发；只丢弃 native_des/dddata
  server.test.js              node:test，mock upstream
web/                          响应式壁纸站（静态前端 + 零依赖 Node 服务器）
  index.html                  SPA 外壳 + CSP + 运行时配置占位
  css/app.css                 全部样式（纸感/墨色/朱红；桌面侧栏 / 移动底栏）
  js/app.js                   外壳导航、状态、快捷键
  js/router.js                hash 路由
  js/views/                   home / categories / category / topics / topic / search / saved
  js/lib/                     api / feed / feed-grid / masonry / viewer / ui / catalog / seed
  server.js                   静态托管 + GET /wp + GET /img
  README.md                   运行、架构、部署（待确认）说明
artifacts/                    不入库（.gitignore）：DEX dump、解包/反编译产物、jadx、抓包 JSON
  apk/                        7.4.3.0 APK、抽出的 .so、classes.dex、manifest
  pylibs/                     本机 Python 依赖（用 get-pip.py --target 装的）
```

完整维护纪律见 [`CONTRIBUTING.md`](./CONTRIBUTING.md)；每次改完跑 `python tools/check_repo.py`。

## 接口速查

- Base：`https://serv.wallpapercdn.com/wallpaper/wplist.php`
- `GET`，无 token / 签名 / 时间戳；明文 query 即可。
- **不传 `native_des`**，响应恒为明文 JSON；桥接层不需要实现 DES 解密。
- 响应头 `dd_encrypt: 0` 表示明文，`1` 表示密文。

| 能力 | `type` | 关键参数 |
|---|---|---|
| 分类树 | `getcatev2` | 无 |
| 分类下标签 | `get_class_label` | `classid`，可选 `admin=1` |
| 标签壁纸 | `get_class_list` | `labelid`、`res`、`pg`、`sort` |
| 专题列表 | `all_topic_lists` | `pg`、`pc`、`st` |
| 专题详情 | `get_topic_list` | `listid`、`pg`、`st` |
| 首页配置 | `getconfig` | 无（返回 XML） |
| 首页列表 | `getlist` | `listid`、`pg`、`pc` |
| 搜索 | `searchv2` | `keyword`、`pg`、`res` |

### 必须记住的坑

- `get_class_list` **只认 `labelid`，不认 `classid`**；`classid` 只用于 `get_class_label`。
- `get_class_list` 的 `pg` 缺省是 **0**；`pg=0` 是独立首屏，和 `pg>=1` **不重叠**。全量 = `pg=0` + `pg=1..N`（`N` 看 `hasmore`）。
- `num` 是本页实际条数（0~30），不是恒 30；不要用 `len(res) < 30` 判断结束，只看 `hasmore`。
- `hasmore=false` 的最后一页仍可能是 30 条。
- `pic_count` / `video_count` 是全量声明值，个别条目会少 0~5 条。
- `admin=1` 会返回隐藏/空标签（有名字和封面，0 条内容），服务端不鉴权；桥接默认建议 `admin=0`。
- `get_topic_list` 的 `src` 传非空值会返回空列表；不传。
- `get_topic_list` 也同样：`pg=0` 独立首屏 + `pg>=1` 分页，全量从 0 开始。
- `getcate`（旧版）当前 HTTP 500，用 `getcatev2`。

## 桥接

```bash
node bridge/server.js              # http://127.0.0.1:8787
node --test bridge/server.test.js  # 本地 mock upstream，不依赖外网
node --test "web/*.test.js"        # Web 服务器的静态/代理/白名单测试
```

- `GET /wp?type=...&...` 透传到 `wplist.php`；只丢弃 `native_des` / `dddata`。
- `GET /health`。
- JSON 响应用内置 `JSON.parse` / `JSON.stringify` 解码 `\uXXXX` 并按 `JSON_INDENT`（默认 2）格式化；`DECODE_JSON=0` 关闭；其余 status / `content-type` / `dd_encrypt` 原样返回。
- 不缓存、不鉴权、不做语义路由。
- 默认只监听 `127.0.0.1`；不要直接暴露公网。
- 环境变量：`HOST`、`PORT`、`UPSTREAM`。

## Web 画廊

```bash
node web/server.js                 # http://127.0.0.1:8080
HOST=0.0.0.0 node web/server.js    # 局域网手机访问
IMAGE_PROXY=1 node web/server.js   # HTTPS 部署用：图片走同源 /img
```

- 前端零构建、零 npm 依赖；`web/js/lib/seed.js` 由 `python tools/build_web_seed.py` 从 `docs/data/` 生成。
- 服务器只放行站点用到的 7 个 `type`；`/img` 只代理 `*.bizhiduoduo.com` 的图片/视频扩展名。
- 图片 CDN 只有 HTTP；HTTPS 站点必须 `IMAGE_PROXY=1`，否则混合内容会被浏览器拦截。
- 不依赖 Google Fonts（部分网络会阻塞首屏），设计用系统衬线 + 中文系统黑体。
- 已部署到 `8.134.90.179` 并上线 `https://bz.ruanzhu.store/`：`/opt/wallpaper-web` + systemd `wallpaper-web.service`，Caddy 反代 `bz.ruanzhu.store` → `172.18.0.1:8790`，`IMAGE_PROXY=1`；Let's Encrypt 证书由 Caddy 自动续期。运维记录见 `server-ops-handbook/8.134.90.179/wallpaper-web.md`。
- 详见 `web/README.md`。

## 图片防盗链

- 纯静态检测页：`tools/hotlink-test/index.html`，直接用原始图片 URL，不经过桥接。
- 打开：仓库根目录跑 `python -m http.server 8000 --bind 127.0.0.1`，访问 `http://127.0.0.1:8000/tools/hotlink-test/`。
- 2026-12-05 实测样本 `uptt.bizhiduoduo.com` 未按 `Referer` 拦截；详见 `docs/壁纸多多-图片防盗链结论.md`。

## DES key

App 的 `dddata` 和加密响应使用 DES-ECB/PKCS7。密钥不是字符串常量，而是 so 内 62 字符字母表运行时算出的：

| so | Java 侧 | 用途 | key |
|---|---|---|---|
| `libbizhi_url_encode.so` | `com.shoujiduoduo.utils.NativeDES` | 壁纸 / 通用网络 | `ghFmpkF8` |
| `liburl_encode.so` | `com.shoujiduoduo.util.NativeDES` | 铃声模块 | `hikmpuF9` |

两个库字母表一样、下标公式不同；用错库会解出乱码或填充校验失败。**7.4.3.0 里两个 so 在 `lib/arm64-v8a/`**（不是 `assets/libs/`）；`key_extract.py` 会扫 APK 内所有 `.so`，两种位置都能处理。

```bash
pip install -r tools/requirements.txt
python3 tools/key_extract.py --apk base.apk
python3 tools/key_extract.py --so libbizhi_url_encode.so -d "<dddata 或响应体>"
```

三条路线（Frida / Unicorn 静态模拟 / IDA 手工）、验证方法和常见坑见
`docs/壁纸多多-DES密钥提取指南.md`。2026-12-04 实测 `ghFmpkF8` 可解 `native_des=1&vc=6025000` 的响应。

## DEX / APK 分析

- 7.4.3.0 APK：`artifacts/apk/com.shoujiduoduo.wallpaper.apk`（versionCode 70007430，加固包）。
- APK 里抽出的 so：`artifacts/apk/libs/`；APK 的 `classes.dex`：`artifacts/apk/dex/classes.dex`（只有 StubApp）。
- APK manifest 解码：`artifacts/apk/jadx_manifest/resources/AndroidManifest.xml`。
- 原始 DEX dump：`artifacts/dex-dump-2efc69bd.zip`（12 个 `classes*.dex`，对应 6.8.9.0）。
- 解包后：`artifacts/probe/dex_extract/cookie_dump/`。
- 修复 checksum 后：`artifacts/probe/dex_fixed/`。
- 反编译产物（classes1.dex）：`artifacts/probe/jadx_out/`。
- jadx CLI：`artifacts/probe/tools/jadx/bin/jadx`。

这些 dump 的 DEX 文件头 checksum 字段被写成了大端，jadx 会报 `Bad dex file checksum`。内容本身没坏，用工具修：

```bash
python3 tools/fix_dex_checksum.py artifacts/probe/dex_extract/cookie_dump/ -o artifacts/probe/dex_fixed/
artifacts/probe/tools/jadx/bin/jadx -d artifacts/probe/jadx_out artifacts/probe/dex_fixed/classes1.dex
```

## 环境 / 命令注意

- Windows 10 + Git Bash；Node 26（桥接/测试）；JDK 25；adb 在 `E:\Program Files\platform-tools`。
- 本机 Node 会因 `NODE_EXTRA_CA_CERTS` 指向不存在的文件打印警告，但不影响 HTTPS；可 `unset NODE_EXTRA_CA_CERTS`。
- 本机 Python 3.13 是**精简版：没有 pip、没有 venv，且 `python313._pth` 处于 isolated/no-site**。依赖已用 `get-pip.py --target` 装到 `artifacts/pylibs`，运行 `key_extract.py` 时要先把 `artifacts/pylibs` 和 `tools` 插入 `sys.path`（完整命令见 `docs/壁纸多多-APK验证记录.md` 第 7 节）。
- **Python 与 Git Bash 的 `/tmp` 不互通**：给 Python 的临时文件要写在工作区内（例如 `artifacts/tmp.json`），不要用 `/tmp/...`。
- 线上接口对无参数/错误参数基本都返回 200，业务结果看 `err`；少数（`getcate`）会 500。
- 抓取时用 `Accept-Encoding: gzip` 可拿压缩响应；不传 `native_des` 就不会被加密。

## 工作约定（摘要）

完整版见 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。交付前必须跑 `python tools/check_repo.py`（现在也会检查 `web/` 的 Node 语法）。

- **只做只读探测**。不要调用 `delete*`、`buy*`、`pay*`、`log*`、`add*`、`remove*`、`set*`、`update*` 等可能有副作用的 `type`。
- 大文件、解包产物、jadx 都放 `artifacts/`（已 gitignore），不要放 `docs/` 或根目录。
- 新发现先更新 `docs/`；数据快照标注抓取日期。
- 桥接实现保持无状态透传：只保留 `type` + 业务参数，丢掉客户端公共参数和 `native_des`；JSON 响应默认解码 `\uXXXX` 并格式化（`DECODE_JSON=0` 可关）；默认 `admin=0`。
- 线上数据会变化，文档里的数量/id 是 2026-12-04 的快照。

## 已知残留

- 根目录的 `probe/` 是旧工作目录残留（空目录，可能被某个进程占用），已加入 `.gitignore`；重启后可删除。

# 壁纸多多 API 探测 / 桥接 / 画廊

围绕 `com.shoujiduoduo.wallpaper`（壁纸多多）的 `wplist.php` 接口做能力探测，提供一个薄桥接，并附带一个可实际浏览的响应式 Web 画廊。

## 目录

```text
docs/                 接口文档、DES key 提取指南、分类标签清单、数据快照
tools/                key_extract.py、build_web_seed.py、check_repo.py、hotlink-test/
bridge/               薄桥接服务（Node，零依赖）及测试
web/                  多多画廊：响应式壁纸站 + 零依赖 Node 服务器
artifacts/            不入库：APK、DEX dump、解包/反编译产物、jadx、抓包 JSON
CLAUDE.md             给 Claude Code 的项目说明
CONTRIBUTING.md       仓库维护纪律（目录/文档/数据/工具/完成定义）
```

## 快速开始

### 分类 / 标签 / 列表

```bash
# 分类树（17 个）
curl "https://serv.wallpapercdn.com/wallpaper/wplist.php?type=getcatev2"

# 某分类的标签（admin=1 含空标签）
curl "https://serv.wallpapercdn.com/wallpaper/wplist.php?type=get_class_label&classid=1010"

# 某标签的壁纸：pg=0 是独立首屏，pg=1..N 是其余分页
curl "https://serv.wallpapercdn.com/wallpaper/wplist.php?type=get_class_list&labelid=1235&res=pic&pg=0"
```

### 启动桥接

```bash
node bridge/server.js
# 默认 http://127.0.0.1:8787

curl "http://127.0.0.1:8787/wp?type=getcatev2"
curl "http://127.0.0.1:8787/wp?type=get_class_list&labelid=1235&res=pic&pg=0"
```

桥接只剔除 `native_des` / `dddata`；JSON 响应用内置 `JSON.parse` / `JSON.stringify` 把 `\uXXXX` 解码为中文并格式化（默认 2 空格缩进；`JSON_INDENT` 可调，`DECODE_JSON=0` 可关闭）。详见 [`bridge/README.md`](./bridge/README.md)。

### 启动 Web 画廊

```bash
node web/server.js
# 打开 http://127.0.0.1:8080

# 手机同一 Wi-Fi 访问
HOST=0.0.0.0 node web/server.js
```

响应式壁纸站：分类 / 标签 / 专题 / 搜索 / 收藏，瀑布流、全屏查看器（滑动切换、双击缩放、下滑关闭）、下载与分享。默认直接加载 CDN 图片；HTTPS 部署时设置 `IMAGE_PROXY=1` 走同源 `/img` 代理。详见 [`web/README.md`](./web/README.md)。

线上：`https://bz.ruanzhu.store`（2026-12-05 已部署到 `8.134.90.179`；DNS A 记录与证书待就绪）。

### 图片防盗链检测

```bash
python -m http.server 8000 --bind 127.0.0.1
# 打开 http://127.0.0.1:8000/tools/hotlink-test/
```

纯静态页面，直接用原始图片 URL 测试 4 种 `referrerpolicy` 策略，不走桥接。2026-12-05 实测图床样本未按 Referer 拦截，详见 [`docs/壁纸多多-图片防盗链结论.md`](./docs/壁纸多多-图片防盗链结论.md)。

### 从 APK 重新提取 DES key

```bash
pip install -r tools/requirements.txt
python3 tools/key_extract.py --apk base.apk
python3 tools/key_extract.py --so libbizhi_url_encode.so -d "<dddata 或响应体>"
```

## 重要结论

- 接口无需鉴权，明文 `GET` 即可；不传 `native_des` 时响应恒为明文 JSON。
- `get_class_list` 只认 `labelid`，`classid` 无效；`pg=0` 是独立首屏，和 `pg>=1` 不重叠，全量 = `pg=0 + pg=1..N`。
- `num` 是本页实际条数（0~30），翻页只看 `hasmore`。
- DES 有两把 key：壁纸/通用 `libbizhi_url_encode.so` → `ghFmpkF8`，铃声 `liburl_encode.so` → `hikmpuF9`。
- 已在 **7.4.3.0 APK**（versionCode 70007430）上复测：两个 so 位于 `lib/arm64-v8a/`，key 不变；dddata 加密格式与文档一致。详见 [`docs/壁纸多多-APK验证记录.md`](./docs/壁纸多多-APK验证记录.md)。

详见 [`docs/`](./docs/README.md)。

## 维护纪律

完整规则见 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。每次改完运行：

```bash
python tools/check_repo.py
node --test "bridge/*.test.js" "web/*.test.js"
```

检查 Markdown 链接、文档索引、数据 JSON 顶层字段、大文件、`.gitignore`、Python / Node 语法（含 `web/`）。

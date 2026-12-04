# 多多画廊（web）

基于本仓库已探明的 wplist.php 接口做的响应式壁纸站。纯静态前端 + 一个零依赖 Node 服务器，不需要构建、不需要 npm install。

- 手机 / 平板 / 桌面自适应；移动端是底部 Tab + 顶部栏，桌面端是固定侧栏。
- 分类 → 标签 → 瀑布流；专题列表 / 详情；关键词搜索；本地收藏。
- 全屏查看器：左右滑动切换、双击 / 双指缩放、下滑关闭、键盘方向键、下载原图、分享。
- 无限滚动、骨架屏、空/错状态、收藏与搜索历史 localStorage、可安装 PWA manifest。
- 图片默认走 CDN 原始 HTTP 地址；HTTPS 部署时用 `IMAGE_PROXY=1` 同源代理，避免混合内容。

## 运行

```bash
# 仓库根目录
node web/server.js
# 打开 http://127.0.0.1:8080
```

常用环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `HOST` | `127.0.0.1` | 局域网手机访问时设为 `0.0.0.0` |
| `PORT` | `8080` | 监听端口 |
| `UPSTREAM` | `https://serv.wallpapercdn.com/wallpaper/wplist.php` | 固定上游 |
| `IMAGE_PROXY` | 关 | `1` 时所有图片/视频经 `/img` 同源代理；HTTPS 部署必须开 |

```bash
# 手机在同一 Wi-Fi 访问
HOST=0.0.0.0 node web/server.js
# http://<电脑局域网 IP>:8080
```

## 服务器提供了什么

| 路由 | 说明 |
|---|---|
| `GET /` | 静态站点；`index.html` 注入运行时配置 |
| `GET /wp?type=...` | 固定上游的只读代理；丢弃 `native_des` / `dddata`；只放行站点用到的 7 个 `type` |
| `GET /img?u=...` | CDN 图片/视频代理；仅白名单 `*.bizhiduoduo.com` 的图片/视频扩展名；`&dl=1` 触发下载 |
| `GET /health` | `{ok, service, upstream, imageProxy}` |

静态资源带 gzip / ETag；API 响应 `no-store`；图片响应 `public, max-age=604800`。

## 目录

```text
web/
  index.html              应用外壳 + CSP + 运行时配置占位
  css/app.css             全部样式（纸感/墨色/朱红；响应式；查看器）
  js/app.js               外壳：导航、状态、快捷键、Toast
  js/router.js            hash 路由
  js/views/               home / categories / category / topics / topic / search / saved
  js/lib/api.js           wplist 请求、缓存、归一化
  js/lib/feed.js          单资源分页 / 多来源混排
  js/lib/feed-grid.js     瀑布流信息流（骨架、加载更多、空/错态）
  js/lib/masonry.js       定高瀑布流布局
  js/lib/viewer.js        全屏查看器与手势
  js/lib/ui.js            卡片、图片、按钮、Toast 等通用 UI
  js/lib/catalog.js       线上数据与本地快照合并、本地搜索索引
  js/lib/seed.js          由 tools/build_web_seed.py 生成的快照种子
  js/lib/{config,store,util,dom,icons,nav}.js
  server.js               静态托管 + /wp + /img
  manifest.webmanifest    PWA manifest
  assets/                 图标
```

## 数据与 API

- 首屏用 `docs/data/*.json` 的快照种子立即渲染，随后用 `getcatev2`、`get_class_label`、`all_topic_lists` 刷新。
- 列表严格遵守接口的 `pg=0` 独立首屏 + `pg>=1` 分页，翻页只看 `hasmore`。
- 搜索用 `searchv2&res=pic`，从 `pg=1` 开始；搜索结果每页 36 条，不是 30。
- 图片 CDN **只有 HTTP**（`https://uptt.bizhiduoduo.com` 不可用）。本地 HTTP 页面可直接加载；HTTPS 站点必须开 `IMAGE_PROXY=1`，让浏览器从 `/img` 同源取图。
- 字体不依赖外网。设计使用系统衬线（Palatino / Georgia / 宋体）与中文系统黑体，避免 Google Fonts 在部分网络下阻塞首屏。

重新生成种子（快照更新后）：

```bash
python tools/build_web_seed.py
```

## 部署

2026-12-05 已部署到 `8.134.90.179`：

- 域名：`bz.ruanzhu.store`（HTTPS，证书由 Caddy 自动申请；A 记录截至 2026-12-05 待添加）
- 应用：`/opt/wallpaper-web`，systemd `wallpaper-web.service`，Node `24.22.1`
- 运行参数：`HOST=0.0.0.0`、`PORT=8790`、`IMAGE_PROXY=1`，用户 `wallpaper`
- 反向代理：Tagrove 的 Caddy 容器中 `bz.ruanzhu.store` → `172.18.0.1:8790`
- `8790` 未放行阿里云安全组，公网不可达；仅 Caddy 通过 Docker 网关访问
- Caddyfile 备份：`/opt/tagrove/deploy/Caddyfile.bak.20261205-043118`
- 同机 Tagrove `https://ruanzhu.store/health` 已复验正常
- DNS 添加后 Caddy 会自动签发证书并重试；如需立即触发，reload Caddy
- 运维记录见 `server-ops-handbook` 的 `8.134.90.179/wallpaper-web.md`

## 验收清单

- 本地 `node web/server.js` 打开首页，分类/专题/搜索/收藏都能用。
- 分类页切标签、切图片/视频、切热门/最新，URL query 同步。
- 专题详情 pg=0 首屏与后续分页合并，视频专题可切到“视频”。
- 手机宽度下是 2 列瀑布流、底部 Tab、查看器左右滑动/下滑关闭/双击放大。
- `node --test "web/*.test.js"` 与 `python tools/check_repo.py` 通过。

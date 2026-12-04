# 文档索引

壁纸多多（`com.shoujiduoduo.wallpaper`）接口与逆向分析资料。

## 接口文档

- [「分类壁纸列表」接口文档](./壁纸多多「分类壁纸列表」接口文档.md) —— `get_class_list` 的原始文档 + 分页修正。
- [「分类与专题」接口文档](./壁纸多多「分类与专题」接口文档.md) —— 分类树 `getcatev2`、标签 `get_class_label`、专题 `all_topic_lists` / `get_topic_list`，视频/图片详情 `res_detail`、激励广告原片 `original_order` / `get_original_url`，以及首页/搜索等相邻能力。
- [分类标签清单](./壁纸多多-分类标签清单.md) —— 按分类展开的全量标签（公开 + 隐藏空标签）。

## 跨域（CORS）

- [CORS 结论](./壁纸多多-CORS结论.md) —— 2026-12-05 实测 `wplist.php` 不返回任何 `Access-Control-*` 头，浏览器跨域 `fetch` 被判失败，网页调用必须走同源/带 CORS 的代理。

## 逆向 / 密钥

- [换密钥后如何从新 APK 重新提取 DES key](./壁纸多多-DES密钥提取指南.md) —— 两把 so/key、Frida / Unicorn 静态模拟 / IDA 三条路线、验证与常见坑。
- [APK / 脚本验证记录](./壁纸多多-APK验证记录.md) —— 在 7.4.3.0 APK 上复测 `key_extract.py`、dddata 格式、`fix_dex_checksum.py` 的结果与文档修正。

## 数据

- [`data/categories.json`](./data/categories.json) —— 17 个分类、559 条标签记录（含 `hidden` / `is_all` / 热门引用原始浮点 id）。
- [`data/topics.json`](./data/topics.json) —— 185 个专题，含所属分类/标签映射。

## 图片

- [图片防盗链结论](./壁纸多多-图片防盗链结论.md) —— 2026-12-05 实测 `uptt.bizhiduoduo.com` 样本未按 Referer 拦截。

## Web 画廊

- [`../web/README.md`](../web/README.md) —— 多多画廊：基于本目录接口能力的响应式壁纸站，含静态前端、零依赖 Node 服务器、`/wp` 与 `/img` 代理、运行与部署说明。

## 相关工具

- [`../tools/key_extract.py`](../tools/key_extract.py) —— 从 so/APK 抠 DES key。
- [`../tools/fix_dex_checksum.py`](../tools/fix_dex_checksum.py) —— 修复 DEX 文件头 checksum。
- [`../tools/build_web_seed.py`](../tools/build_web_seed.py) —— 从 `data/` 快照生成站点的 `web/js/lib/seed.js`。
- [`../tools/frida_http_logger.js`](../tools/frida_http_logger.js) —— Frida hook：打印 App 的 HTTP(S) 请求/响应与 NativeDES 明文，辅助定位无水印视频链路。
- [`../tools/frida_url_only.js`](../tools/frida_url_only.js) —— 最小 URL-only Frida hook，降低闪退概率。
- [`../tools/frida_dddata_plain.js`](../tools/frida_dddata_plain.js) —— 只读观测：打印请求 URL，并把 `dddata` 还原成明文（依赖 App 自身的 NativeDES 调用，不硬编码 key）。
- [`../tools/hotlink-test/index.html`](../tools/hotlink-test/index.html) —— 纯静态图片防盗链检测页（原始 URL，4 种 `referrerpolicy`）。
- [`../tools/README.md`](../tools/README.md) —— 工具用法与依赖。

## 桥接

- [`../bridge/README.md`](../bridge/README.md) —— 最小透传桥接（Node，零依赖），剔除 `native_des` / `dddata`，JSON 响应会解码 `\uXXXX` 并格式化。

> 数据抓取日期：2026-12-04。线上内容会变化，数量与 id 仅代表当次快照。
>
> 仓库维护纪律见 [`../CONTRIBUTING.md`](../CONTRIBUTING.md)；改完运行 `python tools/check_repo.py`。

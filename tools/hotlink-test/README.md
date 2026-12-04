# hotlink-test —— 图片防盗链检测页

纯静态单页，直接用**原始图片 URL** 在浏览器里加载，不经过桥接、不走代理。页面用 4 种 `referrerpolicy` 策略判断图床是否按 `Referer` 拦截第三方引用。

## 打开方式

直接双击 `index.html` 也能看，但 `file://` 页面通常**不发送 `Referer`**，只能验证“空 Referer 能否取图”。要验证第三方站点引用，请用本地静态服务器打开：

```bash
# 仓库根目录
python -m http.server 8000 --bind 127.0.0.1

# 浏览器访问
# http://127.0.0.1:8000/tools/hotlink-test/
```

## 测试的 4 个场景

| 场景 | 预期 Referer | 说明 |
|---|---|---|
| 默认策略 | 页面源（跨域时） | 普通第三方站点直接 `<img>` 引用 |
| `no-referrer` | 不发送 | 模拟直接打开或主动剥离来源 |
| `origin` | 页面源 | 只发送 scheme + host + port |
| `unsafe-url` | 完整页面 URL | 含路径和查询参数 |

默认会追加 `_hl=` 缓存破坏参数，避免同一 URL 复用浏览器缓存导致各场景结果失真。可在页面上关闭。

## 判定口径

| 现象 | 结论 |
|---|---|
| 四种策略都成功，尺寸一致 | 未检测到防盗链 |
| 带 Referer 失败、`no-referrer` 成功 | 存在 Referer 防盗链，可用 `referrerpolicy="no-referrer"` 绕过 |
| 全部失败 | 可能全拒、URL 失效、网络不可达或混合内容拦截 |
| 都成功但尺寸不同 | 疑似按 Referer 返回占位图 |

页面还会显示每个场景的加载状态、图片尺寸和耗时，可复制完整结果 JSON。

## 局限

- 浏览器不能伪造任意 `Referer`，只能测“无 / 当前页面源 / 完整 URL”三种组合。
- 如果服务端对所有 Referer 都返回同一张占位图，页面无法识别。
- `file://` 页面通常不发送 `Referer`，判定会受限。
- 通过 HTTPS 打开页面、图片是 HTTP 时，会被混合内容策略拦截。

## 2026-12-05 实测快照

样本：

```text
http://uptt.bizhiduoduo.com/wallpaper/wp-upload/20230902/01f485aa1c983af523b3f6a8b98845fa.jpg
```

curl 分别携带无 Referer、`https://example.com/`、`http://127.0.0.1:8000/`、`http://uptt.bizhiduoduo.com/` 请求，均返回 `HTTP 200`、`152585` 字节，SHA-256 前 16 位同为 `f25b71c1feace901`。无头 Edge 通过 HTTP 页面加载 4 种 `referrerpolicy` 场景也全部成功，尺寸均为 886 × 1920。

每个场景的 `_hl` 参数都不同；实测这些新 URL 返回 `X-Cache-Status: MISS`，说明浏览器确实分别发起了 4 次独立请求。

结论：该样本当前**没有按 Referer 做防盗链**，原始图片 URL 可以被第三方页面直接引用。详细记录见
[`../../docs/壁纸多多-图片防盗链结论.md`](../../docs/壁纸多多-图片防盗链结论.md)。

> 线上行为可能变化，结论只对当次抓取有效；换 URL 或过一段时间应重新测试。

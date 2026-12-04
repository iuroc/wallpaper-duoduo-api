# CORS 结论

- 验证日期：2026-12-05
- 验证对象：`https://serv.wallpapercdn.com/wallpaper/wplist.php`
- 性质：线上实测（curl + 无头 Chromium 145，通过 CDP 抓控制台与网络事件）
- 结论：**接口不支持 CORS**。浏览器网页不能直接跨域调用，必须经过同源或带 CORS 的代理。

## 样本

- `type=getcatev2`
- `type=searchv2&keyword=壁纸&pg=0&res=1080`

## curl 结果

带 `Origin` 与不带 `Origin` 的响应头完全一致，均**没有** `Access-Control-Allow-Origin` / `Access-Control-Allow-Methods` / `Access-Control-Allow-Headers`：

```text
HTTP/1.1 200 OK
Server: nginx/1.30.6
Content-Type: text/html; charset=UTF-8
Transfer-Encoding: chunked
Connection: keep-alive
dd_encrypt: 0
Content-Encoding: gzip
```

`OPTIONS` 预检（带 `Origin` + `Access-Control-Request-Method: GET`）同样返回 `HTTP/1.1 200 OK`，但依旧没有任何 `Access-Control-*` 头。

换 Origin（`https://example.com`、`http://127.0.0.1:8080`、`https://serv.wallpapercdn.com`、`https://www.shoujiduoduo.com`）并附加 Referer，结果相同。说明不是按 Origin 动态回显，而是根本没配 CORS。

## 浏览器结果

真实无头 Chromium 145，页面 Origin 为 `http://127.0.0.1:8765`：

| 场景 | 结果 |
|---|---|
| 普通跨域 `fetch getcatev2` | ❌ `TypeError: Failed to fetch` |
| `mode: "no-cors"` | ⚠️ 成功但 `type=opaque`、`status=0`、body 读不到 |
| 带 `X-Test` 自定义头触发预检的 `searchv2` | ❌ 预检失败，`Failed to fetch` |
| 普通跨域 `fetch searchv2` | ❌ `Failed to fetch` |

浏览器控制台原始报错：

```text
Access to fetch at 'https://serv.wallpapercdn.com/wallpaper/wplist.php?type=getcatev2&...'
from origin 'http://127.0.0.1:8765' has been blocked by CORS policy:
No 'Access-Control-Allow-Origin' header is present on the requested resource.

... searchv2 ... blocked by CORS policy:
Response to preflight request doesn't pass access control check:
No 'Access-Control-Allow-Origin' header is present on the requested resource.
```

CDP `Network.responseReceived` 中浏览器实际看到的响应：

```json
{ "status": 200, "acao": null }
```

## 关键点

- 服务端**不拦截、照常返回 200 和响应体**；问题纯粹是缺少 `Access-Control-Allow-Origin`，浏览器在 JS 层把响应扣下。
- `mode: "no-cors"` 只拿到 opaque 响应（`status=0`、body 为空），无法使用。
- 因此纯前端页面不能直连 `wplist.php`，必须走代理。

## 变通

| 通道 | CORS | 说明 |
|---|---|---|
| `web/server.js` 的 `/wp` | 同源，不需要 CORS | 画廊页面本身就通过它访问上游 |
| `bridge/server.js` | ✅ `Access-Control-Allow-Origin: *` | 响应带 CORS 头，`OPTIONS /wp` 返回 204 + `GET, OPTIONS` |
| 直连 `serv.wallpapercdn.com` | ❌ | 浏览器跨域会被拦截 |

图片 CDN 的跨域/防盗链是另一回事，见[图片防盗链结论](./壁纸多多-图片防盗链结论.md)。

## 复测

curl 下看响应头是否出现 `Access-Control-Allow-Origin`：

```bash
curl -sS -D - -o /dev/null \
  "https://serv.wallpapercdn.com/wallpaper/wplist.php?type=getcatev2" \
  -H "Origin: https://example.com"
```

浏览器侧：在本地起一个页面（`python -m http.server 8765 --bind 127.0.0.1`），用跨域 `fetch` 请求接口，`catch` 到 `Failed to fetch` 且控制台出现上面的 CORS 报错即复现：

```html
<pre id="out"></pre>
<script>
  fetch("https://serv.wallpapercdn.com/wallpaper/wplist.php?type=getcatev2")
    .then((r) => r.text())
    .then((t) => (out.textContent = "OK " + t.length))
    .catch((e) => (out.textContent = "FAIL " + e));
</script>
```

## 局限

以上是 2026-12-05 的单次快照。CDN / nginx 的 CORS 策略可能随时变化，换域名或过一段时间应重新测试。

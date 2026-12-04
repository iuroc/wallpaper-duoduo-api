# 壁纸多多 wplist.php 薄桥接

调用方用精简参数、无需加解密拿到服务端原始 JSON。桥接层只做转发：

- 只接受 `GET`；
- 只剔除 `native_des` / `dddata` 两个加密开关，保证上游返回明文 JSON；
- 其余 query 参数原样转发；
- 响应 status / body / `content-type` / `dd_encrypt` 原样返回，不包装、不改写。

默认只监听 `127.0.0.1`，适合本机/内网开发工具，**不要直接暴露公网**。

## 运行

```bash
node bridge/server.js
# 或
cd bridge && npm start
```

默认：`http://127.0.0.1:8787`

环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORT` | `8787` | 监听端口 |
| `UPSTREAM` | `https://serv.wallpapercdn.com/wallpaper/wplist.php` | 上游地址（测试时可替换） |

## 路由

```text
GET /health
GET /wp?type=<type>&<业务参数>
```

示例：

```bash
# 分类树
curl "http://127.0.0.1:8787/wp?type=getcatev2"

# 某分类的标签
curl "http://127.0.0.1:8787/wp?type=get_class_label&classid=1010&admin=0"

# 某标签的壁纸：pg=0 是独立首屏，pg>=1 是其余分页
curl "http://127.0.0.1:8787/wp?type=get_class_list&labelid=1235&res=pic&pg=0"

# 专题
curl "http://127.0.0.1:8787/wp?type=all_topic_lists&pg=0&pc=200"
```

即使调用方误传 `native_des=1` 或 `dddata=...`，桥接也会丢弃，响应仍是明文 JSON。

## 测试

```bash
node --test bridge/
```

测试用本地 mock upstream，不依赖外网；覆盖参数剔除、响应透传、405、CORS preflight、上游失败 502。

## 边界

- 不做缓存、不做鉴权、不做参数映射、不做响应包装。
- 不实现语义化路由（`/classes`、`/labels` 等）；如果后续需要，作为独立层加在 `/wp` 之上。
- 上游固定为 `wplist.php`，避免 SSRF。
- 超时 25 秒；超时返回 504，连接失败返回 502（这两个是桥接自己的错误 JSON，不是上游数据）。

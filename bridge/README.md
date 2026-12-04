# 壁纸多多 wplist.php 薄桥接

调用方用精简参数、无需加解密拿到服务端原始 JSON。桥接层只做转发，唯一例外是 JSON Unicode 解码（可关闭）：

- 只接受 `GET`；
- 只剔除 `native_des` / `dddata` 两个加密开关，保证上游返回明文 JSON；
- 其余 query 参数原样转发；
- JSON 响应用内置 `JSON.parse` / `JSON.stringify` 把 `\uXXXX` 解码为 UTF-8 字符，并按 `JSON_INDENT` 格式化（默认 2 空格缩进，例如输出 `"热门"`）；
- 其余 status / `content-type` / `dd_encrypt` 原样返回，不包装。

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
| `DECODE_JSON` | `1` | `0` = 关闭解码与格式化，返回上游原始字节 |
| `JSON_INDENT` | `2` | 缩进空格数（0~8）；`0` = 紧凑输出 |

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
node --test bridge/server.test.js
```

测试用本地 mock upstream，不依赖外网；覆盖参数剔除、Unicode 解码、缩进控制、关闭解码、非 JSON 透传、405、CORS preflight、上游失败 502。

## 边界

- 不做缓存、不做鉴权、不做参数映射、不做响应包装。
- JSON 响应走 `JSON.parse` + `JSON.stringify`，会格式化并压缩原有空白，还会把 `1241.0` 归一化为 `1241`；需要字节级原样时设 `DECODE_JSON=0`。
- 不实现语义化路由（`/classes`、`/labels` 等）；如果后续需要，作为独立层加在 `/wp` 之上。
- 上游固定为 `wplist.php`，避免 SSRF。
- 超时 25 秒；超时返回 504，连接失败返回 502（这两个是桥接自己的错误 JSON，不是上游数据）。

/**
 * 壁纸多多 wplist.php 最小透传桥接
 *
 * 设计约束（对应 docs/ 里的结论）：
 *   - 只转发 GET；上游固定，避免 SSRF。
 *   - 只剔除 native_des / dddata 两个加密开关，保证响应是明文 JSON；
 *     其余 query 参数原样转发。
 *   - JSON 响应默认把 \uXXXX 解码为 UTF-8，并按 JSON_INDENT（默认 2）格式化；
 *     DECODE_JSON=0 可关闭；status / content-type / dd_encrypt 原样返回。
 *   - 默认只监听 127.0.0.1，适合本机/内网开发工具；不要直接暴露公网。
 *
 * 运行：
 *   node bridge/server.js
 *   PORT=8787 HOST=127.0.0.1 node bridge/server.js
 *
 * 测试：
 *   node --test bridge/
 */

import http from "node:http";
import https from "node:https";
import { pathToFileURL } from "node:url";

export const DEFAULT_UPSTREAM =
  "https://serv.wallpapercdn.com/wallpaper/wplist.php";

const DROP_PARAMS = new Set(["native_des", "dddata"]);
const PASS_THROUGH_HEADERS = [
  "content-type",
  "content-encoding",
  "dd_encrypt",
  "cache-control",
  "etag",
];

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": body.length,
    ...extraHeaders,
  });
  res.end(body);
}

function buildUpstreamUrl(upstream, incomingUrl) {
  const src = new URL(incomingUrl, "http://bridge.local");
  const target = new URL(upstream);
  for (const [key, value] of src.searchParams) {
    if (DROP_PARAMS.has(key)) continue;
    target.searchParams.append(key, value);
  }
  return target;
}

/**
 * 用 JS 内置 JSON.parse + JSON.stringify 把 \uXXXX 解码为 UTF-8 字符，并格式化缩进。
 * - 只处理以 { 或 [ 开头的 body；
 * - 解析失败（非 JSON）原样返回；
 * - indent > 0 时输出多行 JSON，并在末尾加换行。
 * 注意：parse/stringify 会把 1241.0 归一化为 1241。
 * 需要字节级原样时设置 DECODE_JSON=0。
 */
export function decodeJsonUnicode(body, indent = 2) {
  const text = body.toString("utf8");
  const head = text.trimStart()[0];
  if (head !== "{" && head !== "[") return body;
  const spaces = Number.isInteger(indent) ? Math.max(0, Math.min(indent, 8)) : 2;
  try {
    const pretty = JSON.stringify(JSON.parse(text), null, spaces);
    return Buffer.from(spaces > 0 ? pretty + "\n" : pretty, "utf8");
  } catch {
    return body;
  }
}

function proxyToUpstream(req, res, { upstream, timeoutMs, corsOrigin, decodeJson, jsonIndent }) {
  const target = buildUpstreamUrl(upstream, req.url);
  const client = target.protocol === "https:" ? https : http;

  let settled = false;
  const finish = (fn) => {
    if (settled) return;
    settled = true;
    fn();
  };

  const upstreamReq = client.request(
    target,
    {
      method: "GET",
      headers: {
        accept: "application/json",
        "user-agent": "wallpaper-bridge/0.1",
      },
    },
    (upstreamRes) => {
      const chunks = [];
      upstreamRes.on("data", (chunk) => chunks.push(chunk));
      upstreamRes.on("error", (err) => {
        finish(() =>
          sendJson(res, 502, { error: "upstream_read_error", message: err.message }, {
            "access-control-allow-origin": corsOrigin,
          }),
        );
      });
      upstreamRes.on("end", () => {
        finish(() => {
          let body = Buffer.concat(chunks);
          let decoded = false;
          if (decodeJson) {
            const decodedBody = decodeJsonUnicode(body, jsonIndent);
            if (decodedBody !== body) {
              body = decodedBody;
              decoded = true;
            }
          }

          const headers = {
            "access-control-allow-origin": corsOrigin,
            "content-length": body.length,
          };
          for (const name of PASS_THROUGH_HEADERS) {
            // 解码后 body 已不是上游原始字节，不能再带 content-encoding/etag
            if (decoded && (name === "content-encoding" || name === "etag")) continue;
            if (upstreamRes.headers[name]) headers[name] = upstreamRes.headers[name];
          }
          res.writeHead(upstreamRes.statusCode || 502, headers);
          res.end(body);
        });
      });
    },
  );

  upstreamReq.setTimeout(timeoutMs, () => {
    upstreamReq.destroy(new Error("upstream timeout"));
  });

  upstreamReq.on("error", (err) => {
    finish(() =>
      sendJson(
        res,
        err.message === "upstream timeout" ? 504 : 502,
        {
          error:
            err.message === "upstream timeout"
              ? "upstream_timeout"
              : "upstream_error",
          message: err.message,
        },
        { "access-control-allow-origin": corsOrigin },
      ),
    );
  });

  upstreamReq.end();
}

export function createServer(options = {}) {
  const upstream = options.upstream || DEFAULT_UPSTREAM;
  const timeoutMs = options.timeoutMs ?? 25_000;
  const corsOrigin = options.corsOrigin ?? "*";
  const decodeJson = options.decodeJson ?? process.env.DECODE_JSON !== "0";
  const jsonIndent =
    options.jsonIndent ??
    (process.env.JSON_INDENT !== undefined ? Number(process.env.JSON_INDENT) : 2);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://bridge.local");
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/health") {
      if (req.method !== "GET") {
        return sendJson(res, 405, { error: "method_not_allowed" }, {
          allow: "GET",
          "access-control-allow-origin": corsOrigin,
        });
      }
      return sendJson(res, 200, { ok: true }, {
        "access-control-allow-origin": corsOrigin,
      });
    }

    if (path === "/wp") {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": corsOrigin,
          "access-control-allow-methods": "GET, OPTIONS",
          "access-control-allow-headers": "content-type",
        });
        return res.end();
      }
      if (req.method !== "GET") {
        return sendJson(res, 405, { error: "method_not_allowed" }, {
          allow: "GET, OPTIONS",
          "access-control-allow-origin": corsOrigin,
        });
      }
      return proxyToUpstream(req, res, {
        upstream,
        timeoutMs,
        corsOrigin,
        decodeJson,
        jsonIndent,
      });
    }

    if (path === "/") {
      if (req.method !== "GET") {
        return sendJson(res, 405, { error: "method_not_allowed" }, {
          allow: "GET",
          "access-control-allow-origin": corsOrigin,
        });
      }
      res.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        "access-control-allow-origin": corsOrigin,
      });
      return res.end(
        [
          "wallpaper-bridge",
          "",
          "GET /wp?type=getcatev2",
          "GET /wp?type=get_class_label&classid=1010&admin=0",
          "GET /wp?type=get_class_list&labelid=1235&res=pic&pg=0",
          "GET /health",
          "",
          "native_des / dddata 会被丢弃，响应保持明文 JSON。",
        ].join("\n"),
      );
    }

    return sendJson(res, 404, { error: "not_found", path }, {
      "access-control-allow-origin": corsOrigin,
    });
  });

  server.on("request", (req, res) => {
    const started = Date.now();
    const safePath = new URL(req.url, "http://bridge.local").pathname;
    res.on("finish", () => {
      console.log(
        `${req.method} ${safePath} -> ${res.statusCode} ${Date.now() - started}ms`,
      );
    });
  });

  return server;
}

function start() {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || "127.0.0.1";
  const upstream = process.env.UPSTREAM || DEFAULT_UPSTREAM;
  const server = createServer({ upstream });

  server.listen(port, host, () => {
    console.log(`wallpaper-bridge listening on http://${host}:${port}`);
    console.log(`upstream: ${upstream}`);
    console.log(`json unicode decode: ${process.env.DECODE_JSON === "0" ? "off" : "on"}`);
    console.log(`json indent: ${process.env.JSON_INDENT ?? 2}`);
    if (host === "0.0.0.0") {
      console.warn("warning: HOST=0.0.0.0 exposes the bridge on all interfaces");
    }
  });

  const stop = () => {
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start();
}

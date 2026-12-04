/**
 * 多多画廊 —— 本地/自托管 Web 服务器（Node，零依赖）
 *
 * 职责：
 *   - 静态托管 web/ 下的站点（gzip + ETag + 安全头）
 *   - GET /wp   ：固定上游 wplist.php 的只读代理，丢弃 native_des / dddata
 *   - GET /img  ：CDN 图片/视频代理，白名单 *.bizhiduoduo.com；?dl=1 触发下载
 *   - GET /health
 *
 * 运行：
 *   node web/server.js
 *   PORT=8080 HOST=0.0.0.0 IMAGE_PROXY=1 node web/server.js
 *
 * 说明：
 *   - 站点是 hash 路由，不需要 history fallback。
 *   - 上游图片只有 HTTP，没有 HTTPS；用 HTTPS 部署时设置 IMAGE_PROXY=1，
 *     让浏览器从本站同源加载 /img，避免混合内容拦截。
 */

import http from "node:http";
import https from "node:https";
import path from "node:path";
import fs from "node:fs";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = HERE;

const DEFAULT_UPSTREAM =
  "https://serv.wallpapercdn.com/wallpaper/wplist.php";
const ALLOWED_TYPES = new Set([
  "getcatev2",
  "get_class_label",
  "get_class_list",
  "all_topic_lists",
  "get_topic_list",
  "searchv2",
  "gethotkeyword",
]);
const DROP_PARAMS = new Set(["native_des", "dddata"]);
const IMAGE_HOST_SUFFIX = ".bizhiduoduo.com";

const MIME = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".woff2", "font/woff2"],
  [".txt", "text/plain; charset=utf-8"],
]);
const COMPRESSIBLE = new Set([
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".webmanifest",
  ".svg",
  ".txt",
]);

const gzipCache = new Map();

function log(req, res, started) {
  const safePath = (() => {
    try {
      return new URL(req.url, "http://local").pathname;
    } catch {
      return "?";
    }
  })();
  console.log(
    `${req.method} ${safePath} -> ${res.statusCode} ${Date.now() - started}ms`,
  );
}

function sendJson(res, status, payload, extra = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": body.length,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...extra,
  });
  res.end(body);
}

function baseHeaders() {
  return {
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-frame-options": "SAMEORIGIN",
  };
}

function isAllowedImageHost(hostname) {
  const host = hostname.toLowerCase();
  return host === "bizhiduoduo.com" || host.endsWith(IMAGE_HOST_SUFFIX);
}

function buildConfig(serverOptions) {
  return {
    apiBase: "/wp",
    imageProxy: serverOptions.imageProxy,
    proxyAvailable: true,
    upstream: serverOptions.upstream,
  };
}

function injectConfig(html, config) {
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  return html.replace(
    "<!--WD_CONFIG-->",
    `<script type="application/json" id="wd-config">${json}</script>`,
  );
}

function serveStatic(req, res, pathname, serverOptions) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { ...baseHeaders(), "content-type": "text/plain" });
    return res.end("bad request");
  }

  if (decoded.includes("\0")) {
    res.writeHead(400, { ...baseHeaders(), "content-type": "text/plain" });
    return res.end("bad request");
  }

  let rel = decoded.replace(/^\/+/, "");
  if (rel === "" || decoded.endsWith("/")) rel = path.join(rel, "index.html");

  // 只公开静态资源；server.js / 测试 / README / package.json 不通过 HTTP 暴露。
  const relSafe = path.normalize(rel).replace(/\\/g, "/");
  const publicFile = /^(?:index\.html|manifest\.webmanifest|assets\/|css\/|js\/)/;
  if (
    relSafe.startsWith("..") ||
    path.isAbsolute(relSafe) ||
    !publicFile.test(relSafe)
  ) {
    res.writeHead(404, { ...baseHeaders(), "content-type": "text/plain; charset=utf-8" });
    return res.end("not found");
  }

  const filePath = path.resolve(ROOT, relSafe);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { ...baseHeaders(), "content-type": "text/plain" });
    return res.end("forbidden");
  }

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.writeHead(404, { ...baseHeaders(), "content-type": "text/plain; charset=utf-8" });
    return res.end("not found");
  }
  if (stat.isDirectory()) {
    const indexPath = path.join(filePath, "index.html");
    try {
      stat = fs.statSync(indexPath);
      return sendFile(req, res, indexPath, stat, serverOptions);
    } catch {
      res.writeHead(404, { ...baseHeaders(), "content-type": "text/plain" });
      return res.end("not found");
    }
  }

  return sendFile(req, res, filePath, stat, serverOptions);
}

function sendFile(req, res, filePath, stat, serverOptions) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME.get(ext) || "application/octet-stream";
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, { ...baseHeaders(), etag });
    return res.end();
  }

  let body;
  try {
    body = fs.readFileSync(filePath);
  } catch {
    res.writeHead(500, { ...baseHeaders(), "content-type": "text/plain" });
    return res.end("read error");
  }

  if (ext === ".html") {
    body = Buffer.from(
      injectConfig(body.toString("utf8"), buildConfig(serverOptions)),
      "utf8",
    );
  }

  const headers = {
    ...baseHeaders(),
    "content-type": type,
    etag,
    "cache-control":
      ext === ".html"
        ? "no-cache"
        : "public, max-age=0, must-revalidate",
  };

  const acceptsGzip = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  if (acceptsGzip && COMPRESSIBLE.has(ext) && body.length > 1024) {
    const key = `${filePath}:${stat.size}:${Math.floor(stat.mtimeMs)}`;
    let gz = gzipCache.get(key);
    if (!gz) {
      gz = zlib.gzipSync(body, { level: 6 });
      if (gzipCache.size > 80) gzipCache.clear();
      gzipCache.set(key, gz);
    }
    headers["content-encoding"] = "gzip";
    headers["vary"] = "accept-encoding";
    headers["content-length"] = gz.length;
    res.writeHead(200, headers);
    return req.method === "HEAD" ? res.end() : res.end(gz);
  }

  headers["content-length"] = body.length;
  res.writeHead(200, headers);
  return req.method === "HEAD" ? res.end() : res.end(body);
}

function proxyApi(req, res, incomingUrl, serverOptions) {
  const src = new URL(incomingUrl, "http://local");
  const type = src.searchParams.get("type");
  if (!type || !ALLOWED_TYPES.has(type)) {
    return sendJson(res, 400, {
      err: -2,
      prompt: "不支持的 type",
      allowed: [...ALLOWED_TYPES],
    });
  }

  const target = new URL(serverOptions.upstream);
  for (const [key, value] of src.searchParams) {
    if (DROP_PARAMS.has(key)) continue;
    if (value.length > 4000) {
      return sendJson(res, 400, { err: -2, prompt: "参数过长" });
    }
    target.searchParams.append(key, value);
  }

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
        accept: "*/*",
        "accept-encoding": "identity",
        "user-agent": "duoduo-gallery/1.0 (+web/server.js)",
      },
    },
    (upstreamRes) => {
      const chunks = [];
      let size = 0;
      upstreamRes.on("data", (chunk) => {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) {
          upstreamRes.destroy(new Error("upstream body too large"));
          return;
        }
        chunks.push(chunk);
      });
      upstreamRes.on("error", (err) => {
        finish(() =>
          sendJson(res, 502, { err: -3, prompt: "上游读取失败", message: err.message }),
        );
      });
      upstreamRes.on("end", () => {
        finish(() => {
          const body = Buffer.concat(chunks);
          const head = body.toString("utf8", 0, Math.min(body.length, 32)).trimStart()[0];
          const contentType =
            head === "<" ? "application/xml; charset=utf-8" : "application/json; charset=utf-8";
          const headers = {
            ...baseHeaders(),
            "content-type": contentType,
            "content-length": body.length,
            "cache-control": "no-store",
          };
          res.writeHead(upstreamRes.statusCode || 502, headers);
          res.end(body);
        });
      });
    },
  );

  upstreamReq.setTimeout(20_000, () => {
    upstreamReq.destroy(new Error("upstream timeout"));
  });
  upstreamReq.on("error", (err) => {
    finish(() =>
      sendJson(
        res,
        err.message === "upstream timeout" ? 504 : 502,
        {
          err: -3,
          prompt: err.message === "upstream timeout" ? "上游超时" : "上游连接失败",
          message: err.message,
        },
      ),
    );
  });
  upstreamReq.end();
}

function safeDownloadName(rawName, url) {
  let name = (rawName || "").trim();
  if (!name) {
    try {
      name = decodeURIComponent(path.basename(url.pathname)).replace(/@.*$/, "");
    } catch {
      name = "wallpaper";
    }
  }
  name = name.replace(/[^\w.\-一-龥]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  if (!name) name = "wallpaper";
  if (name.length > 80) name = name.slice(-80);
  if (!/\.[a-z0-9]{2,5}$/i.test(name)) {
    const ext = (url.pathname.match(/\.(jpe?g|png|webp|mp4|gif)$/i) || [])[1];
    if (ext) name += `.${ext.toLowerCase()}`;
  }
  return name;
}

function guessMediaType(pathname) {
  const ext = (pathname.match(/\.(jpe?g|png|webp|gif|mp4|m3u8)$/i) || [])[1];
  switch ((ext || "").toLowerCase()) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "mp4":
      return "video/mp4";
    case "m3u8":
      return "application/vnd.apple.mpegurl";
    default:
      return "";
  }
}

function proxyImage(req, res, incomingUrl) {
  const src = new URL(incomingUrl, "http://local");
  const raw = src.searchParams.get("u");
  const download = src.searchParams.get("dl") === "1";
  if (!raw) return sendJson(res, 400, { err: -2, prompt: "缺少 u 参数" });

  let target;
  try {
    target = new URL(raw);
  } catch {
    return sendJson(res, 400, { err: -2, prompt: "u 不是合法 URL" });
  }
  if (!isAllowedImageHost(target.hostname)) {
    return sendJson(res, 403, { err: -2, prompt: "域名不在白名单" });
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return sendJson(res, 403, { err: -2, prompt: "协议不支持" });
  }
  if (!/\.(jpe?g|png|webp|gif|mp4|m3u8)(@[^/]*)?$/i.test(target.pathname)) {
    return sendJson(res, 403, { err: -2, prompt: "只代理图片/视频资源" });
  }
  // CDN 目前只支持 HTTP；统一走 HTTP，避免上游 HTTPS 直接失败。
  target.protocol = "http:";

  const headers = {
    accept: "*/*",
    "user-agent": "duoduo-gallery/1.0 (+web/server.js)",
  };
  if (req.headers.range) headers.range = req.headers.range;
  if (req.headers["if-range"]) headers["if-range"] = req.headers["if-range"];

  let settled = false;
  const finish = (fn) => {
    if (settled) return;
    settled = true;
    fn();
  };

  const upstreamReq = http.request(target, { method: "GET", headers }, (upstreamRes) => {
    finish(() => {
      const status = upstreamRes.statusCode || 502;
      let contentType = upstreamRes.headers["content-type"] || "";
      if (!contentType || /octet-stream/i.test(contentType)) {
        contentType = guessMediaType(target.pathname) || "application/octet-stream";
      }
      const outHeaders = {
        ...baseHeaders(),
        "content-type": contentType,
        "cache-control": "public, max-age=604800, immutable",
        "accept-ranges": upstreamRes.headers["accept-ranges"] || "bytes",
      };
      for (const name of ["content-length", "content-range", "last-modified", "etag"]) {
        if (upstreamRes.headers[name]) outHeaders[name] = upstreamRes.headers[name];
      }
      if (download) {
        const name = safeDownloadName(src.searchParams.get("n"), target);
        outHeaders["content-disposition"] =
          `attachment; filename="${name.replace(/[一-龥]/g, "_")}"; ` +
          `filename*=UTF-8''${encodeURIComponent(name)}`;
      }
      res.writeHead(status, outHeaders);
      upstreamRes.pipe(res);
      upstreamRes.on("error", () => res.destroy());
    });
  });

  upstreamReq.setTimeout(30_000, () => {
    upstreamReq.destroy(new Error("image timeout"));
  });
  upstreamReq.on("error", (err) => {
    finish(() => {
      if (res.headersSent) return res.destroy();
      sendJson(
        res,
        err.message === "image timeout" ? 504 : 502,
        { err: -3, prompt: "图片代理失败", message: err.message },
      );
    });
  });
  upstreamReq.end();
}

export function createServer(options = {}) {
  const serverOptions = {
    upstream: options.upstream || process.env.UPSTREAM || DEFAULT_UPSTREAM,
    imageProxy:
      options.imageProxy ??
      (process.env.IMAGE_PROXY === "1" || process.env.IMAGE_PROXY === "true"),
  };
  const quiet = options.quiet === true;

  const server = http.createServer((req, res) => {
    const started = Date.now();
    if (!quiet) res.on("finish", () => log(req, res, started));

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { ...baseHeaders(), allow: "GET, HEAD" });
      return res.end("method not allowed");
    }

    let url;
    try {
      url = new URL(req.url, "http://local");
    } catch {
      res.writeHead(400, { ...baseHeaders() });
      return res.end("bad request");
    }

    const pathname = url.pathname;

    if (pathname === "/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "duoduo-gallery",
        upstream: serverOptions.upstream,
        imageProxy: serverOptions.imageProxy,
      });
    }

    if (pathname === "/wp") {
      if (req.method === "HEAD") {
        res.writeHead(200, { ...baseHeaders(), "content-type": "application/json" });
        return res.end();
      }
      return proxyApi(req, res, req.url, serverOptions);
    }

    if (pathname === "/img") {
      if (req.method === "HEAD") {
        res.writeHead(200, { ...baseHeaders() });
        return res.end();
      }
      return proxyImage(req, res, req.url);
    }

    if (req.method === "HEAD") {
      // 静态文件也支持 HEAD：复用 GET 逻辑，由 sendFile 决定是否写 body。
      return serveStatic(req, res, pathname, serverOptions);
    }

    return serveStatic(req, res, pathname, serverOptions);
  });

  return server;
}

function start() {
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || "127.0.0.1";
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`duoduo-gallery listening on http://${host}:${port}`);
    console.log(`upstream: ${process.env.UPSTREAM || DEFAULT_UPSTREAM}`);
    console.log(
      `image proxy: ${process.env.IMAGE_PROXY === "1" || process.env.IMAGE_PROXY === "true" ? "on" : "off"}`,
    );
    if (host === "0.0.0.0") {
      console.warn("warning: HOST=0.0.0.0 exposes the site on all interfaces");
    }
  });

  const stop = () => server.close(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start();
}

/**
 * web/server.js 的本地回归测试：静态托管、配置注入、/wp 白名单、/img 白名单。
 * 运行：node --test web/
 */

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createServer } from "./server.js";

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

test("static, config injection and API/image guards", async () => {
  const upstreamRequests = [];
  const upstream = http.createServer((req, res) => {
    upstreamRequests.push(req.url);
    res.writeHead(200, { "content-type": "text/html; charset=UTF-8" });
    res.end(JSON.stringify({ err: 0, data: [{ id: 9999, name: "热门" }] }));
  });
  const upstreamPort = await listen(upstream);
  const upstreamUrl = `http://127.0.0.1:${upstreamPort}/wallpaper/wplist.php`;

  const web = createServer({ upstream: upstreamUrl, imageProxy: true, quiet: true });
  const port = await listen(web);
  const origin = `http://127.0.0.1:${port}`;

  try {
    // 首页：注入运行时配置
    const home = await fetch(`${origin}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /id="wd-config"/);
    assert.match(html, /"apiBase":"\/wp"/);
    assert.match(html, /"imageProxy":true/);
    assert.doesNotMatch(html, /<!--WD_CONFIG-->/);

    // 静态 CSS + ETag
    const css = await fetch(`${origin}/css/app.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get("content-type"), /text\/css/);
    const etag = css.headers.get("etag");
    assert.ok(etag);
    const cached = await fetch(`${origin}/css/app.css`, {
      headers: { "if-none-match": etag },
    });
    assert.equal(cached.status, 304);

    // /wp：允许的 type、丢弃 native_des/dddata
    const apiRes = await fetch(
      `${origin}/wp?type=getcatev2&classid=1010&native_des=1&dddata=secret`,
    );
    assert.equal(apiRes.status, 200);
    assert.match(apiRes.headers.get("content-type"), /application\/json/);
    assert.deepEqual(await apiRes.json(), {
      err: 0,
      data: [{ id: 9999, name: "热门" }],
    });
    assert.equal(upstreamRequests.length, 1);
    assert.match(upstreamRequests[0], /type=getcatev2/);
    assert.match(upstreamRequests[0], /classid=1010/);
    assert.doesNotMatch(upstreamRequests[0], /native_des/);
    assert.doesNotMatch(upstreamRequests[0], /dddata/);

    // /wp：未放行的 type
    const badType = await fetch(`${origin}/wp?type=delete_all`);
    assert.equal(badType.status, 400);
    assert.match(await badType.text(), /不支持的 type/);

    // /img：域名白名单与扩展名白名单（不发起真实上游请求）
    const wrongHost = await fetch(
      `${origin}/img?u=${encodeURIComponent("http://example.com/a.jpg")}`,
    );
    assert.equal(wrongHost.status, 403);
    const wrongExt = await fetch(
      `${origin}/img?u=${encodeURIComponent("http://uptt.bizhiduoduo.com/index.html")}`,
    );
    assert.equal(wrongExt.status, 403);

    // 服务器源码 / 测试 / 文档不通过 HTTP 暴露
    for (const path of ["/server.js", "/server.test.js", "/package.json", "/README.md"]) {
      const res = await fetch(`${origin}${path}`);
      assert.equal(res.status, 404, `${path} should not be served`);
    }

    // 路径穿越（包括伪装成 js/ 目录的穿越）
    for (const path of ["/%2e%2e%2fserver.js", "/js/%2e%2e%2fserver.js"]) {
      const traversal = await fetch(`${origin}${path}`);
      assert.ok([403, 404].includes(traversal.status));
    }

    // 正常静态资源
    const js = await fetch(`${origin}/js/app.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get("content-type"), /javascript/);

    // 未知静态资源
    const missing = await fetch(`${origin}/nope.js`);
    assert.equal(missing.status, 404);

    // HEAD 不写 body
    const head = await fetch(`${origin}/`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");

    // 非 GET/HEAD
    const post = await fetch(`${origin}/`, { method: "POST" });
    assert.equal(post.status, 405);
  } finally {
    await close(web);
    await close(upstream);
  }
});

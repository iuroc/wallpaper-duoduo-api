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

function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, options, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

async function withBridge(upstreamHandler, fn, bridgeOptions = {}) {
  const upstream = http.createServer(upstreamHandler);
  const upstreamPort = await listen(upstream);
  const bridge = createServer({
    upstream: `http://127.0.0.1:${upstreamPort}/wallpaper/wplist.php`,
    timeoutMs: 2000,
    ...bridgeOptions,
  });
  const bridgePort = await listen(bridge);
  try {
    return await fn({
      bridgePort,
      upstreamPort,
      bridgeUrl: `http://127.0.0.1:${bridgePort}`,
    });
  } finally {
    await close(bridge);
    await close(upstream);
  }
}

test("GET /health returns ok", async () => {
  const bridge = createServer();
  const port = await listen(bridge);
  try {
    const res = await request(`http://127.0.0.1:${port}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.body), { ok: true });
  } finally {
    await close(bridge);
  }
});

test("GET /wp forwards business params and drops native_des/dddata", async () => {
  await withBridge(
    (req, res) => {
      const url = new URL(req.url, "http://mock");
      const query = Object.fromEntries(url.searchParams);
      res.writeHead(200, {
        "content-type": "application/json; charset=UTF-8",
        dd_encrypt: "0",
      });
      res.end(JSON.stringify({ err: 0, path: url.pathname, query }));
    },
    async ({ bridgeUrl }) => {
      const res = await request(
        `${bridgeUrl}/wp?type=get_class_list&labelid=1235&pg=0&native_des=1&dddata=abc`,
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers["dd_encrypt"], "0");
      assert.match(res.headers["content-type"], /application\/json/);

      const body = JSON.parse(res.body);
      assert.equal(body.path, "/wallpaper/wplist.php");
      assert.equal(body.query.type, "get_class_list");
      assert.equal(body.query.labelid, "1235");
      assert.equal(body.query.pg, "0");
      assert.equal(body.query.native_des, undefined);
      assert.equal(body.query.dddata, undefined);
    },
  );
});

test("decodes JSON \\uXXXX to UTF-8 by default", async () => {
  await withBridge(
    (req, res) => {
      res.writeHead(200, {
        "content-type": "text/html; charset=UTF-8",
        dd_encrypt: "0",
      });
      res.end('{"err":0,"data":[{"id":9999,"name":"\\u70ed\\u95e8"}]}');
    },
    async ({ bridgeUrl }) => {
      const res = await request(`${bridgeUrl}/wp?type=getcatev2`);
      assert.equal(res.status, 200);
      assert.match(res.body, /热门/);
      assert.doesNotMatch(res.body, /\\u70ed/);
      assert.match(res.body, /\n  "err": 0/);
      assert.ok(res.body.endsWith("\n"));
      assert.equal(JSON.parse(res.body).data[0].name, "热门");
      assert.equal(Number(res.headers["content-length"]), Buffer.byteLength(res.body));
    },
  );
});

test("jsonIndent controls indentation", async () => {
  await withBridge(
    (req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"err":0,"data":[{"name":"\\u70ed\\u95e8"}]}');
    },
    async ({ bridgeUrl }) => {
      const res = await request(`${bridgeUrl}/wp?type=getcatev2`);
      assert.match(res.body, /\n    "err": 0/);
    },
    { jsonIndent: 4 },
  );
});

test("decodeJson:false keeps upstream \\uXXXX escapes", async () => {
  await withBridge(
    (req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"err":0,"data":[{"name":"\\u70ed\\u95e8"}]}');
    },
    async ({ bridgeUrl }) => {
      const res = await request(`${bridgeUrl}/wp?type=getcatev2`);
      assert.match(res.body, /\\u70ed/);
      assert.doesNotMatch(res.body, /热门/);
    },
    { decodeJson: false },
  );
});

test("non-JSON / invalid JSON bodies pass through unchanged", async () => {
  const raw = '{not json \\u70ed';
  await withBridge(
    (req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(raw);
    },
    async ({ bridgeUrl }) => {
      const res = await request(`${bridgeUrl}/wp?type=nope`);
      assert.equal(res.body, raw);
    },
  );
});

test("GET /wp passes upstream error status/body through", async () => {
  await withBridge(
    (req, res) => {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("boom");
    },
    async ({ bridgeUrl }) => {
      const res = await request(`${bridgeUrl}/wp?type=nope`);
      assert.equal(res.status, 500);
      assert.equal(res.body, "boom");
    },
  );
});

test("non-GET /wp returns 405", async () => {
  const bridge = createServer();
  const port = await listen(bridge);
  try {
    const res = await request(`http://127.0.0.1:${port}/wp?type=getcatev2`, {
      method: "POST",
    });
    assert.equal(res.status, 405);
    assert.equal(JSON.parse(res.body).error, "method_not_allowed");
  } finally {
    await close(bridge);
  }
});

test("OPTIONS /wp returns CORS preflight", async () => {
  const bridge = createServer();
  const port = await listen(bridge);
  try {
    const res = await request(`http://127.0.0.1:${port}/wp`, {
      method: "OPTIONS",
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers["access-control-allow-methods"], "GET, OPTIONS");
  } finally {
    await close(bridge);
  }
});

test("upstream connection failure returns 502", async () => {
  const bridge = createServer({
    upstream: "http://127.0.0.1:1/wallpaper/wplist.php",
    timeoutMs: 1000,
  });
  const port = await listen(bridge);
  try {
    const res = await request(`http://127.0.0.1:${port}/wp?type=getcatev2`);
    assert.equal(res.status, 502);
    assert.equal(JSON.parse(res.body).error, "upstream_error");
  } finally {
    await close(bridge);
  }
});

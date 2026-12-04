/**
 * 运行时配置。
 * web/server.js 会把配置写进 <script type="application/json" id="wd-config">，
 * 直接静态托管时则退回同源 /wp。
 */

const configEl = document.getElementById("wd-config");
let injected = {};
if (configEl) {
  try {
    injected = JSON.parse(configEl.textContent || "{}") || {};
  } catch {
    injected = {};
  }
}

const fallbackOrigin =
  location.origin && location.origin !== "null"
    ? location.origin
    : "http://127.0.0.1:8080";

export const config = {
  apiBase:
    injected.apiBase ||
    new URL("/wp", fallbackOrigin).href,
  imageProxy:
    injected.imageProxy === true || location.protocol === "https:",
  proxyAvailable: injected.proxyAvailable === true,
  upstream: injected.upstream || "",
};

export const IMAGE_PROXY_BASE = new URL("/img", fallbackOrigin).href;

/**
 * 把上游媒体地址转成站点可用的地址。
 * width: 把 CDN 的 @w_400 改成 @w_<width>（CDN 支持 400/800/1200 等）。
 * download: 走 /img?dl=1，让同源下载带上 Content-Disposition。
 */
export function mediaUrl(raw, { width, download = false, name } = {}) {
  if (!raw) return "";
  let url = raw;
  if (width && /@w_\d+/.test(url)) {
    url = url.replace(/@w_\d+/, `@w_${width}`);
  }
  if (config.proxyAvailable) {
    const params = new URLSearchParams({ u: url });
    if (download) params.set("dl", "1");
    if (download && name) params.set("n", name);
    return `${IMAGE_PROXY_BASE}?${params.toString()}`;
  }
  if (download) return url;
  return url;
}

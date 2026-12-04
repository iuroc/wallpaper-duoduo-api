/*
 * frida_url_only.js —— 只打印 URL 的最小 Frida hook
 *
 * 目的：避开 frida_http_logger.js 里 NativeDES / 响应体 peek / HttpURLConnection
 * 流 hook 带来的稳定性风险，只抓 App 发出的请求 URL（含 dddata 密文）。
 *
 * 用法：
 *   frida -H 127.0.0.1:39393 -F -l tools/frida_url_only.js
 *
 * 建议：先切到目标视频页，再 attach，播放视频后立即退出。
 * 如果这样仍然闪退，基本就是 App 的 Frida 检测/加固，改用 stealth frida-server
 * 或 mitmproxy 抓包。
 */

'use strict';

var TAG = '[URL]';
var NOISE = /gdtmob|gdt|qq\.com|tencent|umeng|bugly|sensors|gifshow|kuaishou|ulog|puata|yumao|snssdk|byteimg|pstatp/i;
var MEDIA = /\.(png|jpe?g|webp|gif|ico|svg|js|css)(\?|@|$)/i;
var MAX_RETRIES = 120;

function nowText() {
  var d = new Date();
  function p(n) { return n < 10 ? '0' + n : '' + n; }
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + ('00' + d.getMilliseconds()).slice(-3);
}

function log(text) {
  console.log(TAG + ' ' + nowText() + ' ' + text);
}

function shouldLog(url) {
  return !!url && !NOISE.test(url) && !MEDIA.test(url);
}

Java.perform(function () {
  console.log('============================================================');
  console.log('[URL] 最小 URL 日志已加载（不碰 body / response / NativeDES）');
  console.log('[URL] 过滤: 只保留接口和视频 URL，跳过广告/统计/图片');
  console.log('============================================================');

  var tries = 0;

  function install() {
    tries += 1;
    try {
      var Builder = Java.use('okhttp3.Request$Builder');
      Builder.build.implementation = function () {
        var req = this.build();
        try {
          var url = String(req.url());
          if (shouldLog(url)) {
            log('>>> ' + String(req.method()) + ' ' + url);
          }
        } catch (e) {
          // ignore logging error
        }
        return req;
      };
      log('hooked okhttp3.Request$Builder.build');
      return;
    } catch (e) {
      if (tries >= MAX_RETRIES) {
        log('安装失败：找不到 okhttp3.Request$Builder；可能需要自定义 ClassLoader 或反混淆');
        return;
      }
      setTimeout(install, 500);
    }
  }

  install();
});

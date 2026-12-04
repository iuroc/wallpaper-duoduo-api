/*
 * frida_dddata_plain.js —— 最小观测版：打印请求 URL，并还原 dddata 明文
 *
 * 用法（建议先 attach，再切页面，这样能捕获到加密调用）：
 *   frida -H 127.0.0.1:39393 -F -l tools/frida_dddata_plain.js
 *
 * 输出：
 *   [DDDATA] 请求 URL
 *   [DDDATA]     dddata plain: type=res_detail&videoid=...
 *   [DES]     （可选）NativeDES.Encrypt 的 in/out
 *
 * 设计原则（2026-12-05 稳定性修正）：
 *   - 只 hook okhttp3.Request$Builder.build 和 NativeDES.Encrypt(String)；
 *   - 不 hook java.net.URL 构造器（全局热点，易拖慢/触发加固）；
 *   - 不读请求体、不 peek 响应体、不在请求线程里调用 Decrypt；
 *   - 明文来自 Encrypt 的入参缓存，纯内存查表。
 *
 * dddata = URLEncode(Base64(DES-ECB/PKCS7("k1=v1&k2=v2")))
 * 壁纸模块 key：ghFmpkF8，但本脚本不硬编码 key，明文直接取 App 的 Encrypt 入参。
 *
 * 注意：URL 可能包含 utoken / suid / 设备标识，分享日志前先脱敏。
 */

'use strict';

var TAG = '[DDDATA]';
var DES_TAG = '[DES]';
var MAX_TEXT = 2000;
var MAX_PAIRS = 300;
var RETRY_MS = 500;
var MAX_RETRIES = 120; // 约 60 秒

var HOOK_OKHTTP = true;
var HOOK_NATIVE_DES = true;
var LOG_DES_CALLS = false; // 默认不逐条打印加解密，只缓存；需要看调用时改 true

var NOISE_RE = /gdtmob|gdt|qq\.com|tencent|umeng|bugly|sensors|gifshow|kuaishou|ulog|puata|yumao|snssdk|byteimg|pstatp/i;
var MEDIA_RE = /\.(png|jpe?g|webp|gif|ico|svg|js|css)(\?|@|$)/i;

var installed = {};
var retries = 0;

// 规范化后的 Base64 密文 -> 明文
var pairs = Object.create(null);
var pairOrder = [];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function nowText() {
  var d = new Date();
  return (
    pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) + '.' +
    ('00' + d.getMilliseconds()).slice(-3)
  );
}

function log(tag, text) {
  console.log(tag + ' ' + nowText() + ' ' + text);
}

function truncate(text, max) {
  var s = String(text == null ? '' : text);
  return s.length > max ? s.slice(0, max) + '...[truncated, total ' + s.length + ']' : s;
}

function normB64(value) {
  return String(value == null ? '' : value).replace(/\s+/g, '').replace(/=+$/, '');
}

// 查询串百分号解码；dddata 是 ASCII Base64，逐字节还原即可
function percentDecode(value) {
  return String(value == null ? '' : value).replace(/%([0-9A-Fa-f]{2})/g, function (_, hex) {
    return String.fromCharCode(parseInt(hex, 16));
  });
}

function shouldIgnoreUrl(url) {
  return !url || NOISE_RE.test(String(url)) || MEDIA_RE.test(String(url));
}

function cachePair(cipher, plain) {
  var key = normB64(cipher);
  if (!key) return;
  if (!pairs[key]) {
    pairOrder.push(key);
    if (pairOrder.length > MAX_PAIRS) {
      var old = pairOrder.shift();
      delete pairs[old];
    }
  }
  pairs[key] = String(plain);
}

function logDddata(url) {
  var match = /[?&]dddata=([^&#]*)/.exec(url);
  if (!match) return;

  var cipher = percentDecode(match[1]);
  var plain = pairs[normB64(cipher)];

  if (plain != null) {
    log(TAG, '    dddata plain: ' + truncate(plain, MAX_TEXT));
  } else {
    log(TAG, '    dddata cipher: ' + truncate(cipher, MAX_TEXT));
    log(TAG, '    (明文未捕获：先 attach 再操作；或用 python tools/key_extract.py -d "<密文>")');
  }
}

function handleUrl(url) {
  if (shouldIgnoreUrl(url)) return;
  log(TAG, String(url));
  logDddata(String(url));
}

function hookOkHttp() {
  if (!HOOK_OKHTTP || installed.okhttp) return;
  try {
    var Builder = Java.use('okhttp3.Request$Builder');
    Builder.build.implementation = function () {
      var req = this.build();
      try {
        handleUrl(String(req.url()));
      } catch (e) {
        log(TAG, '    url-log-error: ' + e);
      }
      return req;
    };
    installed.okhttp = true;
    log(TAG, 'hooked okhttp3.Request$Builder.build');
  } catch (e) {
    // okhttp3 尚未加载，稍后重试
  }
}

function hookNativeDes() {
  if (!HOOK_NATIVE_DES) return;

  var classNames = [
    'com.shoujiduoduo.utils.NativeDES',
    'com.shoujiduoduo.util.NativeDES'
  ];

  classNames.forEach(function (className) {
    var key = 'des:' + className;
    if (installed[key]) return;
    try {
      var Cls = Java.use(className);
      var declared = Cls.class.getDeclaredMethods();
      var hooked = 0;

      for (var i = 0; i < declared.length; i += 1) {
        var method = declared[i];
        var name = String(method.getName());
        if (!/encrypt/i.test(name)) continue;
        if (!Cls[name]) continue;

        var returnType = String(method.getReturnType().getName());
        var params = method.getParameterTypes();
        if (returnType !== 'java.lang.String') continue;
        if (params.length !== 1) continue;
        if (String(params[0].getName()) !== 'java.lang.String') continue;

        var isStatic = (method.getModifiers() & 0x0008) !== 0;

        try {
          var overload = Cls[name].overload('java.lang.String');
          overload.implementation = function (input) {
            var output = overload.call(isStatic ? null : this, input);
            try {
              if (input != null && output != null) {
                cachePair(String(output), String(input));
              }
              if (LOG_DES_CALLS) {
                log(DES_TAG, className + '.' + name + ' in=' + truncate(input, MAX_TEXT));
                log(DES_TAG, '    out=' + truncate(output, MAX_TEXT));
              }
            } catch (e) {
              // ignore log error
            }
            return output;
          };
          hooked += 1;
        } catch (e) {
          // 该重载不可用
        }
      }

      installed[key] = true;
      if (hooked > 0) log(DES_TAG, 'hooked ' + className + '.Encrypt x' + hooked);
    } catch (e) {
      // 类尚未加载
    }
  });
}

function tryInstall() {
  retries += 1;
  hookOkHttp();
  hookNativeDes();

  if (retries >= MAX_RETRIES) {
    log(TAG, '安装重试结束；已 hook: ' + JSON.stringify(installed));
    return;
  }
  setTimeout(tryInstall, RETRY_MS);
}

console.log('============================================================');
console.log('[DDDATA] minimal logger loaded (okhttp build + NativeDES.Encrypt only)');
console.log('  dddata plaintext comes from the Encrypt input cache');
console.log('  no URL ctor hook, no body/response reading, no Decrypt call');
console.log('  attach first, then navigate; redact utoken/suid before sharing');
console.log('============================================================');

Java.perform(function () {
  log(TAG, 'Java VM ready; installing hooks...');
  tryInstall();
});

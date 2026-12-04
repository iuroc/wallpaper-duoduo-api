/*
 * frida_dddata_plain.js —— 打印请求 URL，并把 dddata 还原成明文
 *
 * 用法（设备已连 adb、frida-server 已启动）：
 *   frida -U -f com.shoujiduoduo.wallpaper -l tools/frida_dddata_plain.js --no-pause
 *
 * 已打开 App 时也可以 attach（建议先 attach，再切页面，这样能捕获加密调用）：
 *   frida -U com.shoujiduoduo.wallpaper -l tools/frida_dddata_plain.js
 *
 * 输出过滤：
 *   [DDDATA]  请求 URL + dddata 明文
 *   [DES]     NativeDES 的加解密调用（in / out）
 *
 * 只做观测：不修改返回值、不主动调用广告/奖励接口、不读请求体。
 * dddata 格式：URLEncode(Base64(DES-ECB/PKCS7("k1=v1&k2=v2")))
 * 壁纸模块 key：ghFmpkF8（libbizhi_url_encode.so / com.shoujiduoduo.utils.NativeDES）
 *
 * 明文来源（按优先级）：
 *   1. 捕获 App 调用 NativeDES.Encrypt 时的入参（out=密文 与 in=明文 建立映射）；
 *   2. 若 NativeDES 存在 Decrypt(String) 方法，直接用 URL 里的密文调用它；
 *   3. 都没有则打印密文，可用 tools/key_extract.py -d "<密文>" 离线解。
 *
 * 注意：请求 URL 可能包含 utoken / suid / 设备标识，分享日志前先脱敏。
 */

'use strict';

var TAG = '[DDDATA]';
var DES_TAG = '[DES]';
var MAX_TEXT = 2000;
var MAX_PAIRS = 300;
var RETRY_MS = 500;
var MAX_RETRIES = 120; // 约 60 秒

var HOOK_OKHTTP = true;
var HOOK_URL_CTOR = true;
var LOG_REQUEST_BODY = false; // 打开后会读取 body 文本，可能影响一次性流

var NOISE_RE = /gdtmob|gdt|qq\.com|tencent|umeng|bugly|sensors|gifshow|kuaishou|ulog|puata|yumao|snssdk|byteimg|pstatp/i;
var MEDIA_RE = /\.(png|jpe?g|webp|gif|ico|svg|js|css)(\?|@|$)/i;

var installed = {};
var retries = 0;
var inLog = false;
var inDesCall = false;

// 规范化后的 Base64 密文 -> 明文
var pairs = Object.create(null);
var pairOrder = [];
// URL 去重，避免 okhttp 和 URL 构造器重复打印同一条
var lastUrlAt = Object.create(null);
var decryptHandle = null;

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

function padB64(value) {
  var s = String(value == null ? '' : value).replace(/\s+/g, '');
  var need = (4 - (s.length % 4)) % 4;
  return need ? s + new Array(need + 1).join('=') : s;
}

function shouldIgnoreUrl(url) {
  return !url || NOISE_RE.test(String(url)) || MEDIA_RE.test(String(url));
}

function shouldLogUrl(url) {
  var now = Date.now();
  var last = lastUrlAt[url];
  if (last && now - last < 800) return false;
  lastUrlAt[url] = now;
  return true;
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

function percentDecode(value) {
  try {
    var Decoder = Java.use('java.net.URLDecoder');
    return String(Decoder.decode(String(value), 'UTF-8'));
  } catch (e) {
    return String(value);
  }
}

function decodeQueryValue(raw) {
  // 查询串里的 '+' 在 Base64 中应保留为 '+'；
  // URLDecoder 会把裸 '+' 变成空格，这里再换回来。
  return percentDecode(raw).replace(/ /g, '+');
}

function tryAppDecrypt(cipher) {
  if (!decryptHandle) return null;
  try {
    inDesCall = true;
    var Cls = decryptHandle.Cls;
    var name = decryptHandle.name;
    if (!Cls[name]) return null;
    var fn = Cls[name].overload('java.lang.String');
    var self = decryptHandle.isStatic ? null : Cls.$new();
    var out = fn.call(self, padB64(cipher));
    return out == null ? null : String(out);
  } catch (e) {
    return null;
  } finally {
    inDesCall = false;
  }
}

function logDddata(url) {
  var match = /[?&]dddata=([^&#]*)/.exec(url);
  if (!match) return;

  var cipher = decodeQueryValue(match[1]);
  var plain = pairs[normB64(cipher)];
  if (plain == null) plain = tryAppDecrypt(cipher);

  if (plain != null) {
    log(TAG, '    dddata plain: ' + truncate(plain, MAX_TEXT));
  } else {
    log(TAG, '    dddata cipher: ' + truncate(cipher, MAX_TEXT));
    log(TAG, '    (明文未捕获；可用 python tools/key_extract.py -d "<密文>" 离线解)');
  }
}

function handleUrl(url, source) {
  if (shouldIgnoreUrl(url)) return;
  if (!shouldLogUrl(String(url))) return;

  log(TAG, '[' + source + '] ' + url);
  logDddata(String(url));
}

function hookOkHttp() {
  if (!HOOK_OKHTTP || installed.okhttp) return;
  try {
    var Builder = Java.use('okhttp3.Request$Builder');
    Builder.build.implementation = function () {
      var req = this.build();
      if (!inLog) {
        inLog = true;
        try {
          handleUrl(String(req.url()), 'okhttp');
          logRequestBody(req);
        } catch (e) {
          log(TAG, '    url-log-error: ' + e);
        } finally {
          inLog = false;
        }
      }
      return req;
    };
    installed.okhttp = true;
    log(TAG, 'hooked okhttp3.Request$Builder.build');
  } catch (e) {
    // okhttp3 尚未加载，稍后重试
  }
}

function hookUrlConstructor() {
  if (!HOOK_URL_CTOR || installed.urlCtor) return;
  try {
    var URL = Java.use('java.net.URL');
    URL.$init.overloads.forEach(function (overload) {
      if (
        overload.argumentTypes.length === 1 &&
        String(overload.argumentTypes[0].className) === 'java.lang.String'
      ) {
        overload.implementation = function (value) {
          var result = overload.call(this, value);
          if (!inLog) {
            inLog = true;
            try {
              handleUrl(String(value), 'url');
            } catch (e) {
              // ignore log error
            } finally {
              inLog = false;
            }
          }
          return result;
        };
      }
    });
    installed.urlCtor = true;
    log(TAG, 'hooked java.net.URL(String)');
  } catch (e) {
    // java.net.URL 基本不会缺
  }
}

function hookNativeDes() {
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
            if (inDesCall) {
              return overload.call(isStatic ? null : this, input);
            }

            var output = overload.call(isStatic ? null : this, input);

            try {
              log(DES_TAG, className + '.' + name + ' in=' + truncate(input, MAX_TEXT));
              log(DES_TAG, '    out=' + truncate(output, MAX_TEXT));
              if (/encrypt/i.test(name) && input != null && output != null) {
                cachePair(String(output), String(input));
              }
            } catch (e) {
              // ignore log error
            }

            return output;
          };
          hooked += 1;

          if (/decrypt/i.test(name) && !decryptHandle) {
            decryptHandle = { Cls: Cls, name: name, isStatic: isStatic };
          }
        } catch (e) {
          // 该重载不可用
        }
      }

      installed[key] = true;
      if (hooked > 0) log(DES_TAG, 'hooked ' + className + ' x' + hooked);
    } catch (e) {
      // 类尚未加载
    }
  });
}

function logRequestBody(req) {
  if (!LOG_REQUEST_BODY) return;
  try {
    var body = req.body();
    if (!body) return;
    var contentType = String(body.contentType() || '');
    var length = body.contentLength();
    if (length < 0 || length > 65536) return;
    if (!/json|form|text|xml|urlencoded/i.test(contentType)) return;

    var Buffer = Java.use('okio.Buffer');
    var buffer = Buffer.$new();
    body.writeTo(buffer);
    log(TAG, '    body: ' + truncate(buffer.readUtf8(), MAX_TEXT));
  } catch (e) {
    log(TAG, '    body-read-error: ' + e);
  }
}

function tryInstall() {
  retries += 1;
  hookOkHttp();
  hookUrlConstructor();
  hookNativeDes();

  if (retries >= MAX_RETRIES) {
    log(TAG, '安装重试结束；已 hook: ' + JSON.stringify(installed));
    return;
  }
  setTimeout(tryInstall, RETRY_MS);
}

console.log('============================================================');
console.log('[DDDATA] 已加载：打印请求 URL，并尝试把 dddata 还原为明文');
console.log('  明文来源：NativeDES.Encrypt 的入参缓存 / NativeDES.Decrypt 调用');
console.log('  只观测，不修改返回值，不主动调用任何接口');
console.log('  建议先 attach，再切页面/播放视频，这样能捕获到加密调用');
console.log('  分享前请脱敏 utoken / suid / 设备标识');
console.log('============================================================');

Java.perform(function () {
  log(TAG, 'Java VM ready; installing hooks...');
  tryInstall();
});

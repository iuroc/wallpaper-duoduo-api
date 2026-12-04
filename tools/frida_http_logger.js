/*
 * frida_http_logger.js —— 壁纸多多 Android 网络请求日志
 *
 * 用法（设备已连 adb、frida-server 已启动）：
 *   frida -U -f com.shoujiduoduo.wallpaper -l tools/frida_http_logger.js --no-pause
 *
 * 已打开 App 时也可以 attach：
 *   frida -U com.shoujiduoduo.wallpaper -l tools/frida_http_logger.js
 *
 * 输出过滤：
 *   [HTTP]  Java 层请求 / 响应
 *   [DES]   NativeDES 加解密明文（如果类名未被混淆）
 *
 * 注意：
 *   - 请求头、Cookie、body、响应体可能包含 token / 设备标识，分享日志前先脱敏。
 *   - 默认不读取过大的请求体；JSON / XML / 文本响应会用 peekBody 读最多 8 KB，不影响 App。
 *   - 加固包或自定义 ClassLoader 下若 okhttp3 类找不到，脚本会退化到
 *     java.net.URL / HttpURLConnection；如果完全没有日志，再考虑 mitmproxy / frida-trace。
 */

'use strict';

var TAG = '[HTTP]';
var DES_TAG = '[DES]';
var MAX_TEXT = 8192;
var MAX_REQUEST_BODY = 65536;
var RETRY_MS = 500;
var MAX_RETRIES = 120; // 约 60 秒
var LOG_REQUEST_BODY = false;
var LOG_RESPONSE_BODY = true;
var LOG_NATIVE_DES = true;
var HOOK_OKHTTP = true;

// 默认只 hook URL / 请求属性，不碰 ad SDK 的 InputStream / OutputStream。
// 2026-12-05 实测：hook getInputStream/getOutputStream 会让 GDTMobSDK 启动阶段把 App 带走。
// 需要响应码/响应体时再改成 true，但可能再次触发广告 SDK 崩溃。
var HOOK_HUC_STREAMS = false;
var HOOK_HUC_HEADERS = true;
var NOISE_RE = /gdtmob|gdt|qq\.com|tencent|umeng|bugly|sensors|gifshow|kuaishou|ulog|puata|yumao|snssdk|byteimg|pstatp/i;

var installed = {};
var retries = 0;
var inLog = false;
var peekUnavailable = false;

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}

function nowText() {
  var d = new Date();
  return (
    d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
    pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '.' +
    ('00' + d.getMilliseconds()).slice(-3)
  );
}

function log(tag, text) {
  console.log(tag + ' ' + nowText() + ' ' + text);
}

function safe(fn, fallback) {
  try {
    return fn();
  } catch (e) {
    return fallback;
  }
}

function truncate(text, max) {
  var s = String(text);
  return s.length > max ? s.slice(0, max) + '...[truncated, total ' + s.length + ']' : s;
}

function isMediaUrl(url) {
  // 图片/脚本/样式请求跳过，保留视频和接口请求
  return /\.(png|jpe?g|webp|gif|ico|svg|js|css)(\?|@|$)/i.test(String(url || ''));
}

function urlText(urlObj) {
  if (!urlObj) return '';
  return safe(
    function () { return String(urlObj.toExternalForm()); },
    safe(function () { return String(urlObj); }, '')
  );
}

function isNoiseUrl(url) {
  return !url || NOISE_RE.test(String(url));
}

function shouldIgnoreUrl(url) {
  // 图片/静态资源跳过；mp4 视频保留，方便看无水印视频地址
  return isNoiseUrl(url) || isMediaUrl(url);
}

function invoke(overload, self, args) {
  switch (args.length) {
    case 0: return overload.call(self);
    case 1: return overload.call(self, args[0]);
    case 2: return overload.call(self, args[0], args[1]);
    case 3: return overload.call(self, args[0], args[1], args[2]);
    case 4: return overload.call(self, args[0], args[1], args[2], args[3]);
    case 5: return overload.call(self, args[0], args[1], args[2], args[3], args[4]);
    default: return overload.apply(self, args);
  }
}

function headerLines(headers) {
  try {
    var out = [];
    var names = headers.names();
    var it = names.iterator();
    while (it.hasNext()) {
      var name = String(it.next());
      out.push(name + ': ' + String(headers.get(name)));
    }
    return out.join('\n    ');
  } catch (e) {
    return safe(function () { return String(headers); }, '');
  }
}

function logRequest(req, source) {
  if (!req) return;
  var method = safe(function () { return String(req.method()); }, '?');
  var url = safe(function () { return String(req.url()); }, '?');
  if (shouldIgnoreUrl(url)) return;
  log(TAG, '>>> [' + source + '] ' + method + ' ' + url);

  var headers = safe(function () { return headerLines(req.headers()); }, '');
  if (headers) log(TAG, '    headers:\n    ' + headers);

  var body = safe(function () { return req.body(); }, null);
  if (!body) return;

  var contentType = safe(function () { return String(body.contentType()); }, '');
  var length = safe(function () { return body.contentLength(); }, -1);
  log(TAG, '    body: ' + contentType + ' len=' + length);

  if (
    LOG_REQUEST_BODY &&
    length >= 0 &&
    length <= MAX_REQUEST_BODY &&
    /json|form|text|xml|urlencoded/i.test(contentType)
  ) {
    try {
      var Buffer = Java.use('okio.Buffer');
      var buffer = Buffer.$new();
      body.writeTo(buffer);
      log(TAG, '    body-text: ' + truncate(buffer.readUtf8(), MAX_TEXT));
    } catch (e) {
      log(TAG, '    body-read-error: ' + e);
    }
  }
}

function logResponse(req, res, source) {
  if (!res) return;
  var code = safe(function () { return res.code(); }, '?');
  var message = safe(function () { return String(res.message()); }, '');
  var url = safe(
    function () { return String(res.request().url()); },
    safe(function () { return String(req.url()); }, '?')
  );
  if (shouldIgnoreUrl(url)) return;
  var contentType = safe(function () { return String(res.header('content-type') || ''); }, '');
  log(TAG, '<<< [' + source + '] ' + code + ' ' + message + ' ' + contentType + ' ' + url);

  var headers = safe(function () { return headerLines(res.headers()); }, '');
  if (headers) log(TAG, '    headers:\n    ' + headers);

  if (LOG_RESPONSE_BODY && /json|text|xml|javascript/i.test(contentType)) {
    try {
      var peek = res.peekBody(MAX_TEXT);
      log(TAG, '    response-text: ' + truncate(peek.string(), MAX_TEXT));
    } catch (e) {
      if (!peekUnavailable) {
        peekUnavailable = true;
        log(TAG, '    response-peek-error: ' + e);
      }
    }
  } else {
    var length = safe(function () {
      var body = res.body();
      return body ? body.contentLength() : -1;
    }, -1);
    log(TAG, '    response-body: ' + contentType + ' len=' + length);
  }
}

function hookOkHttp() {
  if (!installed.okhttpBuilder) {
    try {
      var Builder = Java.use('okhttp3.Request$Builder');
      Builder.build.implementation = function () {
        var req = this.build();
        if (!inLog) {
          inLog = true;
          try {
            logRequest(req, 'build');
          } catch (e) {
            log(TAG, '    build-log-error: ' + e);
          } finally {
            inLog = false;
          }
        }
        return req;
      };
      installed.okhttpBuilder = true;
      log(TAG, 'hooked okhttp3.Request$Builder.build');
    } catch (e) {
      // okhttp3 尚未加载，稍后重试
    }
  }

  if (!installed.okhttpChain) {
    try {
      var Chain = Java.use('okhttp3.internal.http.RealInterceptorChain');
      var count = 0;
      Chain.proceed.overloads.forEach(function (overload) {
        var types = overload.argumentTypes;
        var requestIndex = -1;
        for (var i = 0; i < types.length; i += 1) {
          if (String(types[i].className) === 'okhttp3.Request') {
            requestIndex = i;
            break;
          }
        }
        if (requestIndex < 0) return;
        if (String(overload.returnType.className) !== 'okhttp3.Response') return;

        overload.implementation = function () {
          var args = Array.prototype.slice.call(arguments);
          var req = args[requestIndex];
          var shouldLog = !inLog;
          try {
            if (this.index && this.index.value > 0) shouldLog = false;
          } catch (e) {
            // 字段被混淆时无法判断，按需记录
          }

          if (shouldLog) {
            inLog = true;
            try {
              logRequest(req, 'send');
            } catch (e) {
              log(TAG, '    send-log-error: ' + e);
            } finally {
              inLog = false;
            }
          }

          var res = invoke(overload, this, args);

          if (shouldLog) {
            inLog = true;
            try {
              logResponse(req, res, 'recv');
            } catch (e) {
              log(TAG, '    recv-log-error: ' + e);
            } finally {
              inLog = false;
            }
          }
          return res;
        };
        count += 1;
      });
      if (count > 0) {
        installed.okhttpChain = true;
        log(TAG, 'hooked okhttp3.internal.http.RealInterceptorChain.proceed x' + count);
      }
    } catch (e) {
      // okhttp3 尚未加载
    }
  }
}

function hookHttpUrlConnection() {
  try {
    var URL = Java.use('java.net.URL');

    if (!installed.urlCtor) {
      URL.$init.overloads.forEach(function (overload) {
        if (
          overload.argumentTypes.length === 1 &&
          String(overload.argumentTypes[0].className) === 'java.lang.String'
        ) {
          overload.implementation = function (value) {
            var result = overload.call(this, value);
            try {
              var text = String(value);
              if (!isNoiseUrl(text) && !isMediaUrl(text)) log(TAG, '[url] ' + text);
            } catch (e) {
              // ignore log error
            }
            return result;
          };
        }
      });
      installed.urlCtor = true;
      log(TAG, 'hooked java.net.URL(String)');
    }

    if (!installed.urlOpenConnection) {
      var opened = 0;
      URL.openConnection.overloads.forEach(function (overload) {
        overload.implementation = function () {
          var args = Array.prototype.slice.call(arguments);
          try {
            var url = urlText(this);
            if (!isNoiseUrl(url) && !isMediaUrl(url)) log(TAG, '[openConnection] ' + url);
          } catch (e) {
            // ignore log error
          }
          return invoke(overload, this, args);
        };
        opened += 1;
      });
      installed.urlOpenConnection = true;
      if (opened > 0) log(TAG, 'hooked URL.openConnection x' + opened);
    }
  } catch (e) {
    // java.net.URL 不可用（几乎不会发生）
  }

  var classes = [
    'com.android.okhttp.internal.huc.HttpURLConnectionImpl',
    'com.android.okhttp.internal.huc.HttpsURLConnectionImpl',
    'libcore.net.http.HttpURLConnectionImpl',
    'libcore.net.http.HttpsURLConnectionImpl'
  ];
  var methods = [];
  if (HOOK_HUC_HEADERS) methods.push('setRequestProperty', 'addRequestProperty');
  if (HOOK_HUC_STREAMS) {
    methods.push('connect', 'getInputStream', 'getOutputStream', 'getResponseCode', 'getHeaderFields');
  }

  classes.forEach(function (className) {
    var key = 'huc:' + className;
    if (installed[key]) return;
    try {
      var Connection = Java.use(className);
      methods.forEach(function (methodName) {
        if (!Connection[methodName]) return;
        Connection[methodName].overloads.forEach(function (overload) {
          overload.implementation = function () {
            var args = Array.prototype.slice.call(arguments);
            try {
              var url = urlText(safe(function () { return this.getURL(); }, null));
              var isHeader = methodName === 'setRequestProperty' || methodName === 'addRequestProperty';
              var isGdt = isHeader && /GDTMobSDK/i.test(String(args[1]));
              if (!isHeader && (isNoiseUrl(url) || isMediaUrl(url))) {
                return invoke(overload, this, args);
              }
              if (isGdt || isNoiseUrl(url) || isMediaUrl(url)) {
                return invoke(overload, this, args);
              }
              if (isHeader) {
                log(TAG, '[huc] ' + methodName + ' ' + url + ' ' + args[0] + ': ' + args[1]);
              } else {
                log(TAG, '[huc] ' + methodName + ' ' + url);
              }
            } catch (e) {
              log(TAG, '[huc] log error: ' + e);
            }
            var result = invoke(overload, this, args);
            try {
              if (methodName === 'getResponseCode') {
                log(TAG, '[huc] response ' + url + ' -> ' + result);
              } else if (methodName === 'getHeaderFields') {
                log(TAG, '[huc] response headers ' + url + ' -> ' + safe(function () { return String(result); }, ''));
              }
            } catch (e) {
              // ignore log error
            }
            return result;
          };
        });
      });
      installed[key] = true;
      log(TAG, 'hooked ' + className + ' [' + methods.join(',') + ']');
    } catch (e) {
      // 类不存在或签名不同
    }
  });
}

function hookNativeDes() {
  if (!LOG_NATIVE_DES) return;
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
        var params = method.getParameterTypes();
        var returnType = String(method.getReturnType().getName());
        var isStatic = (method.getModifiers() & 0x0008) !== 0;
        if (returnType !== 'java.lang.String') continue;

        var allString = true;
        for (var p = 0; p < params.length; p += 1) {
          if (String(params[p].getName()) !== 'java.lang.String') {
            allString = false;
            break;
          }
        }
        if (!allString) continue;

        Cls[name].overloads.forEach(function (overload) {
          var args = overload.argumentTypes;
          var match = true;
          for (var j = 0; j < args.length; j += 1) {
            if (String(args[j].className) !== 'java.lang.String') {
              match = false;
              break;
            }
          }
          if (!match) return;

          overload.implementation = function () {
            var args = Array.prototype.slice.call(arguments);
            var input = args.join(' | ');
            var output = invoke(overload, isStatic ? null : this, args);
            log(DES_TAG, className + '.' + name + ' in=' + truncate(input, 2000));
            log(DES_TAG, '    out=' + truncate(output, 2000));
            return output;
          };
          hooked += 1;
        });
      }

      installed[key] = true;
      if (hooked > 0) {
        log(DES_TAG, 'hooked ' + className + ' x' + hooked);
      }
    } catch (e) {
      // 类尚未加载
    }
  });
}

function tryInstall() {
  retries += 1;
  if (HOOK_OKHTTP) hookOkHttp();
  hookNativeDes();
  hookHttpUrlConnection();

  if (retries >= MAX_RETRIES) {
    log(TAG, '安装重试结束；已 hook: ' + JSON.stringify(installed));
    return;
  }
  setTimeout(tryInstall, RETRY_MS);
}

console.log('============================================================');
console.log('[HTTP] 壁纸多多网络日志已加载');
console.log('  过滤输出: [HTTP] / [DES]');
console.log('  安全模式: 默认不 hook HUC 的 getInputStream/getOutputStream（避免广告 SDK 崩溃）');
console.log('  建议先切到目标专题/视频页，再 attach；避免 hook 页面切换时的广告/统计 SDK 请求');
console.log('  播放一个带水印视频和一个无水印视频做对比');
console.log('  请求头/body 可能含 token、Cookie、设备标识，分享前请脱敏');
console.log('============================================================');

Java.perform(function () {
  log(TAG, 'Java VM ready; installing hooks...');
  tryInstall();
});

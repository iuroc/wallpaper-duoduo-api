/*
 * frida_dddata_plain.js —— 最小观测版：打印请求 URL，并解密 dddata
 *
 * 用法（建议先 attach，再切页面）：
 *   frida -H 127.0.0.1:39393 -F -l tools/frida_dddata_plain.js
 *
 * 输出：
 *   [DDDATA] 请求 URL
 *   [DDDATA]     dddata plain: type=res_detail&videoid=...
 *
 * 稳定性设计（2026-12-05）：
 *   - 只 hook okhttp3.Request$Builder.build（与 frida_url_only.js 相同）；
 *   - 不 hook NativeDES / java.net.URL / 请求体 / 响应体；
 *   - dddata 用纯 JS DES-ECB/PKCS7 解密，key 是文档里的 ghFmpkF8；
 *   - 实测 hook NativeDES 会让加固包在部分页面闪退，所以完全不去碰它。
 *
 * dddata = URLEncode(Base64(DES-ECB/PKCS7("k1=v1&k2=v2")))
 *
 * 注意：URL 明文可能包含 utoken / suid / 设备标识，分享日志前先脱敏。
 */

'use strict';

var TAG = '[DDDATA]';
var DES_KEY = 'ghFmpkF8';
var MAX_TEXT = 4000;
var MAX_CACHE = 300;
var MAX_CIPHER_CHARS = 90000; // 约 64 KB 明文；异常大的值不解密
var RETRY_MS = 500;
var MAX_RETRIES = 120; // 约 60 秒

var NOISE_RE = /gdtmob|gdt|qq\.com|tencent|umeng|bugly|sensors|gifshow|kuaishou|ulog|puata|yumao|snssdk|byteimg|pstatp|bjzghd|douyinpic|douyin|hihonor|ksad|pangle|byted|wcd/i;
var MEDIA_RE = /\.(png|jpe?g|webp|gif|ico|svg|js|css)(\?|@|$)/i;
var URL_DEDUPE_MS = 600;
var MAX_URLS = 500;
var lastUrlAt = Object.create(null);
var lastUrlCount = 0;

// ---------------------------------------------------------------- DES tables

var IP = [
  58,50,42,34,26,18,10,2, 60,52,44,36,28,20,12,4,
  62,54,46,38,30,22,14,6, 64,56,48,40,32,24,16,8,
  57,49,41,33,25,17,9,1,  59,51,43,35,27,19,11,3,
  61,53,45,37,29,21,13,5, 63,55,47,39,31,23,15,7
];
var FP = [
  40,8,48,16,56,24,64,32, 39,7,47,15,55,23,63,31,
  38,6,46,14,54,22,62,30, 37,5,45,13,53,21,61,29,
  36,4,44,12,52,20,60,28, 35,3,43,11,51,19,59,27,
  34,2,42,10,50,18,58,26, 33,1,41,9,49,17,57,25
];
var E = [
  32,1,2,3,4,5, 4,5,6,7,8,9, 8,9,10,11,12,13, 12,13,14,15,16,17,
  16,17,18,19,20,21, 20,21,22,23,24,25, 24,25,26,27,28,29, 28,29,30,31,32,1
];
var P = [
  16,7,20,21,29,12,28,17, 1,15,23,26,5,18,31,10,
  2,8,24,14,32,27,3,9, 19,13,30,6,22,11,4,25
];
var PC1 = [
  57,49,41,33,25,17,9, 1,58,50,42,34,26,18, 10,2,59,51,43,35,27,
  19,11,3,60,52,44,36, 63,55,47,39,31,23,15, 7,62,54,46,38,30,22,
  14,6,61,53,45,37,29, 21,13,5,28,20,12,4
];
var PC2 = [
  14,17,11,24,1,5, 3,28,15,6,21,10, 23,19,12,4,26,8, 16,7,27,20,13,2,
  41,52,31,37,47,55, 30,40,51,45,33,48, 44,49,39,56,34,53, 46,42,50,36,29,32
];
var SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
var SBOX = [
[
14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,
0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,
4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,
15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13
],
[
15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,
3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,
0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,
13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9
],
[
10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,
13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,
13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,
1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12
],
[
7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,
13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,
10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,
3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14
],
[
2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,
14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,
4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,
11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3
],
[
12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,
10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,
9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,
4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13
],
[
4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,
13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,
1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,
6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12
],
[
13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,
1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,
7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,
2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11
]
];

function bytesToBits(bytes) {
  var bits = [];
  for (var i = 0; i < bytes.length; i++) {
    for (var b = 7; b >= 0; b--) bits.push((bytes[i] >> b) & 1);
  }
  return bits;
}

function bitsToBytes(bits) {
  var out = [];
  for (var i = 0; i < bits.length; i += 8) {
    var v = 0;
    for (var j = 0; j < 8; j++) v = (v << 1) | (bits[i + j] || 0);
    out.push(v);
  }
  return out;
}

function permute(bits, table) {
  var out = new Array(table.length);
  for (var i = 0; i < table.length; i++) out[i] = bits[table[i] - 1];
  return out;
}

function xorBits(a, b) {
  var out = new Array(a.length);
  for (var i = 0; i < a.length; i++) out[i] = a[i] ^ b[i];
  return out;
}

function rotateLeft(bits, n) {
  return bits.slice(n).concat(bits.slice(0, n));
}

function keySchedule(keyBytes) {
  var k56 = permute(bytesToBits(keyBytes), PC1);
  var c = k56.slice(0, 28);
  var d = k56.slice(28);
  var subkeys = [];
  for (var r = 0; r < 16; r++) {
    c = rotateLeft(c, SHIFTS[r]);
    d = rotateLeft(d, SHIFTS[r]);
    subkeys.push(permute(c.concat(d), PC2));
  }
  return subkeys;
}

function feistel(rBits, subkey) {
  var x = xorBits(permute(rBits, E), subkey);
  var sOut = [];
  for (var i = 0; i < 8; i++) {
    var chunk = x.slice(i * 6, i * 6 + 6);
    var row = (chunk[0] << 1) | chunk[5];
    var col = (chunk[1] << 3) | (chunk[2] << 2) | (chunk[3] << 1) | chunk[4];
    var v = SBOX[i][row * 16 + col];
    sOut.push((v >> 3) & 1, (v >> 2) & 1, (v >> 1) & 1, v & 1);
  }
  return permute(sOut, P);
}

function desDecryptBlock(blockBytes, subkeys) {
  var ip = permute(bytesToBits(blockBytes), IP);
  var l = ip.slice(0, 32);
  var r = ip.slice(32);
  for (var i = 15; i >= 0; i--) {
    var nextR = xorBits(l, feistel(r, subkeys[i]));
    l = r;
    r = nextR;
  }
  return bitsToBytes(permute(r.concat(l), FP));
}

// ---------------------------------------------------------------- codecs

function base64ToBytes(input) {
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var s = String(input).replace(/[^A-Za-z0-9+/=]/g, '');
  var out = [];
  for (var i = 0; i < s.length; i += 4) {
    var c1 = B64.indexOf(s[i]);
    var c2 = B64.indexOf(s[i + 1]);
    var c3 = s[i + 2] === '=' ? -1 : B64.indexOf(s[i + 2]);
    var c4 = s[i + 3] === '=' ? -1 : B64.indexOf(s[i + 3]);
    var n = (c1 << 18) | (c2 << 12) | ((c3 < 0 ? 0 : c3) << 6) | (c4 < 0 ? 0 : c4);
    out.push((n >> 16) & 255);
    if (c3 >= 0) out.push((n >> 8) & 255);
    if (c4 >= 0) out.push(n & 255);
  }
  return out;
}

function utf8Decode(bytes) {
  var out = '';
  var i = 0;
  while (i < bytes.length) {
    var b = bytes[i++];
    if (b < 0x80) {
      out += String.fromCharCode(b);
    } else if (b >= 0xc0 && b < 0xe0) {
      out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if (b >= 0xe0 && b < 0xf0) {
      out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    } else if (b >= 0xf0) {
      var cp = ((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      return null;
    }
  }
  return out;
}

function unpad(bytes) {
  if (!bytes.length) return null;
  var pad = bytes[bytes.length - 1];
  if (pad < 1 || pad > 8) return null;
  for (var i = bytes.length - pad; i < bytes.length; i++) {
    if (bytes[i] !== pad) return null;
  }
  return bytes.slice(0, bytes.length - pad);
}

function percentDecode(value) {
  return String(value == null ? '' : value).replace(/%([0-9A-Fa-f]{2})/g, function (_, hex) {
    return String.fromCharCode(parseInt(hex, 16));
  });
}

function normKey(value) {
  return String(value == null ? '' : value).replace(/\s+/g, '').replace(/=+$/, '');
}

function keyBytes(text) {
  var bytes = [];
  for (var i = 0; i < text.length; i++) bytes.push(text.charCodeAt(i) & 0xff);
  return bytes;
}

var SUBKEYS = keySchedule(keyBytes(DES_KEY));
var plainCache = Object.create(null);
var cacheOrder = [];
var installed = false;
var retries = 0;

function cachePlain(cipher, plain) {
  var key = normKey(cipher);
  if (!key) return;
  if (!plainCache[key]) {
    cacheOrder.push(key);
    if (cacheOrder.length > MAX_CACHE) delete plainCache[cacheOrder.shift()];
  }
  plainCache[key] = plain;
}

function decryptDddata(cipher) {
  var key = normKey(cipher);
  if (plainCache[key] != null) return plainCache[key];
  if (key.length > MAX_CIPHER_CHARS) return null;

  try {
    var raw = base64ToBytes(cipher);
    if (!raw.length || raw.length % 8) return null;

    var out = [];
    for (var i = 0; i < raw.length; i += 8) {
      var block = desDecryptBlock(raw.slice(i, i + 8), SUBKEYS);
      for (var j = 0; j < 8; j++) out.push(block[j]);
    }

    var body = unpad(out);
    if (!body) return null;
    var plain = utf8Decode(body);
    if (plain == null) return null;

    cachePlain(cipher, plain);
    return plain;
  } catch (e) {
    return null;
  }
}

// ---------------------------------------------------------------- logger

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

function log(text) {
  console.log(TAG + ' ' + nowText() + ' ' + text);
}

function truncate(text, max) {
  var s = String(text == null ? '' : text);
  return s.length > max ? s.slice(0, max) + '...[truncated, total ' + s.length + ']' : s;
}

function shouldIgnoreUrl(url) {
  return !url || NOISE_RE.test(String(url)) || MEDIA_RE.test(String(url));
}

function shouldLogUrlNow(url) {
  var now = Date.now();
  var last = lastUrlAt[url];
  if (last && now - last < URL_DEDUPE_MS) return false;
  if (!last) {
    lastUrlCount += 1;
    if (lastUrlCount > MAX_URLS) {
      lastUrlAt = Object.create(null);
      lastUrlCount = 0;
    }
  }
  lastUrlAt[url] = now;
  return true;
}

function handleUrl(url) {
  if (shouldIgnoreUrl(url)) return;
  if (!shouldLogUrlNow(String(url))) return;
  log(String(url));

  var match = /[?&]dddata=([^&#]*)/.exec(url);
  if (!match) return;

  var cipher = percentDecode(match[1]);
  var plain = decryptDddata(cipher);

  if (plain != null) {
    log('    dddata plain: ' + truncate(plain, MAX_TEXT));
  } else {
    log('    dddata cipher: ' + truncate(cipher, MAX_TEXT));
    log('    (decrypt failed; check DES_KEY or use python tools/key_extract.py -d)');
  }
}

function hookOkHttp() {
  if (installed) return;
  try {
    var Builder = Java.use('okhttp3.Request$Builder');
    Builder.build.implementation = function () {
      var req = this.build();
      try {
        handleUrl(String(req.url()));
      } catch (e) {
        log('    url-log-error: ' + e);
      }
      return req;
    };
    installed = true;
    log('hooked okhttp3.Request$Builder.build');
  } catch (e) {
    // okhttp3 尚未加载，稍后重试
  }
}

function tryInstall() {
  retries += 1;
  hookOkHttp();

  if (retries >= MAX_RETRIES) {
    log('安装重试结束；installed=' + installed);
    return;
  }
  setTimeout(tryInstall, RETRY_MS);
}

console.log('============================================================');
console.log('[DDDATA] minimal logger loaded (okhttp build only)');
console.log('  dddata is decrypted in pure JS with key ' + DES_KEY);
console.log('  no NativeDES / URL / body / response hooks');
console.log('  attach first, then navigate; redact utoken/suid before sharing');
console.log('============================================================');

Java.perform(function () {
  log('Java VM ready; installing hooks...');
  tryInstall();
});

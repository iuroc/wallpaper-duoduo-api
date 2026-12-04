# 壁纸多多 APK / 脚本验证记录

> 日期：2026-12-04。被测文件：`artifacts/apk/com.shoujiduoduo.wallpaper.apk`。

## 1. 被测 APK

| 项 | 值 |
|---|---|
| 包名 | `com.shoujiduoduo.wallpaper` |
| versionName | **7.4.3.0** |
| versionCode | `70007430` |
| 文件大小 | 85,682,602 bytes |
| SHA-256 | `87c31bdcffa5e4ff81ca22ca2f8d6c908433e42a3ee38958058d9598ec890b2c` |
| 加固 | `classes.dex` 里只有 `com.stub.StubApp` / `com.tianyu.util.*`，是天御加固的壳；真实业务 DEX 不在 APK 内 |

> 说明：本仓库 API 文档里的 `type` / 参数来自之前从运行中进程 dump 的 12 个 DEX（`artifacts/dex-dump-2efc69bd.zip`，对应 6.8.9.0 一版）。7.4.3.0 是加固包，无法直接反编译业务 DEX；本次重点验证原生库、DES key、dddata 格式和工具脚本。

## 2. 原生库位置

```text
lib/arm64-v8a/libbizhi_url_encode.so   26,376 bytes
lib/arm64-v8a/liburl_encode.so         42,760 bytes
```

**没有 `assets/libs/` 目录。** 旧版指南里「这类 so 不在 lib/ 而在 assets/libs/」的说法只适用于部分版本/加固方式；7.4.3.0 就在标准的 `lib/arm64-v8a/`。`key_extract.py` 会扫描 APK 内所有 `.so`，两种位置都能处理。

当前 APK 只带 `arm64-v8a`；`key_extract.py` 的 Unicorn 模拟也只支持 ARM64。

## 3. key_extract.py 结果

> 本机 Python 无 pip/venv，下面展示标准环境命令；实际执行时用第 7 节的 `-c` 引导，参数一致。

```bash
python tools/key_extract.py --apk artifacts/apk/com.shoujiduoduo.wallpaper.apk
```

输出：

```text
[*] lib/arm64-v8a/libbizhi_url_encode.so: Java_com_shoujiduoduo_utils_NativeDES_Encrypt @ 0x3bd4
    → 命中 gl_des_setkey   key = b'ghFmpkF8'  hex=6768466d706b4638
[*] lib/arm64-v8a/liburl_encode.so: Java_com_shoujiduoduo_util_NativeDES_Encrypt @ 0x761c
    → 命中 gl_des_setkey   key = b'hikmpuF9'  hex=68696b6d70754639
```

与文档一致：

| so | key | 用途 |
|---|---|---|
| `libbizhi_url_encode.so` | `ghFmpkF8` | 壁纸/通用网络 |
| `liburl_encode.so` | `hikmpuF9` | 铃声模块 |

## 4. 解密验证

拿一条 `type=getcatev2&native_des=1&vc=6025000` 的真实加密响应（Base64）做验证：

```bash
python tools/key_extract.py --so artifacts/apk/libs/libbizhi_url_encode.so -d artifacts/probe/des_response.b64
```

结果：

- `ghFmpkF8`：**验证成功**，解出 `{"err":0,"data":[{"id":9999,"name":"热门"},...]}`。
- `hikmpuF9`：**填充校验失败**（用错库的典型表现）。

## 5. dddata 请求加密格式验证

文档中的格式：

```text
dddata = URLEncode(Base64(DES-ECB/PKCS7("type=getcatev2")))
```

用 `ghFmpkF8` 实际加密后请求服务端：

```text
加密 dddata 请求返回 2204 字节
明文 query 返回     2204 字节
两者逐字节相同：True

dddata=明文串  →  {"err":-1,"prompt":"无效接口"}
```

说明「DES-ECB/PKCS7 + Base64 + URLEncode + `ghFmpkF8`」这一套表述准确；同时再次确认明文 query 与加密请求等价。

## 6. fix_dex_checksum.py 验证

### 6.1 正常 APK DEX

```bash
unzip -p artifacts/apk/com.shoujiduoduo.wallpaper.apk classes.dex > artifacts/apk/dex/classes.dex
python tools/fix_dex_checksum.py artifacts/apk/dex/classes.dex -o artifacts/apk/dex_fixed
```

结果：

```text
[ok     ] classes.dex  stored=0xd3754b6b adler=0xd3754b6b sha1-bad
```

- checksum 本来就是对的，脚本不修改内容，输出 MD5 与输入完全一致。
- `sha1-bad` 是加固/改包后的现象；jadx 只校验 checksum，不影响反编译。需要时可用 `--sha1` 重算签名。
  实测加 `--sha1` 重写后，再检查输出为 `stored == adler` 且 `sha1-ok`。

### 6.2 dump 出来的异常 DEX

之前 12 个 DEX 的 checksum 字段被写成了大端，`classes1.dex`：

```text
stored=0x867e06b2  adler=0xb2067e86  →  patched
```

修复后的 MD5 `8d98084c82abeceb5d9d71d27ddf427d`，与之前手工修复的 `artifacts/probe/dex_fixed/classes1.dex` 一致。

## 7. 本机 Python 环境说明

本机 `E:\Program Files\python3.13.17` 是精简版：**没有 pip、没有 venv、带 `python313._pth`（isolated/no-site）**，所以标准的 `pip install -r tools/requirements.txt` / `python tools/key_extract.py` 不能直接跑。

本次的处理方式（不改系统 Python）：

```bash
# 1) 下载 get-pip.py，把 pip 装到本地 artifacts/pylibs
curl -L -o artifacts/get-pip.py https://bootstrap.pypa.io/get-pip.py
unset PIP_CERT
python artifacts/get-pip.py --target artifacts/pylibs \
  --trusted-host pypi.tuna.tsinghua.edu.cn \
  --index-url https://pypi.tuna.tsinghua.edu.cn/simple

# 2) 用本地 pip 把依赖装到同一目录
python -c "import sys; sys.path.insert(0,r'E:\workspaces\shoujiduoduo\artifacts\pylibs'); from pip._internal.cli.main import main; main(['install','--target',r'E:\workspaces\shoujiduoduo\artifacts\pylibs','-r',r'E:\workspaces\shoujiduoduo\tools\requirements.txt','-i','https://pypi.tuna.tsinghua.edu.cn/simple','--trusted-host','pypi.tuna.tsinghua.edu.cn'])"

# 3) 用 -c 把 pylibs/tools 塞进 sys.path 再跑
python -c "import sys; sys.path[:0]=[r'E:\workspaces\shoujiduoduo\artifacts\pylibs', r'E:\workspaces\shoujiduoduo\tools']; import key_extract; sys.argv=['key_extract.py','--apk',r'E:\workspaces\shoujiduoduo\artifacts\apk\com.shoujiduoduo.wallpaper.apk']; key_extract.main()"
```

`artifacts/pylibs` 已在 `.gitignore` 覆盖的 `artifacts/` 下，不会入库。

## 8. 结论

- `key_extract.py` 在 7.4.3.0 APK 上可用，两把 key 与文档一致。
- DES 解密、dddata 请求加密格式均与文档一致。
- `fix_dex_checksum.py` 对正常 DEX 不改内容，对 dump 的异常 DEX 能正确修复。
- 需要修正/补充的文档点：
  1. so 位置不一定是 `assets/libs/`；7.4.3.0 在 `lib/arm64-v8a/`。已在 DES 指南中改为「两边都扫」。
  2. 当前 APK 是 7.4.3.0 加固包；API 文档的 `type`/参数仍来自 6.8.9.0 的运行时 dump，未在 7.4.3.0 业务 DEX 中逐项复核。
  3. 本机 Python 缺 pip/venv，已记录本地 `artifacts/pylibs` 的引导方式。

# 换密钥后如何从新 APK 重新提取 DES key

> 脚本已整理到 [`tools/key_extract.py`](../tools/key_extract.py)，依赖见 [`tools/requirements.txt`](../tools/requirements.txt)。本文命令均从仓库根目录执行；Windows 上如果只有 `python.exe`，把 `python3` 换成 `python`。

这套加密的密钥不是写在代码里的字符串，而是运行时算出来的 8 个字节：so 的 \.rodata 里躺着一张 62 字符的字母表（a\-z、A\-Z、0\-9），程序把它拷到栈上，用 strlen 得到长度 L，再按几个下标从表里挑出 8 个字符，交给 gl\_des\_setkey。所以「换密钥」通常只换了下标公式或字母表，链条不变，抓 key 就是抓 gl\_des\_setkey\(key\_schedule, key\) 的第二个参数。

# 三条路线怎么选

|路线|前提|耗时|适用|
|---|---|---|---|
|动态 hook|有 root 设备或模拟器，能跑 Frida|5 分钟|首选，逻辑怎么改都不用管|
|静态模拟|只要有 APK 文件|一条命令|没设备、批量、丢进 CI|
|手工逆向|有 IDA 或 Ghidra|半小时|逻辑大改、脚本跑不出来时兜底|

# 第一步：先确认 key 在哪个 so 里

不同版本/加固方式下 so 的位置会变：**7.4.3.0 在 `lib/arm64-v8a/`**，早期或加固版本也可能在 `assets/libs/`。先两边都扫一遍：

```bash
unzip -l base.apk | grep -Ei "libbizhi_url_encode|liburl_encode|assets/libs"
```

`key_extract.py` 会扫描 APK 内所有 `.so`（`assets/libs` 优先），所以两种位置都能处理。

常见两个，别搞混：

|so|Java 侧|用在哪|
|---|---|---|
|libbizhi\_url\_encode\.so|com\.shoujiduoduo\.utils\.NativeDES|壁纸与通用网络，dddata 与响应体|
|liburl\_encode\.so|com\.shoujiduoduo\.util\.NativeDES|铃声模块 CommonUtils\.ddEncode|

两者字母表完全一样，但下标公式不同，key 也不同（前者 ghFmpkF8，后者 hikmpuF9）。用错库的 key 会解出乱码或填充校验失败，这是最容易踩的坑。

# 路线 A：Frida 直接读，最省事

gl\_des\_setkey、gl\_3des\_set2keys、gl\_3des\_set3keys 都是动态符号，即使 so 被 strip 也还在导出表里，可以直接按名字 hook，不用管它内部怎么算。

```javascript
function watch(so, fn) {
  const m = Process.getModuleByName(so);
  const p = m.findExportByName ? m.findExportByName(fn) : m.getExportByName(fn);
  if (!p) { console.log('[!] no symbol', fn); return; }
  Interceptor.attach(p, {
    onEnter(args) {
      console.log('[+] ' + so + '!' + fn);
      console.log(hexdump(args[1], { length: 16, ansi: true }));
    }
  });
}

setTimeout(() => {
  ['libbizhi_url_encode.so', 'liburl_encode.so'].forEach(so => {
    watch(so, 'gl_des_setkey');
    watch(so, 'gl_3des_set2keys');
    watch(so, 'gl_3des_set3keys');
  });
}, 0);
```

```bash
frida -U -f com.shoujiduoduo.wallpaper -l key.js --no-pause
```

挂上之后在 App 里点开一个壁纸列表页，日志会刷出 8 字节（两把钥匙 24 字节）。一次请求可能出现多条，把每条都拿去试解一条 dddata，能解开的那个就是。

如果符号被裁掉了，退回 Module\.enumerateSymbolsSync 找带 des 的项，或者在 IDA 里按特征码算出偏移，用 m\.base\.add\(offset\) 下 hook。

# 路线 B：静态模拟，一条命令

已经写成一个脚本，按特征定位，不写死地址：

```bash
# 整个 APK：自动扫所有 .so（assets/libs 优先），逐个库出 key
python3 tools/key_extract.py --apk base.apk

# 单个 so
python3 tools/key_extract.py --so libbizhi_url_encode.so

# 顺手验证：给一条 dddata 或响应体，脚本会用抠到的 key 试解
python3 tools/key_extract.py --so libbizhi_url_encode.so -d "BoxKY/HlbO06b2oC..."
```

脚本内部五步：

1. 在 \.dynsym 里找 Java\_\*\_Encrypt（排除 EncryptByteArray）作为入口。

2. 反汇编入口，找 adrp \+ add 指向 \.rodata 里「全字母数字、长度 40 到 64」的串，那就是字母表。

3. 解析 \.plt 桩的 adrp/ldr 拿到 GOT 地址，再用 \.rela\.plt 把每个桩映射回符号名（\_\_strlen\_chk、malloc、gl\_des\_setkey 等）。按重定位顺序直接对齐会错位。

4. Unicorn 从函数入口跑，把外部调用换成桩：strlen 真算长度、malloc 返回假堆、memcpy 真拷贝；JNIEnv 的虚调用（ldr x8,\[x0\]; blr x8）直接当返回 0 跳过。

5. 一旦 PC 命中 gl\_des\_setkey（或 3des 版），读 x1 指向的 8 字节，结束。

我在两个库上都验过：libbizhi\_url\_encode\.so 出 ghFmpkF8，liburl\_encode\.so 出 hikmpuF9，与早期用 Unicorn 逐指令手跑的结果一致；用错库去解同一条密文会明确报填充校验失败。

> 2026-12-04 在 **7.4.3.0 APK**（versionCode 70007430）上复测：两个 so 位于 `lib/arm64-v8a/`，key 仍为 `ghFmpkF8` / `hikmpuF9`；用 `ghFmpkF8` 解 `native_des=1&vc=6025000` 的响应成功，用 `hikmpuF9` 解同一条报填充校验失败。完整记录见 [`壁纸多多-APK验证记录.md`](./壁纸多多-APK验证记录.md)。

# 路线 C：手工跟，逻辑大改时用

1. IDA 打开 so，跳到导出函数 Java\_\.\.\.\_Encrypt。

2. 往上翻，找到 adrp 或 adrp\+add 指向的那张 62 字符表，记下地址。

3. 往下找 bl gl\_des\_setkey（或 gl\_des\_makekey）。

4. 在这个调用前会有一串 sturb wX, \[x29, \#\-0xNN\] 往栈上写 8 个字节，那就是 key；也可以直接在 gl\_des\_setkey 上下断点读 x1。

5. 若看到同一个寄存器被写两次不同位置，说明 key 里有两个相同字符，是正常现象，别以为看错了。

# 比换 key 更该核对：算法有没有一起变

|检查项|怎么判断|变了怎么办|
|---|---|---|
|算法|看 so 里有没有 gl\_3des\_set2keys 或 set3keys|3DES，key 取 16 或 24 字节|
|模式|密文按 8 字节分组，第一组解得乱、后面正常，就是 CBC|需要 IV，通常在密文头部或固定常量|
|填充|解密后末字节是 0x01 到 0x08 且重复|无填充就直接切掉尾部|
|外层编码|抓包里是 dddata= 加 URL 编码的 Base64|换了自定义字母表要换映射表|
|字母表本身|长度不是 62，或不是纯字母数字|脚本里判表的条件要放宽|
|key 来源|静态跑不出，hook 能出|key 改成服务器下发或从 assets 文件读，只能动态拿|

# 拿到 key 必须验证，别直接上线

正向验证：用 key 解一条真实 dddata，末字节落在 0x01 到 0x08 且去填充后能正常 UTF\-8 解码，才算对。

反向验证：把已知明文用同一 key 加密，和抓到的密文逐字节比。ECB 没有 IV，参数顺序一致时结果应当完全相同；对不上说明 key 或填充方式不对。

解出来是「可打印但全是乱码」，大概率拿错了库，util 和 utils 差一个 s。

# 常见坑

|现象|原因|
|---|---|
|填充校验失败，末字节是随机数|key 错、库拿错，或数据其实是 CBC|
|key 抠出来全是 0|模拟时栈帧没建好，key 被写到地址 0；要从函数入口跑，不能从中间某条指令开始|
|长度不是 8 的倍数|密文被日志截断，或没做 URL 解码（%2F、%2B）|
|末字节 8 和 9 都能解|DES 忽略每字节最低位，0x38 和 0x39 实际是同一把密钥|
|一个 APK 抠出好几把钥匙|每个模块一个 so，按调用方区分，不是互相覆盖的关系|

# 速查

```bash
# 1. 看 so 在哪（7.4.3.0 在 lib/arm64-v8a/，旧版可能在 assets/libs/）
unzip -l base.apk | grep -Ei "libbizhi_url_encode|liburl_encode|assets/libs"

# 2. 静态抠 key（建议直接跑 APK）
python3 tools/key_extract.py --apk base.apk

# 3. 验证
python3 tools/key_extract.py --so libbizhi_url_encode.so -d "BoxKY/HlbO06b2oC..."

# 4. 动态兜底
frida -U -f com.shoujiduoduo.wallpaper -l key.js --no-pause
```

拿到新 key 后，把你本地/网页解密工具里的 KEY 换掉即可，其余逻辑不用动；本仓库的 `tools/key_extract.py -d "<密文>"` 可以直接验证单条 dddata 或响应密文。

> （注：部分内容由豆包工作 AI 生成）

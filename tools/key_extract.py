#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
key_extract.py —— 从 .so / APK 里自动抠出 NativeDES 的 DES 密钥

原理（不依赖硬编码地址，换版本、换公式都能用）：
    这类 so 的密钥不是字符串常量，而是运行时算出来的：
      .rodata 里一张 62 字符字母表("abc...zABC...Z0-9")
      → 拷到栈上 → strlen 得长度 L
      → 用几个下标从表里取 8 个字符 → 得到 DES key
      → 调 gl_des_setkey(key_schedule, key)
    所以只要在 Unicorn 里把「拷表→取字符→setkey」这一段跑一遍，
    在 gl_des_setkey 入口读 x1 就是密钥。

用法（从仓库根目录执行）：
    python3 tools/key_extract.py --so libbizhi_url_encode.so
    python3 tools/key_extract.py --apk base.apk                  # 自动扫 assets/libs/*.so
    python3 tools/key_extract.py --so x.so -d "<dddata 或响应体>"  # 顺手验证能不能解开
    python3 tools/key_extract.py --so x.so --debug                # 打印每条候选与调用点

依赖：pip install pyelftools capstone unicorn pycryptodome
"""

import argparse
import base64
import io
import os
import sys
import zipfile

from capstone import Cs, CS_ARCH_ARM64, CS_MODE_ARM
from elftools.elf.elffile import ELFFile
from unicorn import Uc, UC_ARCH_ARM64, UC_MODE_ARM, UcError
from unicorn.arm64_const import (
    UC_ARM64_REG_SP, UC_ARM64_REG_X0, UC_ARM64_REG_X1, UC_ARM64_REG_X2,
    UC_ARM64_REG_X3, UC_ARM64_REG_X29, UC_ARM64_REG_X30, UC_ARM64_REG_PC,
    UC_ARM64_REG_LR, UC_ARM64_REG_TPIDR_EL0,
)

STACK = 0x7000_0000
STACK_SIZE = 0x20000
SCRATCH = 0x7100_0000
TLS = 0x7200_0000
FAKE_ENV = 0x7300_0000
FAKE_VT = 0x7310_0000
FAKE_STUB = 0x7320_0000
FAKE_STR = 0x7330_0000


# ---------------------------------------------------------------- ELF helpers
class Elf:
    def __init__(self, data, name=''):
        self.name = name
        self.raw = data
        self.e = ELFFile(io.BytesIO(data))
        self.base = 0
        self.segments = []
        for seg in self.e.iter_segments():
            if seg['p_type'] == 'PT_LOAD':
                self.segments.append((seg['p_vaddr'], seg.data()))
        self.dynsym = self.e.get_section_by_name('.dynsym')
        self.funcs = {}
        if self.dynsym:
            for s in self.dynsym.iter_symbols():
                if s['st_info']['type'] == 'STT_FUNC' and s['st_value']:
                    self.funcs.setdefault(s.name, s['st_value'])
        self.plt = {}          # stub 地址 -> 符号名
        self._map_plt()

    def _map_plt(self):
        plt = self.e.get_section_by_name('.plt')
        rela = self.e.get_section_by_name('.rela.plt')
        if not plt or not rela:
            return
        rel = {}
        for r in rela.iter_relocations():
            rel[r['r_offset']] = self.dynsym.get_symbol(r['r_info_sym']).name
        md = Cs(CS_ARCH_ARM64, CS_MODE_ARM); md.detail = True
        base, size, data = plt['sh_addr'], plt['sh_size'], plt.data()
        for off in range(0, size, 16):
            page = got = None
            for ins in md.disasm(data[off:off + 16], base + off):
                if ins.mnemonic == 'adrp':
                    page = ins.operands[1].imm
                elif ins.mnemonic == 'ldr' and page is not None:
                    got = page + ins.operands[1].mem.disp
            if got in rel:
                self.plt[base + off] = rel[got]

    def read(self, addr, n):
        for v, d in self.segments:
            if v <= addr < v + len(d):
                s = addr - v
                return d[s:s + n]
        return b''

    def is_alphabet(self, addr):
        s = self.read(addr, 65)
        if len(s) < 8:
            return None
        nul = s.find(b'\x00')
        cand = s[:nul] if nul > 0 else s
        if not (40 <= len(cand) <= 64):
            return None
        if all(chr(c).isascii() and (chr(c).isalnum()) for c in cand):
            return cand
        return None


def find_alphabet_refs(elf, func_addr, limit=400):
    """在函数体内找 adrp+add，指向 .rodata 里的字母表。返回 (引用指令地址, 表内容)。"""
    t = elf.e.get_section_by_name('.text')
    if not t:
        return []
    code = elf.read(func_addr, limit * 4)
    md = Cs(CS_ARCH_ARM64, CS_MODE_ARM); md.detail = True
    out = []
    page = None
    page_at = 0
    for ins in md.disasm(code, func_addr):
        if ins.mnemonic == 'adrp':
            page = ins.operands[1].imm
            page_at = ins.address
        elif ins.mnemonic == 'add' and page is not None and len(ins.operands) == 3:
            op2 = ins.operands[2]
            if op2.type == 2:  # imm
                addr = page + op2.imm
                tab = elf.is_alphabet(addr)
                if tab:
                    out.append((page_at, tab, addr))
        if ins.mnemonic in ('ret', 'br'):
            break
    return out


# ---------------------------------------------------------------- emulator
def emulate_key(elf, start, table_len, stop_syms, debug=False):
    """从 start 开始模拟，直到调用 stop_syms 里的函数，返回该函数第一个参数指针处的数据。"""
    uc = Uc(UC_ARCH_ARM64, UC_MODE_ARM)
    for v, d in elf.segments:
        page = v & ~0xFFF
        try:
            uc.mem_map(page, ((len(d) + (v - page)) + 0xFFF) & ~0xFFF)
        except UcError:
            pass
        uc.mem_write(v, d)
    uc.mem_map(STACK, STACK_SIZE)
    uc.mem_map(SCRATCH, 0x10000)
    uc.mem_map(TLS, 0x1000)
    uc.mem_write(TLS + 0x28, b'\x00' * 8)
    # 假 JNIEnv：x0 指向它，[x0] 指向 vtable，vtable 里所有槽都指向 FAKE_STUB
    uc.mem_map(FAKE_ENV, 0x1000)
    uc.mem_map(FAKE_VT, 0x4000)
    uc.mem_write(FAKE_ENV, FAKE_VT.to_bytes(8, 'little'))
    uc.mem_write(FAKE_VT, FAKE_STUB.to_bytes(8, 'little') * (0x4000 // 8))
    uc.mem_map(FAKE_STR, 0x1000)
    uc.mem_write(FAKE_STR, b'k=v&a=b\x00')

    sp = STACK + STACK_SIZE - 0x100
    fp = sp - 0x200
    for reg, val in ((UC_ARM64_REG_SP, sp), (UC_ARM64_REG_X29, fp),
                     (UC_ARM64_REG_TPIDR_EL0, TLS),
                     (UC_ARM64_REG_X0, FAKE_ENV), (UC_ARM64_REG_X1, FAKE_STR),
                     (UC_ARM64_REG_X2, FAKE_STR), (UC_ARM64_REG_X3, 0)):
        uc.reg_write(reg, val)

    stop_addrs = {elf.funcs[n]: n for n in stop_syms if n in elf.funcs}
    state = {'done': False, 'key': None, 'why': None, 'steps': 0}
    heap = [SCRATCH]

    def hook(uc, address, size, _):
        state['steps'] += 1
        if address in stop_addrs:
            name = stop_addrs[address]
            try:
                p1 = uc.reg_read(UC_ARM64_REG_X1)
                n = 8 if '3des' not in name else 16
                key = bytes(uc.mem_read(p1, n))
            except UcError:
                key = None
            state.update(done=True, key=key, why=name)
            uc.emu_stop()
            return
        name = elf.plt.get(address)
        if name and name in stop_syms:
            try:
                p1 = uc.reg_read(UC_ARM64_REG_X1)
                n = 8 if '3des' not in name else 16
                key = bytes(uc.mem_read(p1, n))
            except UcError:
                key = None
            state.update(done=True, key=key, why=name)
            uc.emu_stop()
            return
        if name:
            ret = uc.reg_read(UC_ARM64_REG_LR)
            x0 = uc.reg_read(UC_ARM64_REG_X0)
            x1 = uc.reg_read(UC_ARM64_REG_X1)
            if 'strlen' in name:
                try:
                    s = bytes(uc.mem_read(x0, 200)).split(b'\x00')[0]
                    val = len(s)
                except UcError:
                    val = table_len
                uc.reg_write(UC_ARM64_REG_X0, val)
            elif name.startswith('malloc') or name == 'calloc':
                p = heap[0]; heap[0] += 0x1000
                uc.reg_write(UC_ARM64_REG_X0, p)
            elif name.startswith('__memcpy') or name == 'memcpy':
                try:
                    n = uc.reg_read(UC_ARM64_REG_X2)
                    uc.mem_write(x0, bytes(uc.mem_read(x1, n)))
                except UcError:
                    pass
                uc.reg_write(UC_ARM64_REG_X0, x0)
            elif name.startswith('memset'):
                uc.reg_write(UC_ARM64_REG_X0, x0)
            else:
                uc.reg_write(UC_ARM64_REG_X0, 0)
            uc.reg_write(UC_ARM64_REG_PC, ret)
            return 0
        # blr：JNIEnv 虚调用，直接当返回 0 处理，跳过
        try:
            ins = next(Cs(CS_ARCH_ARM64, CS_MODE_ARM).disasm(
                bytes(uc.mem_read(address, 4)), address))
            if ins.mnemonic == 'blr':
                uc.reg_write(UC_ARM64_REG_X0, 0)
                uc.reg_write(UC_ARM64_REG_PC, address + 4)
                return
        except Exception:
            pass
        if debug and state['steps'] < 80:
            try:
                ins = next(Cs(CS_ARCH_ARM64, CS_MODE_ARM).disasm(
                    bytes(uc.mem_read(address, 4)), address))
                print(f'    {address:06x} {ins.mnemonic} {ins.op_str}')
            except Exception:
                pass

    def on_fetch(uc, access, address, size, value, _):
        # JNIEnv 的虚函数调用落到这里：当返回 0，直接回到 LR
        if address == FAKE_STUB:
            uc.reg_write(UC_ARM64_REG_X0, 0)
            uc.reg_write(UC_ARM64_REG_PC, uc.reg_read(UC_ARM64_REG_LR))
            return True
        return False

    import unicorn as _u
    uc.hook_add(_u.UC_HOOK_CODE, hook)
    uc.hook_add(_u.UC_HOOK_MEM_FETCH_UNMAPPED, on_fetch)
    try:
        uc.emu_start(start, 0, count=4000)
    except UcError as e:
        state['why'] = state['why'] or f'emu error {e}'
    return state


# ---------------------------------------------------------------- verify
def try_decrypt(key, payload):
    from Crypto.Cipher import DES
    s = payload.strip()
    i = s.find('dddata=')
    if i >= 0:
        s = s[i + 7:].split('&')[0]
    import urllib.parse
    s = urllib.parse.unquote(s.replace(' ', '+'))
    s += '=' * (-len(s) % 4)
    try:
        raw = base64.b64decode(s)
    except Exception:
        return None
    if len(raw) % 8:
        return None
    pt = DES.new(key, DES.MODE_ECB).decrypt(raw)
    pad = pt[-1]
    if 1 <= pad <= 8 and pt[-pad:] == bytes([pad]) * pad:
        try:
            return pt[:-pad].decode('utf-8')
        except UnicodeDecodeError:
            return None
    return None


# ---------------------------------------------------------------- main
def analyze_elf(data, name, payload=None, debug=False):
    try:
        elf = Elf(data, name)
    except Exception as e:
        print(f'  [!] 不是有效 ELF: {e}')
        return []
    encs = [(n, a) for n, a in elf.funcs.items()
            if n.startswith('Java_') and n.endswith('_Encrypt')]
    if not encs:
        return []
    found = []
    for fn, addr in encs:
        print(f'  [*] {name}: {fn} @ 0x{addr:x}')
        refs = find_alphabet_refs(elf, addr)
        if not refs:
            print('      x 没找到 62 字符字母表引用（可能不是这一版逻辑）')
            continue
        for ref, tab, tab_addr in refs:
            print(f'      表 @0x{tab_addr:x} ({len(tab)} 字符): {tab.decode()[:20]}...')
            for stop in (('gl_des_setkey',), ('gl_3des_set2keys', 'gl_3des_set3keys')):
                st = emulate_key(elf, addr, len(tab), stop, debug)
                if st['key']:
                    k = st['key']
                    print(f'      → 命中 {st["why"]}   key = {k!r}  hex={k.hex()}')
                    if debug:
                        print(f'        ({st["steps"]} 条指令)')
                    if payload:
                        pt = try_decrypt(k, payload)
                        print(f'        验证: {"成功 -> " + repr(pt[:60]) if pt else "填充校验失败"}')
                    found.append((name, k, st['why']))
                    break
    return found


def iter_sos(path):
    if path.lower().endswith('.apk') or zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            names = [n for n in z.namelist() if n.endswith('.so')]
            # assets/libs 下的优先（这类 so 不在 lib/ 里）
            names.sort(key=lambda n: (0 if 'assets/' in n else 1, n))
            for n in names:
                d = z.read(n)
                if d[:4] == b'\x7fELF':
                    yield n, d
    else:
        with open(path, 'rb') as f:
            yield os.path.basename(path), f.read()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--so', help='单个 .so')
    ap.add_argument('--apk', help='APK / zip')
    ap.add_argument('-d', '--data', help='一条 dddata 或响应密文，用于验证')
    ap.add_argument('--debug', action='store_true')
    a = ap.parse_args()

    target = a.so or a.apk
    if not target:
        ap.error('需要 --so 或 --apk')
    payload = a.data
    if payload and os.path.isfile(payload):
        payload = open(payload, encoding='utf-8', errors='ignore').read()

    hits = []
    for name, data in iter_sos(target):
        hits += analyze_elf(data, name, payload, a.debug)

    print()
    if hits:
        print('结果：')
        for name, k, why in hits:
            print(f'  {k.decode(errors="replace")!r:14s} {k.hex()}   来自 {name} ({why})')
        if len({k for _, k, _ in hits}) > 1:
            print('  说明：多个库各有一把钥匙，按调用方/域名区分，不是同一个。')
    else:
        print('没抠到密钥。看 --debug 输出或改用 Frida（见指南第 3 节）。')
        sys.exit(1)


if __name__ == '__main__':
    main()
#（注：内容由AI生成）

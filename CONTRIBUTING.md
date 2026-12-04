# 仓库维护纪律

这个仓库是「壁纸多多接口探测 + 后续薄桥接」的工作仓库。目标是：文档可追溯、数据可复核、工具可重跑、大文件不污染仓库。

## 1. 目录职责

| 目录/文件 | 放什么 | 不放什么 |
|---|---|---|
| `docs/` | 人读文档、接口说明、验证记录、分类标签清单 | APK、DEX、日志、jadx 产物 |
| `docs/data/` | 小体积 JSON 快照（单文件 < 1 MB） | 抓包原始大文件、二进制 |
| `tools/` | 可复用脚本、依赖清单、工具说明 | 一次性临时脚本、抓包数据 |
| `bridge/` | 薄桥接服务（Node，零依赖）及其测试 | 业务数据、抓包、部署凭据 |
| `web/` | 响应式壁纸站（静态前端 + 零依赖 Node 服务器）及其说明 | 构建产物、截图、抓包、部署凭据 |
| `artifacts/` | APK、DEX dump、解包/反编译产物、jadx、pylibs、抓包 JSON | 任何需要长期入库的源码/文档 |
| 根目录 | `README.md`、`CLAUDE.md`、`CONTRIBUTING.md`、`.gitignore` | 其余文件一律归位 |

- `artifacts/`、`probe/` 已在 `.gitignore`；**永远不要提交** APK/DEX/jadx/pylibs/大日志。
- 单文件超过 **5 MB** 且不是源码/文档的，必须放 `artifacts/`。

## 2. 文档纪律

- 一次只写一个主题；跨主题用相对链接，不复制大段内容。
- 每篇接口/逆向文档必须写清：
  - 抓取/验证日期（绝对日期，如 `2026-12-04`）；
  - 客户端版本（如 `7.4.3.0` / versionCode）或 DEX dump 来源；
  - 哪些是**线上实测**，哪些是**静态推断**（不要混在一起）。
- 新增文档后，必须加入 `docs/README.md` 索引。
- 修改接口结论时，同步更新：
  1. 对应接口文档；
  2. `docs/壁纸多多-APK验证记录.md`（如果有新的验证）；
  3. `docs/data/` 快照（如果数据变了）。
- 文档里的链接必须是相对路径，且能打开（`tools/check_repo.py` 会检查）。

## 3. 数据纪律

- `docs/data/*.json` 必须包含 `generated_at`、`source`、`summary` 三个顶层字段。
- 服务端返回的浮点 id（如热门引用的 `1241.0`）要归一化为 int，同时保留 `raw_id` 以便追溯。
- 标签数据要保留 `hidden` / `is_all` 标记；专题数据要保留 `class_id` / `labels` 映射。
- **不要手改生成的数据**。要么用脚本重新生成，要么在文档里写清生成命令/来源。
- 数据快照超过 1 MB 时，放 `artifacts/` 并在 `docs/data/README.md` 写生成方法。

## 4. 工具纪律

- 优先 Python 3 标准库；需要第三方依赖时写入 `tools/requirements.txt`，并在 `tools/README.md` 写用法。
- 脚本不要写死本机绝对路径；路径通过参数传入。文档里的本机示例可以例外，但要标注。
- 探测类脚本默认只读；**禁止**调用 `delete*`、`buy*`、`pay*`、`log*`、`add*`、`remove*`、`set*`、`update*` 等可能有副作用的 `type`。
- 解析下载/解包文件（APK/DEX/so）时，用 `python -I` 运行，避免从当前目录加载到不可信模块。
- 交付前至少做：
  - `python -I -m py_compile tools/*.py`；
  - 用真实样本跑一次主路径；
  - 需要外部依赖的，写清安装方式。

## 5. 大文件 / 产物纪律

- `artifacts/` 建议按来源分目录：`apk/`、`probe/`、`pylibs/`。
- 临时文件用 `artifacts/tmp_*`，用完删除；不要留在根目录或 `docs/`。
- APK/DEX 是不可信输入；不要从解包目录里直接运行解释器或构建工具。
- 保留 APK 的版本、大小、SHA-256，便于复现；不要只留一个文件名。

## 6. 完成定义（Definition of Done）

一次改动要同时满足：

- [ ] 线上接口用最小参数复测过（如果改的是接口结论）。
- [ ] `docs/data/` 快照与线上数量对得上，或已注明差异原因。
- [ ] 文档、`docs/README.md`、验证记录已同步。
- [ ] `python tools/check_repo.py` 通过。
- [ ] 相关脚本 `py_compile` / `node --check` 通过，并用真实样本跑过。
- [ ] 改到桥接时，`node --test bridge/server.test.js` 通过；改到 `web/` 时，`node --test "web/*.test.js"` 通过。
- [ ] 改到 `web/` 时，`node web/server.js` 能启动，桌面与 390px 手机宽度都能正常浏览；`check_repo.py` 会检查 `web/` 的 Node 语法。
- [ ] 没有新增根目录杂物；没有 >5 MB 文件跑到 `artifacts/` 之外。
- [ ] 没有密钥、token、Cookie、个人信息进入文档或提交。
- [ ] 没有调用有副作用的接口。

## 7. 禁止事项

- 禁止把 APK、DEX、jadx、pylibs、抓包大文件放进 `docs/` 或根目录。
- 禁止在没有实际输出的情况下声称「已验证/已通过」。
- 禁止把 `native_des=1` 或客户端公共参数加进桥接层（桥接保持无状态透传）。
- 禁止在桥接层对请求参数或响应做「加工」——除非用户明确要求。
- 禁止提交任何真实用户 token、Cookie、手机号、设备标识。

## 8. Git（如果后续启用）

当前目录尚未 `git init`。如果启用：

- 小步提交，一次提交只做一件事（文档/数据/工具可分开）。
- 提交前跑 `python tools/check_repo.py`。
- 不要把 `artifacts/`、`probe/`、`__pycache__/` 加入暂存区。
- 不要 force push 共享分支；不要提交 `.env`、密钥、抓包凭据。

## 9. 快速自检

```bash
python tools/check_repo.py
node --test "bridge/*.test.js" "web/*.test.js"
```

检查项：目录/索引、Markdown 链接、数据 JSON 顶层字段、大文件、`.gitignore`、Python/Node 脚本语法。

本仓库使用版本化的 pre-commit hook：

```bash
git config core.hooksPath tools/git-hooks
```

之后每次 `git commit` 会自动跑 `check_repo.py`；紧急跳过用：

```bash
SKIP_REPO_CHECK=1 git commit ...
```

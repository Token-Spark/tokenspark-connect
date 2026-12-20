# ROADMAP · tokenspark-connect

> 目标：让不懂技术的智能体用户「装完就能用」——检测本地客户端、一键写入、可解释失败、可一键还原。
> 本文件是开发节奏与验收口径的唯一来源；每阶段的实测结论写进 `VERIFICATION.md`。
> 最近更新：2026-12-19（0.1.4 / P0 启动）

## 0. 版本节奏

| 版本 | 阶段 | 主题 | 出口标准 |
|---|---|---|---|
| 0.1.4 | P0 | 配置归属与事务地基 | 只碰四类键；多文件写有崩溃恢复；首写永久备份；环境变量冲突可诊断；TOML 结构化写入 |
| 0.1.5 | P1 | WorkBuddy 双版本 + MCP + 三端路径 | 国内外双版本都能探测并写入；MCP 服务器可一键注册；macOS/Windows/Linux 路径表有测试覆盖 |
| 0.1.6 | P2 | 深链接一键导入 | `tokenspark-connect://v1/import` 可解析并写入；官网按钮协议文档与后端接口约定 |
| 0.2.0 | P3 | ChatGPT 桌面真一键 + 自动更新 | 检测到 ChatGPT 桌面（=Codex 桌面）走 Codex 配置；更新检查与签名校验可用 |

## 1. 能力边界（先立规矩，再写代码）

「真一键」= 用户点一次，包含写入与校验，不需要再手动编辑任何文件。
「需用户动作」= 必须由人在客户端界面里点，我们只能把字段准备好。

| 客户端 | 检测 | 一键写入 | 我们还必须承认的边界 |
|---|---|---|---|
| Claude Code | 真一键 | 真一键 | 新开终端/会话才生效；Key 明文进 `settings.json` |
| Codex CLI | 真一键 | 真一键 | 新开终端才生效；`auth.json` 只读不碰 |
| WorkBuddy（国内版 `~/.workbuddy`） | 真一键 | 真一键 | 需完全退出（含托盘）重启；热加载未验证，文案按需重启 |
| WorkBuddy（国际版 `~/.workbuddy-ai`） | P1 | P1 | 同上 |
| WorkBuddy MCP | P1 | P1 | 需重启 |
| ChatGPT 网页版 | 恒可用 | **不做** | 只能 MCP connector：公网 HTTPS + 网页里手填 4 个字段 |
| ChatGPT 桌面版（内置 Codex） | 真一键 | 真一键（P3-1 已落地） | 与 Codex 共用 `~/.codex/config.toml`；需完全退出重启；真机下拉列表未验证 |
| Claude Desktop | 不在本路线图 | 不做 | MSIX/标准安装分支多，等 P3 之后再评估 |

**绝不做的三件事**：不把「写盘成功」说成「已接入」（必须有鉴权探针证据）；不碰用户自己的键；不在没有备份的情况下改任何文件。

## 2. P0 · 配置归属与事务地基（0.1.4，约 3 人日）

### P0-1 所有权模型
- **目标**：定义「四类键」（请求地址 / 鉴权 / 模型 / 协议）的归属表，写入时只改这些键，切换时只删「上一家带进来且值未被用户改过」的残留。
- **验收标准**：① 用户自定义键（如 Claude 的 `permissions`、`hooks`、`statusLine`）写入前后逐字节不变；② 从 TokenSpark 切到别家后，只清除我们写过的键；③ 有单测覆盖 residue 判定三分支（值未变/值被改/键不存在）。
- **涉及文件**：`core/ownership.js`（新增）、`core/adapters/claude-code.js`、`core/adapters/codex.js`、`core/adapters/workbuddy.js`。
- **测试要求**：`tests/ownership.test.js` 覆盖 Claude/Codex/WorkBuddy 三套归属表；适配器测试断言「无关键零改动」。
- **人日**：1

### P0-2 结构化 TOML 写入
- **目标**：Codex `config.toml` 不再用正则替换顶层键，改为定位 `[model_providers.tokenspark]` 表区间做行级补丁，保留用户注释与表内其它键。
- **验收标准**：① 含多行字符串、内联表、注释的 TOML 写入后，`@iarna/toml` 解析结果与预期一致；② 用户其它 provider 段逐字节不变；③ 幂等（连写两次字节相同）。
- **涉及文件**：`core/toml-patch.js`（新增）、`core/adapters/codex.js`。
- **测试要求**：`tests/toml-patch.test.js` 覆盖空文件、只有顶层键、已有 `[model_providers.tokenspark]`、多个 provider 段、CRLF。
- **人日**：0.75

### P0-3 事务日志与崩溃恢复
- **目标**：多文件写入前写 `pending.json`（含前后 hash 与临时文件路径），启动时 `settle()` 判定前滚或放弃，避免「半套配置」。
- **验收标准**：① 模拟写第二个文件时进程被杀，下次启动能判定并前滚或回退；② 外部已改动时标 `conflict`，不覆盖；③ `pending.json` 权限 0600 且不含 Key。
- **涉及文件**：`core/journal.js`（新增）、`core/manager.js`。
- **测试要求**：`tests/journal.test.js` 覆盖前滚、放弃、冲突、正常清理四条路径。
- **人日**：1

### P0-4 首写永久备份
- **目标**：每个配置文件在「第一次被我们修改之前」留一份永久备份，永不被轮转清理。
- **验收标准**：① 同一文件第二次写入不再新建首写备份；② 首写备份 hash 与当时原文件一致；③ 轮转备份上限仍为 10 份且不删首写目录。
- **涉及文件**：`core/backup.js`（新增）、`core/manager.js`。
- **测试要求**：`tests/backup.test.js`。
- **人日**：0.5

### P0-5 环境变量冲突扫描
- **目标**：扫描 shell dotfiles 与 Windows 用户环境变量，找出会覆盖我们写入值的高优先级变量（如 `ANTHROPIC_BASE_URL`、`ANTHROPIC_API_KEY`、`OPENAI_BASE_URL`），在检测结果里给可解释提示。
- **验收标准**：① 命中时状态进 `conflict` 并列出变量名与来源文件；② 值只显示前 4 位；③ 只读不写，不改任何 dotfile。
- **涉及文件**：`core/env-checker.js`（新增）、`core/manager.js`、`core/i18n.js`。
- **测试要求**：`tests/env-checker.test.js`（临时 HOME 造 `~/.zshrc`、`~/.bashrc`）。
- **人日**：0.75

### P0-6 状态机扩展
- **目标**：新增 `conflict` 与 `needs_restart` 两个状态，`tokenspark_pending` 收敛为 `needs_restart` 的语义别名，避免 UI 出现两套说法。
- **验收标准**：① 八态在中文/英文文案表齐全；② 旧状态值仍能被 GUI 识别（向后兼容映射）；③ 状态判定表有单测。
- **涉及文件**：`core/constants.js`、`core/i18n.js`、`core/adapters/*.js`、`src/renderer`。
- **测试要求**：`tests/states.test.js`。
- **人日**：0.5

**P0 出口**：`npm test` / `npm run typecheck` / `npm run build` 全绿，版本号升到 0.1.4，出验证报告与源码 zip。

## 3. P1 · WorkBuddy 双版本 + MCP + 三端路径（0.1.5，约 3 人日）

| 任务 | 目标 | 验收标准 | 人日 |
|---|---|---|---|
| P1-1 双版本探测 | 国内 `~/.workbuddy` 与国际 `~/.workbuddy-ai` 分别探测、分别写入，支持 `WORKBUDDY_CONFIG_DIR` / `WORKBUDDY_AI_CONFIG_DIR` 覆盖 | 两个目录同时存在时不串读；测试断言路径末段与版本匹配 | 1 |
| P1-2 三端路径表 | macOS / Windows / Linux（含 XDG）路径集中到 `core/paths.js` 并有表格化测试 | 同一份用例在三个 platform 下断言出正确路径 | 0.5 |
| P1-3 条目归属与 id 冲突 | 我们写入的模型条目带显式归属字段；同名 id 被用户占用时进 `conflict` 而不是覆盖 | 冲突时文件零改动，错误信息给出两个可选处理 | 0.5 |
| P1-4 MCP 注册 | 生成并写入 WorkBuddy 用户级 `mcp.json`，只增改我们的 server，不删用户已有条目 | 已有条目逐字节保留；重复注册幂等 | 1 |

## 4. P2 · 深链接一键导入（0.1.6，约 2 人日）

| 任务 | 目标 | 验收标准 | 人日 |
|---|---|---|---|
| P2-1 协议解析 | `tokenspark-connect://v1/import?resource=provider&app=...&endpoint=...&apiKey=...` 解析 + 安全拒绝清单 | 拒绝非 http(s)、本机地址、`${…}` 展开语法、缺 key；测试覆盖 12 条拒绝规则 | 0.75 |
| P2-2 系统注册 | `app.setAsDefaultProtocolClient` + Linux `.desktop` 带 `MimeType=x-scheme-handler/tokenspark-connect` | 二次启动把链接交给已运行实例 | 0.5 |
| P2-3 官网联动协议 | 约定 `GET /api/connect/link` 返回 `{tokenspark, ccswitch}`，文档化参数与安全要求 | 文档 + 本地 mock 测试 | 0.75 |

## 5. P3 · ChatGPT 桌面 + 自动更新（0.2.0，约 3 人日）

| 任务 | 目标 | 验收标准 | 人日 |
|---|---|---|---|
| P3-1 ChatGPT 桌面探测 | ~~识别更多安装路径~~ **已落地**：命中桌面程序 / Codex CLI / 配置目录即认定可写 | 复用 Codex 的 TOML 构建，加 `[features] api_key_model_discovery=true`，UI 标「需重启桌面」；单测覆盖合并写入与归属还原 | 1 |
| P3-2 自动更新 | `electron-updater` + 自有 `latest.json`，签名与 SHA-256 校验 | 校验失败拒绝安装；文档写清证书与发布流程 | 1.5 |
| P3-3 口径修正 | **已落地**：Codex 与 ChatGPT 桌面端合并为一张卡一个主按钮（共用 config.toml），网页版 MCP 降为次要入口 | 文案与 README 同步，不留旧口径；CLI 仍保留两个 clientId 别名 | 0.5 |

## 6. 不做 / 暂缓

| 项 | 原因 |
|---|---|
| 本地兼容代理（127.0.0.1 转发） | 收益只在「客户端只支持一种协议」时成立，但带来 Key 经本地端口与浏览器滥用风险；需要 `Origin` 拒绝 + Host 校验一整套护栏，单独立项 |
| 迁 Tauri | 会丢掉 Windows 10 老机器与 RHEL 系 Linux 的兼容性（WebView2 / WebKitGTK 依赖），且要重写 4 个适配器与全部测试 |
| Claude Desktop 写入 | MSIX 与多 profile 分支复杂，先观察需求 |

## 7. 每阶段固定动作

1. 先写测试，再改实现；红则当场修，不带红灯往下写。
2. `npm test` + `npm run typecheck` + `npm run build` 全绿才提交。
3. 语义化前缀：`feat(p0):` / `test(p0):` / `fix(...):` / `docs(...):`。
4. 每阶段结束 push 到 `git@github.com:Token-Spark/tokenspark-connect.git` main，报 commit SHA。
5. 更新 `VERIFICATION.md`（实测依据 + 做不到的部分 + 未验证项）与源码 zip 的 SHA-256。

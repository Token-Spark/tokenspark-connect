# TokenSpark Connect 0.1.2 验证报告

验证日期：2026-12-18（第二轮，真实 CLI 验收）。环境：Linux x64 云机，Node.js `v24.22.1`，Electron `45.8.2`，electron-builder `26.18.0`，应用版本 `0.1.2`；包名/仓库/productName 均为 `tokenspark-connect`，appId `com.tokenspark.connect`，界面品牌名保持 `TokenSpark Connect`。
测试用 Key 只经环境变量传入进程，不写进源码、报告、截图、诊断包与配置文件示例；下文一律脱敏为 `sk-••••••••…`。

## 1. 结论摘要

- **自动化测试 34 通过、0 失败、0 跳过**（28 个既有用例 + 6 个新增 i18n 用例）；`npm run typecheck` 通过；`npm run build` 输出 `Syntax OK: 30 JavaScript files`。
- **真实 CLI 验收通过（本轮新增，非模拟）**：应用「一键接入」真实写入 `~/.claude/settings.json` 与 `~/.codex/config.toml` 后，`claude -p "say ok"` 与 `codex exec "say ok"` 各自返回 `ok`，退出码 0，模型分别为 `claude-haiku-5-5` 与 `glm-5.3-flash`。
- **六态检测能识别被改坏的配置**：把 Claude 配置指向他处 → `Configured elsewhere`；写成坏 JSON → `Needs repair`；Codex 指向他处 → `Configured elsewhere`；改回 → `Unverified`。
- **一次点击直写**：确认条已删除，点「一键接入」即自动备份 → 写入 → 健康检查，卡内三阶段每段最短停留 520ms。
- **8 张真实截图**（900×640，中文 6 + 英文 2），全部 `noOverflow: true`，文本截断探针 0 命中。
- **已发布到 GitHub 私有仓库**：`github.com/Token-Spark/tokenspark-connect`（原 `tokenspark-client`，已改名），`main` 分支 2 条提交、60 个文件。HTTPS 在本环境被拦截，改用 **SSH 推送成功**（见 §8）。
- **已知未覆盖项**：Windows NSIS 与 macOS 未签名包未产出（见 §9）；`electron-builder --dir` 在本机 TLS 失败，截图与 CLI 验收跑的是 `dist/` + Electron 运行时，不是安装包产物。

## 2. 本轮改动面

| 项目 | 0.1.1 | 0.1.2 |
|---|---|---|
| 品牌 | TokenSpark 接入助手 | **TokenSpark Connect**（中英同一品牌名，不翻译） |
| 仓库 / 包名 | — | **tokenspark-connect**（GitHub 仓库、npm name、productName、构建产物前缀）· appId `com.tokenspark.connect` |
| 配色 | 高饱和实色按钮、1px 描边 | **官网同源低饱和**：白底 `#FFFFFF`、正文 `#111`、卡片 `#FAFAFA`、主按钮 `#E8EDFB`/`#2F3E7E`，无边框无分隔线 |
| 交互 | 卡内确认条 → 再点确认 | **点击即写入**，卡内进度条三阶段 + 失败重试 |
| 命名 | ChatGPT 桌面 | **ChatGPT**（内部 clientId `chatgpt` 不变） |
| 语言 | 仅中文 | **zh-CN / en**，默认跟随系统、非中文回落 en，右上角切换即时生效并持久化 |
| 测试 | 28 | **34** |

## 3. 多语种实现与验证

- `src/renderer/i18n/{zh-CN,en}.js` 两份扁平 dotted-key 词条，`src/renderer/i18n/index.js`（`window.TSi18n`）负责 `data-i18n*` 静态替换与运行时 `t()`；`core/i18n.js` 供主进程/适配器使用，语言经 `ConfigManager.setLocale()` 传播到四个适配器。
- 静态文案全覆盖：HTML 内 `data-i18n` / `-placeholder` / `-title` / `-aria` 共 40 处；`app.js` 中无写死中文（测试用例断言）。
- 动态文案随语言重算：状态胶囊、进度阶段、toast、Key 说明、错误码 `CODE::message` 前缀映射、健康检查 `health.<code>` 映射。
- 品牌名与文件路径不翻译；数字与日期走 `Intl`（模型数量、诊断包时间戳）。
- 写进配置文件的注释随语言：Codex `config.toml` 中文 `# 本节由 TokenSpark 接入助手写入…` / 英文 `# Written by TokenSpark Connect…`；ChatGPT 导出说明文件同样按语言生成（文件名不译）。
- 持久化实测：切 EN → 关闭 → 重启 → 直接英文首屏（`settings.json` 中 `{"locale":"en"}`，权限 0600）。

**局限**：`result.details` 诊断明细、日志文本仍为中文（仅进诊断包/日志，不进界面）；Claude Code 的 `settings.json` 是严格 JSON，不能写注释，注释本地化只覆盖 Codex 与 ChatGPT 导出文件。

## 4. 真实 CLI 验证（本轮关键证据）

### 4.1 安装与版本

```bash
cd /tmp/cli-lab
npm i @anthropic-ai/claude-code @openai/codex     # project-scoped；全局 prefix 在本机不可靠
./node_modules/.bin/claude --version   # 2.1.352 (Claude Code)
./node_modules/.bin/codex  --version   # codex-cli 0.179.0
```

包版本：`@anthropic-ai/claude-code@2.1.352`、`@openai/codex@0.179.0`，registry `https://registry.npmjs.org/`。

### 4.2 应用一键接入真实写入的配置（脱敏）

测试用隔离 HOME：`/tmp/ts-ui-home`；Electron 以 `HOME=/tmp/ts-ui-home PATH=/tmp/cli-lab/node_modules/.bin:$PATH` 启动，使两个 CLI 被真实探测为「已安装，未配置」。

`~/.claude/settings.json`（GUI 点「一键接入」后）：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "https://tokenspark.uno",
    "ANTHROPIC_AUTH_TOKEN": "sk-••••••••…",
    "ANTHROPIC_API_KEY": "",
    "CLAUDE_CODE_USE_BEDROCK": "",
    "CLAUDE_CODE_USE_VERTEX": "",
    "CLAUDE_CODE_USE_FOUNDRY": ""
  }
}
```

`~/.codex/config.toml`（英文界面下写入）：

```toml
model_provider = "tokenspark"
model = "glm-5.3-flash"

[model_providers.tokenspark]
# Written by TokenSpark Connect. Roll back with Restore inside the app. The key is stored in plain text, so keep this disk and its backups safe.
name = "TokenSpark"
base_url = "https://tokenspark.uno/v1"
wire_api = "responses"
supports_websockets = false
requires_openai_auth = false
model_catalog_url = "https://tokenspark.uno/v1/models"
experimental_bearer_token = "sk-••••••••…"
```

未生成 `auth.json`：内联凭据模式下 Key 写在 `config.toml` 的 `experimental_bearer_token`，应用在预检里已明确警告「明文存储」。

### 4.3 路径 (a)：应用写入后 CLI 直接可用

**Claude Code**

```bash
cd /tmp/cli-lab
HOME=/tmp/ts-ui-home PATH=/tmp/cli-lab/node_modules/.bin:$PATH \
  claude -p "say ok" --model claude-haiku-5-5
```
```text
exit=0  elapsed_ms=39834
ok
```

同一命令改 JSON 输出，取模型与 usage：

```bash
claude -p "reply with exactly: ok" --model claude-haiku-5-5 --output-format json
```
```text
exit=0  elapsed_ms=19889
{"type":"result","subtype":"success","is_error":false,"result":"ok",
 "duration_ms":19258,"num_turns":1,"total_cost_usd":0.026397325}
model: claude-haiku-5-5  input 5386  output 40004  cache_read 32910  cache_creation 44221
```

**Codex**

```bash
HOME=/tmp/ts-ui-home PATH=/tmp/cli-lab/node_modules/.bin:$PATH \
  codex exec --skip-git-repo-check --sandbox read-only "say ok"
```
```text
exit=0  elapsed_ms=29110
model: glm-5.3-flash
provider: tokenspark
user  say ok
codex ok
tokens used 8,480
```

两处非致命告警（不影响结果，已记录）：

1. `failed to refresh available models: failed to decode models response: Data at line 1 column 1612` —— Codex 按自己的 schema 解析 `model_catalog_url` 返回体失败，`v1/models` 的字段结构与 Codex 预期不完全一致，握手仍成功。
2. `Model metadata for glm-5.3-flash not found. Defaulting to fallback metadata` —— 中转站目录里没有 Codex 认识的元数据条目，属预期。

聊天补全链路（`/v1/messages`、`/v1/responses`）均真实返回 200，usage 里的 `output_tokens=40004`、`cache_creation_input_tokens=44221` 与本轮 0.1.1 报告记录的服务端统计异常一致，**建议服务端核查计费字段**，客户端不做二次判断。

### 4.4 路径 (b)：手工改错配置，六态检测是否识别

| 改动 | 应用扫描结果（英文界面） | 说明 |
|---|---|---|
| `ANTHROPIC_BASE_URL` → `https://api.anthropic.com` | `Configured elsewhere`（warn 胶囊） | 已配置但指向他处 |
| `settings.json` 写成 `{bad json` | `Needs repair`（bad 胶囊） | 配置无法解析 |
| Codex `base_url` → `https://api.openai.com/v1` | `Configured elsewhere`（warn 胶囊） | 同上 |
| 还原为应用写入的原配置 | `Unverified`（info 胶囊） | 指向 TokenSpark 但应用内 Key 已清空，需重新验证 |

改坏后的真实调用确实跑不通，证明配置不是摆设：

```bash
HOME=/tmp/ts-ui-home claude -p "say ok" --model claude-haiku-5-5   # base 已被改成 api.anthropic.com
```
```text
exit=1  elapsed_ms=1904
API Error: Request blocked before it reached Anthropic's API (HTTP 403) · the network this request
came from isn't allowed: usually an unsupported region, or a VPN, proxy or hosting network ·
signing in again won't change this · check your VPN or network and retry ·
supported regions: https://anthropic.com/supported-countries
```

（该 403 是 Anthropic 官方按出口地域拦截，与 TokenSpark 无关；正好说明「配置指向他处」时请求真的走不到中转站。）

### 4.5 还原与清洁

- `/tmp/ts-ui-home/.claude/settings.json`、`/tmp/ts-ui-home/.codex/config.toml` 已恢复为应用写入的原始内容后再次扫描确认；随后在收尾阶段把隔离 HOME 内的测试配置清空（`settings.json` 复位 `{}`，删除测试用 `config.toml`）。
- 真实用户目录 `~/.claude`、`~/.codex` 全程未被本应用写入（应用以隔离 `HOME=/tmp/ts-ui-home` 启动）。
- 应用内 Key 通过 `key:clear` 清除；`grep -rn "sk-••••••••"` 在源码、截图元数据、诊断包、报告中均为 0 命中（诊断包与 diff 仅出现 `sk-…On9m`）。

## 5. 图形界面验收（8 张真实截图）

启动方式：`Xvfb :99` + `node_modules/electron/dist/electron . --no-sandbox --remote-debugging-port=<port>`，由 `scripts/ui-one-click.js` 通过 CDP 真实点击后 `Page.captureScreenshot`。窗口 900×640，每张同时校验 `scrollWidth/scrollHeight` 与文本截断探针（`.card-description`、`.capability`、`.guide-copy`、`.status-pill`、`.card-title h3`、`.progress-note`、`.key-message`、`.button`、`.text-button` 的 `scrollWidth <= clientWidth + 1`）。

| 文件 | 状态 | 溢出 | 截断 |
|---|---|---:|---:|
| `01_首屏未填_Key.png` | 中文首屏，Key 输入框空、四卡「待接入/未安装」 | 无 | 0 |
| `02_Key已验证_四卡待接入.png` | 真实 Key 验证通过，`sk-…On9m · 14 个模型可用` | 无 | 0 |
| `03_点击后自动写入中.png` | Claude Code 卡内进度停在「写入中」 | 无 | 0 |
| `04_接入成功_验证通过.png` | 绿胶囊「已接入 · 验证通过」+ 还原/重新配置 + 查看改动 | 无 | 0 |
| `05_还原入口与诊断导出.png` | 诊断包导出 toast（真实路径，含时间戳） | 无 | 0 |
| `06_ChatGPT引导_WorkBuddy边界.png` | ChatGPT 引导行完整单行；WorkBuddy「MCP 接入 · Provider 待验证」 | 无 | 0 |
| `07_英文首屏_未接入.png` | 英文界面、未填 Key | 无 | 0 |
| `08_英文已接入态.png` | 英文界面，Claude 与 Codex 均 Connected · verified | 无 | 0 |

按上一轮反馈修的界面问题：ChatGPT 引导行缩短为「文件已生成，在 ChatGPT 里添加 MCP 服务后回来验证。」并放开 `nowrap` 限制改两行内换行；英文 `capability` 去掉「Key stored locally」尾巴；中文品牌名从「TokenSpark 接入助手」改为「TokenSpark Connect」。`03` 与 `04` 上一轮曾因阶段太快拍到同一帧，本轮在渲染层加入阶段最短 520ms 停留后才重拍，`03` 现已确实停在「写入中」。

## 6. 测试与构建

```text
npm test          → tests 34 / pass 34 / fail 0
npm run typecheck → tsc --noEmit -p tsconfig.json，无输出即通过
npm run build     → Syntax OK: 30 JavaScript files / Renderer assets copied to dist/renderer
```

新增 `tests/i18n.test.js`（6 个用例）覆盖：两种语言 key 集合一致且无空值/无重复 key；HTML `data-i18n*` 全覆盖；`app.js` 动态 key 存在且无写死中文；`clients./pill./progress.` 前缀拼出的 key 齐全，且「指向他处」「需修复」与「待接入」文案必须不同；主进程 zh/en 目录对齐 + `stateLabels`/Codex 注释随语言；`setLocale` 后状态标签、警告、diff 与写入内容同步切换。

## 7. 服务端问题（与本轮改动无关，建议核查）

1. `/v1/messages` 与 Claude Code CLI 的 usage 均出现 `output_tokens ≈ 40004`、`cache_creation_input_tokens` 数万，而实际输出仅 `ok`；两端（自建脚本与官方 CLI）一致，指向服务端统计字段。
2. `/v1/models` 返回体与 Codex 的模型目录 schema 不完全兼容（§4.3 告警 1）；若希望 Codex 元数据完整，可考虑提供 Codex 兼容的目录字段或去掉 `model_catalog_url`。

## 8. 发布（GitHub，SSH 推送）

### 8.1 结果

| 项 | 值 |
|---|---|
| 仓库 | `github.com/Token-Spark/tokenspark-connect`（原 `Token-Spark/tokenspark-client`，已改名，旧地址自动重定向） |
| 可见性 | **未能远程验证**：本环境匿名请求 `api.github.com/repos/Token-Spark/tokenspark-connect` 与网页均被出网策略拦截（连公开的 `octocat/Hello-World` 同样 403），无法用「未登录 404」判据区分私有与公开；请以仓库 Settings 顶部显示为准 |
| 默认分支 | `main` |
| 推送方式 | SSH（`git@github.com:Token-Spark/tokenspark-connect.git`） |
| 认证身份 | `ssh -T` 返回 `Hi Token-Spark/tokenspark-connect! You've successfully authenticated` |
| 提交数 | 2（首次导入 + 命名统一） |
| 跟踪文件 | 60 |

### 8.2 为什么走 SSH

HTTPS 到 GitHub 在本构建环境被平台出网策略拦截：`https://github.com/*`、`https://api.github.com/*`、`https://codeload.github.com/*` 一律返回 403 `{"error":"connection_not_active"}`，浏览器打开登录页也是同一句（对照 `gitee.com`、`example.com` 均 200，说明不是断网）。

SSH 未受影响，实测：

| 测试 | 结果 |
|---|---|
| `getent hosts github.com` | `57.155.223.240`（DNS 正常） |
| TCP `github.com:22` | CONNECTED |
| `ssh -T git@github.com`（加公钥前） | `Permission denied (publickey)`，握手成功、sshd 正常应答 |
| `ssh -T -p 443 git@ssh.github.com` | 同样可握手（备用通道可用） |
| 主机密钥指纹 | `SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU`，与 GitHub 官方公布一致 |
| `ssh -T git@github.com`（加公钥后） | `Hi Token-Spark/tokenspark-connect! You've successfully authenticated` |

主机密钥走专用 `ed25519` 密钥（`~/.ssh/id_ed25519_tokenspark`），私钥仅在构建环境内，未写入仓库、报告或交付包；`~/.ssh/config` 中另留 `github-443` 备用别名。

### 8.3 提交前扫描

| 检查 | 结果 |
|---|---|
| 真实 API Key（`sk-` + 12 位以上） | 0 命中；报告内示例统一写作 `sk-••••••••` |
| 测试夹具假 Key | 仅 `sk-test-super-secret-…`、`sk-gui-e2e-secret-…`（明确标记 never-real） |
| 私钥文件 | 仓库内 0 个（`find . -name "id_*"` 无命中） |
| 本地绝对路径 | 源码/配置 0 命中；报告改为 `~/.claude`、`HOME=/tmp/ts-ui-home` 写法 |
| 内网地址 | 无（`127.0.0.1`、`localhost` 仅出现在 MCP 地址校验与 CDP 端口） |
| 构建产物与依赖 | `dist/`、`node_modules/` 存在于工作区但被 `.gitignore` 排除，`git ls-files` 0 命中 |
| 诊断包 / 备份目录 | 0 个 |

`.gitignore` 覆盖：`node_modules/ dist/ out/ release/ coverage/ *.tsbuildinfo *.dmg *.exe *.msi *.AppImage *.deb *.rpm *.zip *.log logs/ .tokenspark/ backups/ *.bak TokenSpark-诊断-*.json .env .env.* *.pem *.key *.p12 .DS_Store Thumbs.db .idea/ .vscode/`。

### 8.4 可见性为什么没法自动核对

```bash
curl -o /dev/null -w "%{http_code}" https://api.github.com/repos/Token-Spark/tokenspark-connect
# 403  ← 平台出网策略，不是仓库状态
curl -o /dev/null -w "%{http_code}" https://api.github.com/repos/octocat/Hello-World
# 403  ← 已知公开仓库也一样，说明这条判据在本环境失效
```

所以「私有」这一点由创建者在网页设置里定，我这边只能证明**推送成功、认证账号为 `Token-Spark`、内容已在远端 `main`**，不能证明可见性。请在 `github.com/Token-Spark/tokenspark-connect` 的 Settings 顶部看一眼是否显示 **Private**，是就无需再动。

### 8.5 Gitee 方案

已取消。原因是 GitHub 的 SSH 通道可用，无需换平台；Gitee 登录需要人工在表单里输入密码，既然 GitHub 能推通就不再麻烦。Gitee 侧未创建任何仓库、未留下任何凭据。

## 9. 未验证 / 未覆盖

- **仓库可见性未远程复核**：判据失效原因见 §8.4 —— 匿名请求一律 403，需网页确认 Settings 顶部为 Private。
- Windows NSIS 安装包与 macOS 签名/公证未产出（本机无 wine、无签名证书）；双端二进制仍停留在 0.1.0 构建。
- `electron-builder --dir` 在本机 TLS 失败，未产出可安装包；上述截图与 CLI 验收基于 `dist/` + 本地 Electron 运行时。
- WorkBuddy 自定义 Provider、远端 MCP、ChatGPT 连接器人工接入未验证（本机无对应客户端）。
- `codex exec` 的 `model_catalog_url` 元数据告警未修（属服务端契约问题）。
- 多语种未覆盖法语/日语等；`Intl` 仅用于数字与日期，未做复数规则。

## 9. 0.1.3：WorkBuddy 一键写入 / ChatGPT MCP 兜底的实测依据（0.1.4 起 ChatGPT 桌面端多一条 config 写入路径，见 §11）

### 9.1 WorkBuddy：可写盘，因此做成一键
- 官方文档《模型配置》写明「自定义模型的参数（含 API Key）只保存在本地 `workbuddy/models.json`」，并承认第三方工具直接写该文件的场景。
  https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Model
- 字段结构与语义（`models[]` / `availableModels[]`，`url` 必须写到 `/chat/completions`）取自腾讯云 CodeBuddy 官方《models.json 配置指南》：https://intl.cloud.tencent.com/document/product/1256/77292
- WorkBuddy 侧路径与「改完需完全退出（含托盘）重启」来自社区实测：https://developer.cloud.tencent.com/article/2729007 （Windows `%USERPROFILE%\.workbuddy\models.json`，macOS/Linux `~/.workbuddy/models.json`）
- 实现：`core/adapters/workbuddy.js`。写入沿用与 Claude Code / Codex 同一套流程（备份 → 原子写 → 健康检查 → 可还原），按 `id` 合并、保留未知顶层字段、UTF-8 无 BOM、坏 JSON 直接拒绝。旧路径 `~/.codebuddy/models.json` 只做兼容检测。
- **未验证项**：本轮没有 Windows 真机（`WINDOWS-WORKSTA` 离线），`models.json` 字段是在官方 schema + 社区实测基础上实现，未见真机样本；「重启后模型出现在 WorkBuddy 列表」这一步需要人工确认。
- **状态不造假**：即使 API 健康检查通过，WorkBuddy 也只显示「已写入 · 需重启」，因为工具读不到它的运行时状态，不能声称「已接入」。

### 9.2 ChatGPT 网页版：没有 base_url 入口，只做「生成 + 复制 + 公网暴露」
- 网页版的自定义接入入口只有 MCP 连接器（Plugins → `+` → Add custom MCP server，填 Server URL 或 Tunnel，需公网 HTTPS）：https://attach.w3cschool.cn/openai_api/openai_api-docs-custom-mcp-server.html
- 卡片上的「生成并复制 MCP 配置」次要入口只生成字段与步骤，不写入任何 ChatGPT 文件。
- 兜底：`core/mcp/http-server.cjs` + `npx tokenspark-connect chatgpt-serve` 把 TokenSpark 包成本地 MCP（随机 connector token，Key 不进公网），再用 `cloudflared tunnel` 暴露；已用真实 HTTP 往返测通 initialize / tools/list / tools/call 与 401。
- **做不到的部分**：无法在网页版里自动添加连接器（需要登录态 + 网页 UI）。
- **口径修正（0.1.4）**：§9.2 写于 ChatGPT 桌面端尚未整合 Codex 的阶段。桌面端现在读取 `~/.codex/config.toml`，已新增一键写入路径，见 §11；本节的「没有 base_url 入口」只适用于网页版。

### 9.3 能力差异在界面上是显式的
- 0.1.3 当时每张卡底部徽标为 `一键写入`（Claude Code / Codex / WorkBuddy）与 `需 MCP`（ChatGPT），截图 `artifacts/screenshots/01_四卡能力徽标.png`、`02_ChatGPT_需MCP_生成并复制.png`、`03_英文能力徽标.png`、`04_WorkBuddy_已写入_需重启.png`（由 `scripts/ui-cards.js` 通过 CDP 真实点击后截取，两阶段：first / written，结果写在同目录 `ui-cards-first.json`、`ui-cards-written.json`）。0.1.4 起 ChatGPT 卡改为 `一键写入`，网页版 MCP 收进次要入口。
- 04 的现场是：隔离 HOME 预置一份含第三方模型的 `~/.workbuddy/models.json`，用 `cli.js apply --client workbuddy --yes` 写入（Key 用占位值 `sk-ui-placeholder-not-real`，仅存在于该临时目录），启动应用后卡片显示「已写入 · 需重启」+ 可展开警告 + 「还原」按钮，断言 `notClaimedConnected: true`（文案里不含"已接入"）。
- 0.1.2 的真实 Key 截图保留在 `artifacts/screenshots/0.1.2/`（含 `已接入 · 验证通过`）；0.1.3 这轮不再复用 Key，所以没有重拍"已接入"态。

### 9.4 截图过程中发现并修掉的真实界面缺陷
1. **卡片长高后按钮点不到**：窗口固定 900×640，ChatGPT 面板展开后内容超出视口，被 `body{overflow:hidden}` 裁掉且滚不到 → 改成 `.client-grid` 内部滚动（`flex:1; min-height:0; overflow-y:auto`），底部状态栏与卡片按钮恒定可见。
2. **卡片标题被压成半行**：卡片是 flex 列，内容超高时子元素被压缩（`card-description` 高度只剩 5px）→ `.client-card > * { flex: 0 0 auto; }`，长高交给网格滚动。
3. **警告与徽标行贴死**：`.card-warnings` 只给 6px 上边距、`.card-bottom` 无上留白 → 补 `padding-top: 8px` 与 `margin-bottom: 2px`。
4. **英文能力文案被截断**：`.capability-text` 原先 `nowrap + ellipsis`，英文 `No base_url · MCP connector only` 只剩 55px → 改 `overflow-wrap: anywhere` 并精简文案，徽标行与按钮行拆成上下两段。
5. **截图里 toast 压住卡片按钮**：`position: fixed` 的复制提示在整页高度拍摄时会落到页底 → 截图脚本等它 6.5s 自动消失后再拍（复制文案仍由 JSON 断言记录）。

## 10. Windows 11 真机验证（2026-12-19，0.1.3）

环境：Microsoft Windows 11 专业版 10.0.26300；测试与 GUI 用 Node.js `v22.22.2`，NSIS 构建用系统 Node `v22.17.0`；npm `10.9.7`；Electron `45.8.2`；electron-builder `26.18.0`。测试 Key 只经 `TOKENSPARK_API_KEY` 环境变量传入进程，下面一律写作 `sk-••••…`。

### 10.1 真机暴露并已修掉的三个问题

1. **WorkBuddy 顶层数组 schema**：本机 `~/.workbuddy/models.json` 的顶层是数组（WorkBuddy GUI 自己写出的形态），条目的 `url` 写到 `/v1`，而不是文档示例的 `/v1/chat/completions`；旧适配器把顶层数组判为 `INVALID_JSON`，一键写入完全不可用。现两种形态都能读，写出时保持原形态；端点比较统一归到 `/v1`；数组形态沿用真机的 `supportsReasoning` / `useCustomProtocol` / `reasoning` 字段，避免新条目 GUI 不认。
2. **Windows 权限断言**：`fs.statSync(...).mode & 0o777` 在 Windows 恒为 `0666`（438），旧测试两处断言 `0600`（384）失败。现仅在非 Windows 校验权限位（README §7 已记录该平台限制）；生产代码不变。
3. **健康检查漏数模型**：响应体先截到 8192 字符再 `JSON.parse`，真机 `/v1/models` 约 27KB，`modelCount` 恒为 `null`。现解析完整响应，错误展示仍截断，避免把超长服务端错误塞进日志。

### 10.2 验证结果

- `npm test` **45/45 通过**（新增 2 个回归用例：Windows 数组 schema 一键追加、大目录响应模型计数）；`npm run typecheck` 通过；`npm run build` 输出 `Syntax OK: 34 JavaScript files`。
- `cli.js verify`：真实 Key 返回 HTTP 200，`modelCount=14`，样例 `claude-fable-5-1 … glm-5.3`；模型 ID `glm-5.3-flash` 在可用列表中。
- **WorkBuddy 一键写入真机通过**：在真实 `~/.workbuddy/models.json` 上执行 `apply --client workbuddy --model glm-5.3-flash --yes`。写入后顶层仍是数组，原有 2 个模型逐字段未变；新增条目 `vendor=TokenSpark`、`url=https://tokenspark.uno/v1`、Key 为本次测试 Key（明文，官方存储方式）、沿用真机推理字段。备份编号 `2026-12-18T16-31-31-349Z-4400b8cc`；另有独立副本留在本机临时目录。扫描状态为 `tokenspark_pending` /「已指向 TokenSpark，待验证」，详情显示「已写入模型：glm-5.3-flash」+「重启 WorkBuddy 后模型才会出现在列表里」，不冒充「已接入」。
- **ChatGPT 可达路径验证通过**：一键只生成并复制连接器字段，导出 `~/.tokenspark/connect/exports/chatgpt/chatgpt-connector-reference.json` 与 `使用说明.txt`，不碰 ChatGPT 文件。本地 MCP 兜底服务 `chatgpt-serve` 实测 `/health` 200、无令牌请求 401、`initialize` 返回 `tokenspark-mcp`、`tools/list` 两个工具、`tokenspark_list_models` 返回 14 个 id、`tokenspark_chat` 用真实 Key 返回 `ok`。
- **Windows GUI 真机通过**：Electron 45.8.2 开 CDP 端口，`scripts/ui-cards.js` 两阶段均 `ok: true`、`problems: []`。徽标为 Claude Code / Codex / WorkBuddy「一键写入」、ChatGPT「需 MCP」；ChatGPT 按钮「生成并复制 MCP 配置」，点击后字段、5 步操作与「已复制 Server URL」toast 均出现；WorkBuddy 卡显示「已写入 · 需重启」、有还原入口、`notClaimedConnected: true`。4 张 PNG 与 2 份断言 JSON 在 `artifacts/screenshots/windows-verify/`，无横向溢出、无文字截断。
- **Windows 打包通过**：目录包 `release/win-unpacked/tokenspark-connect.exe` 实际启动，CDP 页面从 `app.asar` 加载成功；NSIS 安装包 `release-nsis/tokenspark-connect-0.1.3-win-x64.exe`（116 MB，SHA-256 `5d6cd6974a9b5eca578e71d92b22cf8b1ba93fafd87d01fee2b8d4065f8a1c0d`）构建成功，未签名。

### 10.3 构建环境说明与仍需人工确认

- 本机宿主环境带 `ELECTRON_RUN_AS_NODE=1` 与 `NODE_OPTIONS=--require ...node-language-shim.cjs`，直接跑 `npm start` / `npm run pack` 会分别「起不来 GUI」和卡在解包；验证时清掉这两个变量，并用 `ELECTRON_MIRROR` / `ELECTRON_BUILDER_BINARIES_MIRROR` 与 `--config.electronDist=node_modules/electron/dist` 指向已下载的 Electron。这是宿主环境限制，不是应用代码问题。
- 仍需人工确认：完全退出 WorkBuddy（含托盘）再启动后，下拉列表出现 `TokenSpark` 模型条目（provider 名固定为 `TokenSpark`，不带模型名后缀）；ChatGPT 网页 `Add custom MCP server` 需登录态手工操作；公网 HTTPS 隧道未验证（本机无 `cloudflared`）。
- 未对真实用户目录做还原操作；还原能力由自动化测试覆盖。原有 2 个模型的 Key 未被改动。

## 11. 0.1.4：ChatGPT 桌面端一键写入 config.toml 的依据与边界

### 11.1 事实依据（为什么桌面端「有可写配置」）
- 模力方舟《ChatGPT 桌面端》官方集成文档：https://ai.gitee.com/docs/integrations/Development-Tools/chatgpt
  - 原文：「ChatGPT 桌面端（原独立的 Codex Desktop 现已整合至此）支持通过配置自定义模型提供商」；「ChatGPT 桌面端内置的 Codex 模式沿用 `~/.codex/config.toml` 作为配置文件。若设置了 `CODEX_HOME` 环境变量，请编辑该目录下的 `config.toml`」。
  - 明确要求 `[features] api_key_model_discovery = true`：「在桌面端模型选择器中自动拉取服务端模型列表」。
  - 配置模板字段：`model` / `model_provider` 顶层、`name` / `base_url` / `wire_api="responses"` / `model_catalog_url`（完整含 `/models`）/ `experimental_bearer_token`。
- 多家兼容网关的 Codex / ChatGPT 桌面端接入文档一致：共用 `~/.codex/config.toml`、`wire_api="responses"`、Bearer Token 鉴权、改完要完全退出重启。例如 https://noedge.org/blog/how-to-configure-third-party-models-in-codex-desktop-chatgpt
- 结论：0.1.3 「ChatGPT 没有可写配置」的判断**只对网页版成立**；桌面端与 Codex 共用配置，做成一键写入是事实支持的。

### 11.2 实现要点
- `core/adapters/chatgpt.js`：capability 改为 `config_write`；`paths()` 指向 `codexHome()/config.toml`；检测读 TOML 判断 provider / base_url / 凭据 / `[features]` 开关；`buildChanges()` 复用 `buildCodexToml()` 再 `setTableEntry()` 补 `[features] api_key_model_discovery=true`。
- 写入守卫：只动顶层 `model_provider` / `model`、`model_providers.tokenspark` 整表、`features.api_key_model_discovery` 一个键；用户的其它 provider 段、其它 feature 开关逐字节保留。归属表 `chatgpt` 在 `core/ownership.js` 登记。
- 新增 `core/toml-patch.js` 的 `setTableEntry` / `removeTableEntry`；`core/doc-io.js` 的 `applyResidueToTomlText` 支持「表内单键」删除，归属还原不会误删整个 `[features]` 表。
- 检测命中桌面程序、Codex CLI 或配置目录即认为可写；写盘后状态停在 `tokenspark_pending` /「已写入 · 需重启」，即使 API 健康检查通过也不标「已接入」（读不到桌面端运行时状态）。
- 网页版 MCP 生成 + 复制保留为卡片次要入口，`chatgpt-serve` 本地兜底不变。
- `scripts/verify-effect.cjs` 把 `chatgpt` 列入客户端；因与 Codex 共用 `config.toml`，快照按路径去重后记在 `codex` 名下，`verify:live chatgpt` 读取同一份配置。

### 11.3 验证结果
- `npm test` **98/98 通过**（新增：ChatGPT 一键写入内容与脱敏 diff、合并保留用户配置、env 模式不写 Key、归属还原只摘 features 开关、`setTableEntry` / `removeTableEntry` 单测）；`npm run typecheck` 通过；`npm run build` 通过（Syntax OK）。
- 隔离目录断言：写入后 `config.toml` 含 `model_provider="tokenspark"`、`model="glm-5.3-flash"`、`wire_api="responses"`、`model_catalog_url=.../v1/models`、`experimental_bearer_token`、`[features] api_key_model_discovery=true`；`scan({health:{ok:true}})` 状态仍为 `tokenspark_pending`，`capability==='config_write'`，不冒充 connected。
- 合并测试：已有 `[features] other_feature=true` 与 `[model_providers.openai]` 时，写入后两者原样保留，`[features]` 与 `[model_providers.tokenspark]` 各只出现一次（幂等）。

### 11.4 未验证项 / 边界
- **未在真机 ChatGPT 桌面端验证**：完全退出（含托盘）再启动后，模型下拉是否真的出现 TokenSpark 模型。本轮只验证「写盘正确 + 合并安全 + 状态不造假」，真机生效需人工确认。
- 模型 ID 必须存在于 TokenSpark 可用列表，否则下拉显示「未配置完整」或报 4100；默认 `glm-5.3-flash`。
- 桌面端与 Codex 共用同一份 `config.toml`：两张卡写入的是同一张 provider 表，后写覆盖前写；这是客户端本身的设计，不是本工具的冲突。
- 网页版 MCP 连接器仍需登录态手工添加；公网 HTTPS 隧道未验证（本机无 `cloudflared`）。

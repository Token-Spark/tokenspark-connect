# tokenspark-connect（TokenSpark Connect）

面向科研用户的 Windows / macOS 可视化接入工具：把 `https://tokenspark.uno/v1` 配置到本机智能体，先检测和预览，再备份、写入、验证；所有改动可还原。

**当前版本：0.1.3。不是“支持一切客户端”的壳：Claude Code、Codex、WorkBuddy 都走同一套“备份 → 写入 → 健康检查 → 可还原”一键流程；ChatGPT 没有可写的配置项，只在卡片里标「需 MCP」，一次点击生成并复制连接器字段。**

## 1. 简洁 GUI 与真实截图

默认内容窗口为 900×640，首屏用 2×2 卡片显示 Claude Code、Codex、ChatGPT 和 WorkBuddy。验证 Key 后点击卡片主按钮，配置确认、脱敏 diff、应用与还原均在原卡片内完成，不弹多层配置窗口。

- Claude Code / Codex / WorkBuddy：「一键接入」→ 自动备份 → 写入 → 真实 `/v1/models` 健康检查 → 失败可整文件还原。
- WorkBuddy 只到「已写入 · 需重启」：要完全退出（含托盘）再启动，模型才进下拉列表，工具读不到它的运行时状态，所以不显示成「已接入」。
- ChatGPT：卡片标注「需 MCP」，点一次就生成并复制 Server URL / 传输方式 / 认证方式与 5 步操作；不改 ChatGPT 任何文件，也不假装能一键接入。
- 每张卡底部有能力徽标：`一键写入`（Claude Code / Codex / WorkBuddy）与 `需 MCP`（ChatGPT）。
- 底部提供备份位置、诊断导出和日志入口；诊断与预览不显示完整 Key。

真实 Electron 截图位于 `artifacts/screenshots/`，图注见 `SCREENSHOTS.md`。截图由 `scripts/ui-one-click.js` 在 Linux 打包应用上实际点击并截取，不是设计稿。

## 2. 已实现能力

- **六态检测**：未安装、已安装未配置、已配置指向他处、已指向 TokenSpark 待验、已接入可用、异常需修复。
- **两阶段配置**：预览脱敏 diff → 10 分钟内确认；每客户端仅一个待确认计划，计划单次使用。
- **写入保护**：应用前检查预览基线，外部改动拒绝覆盖；同目录临时文件 + `fsync` + 原子 `rename`；失败回滚。
- **备份还原**：应用前保存原文件和 SHA-256 清单；一键还原最近备份；接入后若又有外部改动，拒绝还原覆盖。
- **真实健康检查**：请求 `GET https://tokenspark.uno/v1/models`。只有 200 才显示 API 可用；401/403、404、429、超时、网络错误分别说明。
- **无 Key dry-run**：检查 Node、URL 与环境变量，不访问网络、不伪造验证成功。
- **Key 安全**：GUI 用 Electron `safeStorage` 加密应用内副本；`basic_text` 或无钥匙串时只保存到内存。CLI 只读 `TOKENSPARK_API_KEY`，不持久化。
- **日志与诊断**：Key、Bearer Token 和常见敏感字段脱敏；诊断 JSON 不含完整配置内容，文件权限为 POSIX 0600。
- **GUI 安全**：固定 IPC 通道、主窗口发送者校验、`contextIsolation`、sandbox、禁用 nodeIntegration、CSP、外链白名单。

## 3. 支持矩阵

| 客户端 | 检测 | 一键配置 | 验证口径 | 边界 |
|---|---|---|---|---|
| Claude Code | 已实现 | 已实现 | TokenSpark `/v1/models` 成功后才标“已接入可用” | 写入官方 `settings.json`；清理冲突 env 可在备份恢复 |
| Codex | 已实现 | 已实现 | 同上 | 支持 TOML 内联 Key 或环境变量；`auth.json` 只读守卫，不覆盖现有 OpenAI 登录 |
| WorkBuddy | 已实现 | 已实现（写 `models.json`） | 只到「已写入 · 需重启」；即使 API 健康检查通过也不标“已接入” | 写官方本地 `models.json`（Key 明文，官方存储方式）；改完需完全退出重启；模型 ID 必须在 TokenSpark 可用列表里 |
| ChatGPT | 已实现（网页版恒可用） | **不做**，只生成 + 复制 | 永不因 API 健康检查成功而标“已接入” | ChatGPT 没有 base_url / API 端点设置项，唯一入口是自定义 MCP 连接器，且需公网 HTTPS |

## 4. 实际配置路径与字段

### Claude Code

路径：`$CLAUDE_CONFIG_DIR/settings.json`，未设置时为 `~/.claude/settings.json`。

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "https://tokenspark.uno",
    "ANTHROPIC_AUTH_TOKEN": "<TokenSpark API Key>",
    "ANTHROPIC_API_KEY": "",
    "CLAUDE_CODE_USE_BEDROCK": "",
    "CLAUDE_CODE_USE_VERTEX": "",
    "CLAUDE_CODE_USE_FOUNDRY": ""
  }
}
```

`ANTHROPIC_MODEL` 只有在 CLI 通过 `--model` 指定默认模型时才写入。现有其他字段保留。

### Codex

路径：`$CODEX_HOME/config.toml`，未设置时为 `~/.codex/config.toml`。

```toml
model = "glm-5.3-flash" # GUI 默认值；CLI 可用 --model 修改
model_provider = "tokenspark"

[model_providers.tokenspark]
name = "TokenSpark"
base_url = "https://tokenspark.uno/v1"
wire_api = "responses"
supports_websockets = false
requires_openai_auth = false
model_catalog_url = "https://tokenspark.uno/v1/models"
experimental_bearer_token = "<TokenSpark API Key>"
```

选择“环境变量”时（CLI `--auth-mode env`），最后一行替换为 `env_key = "TOKENSPARK_API_KEY"`，不在 TOML 写 Key，但用户必须自行配置环境变量。

`~/.codex/auth.json` **只读检查并作为外部改动守卫**，不修改、不删除。检测 `cli_auth_credentials_store`；`file` 会显示明文存储警告，`auto/keyring` 不自动迁移已有登录态。

### WorkBuddy

路径：`$WORKBUDDY_HOME/models.json`，未设置时为 `~/.workbuddy/models.json`（Windows `%USERPROFILE%\.workbuddy\models.json`，macOS/Linux `~/.workbuddy/models.json`）。按 `id` 合并，保留其他模型与未知顶层字段，UTF-8 无 BOM，坏 JSON 直接拒绝、不覆盖：

```json
{
  "models": [
    {
      "id": "glm-5.3-flash",
      "name": "TokenSpark · glm-5.3-flash",
      "vendor": "TokenSpark",
      "url": "https://tokenspark.uno/v1/chat/completions",
      "apiKey": "<TokenSpark API Key>",
      "maxInputTokens": 128000,
      "maxOutputTokens": 8192,
      "supportsToolCall": true,
      "supportsImages": false
    }
  ]
}
```

房间里的 `availableModels` 若存在，会自动补入本模型 id。旧目录 `~/.codebuddy/models.json`（`$CODEBUDDY_HOME`）只做兼容检测，并被提示，不修改。Windows 真机上 WorkBuddy GUI 自己写出的也可能是「顶层数组 + `url` 写到 `/v1`」，工具会识别并保持原形态（见 §9、§10）。依据：WorkBuddy 官方《模型配置》（配置只存本地 `workbuddy/models.json`）+ 腾讯云 CodeBuddy《models.json 配置指南》（字段语义）+ 社区实测（路径与重启要求），详见 `VERIFICATION.md` §9。

`core/mcp/stdio-bridge.cjs` 仍保留，用于「只支持 stdio 的其它 MCP 客户端」，不再是 WorkBuddy 的主路径。

### ChatGPT

卡片按钮是「生成并复制 MCP 配置」：一次点击把 Server URL、传输方式（streamable-http）、认证方式与 5 步操作拼好并写进剪贴板，同时在 `~/.tokenspark/connect/exports/chatgpt/` 留一份参考 JSON 与说明（不含真实 Key，也不是 OpenAI 官方导入格式）。ChatGPT 没有自定义 base_url / API 端点设置项，远程 MCP 必须是公网 HTTPS，不能填 `127.0.0.1`。

兜底：`npx tokenspark-connect chatgpt-serve` 在本机起一个 MCP 服务（随机 connector token，Key 不进公网），再用 `cloudflared tunnel --url http://127.0.0.1:8788` 拿到 https 域名，把 `https://<隧道域名>/mcp?token=...` 填进 ChatGPT。

## 5. 开发、运行与测试

要求 Node.js 20.19+（开发与验证使用 Node 24）和 npm。

```bash
npm install
npm test                 # 核心单元/集成测试
npm run typecheck        # Electron 主进程与 preload TypeScript 检查
npm run build            # JS 语法检查 + TS 编译 + renderer 复制
npm start                # 启动 GUI
```

真实窗口自动化还需先在隔离环境启动打包应用并开启本机 CDP 端口，然后运行：

```bash
TOKENSPARK_API_KEY='你的Key' CDP_PORT=9223 \
TOKENSPARK_SCREENSHOT_DIR="$PWD/artifacts/screenshots" \
npm run test:ui
```

脚本通过真实 DOM 点击验证 Key、一键接入、绿色已接入状态、诊断导出与还原，并生成六张 PNG。它会访问真实 TokenSpark 服务，结束时还原 Claude Code 配置并清除应用内 Key；不要对未备份的日常配置目录运行。

CLI 示例：

```bash
# 无 Key 自检
node cli.js --dry-run

# 检测本机客户端
node cli.js scan

# 预览，不写文件；Key 只从环境变量读取
TOKENSPARK_API_KEY='你的Key' node cli.js preview --client claude-code

# 同一进程预览并确认写入；备份到 ~/.tokenspark/connect/backups/
TOKENSPARK_API_KEY='你的Key' node cli.js apply --client claude-code --yes

# 实际健康检查
TOKENSPARK_API_KEY='你的Key' node cli.js verify

# 还原最近备份
node cli.js restore --client claude-code
```

### 验证「一键接入」是否真的生效

界面显示「已接入」只是前端状态，下面的工具分三层给出实证：磁盘文件是否改写、写进去的配置能否真实调用模型。

```bash
# 1) 点击前：记录各客户端配置文件的 SHA-256（只存哈希和脱敏摘要，不存明文 Key）
npm run verify:snapshot

# 2) 到界面上点「一键接入」

# 3) 点击后：对比快照，报告哪些文件被改写、新增了哪个条目（Key 脱敏）
npm run verify:diff

# 4) 用配置里真实的 base_url 和 Key 发一次模型请求，验证端到端可用
npm run verify:live -- workbuddy     # 参数：claude-code / codex / workbuddy
```

第 4 步返回 `HTTP 200` 且模型回复 `PONG`，即证明写进配置文件的地址与 Key 真实可用。ChatGPT 无本地配置文件可写（MCP 连接器在网页版完成），因此不在快照对比范围内。

## 6. Windows / macOS 打包

```bash
# Windows x64 NSIS，建议在 Windows 或带 wine 的构建机执行
npm run dist:win

# macOS x64 + arm64，dmg + zip；正式签名/公证必须在 macOS 执行
npm run dist:mac

# 只验证当前平台目录包
npm run pack
```

产物在 `release/`。若 GitHub 下载 Electron 失败，可临时使用镜像：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
npm run pack -- --publish never
```

### 未签名安装包的首次打开

本次代码与云机构建**没有配置任何签名证书**：

- **Windows**：SmartScreen 可能提示“未知发布者”。正式发布前应使用公司的代码签名证书签名；内部测试可在确认来源和 SHA-256 后选择“更多信息 → 仍要运行”，不要教导用户长期关闭 SmartScreen。
- **macOS**：未签名、未公证的 app 会被 Gatekeeper 拦截。内部测试可在“系统设置 → 隐私与安全性”中针对此 app 选择“仍要打开”；正式发布必须配置 Developer ID、Hardened Runtime 与 notarization，不建议用 `xattr -cr` 作为正式分发说明。

## 7. 安全与权限说明

- 应用内副本：`safeStorage` 加密；Linux `basic_text` 不降级写明文。
- **客户端自身配置**：Claude Code、Codex inline 和 WorkBuddy 的客户端字段仍是明文 Key，这是“装完即用”的明确取舍；卡内「同意并接入」按钮是用户的明确知情确认，diff 默认折叠但始终脱敏。
- POSIX 下新写配置、备份、诊断均设为 0600，目录 0700；拒绝目标符号链接。
- Windows 的 Node `chmod` 不提供 POSIX ACL 语义；文件放在当前用户配置目录并继承 NTFS ACL。企业部署如有更严格隔离要求，应额外验收 ACL。
- 备份可能含原配置中的凭据，需像密钥一样保护；诊断包则不含完整配置和已知 Key。
- 不安装本地代理、不劫持系统代理、不驻留后台服务。唯一的本地监听来自用户显式执行的 `chatgpt-serve`：只绑 `127.0.0.1`，要求随机 connector token（`/mcp?token=...`），上游 API Key 不出本机、不写进日志。

## 8. 目录结构

```text
core/                    # 不依赖 Electron 的 Node 核心库
  adapters/             # 四个客户端适配器（workbuddy 写 models.json；chatgpt 只生成 MCP 字段）
  mcp/                  # url.js（校验 MCP 地址）、http-server.cjs（本地 MCP 兜底）、stdio-bridge.cjs
  mcp/stdio-bridge.cjs  # 可执行的 MCP stdio 桥
  manager.js            # 两阶段计划、原子写入、备份还原、诊断
  health.js             # 真实健康检查与 dry-run
  fs-utils.js           # UTF-8/大小/哈希/权限/原子写入
  redact.js             # 日志与 diff 脱敏
src/main.ts             # Electron 主进程、safeStorage、固定 IPC
src/preload.ts          # 最小 API 暴露
src/renderer/           # 中文 GUI，无远程资源
cli.js                  # 复用 core 的 CLI
tests/                  # 临时目录 fixture、单元与真实子进程集成测试
scripts/gui-e2e.js      # 核心 IPC 的隔离 GUI 端到端验证
scripts/ui-one-click.js # 新版卡片 UI 的真实点击、截图与还原验证
assets/                 # 双端图标
```

## 9. 已知限制

1. WorkBuddy 的 `models.json` 已在 Windows 11 真机验证：顶层数组与 `/v1` 端点也是合法形态，工具已兼容（见 §10）；「重启后模型出现在列表里」仍需人工确认一次。
2. ChatGPT 只能通过 MCP 连接器接入，且连接器可用性受套餐、地区、工作区管理员与 OpenAI 审核政策限制；本工具无法自动往里添加连接器。
3. ChatGPT 客户端安装路径采用保守候选；企业 MSIX/商店安装方式可能需扩展检测，但不会影响其他客户端。
4. 云机已用 `claude 2.1.352` 与 `codex-cli 0.179.0` 跑通真实请求（见 `VERIFICATION.md` §4）；WorkBuddy 已在 Windows 11 真机完成一键写入与文件校验（见 §10），ChatGPT 连接器仍需网页手工添加。
5. Linux 云机完成 GUI 运行；Windows 11 完成 GUI 真机点击、目录包与 NSIS 构建并启动过打包 exe；macOS 仅完成 zip 构建，未在真机启动。
6. 正式发布前仍需：双端真机验收、签名/公证、TokenSpark MCP 服务与 OAuth/鉴权方案验收，以及服务端 usage 元数据异常核查。

详细命令与结果见 [VERIFICATION.md](./VERIFICATION.md)。

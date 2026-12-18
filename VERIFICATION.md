# TokenSpark Connect 0.1.2 验证报告

验证日期：2026-12-18（第二轮，真实 CLI 验收）。环境：Linux x64 云机，Node.js `v24.22.1`，Electron `45.8.2`，electron-builder `26.18.0`，应用版本 `0.1.2`，`productName = TokenSpark Connect`。
测试用 Key 只经环境变量传入进程，不写进源码、报告、截图、诊断包与配置文件示例；下文一律脱敏为 `sk-••••••••…`。

## 1. 结论摘要

- **自动化测试 34 通过、0 失败、0 跳过**（28 个既有用例 + 6 个新增 i18n 用例）；`npm run typecheck` 通过；`npm run build` 输出 `Syntax OK: 30 JavaScript files`。
- **真实 CLI 验收通过（本轮新增，非模拟）**：应用「一键接入」真实写入 `~/.claude/settings.json` 与 `~/.codex/config.toml` 后，`claude -p "say ok"` 与 `codex exec "say ok"` 各自返回 `ok`，退出码 0，模型分别为 `claude-haiku-5-5` 与 `glm-5.3-flash`。
- **六态检测能识别被改坏的配置**：把 Claude 配置指向他处 → `Configured elsewhere`；写成坏 JSON → `Needs repair`；Codex 指向他处 → `Configured elsewhere`；改回 → `Unverified`。
- **一次点击直写**：确认条已删除，点「一键接入」即自动备份 → 写入 → 健康检查，卡内三阶段每段最短停留 520ms。
- **8 张真实截图**（900×640，中文 6 + 英文 2），全部 `noOverflow: true`，文本截断探针 0 命中。
- **GitHub 私有仓库发布未完成**：本环境到 `github.com` / `api.github.com` 被出网策略拦截（403 `connection_not_active`，浏览器同样），仓库已就地初始化为单条提交，推送需在你自己的机器上执行两条命令（见 §8）。
- **已知未覆盖项**：Windows NSIS 与 macOS 未签名包未产出（见 §9）；`electron-builder --dir` 在本机 TLS 失败，截图与 CLI 验收跑的是 `dist/` + Electron 运行时，不是安装包产物。

## 2. 本轮改动面

| 项目 | 0.1.1 | 0.1.2 |
|---|---|---|
| 品牌 | TokenSpark 接入助手 | **TokenSpark Connect**（中英同一品牌名，不翻译） |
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
- 真实用户目录 `/home/user/.claude`、`/home/user/.codex` 全程未被本应用写入（应用以隔离 HOME 启动）。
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

## 8. 发布（GitHub 私有仓库）

**结论：未完成，被本执行环境的出网策略拦住。** 如实记录如下，没有伪造成功。

### 8.1 目标与计划

- 账号 `tokenspark-agent`，仓库名 `tokenspark-connect`，**private**，默认分支 `main`，描述：`Desktop client that connects local AI agents to the TokenSpark relay API`。

### 8.2 实际卡在哪一步

在本环境（Linux 云机 + `http://127.0.0.1:18080` 出网代理）访问 GitHub 相关域名全部被拦：

| 目标 | 结果 |
|---|---|
| `https://github.com/login` | 403，响应体 `{"error":"connection_not_active"}` |
| `https://api.github.com/zen` | 403，同上 |
| `https://codeload.github.com` | 403，同上 |
| `https://gist.github.com`、`https://ssh.github.com` | 502 Bad Gateway |
| 浏览器打开 `https://github.com/login` | 页面标题 `github.com/login`，正文就是 `{"error":"connection_not_active"}` |
| 对照：`https://example.com`、`https://registry.npmjs.org/`、`https://gitee.com` | 200，正常 |

也就是：不是断网，是 GitHub 域名在本环境被平台代理策略挡住（`git ls-remote` 与 `gh auth status` 同样失败：`The requested URL returned error: 403`）。**没有尝试绕过该策略**（未使用 `--noproxy`、镜像站或任何非正常通道）。

### 8.3 为什么没有向你索要密码 / PAT / 验证码

拿到也用不了：本环境到 `github.com` 的 TCP/TLS 通道被策略拦截，任何凭据都无法完成登录或推送。按「不要在聊天里传凭据」的原则，也没有走这一步。

### 8.4 已经做完的准备工作

仓库已在源码目录就地初始化，解压后可直接推送：

```text
分支：main
提交：1 条（`chore: initial import of TokenSpark Connect 0.1.2`，SHA 见 `git log`）
信息：chore: initial import of TokenSpark Connect 0.1.2
文件：60 个（源码 + 8 张截图 + 文档，不含 node_modules / dist / release）
作者：tokenspark-agent <tokenspark-agent@users.noreply.github.com>
```

`.gitignore` 覆盖：`node_modules/`、`dist/`、`out/`、`release/`、`coverage/`、`*.log`、`logs/`、`*.dmg`、`*.exe`、`*.msi`、`*.AppImage`、`*.zip`、`.env`/`.env.*`（保留 `.env.example`）、`*.pem`/`*.key`/`*.p12`、`.tokenspark/`、`backups/`、`*.bak`、`TokenSpark-诊断-*.json`。

提交前扫描结果：

| 检查 | 命令 | 结果 |
|---|---|---|
| 真实 Key 前缀 | `grep -rn "sk-G67RHi"` | 0 命中（报告内示例已改为 `sk-••••••••`） |
| 任意 `sk-` 明文 | `grep -rn "sk-[A-Za-z0-9]"` | 仅测试夹具 `sk-test-super-secret-1234567890`、`sk-gui-e2e-secret-never-real` |
| 本地绝对路径 | `grep -rn "/home/user\|/var/lib"` | 0 命中；`/tmp/...` 仅出现在验证报告对测试环境的描述中 |
| 内网/回环地址 | `grep -rn "127.0.0.1\|localhost"` | 仅代码默认值与测试用例（MCP 地址校验、CDP 端口） |
| 诊断包残留 | `find . -name "TokenSpark-诊断-*"` | 0 个 |
| 构建产物 / 依赖 | `git ls-files | grep -E "^dist/|node_modules|release/"` | 0 个 |

### 8.5 二次确认：浏览器通道同样被拦，且平台没有 GitHub 连接项

2026-12-18 21:34 复测（浏览器自动化已正常启动，不再是会话被停）：

| 测试 | 结果 |
|---|---|
| 浏览器打开 `https://gitee.com/` | 正常，标题 `Gitee - 基于 Git 的代码托管和研发协作平台` |
| 浏览器打开 `https://example.com/` | 正常，标题 `Example Domain` |
| 浏览器打开 `https://github.com/login` | 页面正文为 `{"error":"connection_not_active"}`（HTTP 403），无登录表单可操作 |
| `curl https://github.com/login`、`https://api.github.com/zen` | 403，同一响应体 |
| `git ls-remote https://gitee.com/mirrors/redis.git` | 成功（exit 0），说明 git 协议本身可用 |

结论：浏览器可以正常上网，**只有 GitHub 域名被平台出网策略拦截**，所以不是「浏览器权限没开」。

同时查了 Today 的连接器清单（共 117 项）：**没有 GitHub**，只有 `gitlab`（未连接）、`dropbox`、`linear` 等。因此 Today 设置里并不存在「GitHub 访问权限」这个开关，本轮也确认没有任何可点的平台侧开关能让本环境访问 GitHub。

### 8.5 你这边两条命令即可发布

交付的 `TokenSpark_Connect_0.1.2_源代码_20261218.zip` 内含已初始化的 `.git`（单条提交），解压后：

```bash
unzip TokenSpark_Connect_0.1.2_源代码_20261218.zip -d tokenspark-connect && cd tokenspark-connect
gh repo create tokenspark-connect --private --description "Desktop client that connects local AI agents to the TokenSpark relay API" --source=. --push
```

没有 `gh` 就用网页建空仓库（不要勾 README / .gitignore / license），然后：

```bash
git remote add origin git@github.com:tokenspark-agent/tokenspark-connect.git
git push -u origin main
```

### 8.6 发布后要核对的可见性

```bash
gh repo view tokenspark-agent/tokenspark-connect --json visibility,defaultBranchRef,pushedAt
# 期望 "visibility":"PRIVATE"、"defaultBranchRef":{"name":"main"}
curl -s -o /dev/null -w "%{http_code}\n" https://github.com/tokenspark-agent/tokenspark-connect
# 未登录访问私有仓库应为 404（公开则为 200）
```

## 9. 未验证 / 未覆盖

- **GitHub 发布未完成**（§8）：本环境到 github.com / api.github.com 被出网策略拦截，仓库已就地准备好，推送需在你自己的机器上执行两条命令。
- Windows NSIS 安装包与 macOS 签名/公证未产出（本机无 wine、无签名证书）；双端二进制仍停留在 0.1.0 构建。
- `electron-builder --dir` 在本机 TLS 失败，未产出可安装包；上述截图与 CLI 验收基于 `dist/` + 本地 Electron 运行时。
- WorkBuddy 自定义 Provider、远端 MCP、ChatGPT 连接器人工接入未验证（本机无对应客户端）。
- `codex exec` 的 `model_catalog_url` 元数据告警未修（属服务端契约问题）。
- 多语种未覆盖法语/日语等；`Intl` 仅用于数字与日期，未做复数规则。
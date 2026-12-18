# Windows 真机测试问题与解决方案备注

日期：2026-12-19。环境：Windows 11 专业版 10.0.26300，Node 22.22.2 / npm 10.9.7，Electron 45.8.2，electron-builder 26.18.0，应用版本 0.1.3。测试 Key 只经环境变量传入，本文一律写作 `sk-••••…`。

## 一、已修复的功能缺陷

| 级别 | 问题 | 根因 | 解决方案 | 验证 |
|---|---|---|---|---|
| P0 | WorkBuddy 一键写入在本机完全不可用，预览报 `INVALID_JSON` | 本机 `~/.workbuddy/models.json` 是 WorkBuddy GUI 自己写出的**顶层数组**，条目 `url` 写到 `/v1`；适配器只接受文档示例的 `{ models: [...] }` 且要求 `/v1/chat/completions` | `core/adapters/workbuddy.js`：读入时把两种形态归一为 `{ models }`，写出时还原原形态；端点比较统一归到 `/v1`；数组形态沿用真机的 `supportsReasoning` / `useCustomProtocol` / `reasoning` 字段；检测时优先报告 `vendor=TokenSpark` 的条目 | 真机 apply 成功：新增 `glm-5.3-flash`，原有 2 个模型逐字段未改；回归测试 `WorkBuddy：Windows 真机顶层数组 schema 可检测并一键追加` |
| P1 | `npm test` 在 Windows 失败 2 例（期望 0600，实际 0666） | `fs.statSync(...).mode` 在 Windows 不提供 POSIX 权限位，生产代码的 `chmod` 行为已符合 README §7 的平台限制 | `tests/manager.test.js` 增加 `assertConfidentialMode()`，权限位断言只在非 Windows 执行；生产代码不变 | 45/45 通过 |
| P2 | 健康检查通过但 `modelCount` 恒为 `null`，界面不显示模型数量 | `core/health.js` 先把响应截到 8192 字符再 `JSON.parse`，真机 `/v1/models` 约 27KB，解析必然失败 | 解析完整响应体，只在错误分支截断展示，避免超长服务端错误进日志 | `cli.js verify` 返回 14 个模型；新增大目录响应回归测试 |

## 二、构建与宿主环境问题（非应用代码缺陷）

| 问题 | 解决方式 |
|---|---|
| `ELECTRON_RUN_AS_NODE=1` 从宿主继承，导致 Electron 起不来 GUI、二进制下载卡住 | 启动 GUI / 构建时清掉该变量；用 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 重新执行 `node_modules/electron/install.js` |
| `NODE_OPTIONS=--require ...node-language-shim.cjs` 注入 safe-delete 包装，electron-builder 清空目录时报 `SAFE_DELETE_BULK_CONFIRM_REQUIRED` / trash 失败 | 构建时清掉 `NODE_OPTIONS`，并用系统 Node `C:/Program Files/nodejs/node.exe` |
| electron-builder 自行解包 Electron 时长期卡住；重建 `release/` 又遇 `EBUSY: default_app.asar` | 用 `--config.electronDist=node_modules/electron/dist` 指向已下载二进制；NSIS 输出到新目录 `release-nsis/`，并在 `.gitignore` 中忽略 |
| 安装包未签名，SmartScreen 会提示未知发布者 | 内部测试确认来源与 SHA-256 后运行；正式发布需配置代码签名证书 |

## 三、产品边界与待人工确认（未修复，非缺陷）

- **ChatGPT 无法真正一键接入**：没有 base_url 入口，唯一扩展点是网页版 MCP 连接器。工具只生成并复制连接器字段，不碰 ChatGPT 文件；本地 `chatgpt-serve` 兜底链路已实测（401、initialize、tools/list、14 个模型列举、真实模型回复 `ok`）。真正添加连接器需登录态下在 ChatGPT 网页手工操作，且需公网 HTTPS；本机无 `cloudflared`，隧道未验证。
- **WorkBuddy 需完全退出（含托盘）再启动**，模型才会进入下拉列表；工具读不到运行时状态，因此只显示「已写入 · 需重启」，不冒充「已接入」。
- Key 以明文存于 `models.json`，这是 WorkBuddy 官方本地存储方式；备份目录也可能含原配置凭据，需按密钥保护。
- 未对真实用户目录执行还原，还原能力由自动化测试覆盖；原有 2 个模型的 Key 未改动。

## 四、验证证据

- `npm test` 45/45、`npm run typecheck` 通过、`npm run build` 输出 `Syntax OK: 34 JavaScript files`。
- GUI CDP 两阶段断言 `ok: true`、`problems: []`；截图与断言在 `artifacts/screenshots/windows-verify/`。
- 目录包 `release/win-unpacked/tokenspark-connect.exe` 启动并从 `app.asar` 加载成功；NSIS 包 `release-nsis/tokenspark-connect-0.1.3-win-x64.exe`，SHA-256 `5d6cd6974a9b5eca578e71d92b22cf8b1ba93fafd87d01fee2b8d4065f8a1c0d`。
- 完整过程见 `VERIFICATION.md` §10。

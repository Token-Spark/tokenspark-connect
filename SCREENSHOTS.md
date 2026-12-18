## 0.1.3（当前）

| 截图 | 内容 |
| --- | --- |
| `artifacts/screenshots/01_四卡能力徽标.png` | 四张卡：Claude Code / Codex / WorkBuddy 为「一键写入」，ChatGPT 为「需 MCP」 |
| `artifacts/screenshots/02_ChatGPT_需MCP_生成并复制.png` | 点一次 ChatGPT 按钮 → 字段 + 复制到剪贴板 + 5 步操作 + 限制说明（整页高度拍摄） |
| `artifacts/screenshots/03_英文能力徽标.png` | 英文界面下同一套徽标 |
| `artifacts/screenshots/04_WorkBuddy_已写入_需重启.png` | WorkBuddy 一键写入后：`已写入 · 需重启` + 展开的注意项 + 还原/重新配置 |

说明：
- 01–03 在无 Key 状态下拍摄，04 用隔离 HOME 里预置的第三方 `models.json` + 占位 Key（`sk-ui-placeholder-not-real`，只在临时目录里）写入后拍摄；都不伪造健康检查结论，也没有真实 Key 出现在画面里。
- 拍摄脚本：`scripts/ui-cards.js`，两阶段 `TOKENSPARK_CARDS_STAGE=first|written`；断言结果在同目录 `ui-cards-first.json` / `ui-cards-written.json`。
- 0.1.2 的 8 张带 Key 截图保留在 `artifacts/screenshots/0.1.2/`（含 `已接入 · 验证通过`），作为历史证据。

# TokenSpark Connect 0.1.2 真实操作截图

截图时间：2026-12-18。来源：Linux x64 云机实际启动的 Electron 45.8.2（`dist/` + Electron 运行时），Xvfb 显示，900×640 内容窗口。以下 PNG 均为 `Page.captureScreenshot` 截取的真实渲染结果，不是设计工具合成图。中文 6 张 + 英文 2 张。

## 01 首屏未填 Key

![首屏未填 Key](artifacts/screenshots/01_首屏未填_Key.png)

打开即看到唯一必填的 API Key 区域和四张智能体卡片；右上角是语言切换，四卡状态在未配置时为「待接入 / 未安装」。

## 02 Key 已验证，四卡待接入

![Key 已验证](artifacts/screenshots/02_Key已验证_四卡待接入.png)

真实 TokenSpark `/v1/models` 返回 200 后，Key 区折叠为「已连接 TokenSpark · sk-…On9m · 14 个模型可用」，四张卡可以开始接入。

## 03 点击后自动写入中

![自动写入中](artifacts/screenshots/03_点击后自动写入中.png)

点「一键接入」后不再有任何确认步骤，卡片原地显示「备份中 · 写入中 · 验证中」与进度条，此帧停在「写入中」。

## 04 接入成功，验证通过

![接入成功](artifacts/screenshots/04_接入成功_验证通过.png)

实际写入 `~/.claude/settings.json` 并再次请求 TokenSpark 通过后，胶囊变绿「已接入 · 验证通过」，出现「还原」文字按钮与折叠的「查看改动」。

## 05 还原入口与诊断导出

![还原与诊断](artifacts/screenshots/05_还原入口与诊断导出.png)

底部导出诊断后显示真实保存路径（含时间戳），toast 内不含完整 Key。

## 06 ChatGPT 引导与 WorkBuddy 边界

![ChatGPT 引导与 WorkBuddy 边界](artifacts/screenshots/06_ChatGPT引导_WorkBuddy边界.png)

ChatGPT 卡内只给一行引导（「文件已生成，在 ChatGPT 里添加 MCP 服务后回来验证。」，完整单行、无省略号），不假装自动写入；WorkBuddy 始终显示「MCP 接入 · Provider 待验证」。

## 07 英文首屏，未接入

![英文首屏](artifacts/screenshots/07_英文首屏_未接入.png)

右上角切到 EN 并重载后即时生效：全部界面文案英文，品牌名与文件名不翻译，胶囊为 `Unverified / Ready to connect / Not installed`。

## 08 英文已接入态

![英文已接入态](artifacts/screenshots/08_英文已接入态.png)

英文界面下 Codex 真实写入 `~/.codex/config.toml` 并验证通过，Claude Code 与 Codex 均为 `Connected · verified`，底部状态栏 `Backup location / Export diagnostics / Logs`。

## 自动化验收

`scripts/ui-one-click.js` 真实执行：输入 Key → 验证并保存 → 点 Claude Code 一键接入（含阶段停留）→ 导出诊断 → 生成 ChatGPT 引导 → 切 EN → 清 Key 重载 → 再验 Key 并接入 Codex，共 8 张截图。每张同时校验视口与文档尺寸（均为 900×640，`scrollWidth=900`、`scrollHeight=640`）以及文本截断探针（卡片描述、能力行、引导行、胶囊、标题、按钮的 `scrollWidth <= clientWidth + 1`），本轮 8 张全部 `noOverflow: true`、截断 0 命中。完整断言见 `artifacts/screenshots/ui-automation-result.json`。
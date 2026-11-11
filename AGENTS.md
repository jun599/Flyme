# AGENTS.md

适用于整个项目。默认使用中文沟通；交付时简要说明改动、实际验证结果和未验证项。

## 项目目标与边界

- 本项目依据 Free 2.4.48 安装包的静态分析、用户截图和功能规格，重建 Windows 本地多账号聊天客户端；不是恢复出的原厂源码，不宣称已经完整等价。
- 用户最新范围仅为 WhatsApp 普通版/纯净版、Telegram K/Z，以及这些平台需要的公共本地功能。其他平台不再作为开发或验收要求；已有入口、账号配置与登录目录不因收窄范围自动删除。
- 技术栈为 Electron、原生 HTML/CSS/JavaScript 和 Node 标准库；Node.js 要求 `>=22`，主进程使用 CommonJS。优先复用现有实现，不为普通功能增加框架或无必要依赖。
- 不搭建本软件配套后台，不恢复原厂激活、计费、云同步/云配置、服务器分配、云更新或系统清理 worker。保留第三方聊天平台联网，以及 Google 和用户配置的远程/本机翻译、AI API。
- 配置导入、聊天联系人自定义分组和独立悬浮情感图标属于用户已取消范围，不恢复旧入口；宿主账号分组仍保留。辅助输入框内的“正常”及表情选择也按用户最新要求移除，默认正常语气，不让旧的本地情感选择隐式影响翻译。其他范围内的本地功能不因移除原厂后台而自动取消；已完成情况以当前源码和对应验证记录为准。
- 越南语专项检查按用户要求跳过，保留已有实现且不记为通过。提示音降低优先级，不等于取消语音消息翻译。
- Windows 任务栏聚合角标按用户明确要求不实现；软件内部账号与平台未读提示继续保留。

## 查阅入口

- `README.md`：当前使用方式、已实现能力和运行限制。
- `docs/original-analysis-index.md`：原版分析总览及最新重写范围；按任务查阅 `docs/spec-ui-workflows.md`、`docs/spec-messaging-services.md`、`docs/spec-system-boundaries.md`。
- `docs/reconstruction-gap-matrix.md`、`docs/acceptance-plan.md`：差异与拟定验收标准，不是已通过的测试报告；代码变化后按需复核，不能直接沿用旧结论。
- `docs/ipc-contract.md`：桌面与聊天网页通信契约；`docs/source-provenance.md`：源码、素材和运行时来源。
- `docs/verification.md`：历史验证证据与缺口；`docs/download-site.md`：打包、下载站和部署流程。

用户当前明确要求优先。区分原版静态行为、重写目标、当前实现与实际验证结果；文档和代码不一致时定位具体差异，不用当前实现反推原版，也不把规划写成已经实现。

## 代码与目录职责

| 位置 | 职责 |
| --- | --- |
| `src/main.cjs` | 窗口、WebContentsView、独立账号 session、代理、主进程 IPC 与系统凭据加密 |
| `src/core.cjs` | 配置校验、Store、本地持久化、翻译与 AI HTTP 客户端 |
| `src/preload.cjs` | 可信桌面界面的受限桥接 |
| `src/chat-bridge.cjs`、`src/chat-preload.cjs` | 聊天网页协议、DOM 适配、来信翻译及发送确认 |
| `src/renderer/`、`src/demo.html` | 桌面 UI 与离线聊天演示 |
| `scripts/`、`tests/`、`site/` | 启动/构建脚本、自动验证、下载页模板与部署配置 |
| `evidence/` | 原包及静态分析材料，不是业务运行依赖；保留原件与证据定位 |
| `runtime/`、`release/`、`output/` | 运行时、构建产物与隔离测试输出；修改其来源文件，不直接修补生成副本 |

变更数据模型或 IPC 时，检查核心校验、主进程、preload、渲染端和相关测试。界面复现结合截图状态及规格，不能只对齐控件外观而遗漏保存、切换、取消和错误流程。

## 开发与验证

在项目根目录运行：

| 命令 | 用途 |
| --- | --- |
| `npm start` 或 `启动.bat` | 启动当前源码；默认会使用真实 `data/` |
| `npm test` | 核心存储/服务逻辑与聊天桥接单元测试 |
| `npm run test:desktop` | Electron 桌面界面与本机 mock 服务流程 |
| `npm run test:chat` | 隔离 Electron 聊天 fixture、DOM 适配与收发流程 |

- 运行时缺失时，设置 `ELECTRON_ZIP` 为 Electron 官方 Windows x64 ZIP 的绝对路径，再执行 `npm run prepare-runtime`。桌面/聊天测试依赖 Playwright；默认查找失败时用 `FREE_PLAYWRIGHT_PATH` 指向已安装的包。
- 按影响运行检查：逻辑改动运行 `npm test`，UI/窗口/IPC 改动增加桌面测试，聊天适配或收发改动增加聊天测试，并验证受影响的实际操作路径。纯文档修改核对命令、链接和事实即可。
- 打包使用 `npm run package -- <新的输出目录>`，随后 `npm run test:package -- <同一输出目录>`；不要默认测试过时的 `release/Free-Rebuild/`。
- 下载站改动按 `docs/download-site.md` 构建并运行 `npm run test:download`，再测试对应便携包。发布版本同步 `package.json`、`package-lock.json` 和 `site/release.json` 中的当前版本与日期；按用户要求，下载页及公开版本 JSON 不再编写或展示更新记录。生成器拒绝覆盖已有发布目录。
- 正式下载入口使用 `https://104.194.153.247/flyme/`；保留旧 `/free/` 页面、版本 JSON 与下载文件到对应新路径的永久跳转，后续发布不改回旧入口。
- 测试默认使用本机 mock 和隔离 fixture。通过这些测试不等于真实平台登录、收发、附件或长期运行已验收；未运行的检查明确标注，不能复制历史通过记录当作本次结果。

## 数据与安全约束

- `data/` 保存真实配置、AI 历史和浏览器会话，不作为测试资料。手动调试使用 `FREE_REBUILD_DATA_DIR` 指向 `output/` 下新建的隔离目录；不得为调试重置真实数据。
- 保持账号 session 隔离；关闭会话、移除账号配置和删除浏览器数据是不同操作，不能顺带清理登录态。配置损坏时保留原件并明确报错，不用空状态覆盖。
- 保持网页 `nodeIntegration: false`、`contextIsolation: true` 和沙箱。桌面 IPC 校验可信发送方，guest 仅使用有限聊天协议；不得向网页暴露桌面桥、API Key 或代理密码。
- 密钥及代理密码继续使用系统加密，不写入日志、回复、测试快照或发布包。打包不得包含真实数据、浏览器会话或原包分析材料。
- 发送翻译保留显式确认、草稿/会话变化失效和失败保留草稿；失败时不得自动发送原文或重试发送。DOM 草稿清空不等于服务端送达。
- 原安装器、混淆脚本、原生模块与清理 worker 按静态证据阅读；执行原版、修改 Windows、操作真实账号或对外发送消息需有对应明确授权。远程部署和公开发布也须在已授权范围内进行。

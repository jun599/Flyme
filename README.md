# Flyme

Windows 本地多账号聊天与翻译客户端，当前源码版本 **0.1.37**。支持 WhatsApp 普通版／纯净版、Telegram K／Z，使用 Electron、原生 HTML/CSS/JavaScript 和 Node 标准库。

保留独立账号 session、自动翻译、原生输入框两步发送、独立翻译工具、消息级翻译／重试、联系人备注和本地群发任务。不搭建本软件配套后台，不包含原厂激活、计费、云同步或云更新。项目依据静态行为和功能规格重建，不是恢复出的原厂源码，也不宣称完整等价。

## 开发运行

需要 Windows x64 和 Node.js >=22。

```powershell
npm ci
npm run prepare-runtime
npm start
```

运行时准备脚本复用已有的 Electron 官方 Windows x64 ZIP 缓存；没有缓存时，先取得官方 ZIP，再通过 `ELECTRON_ZIP` 指定其绝对路径。仓库不包含 Electron 二进制或 node_modules。

程序默认使用项目下的 `data/`。调试或测试时，把 `FREE_REBUILD_DATA_DIR` 指向新建的隔离目录，不要重置真实数据。账号由使用者自行登录，第三方平台、Google 翻译及用户配置的 API 需要对应网络。

## 检查

```powershell
npm test
npm run test:desktop
npm run test:chat
npm run test:voice-settings
```

桌面和聊天检查额外需要 Playwright；必要时通过 `FREE_PLAYWRIGHT_PATH` 指向本机已安装的包。集成测试需要准备 Electron 运行时，默认使用隔离目录、公开 fixture 和本机 mock；通过这些测试不等于真实平台送达或长期运行已验收。

### 可选的原包来源检查

默认 `npm test` 保留三语 206 键、固定聊天 UI 文案及交互功能断言，使用已审查的纯文案 fixture；不需要原安装包或分析目录。

`npm run test:original-evidence` 单独核对桌面字典源文件、聊天字面量源文件的 SHA-256，以及提示音与原包 WAV 的逐字节一致性。这三项是本地来源检查，不属于默认功能套件；仓库不附原包 JS、BIN、媒体或证据目录。

需自行提供已有的本地证据，目录下包含相应的 `app/dist/` 文件。默认查找仓库的 `evidence/`，也可显式指定：

```powershell
$env:FREE_ORIGINAL_EVIDENCE_DIR = 'C:\local-original-evidence'
npm run test:original-evidence
```

证据缺失或哈希不符会明确失败，检查不会下载或执行原包。`test:fixes` 的音频检查仍验证实际播放和非零信号；原包字节身份由上述可选命令另行核对。

## Windows 打包

```powershell
npm run package -- release/Flyme-portable
npm run test:package -- release/Flyme-portable
npm run package:installer -- release/Flyme-installer --payload release/Flyme-portable
```

安装器构建还需要 NSIS 免安装编译器，可用 `FREE_NSIS_MAKENSIS` 指定其路径。生成器拒绝覆盖已有输出目录。打包仅包含运行所需源码、依赖和发行文件，不能包含真实账号数据、登录态、密钥或原包分析材料。

## 本次更新

0.1.37 将 Telegram Z/A 接口接入改为静态 AST 结构识别及共享模块加载，不再逐版补构建 hash 和导出别名；保留账号、会话、发送与沙箱校验。解析在 Worker 执行，相同 URL 合并并缓存；Acorn 依赖已锁定。本机指定私聊对象、消息元数据、当前官方接口和公开短句服务检查通过，安装包在项目外验证依赖闭包。未重新实测媒体发送、真人新来信或 50–60 个真实账号长期负载；未知接口结构仍需适配。[本版验收](docs/installer-0.1.37-status.md)、[技术对照](docs/telegram-module-discovery-20261112.md)。

0.1.36 同步自已验收的本地安装包，包含 0.1.33–0.1.36 的智能回复、Google 有限重试、群翻译总开关、媒体发送、Telegram 对象/新来信/附言/语音接入以及用户主动触发的安装更新。当前 92 份业务源码逐项匹配冻结和安装载荷。真实 Telegram Z 公开短句及五条自发媒体检查通过；其他设备、K 实机和 50–60 个真实账号长期负载尚未验收，Windows 弹窗受本机系统设置阻塞。[本版验收与限制](docs/installer-0.1.36-status.md)、[当前功能对照](docs/free-flyme-comparison-current.md)。

0.1.32 修复 TG K 语音前沿、智能回复冒号截断、本地取消置顶及诊断事件，补齐 Telegram K/Z 原生新来信提醒与 TG K 相册分组。动画 GIF 按原站规则整选择逐项提交；保留首项附言、逐项耐久回执和禁止中文。任务栏聚合角标按用户要求取消。相同90份业务源码的完整1939项单元及桌面28、聊天24、TG提醒15、pin4、GIF2组隔离检查通过；打包另核23项版本/依赖和5项项目外运行。历史安装生命周期按未变化输入身份复用，本次未执行新安装器，不代表真实平台长期验收。[本版说明](docs/installer-0.1.32-status.md)、[六项修复](docs/parity-fixes-20261111.md)。

0.1.31 调整 Google 直连为独立 Chromium 请求，优先处理新消息、即时显示译文并合并后台缓存保存；补 Telegram 原生未读与消息元数据链。翻译服务失败保留具体安全错误，缓存错误单独可见；不将本机公开短句结果当作其他电脑或长期网络保证。

0.1.30 修复大图查看场景的宿主右键菜单：图片内容已加载时提供“复制图片”，从原始聊天窗口复制图片像素。保留选中文字复制；切换账号、页面导航或旧菜单失效后不复制到错误窗口。公开 PNG 的生产菜单回调与系统粘贴往返检查通过，未操作真实账号，不代表 WhatsApp 原生消息菜单的完整验收。[修复说明](docs/image-viewer-copy-20261110.md)。

0.1.29 优化群发媒体：跨账号独立执行、同账号到期任务按目标公平轮转，复用同任务网页内已验证File，进度按工具生命周期增量订阅。保留账号/目标、禁止中文、逐项耐久ACK与提交未明不自动重发；不新增全局并发数或媒体总字节预算。

0.1.28 调整备注显示：左侧使用完整可用行宽后省略，聊天顶部完整换行显示。

0.1.29 当时同份90个业务文件的完整1750项单测、桌面/聊天及群发窗口回归通过；8个受控吞吐案例分别比较冻结0.1.28与当前源码，最高5活跃账号，不代表真实平台网络或长期运行。并行时采样内存峰值上升，未宣称内存下降。[优化说明](docs/broadcast-throughput-20261110.md)、[备注说明](docs/contact-note-layout-20261109.md)。`tests/broadcast-throughput.cjs` 默认预检，完整对照需要本机另行准备冻结0.1.28载荷；仓库不附安装器或运行时。

0.1.27 修复 WhatsApp 普通／纯净版媒体预览误识别、正常重绘误拦及合法原生媒体请求因缺预览批准而被拒绝。附言处理后继续同一次原生媒体发送，不改媒体字节、不另发正文；禁止中文独立保留。错误绑定原账号、对象与发送尝试，新的媒体尝试清理同处旧附件错误，迟到旧错误不覆盖新尝试。群发图片／视频／附言单独回归。

本轮 1713 项单元及 159 组生产窗口检查通过；这些隔离检查不等于真实平台送达。原因、Free 静态对照及限制见 [0.1.27 修复说明](docs/wa-caption-send-20261109.md)。

0.1.26 已加入以下语音和媒体能力：

新增独立语音翻译服务：新收到的可确认语音按开关自动转写并翻译，历史语音点击处理。语音模型和队列独立于文字翻译，可复用已保存的 OpenAI 兼容服务地址与密钥；默认关闭，不内置模型。测试服务仅上传内置四秒公开演讲样本。

修复 WhatsApp 手动图片／视频附言与普通文字发送路径混用，以及发送后附言的组合选择器漏识别；保留原生媒体，不重新编码图片或视频。

继续保留 0.1.25 的规则：将“禁止发中文”作为账号强制规则，关闭自动翻译后仍生效；补齐 Enter／输入法状态、切换对象旧配置、多输入框／按钮、手动媒体附言及群发异步准备期间的漏拦。拦截保留草稿，失败不自动发送原文或重试；原生转发维持原站路径。

## 源码范围

`src/` 为96份业务源码，与本地0.1.37交付版本一致；`scripts/` 提供启动、构建及必要的隔离工具；`tests/` 为公开测试与自编原生合同夹具。为排除本机现场编排器，六个单元用例使用的原逻辑单独保留在 `tests/fixtures/ordinary-pin-verification.cjs`，保留全部断言。

真实 data、登录目录、密钥、原安装包和分析捕获、构建产物、本机现场诊断脚本及真实服务器部署配置不在本仓库。部分历史文档中的 output/release/evidence 链接仅是本地证据索引，对应材料不随源码上传。

通信约定见 [IPC 契约](docs/ipc-contract.md)，实现取舍见 [实现记录](docs/implementation-decisions.md)，运行时与素材来源见 [来源说明](docs/source-provenance.md)。

# Signal Desktop 源码与开发构建

上游为 [Signal Desktop](https://github.com/signalapp/Signal-Desktop) 稳定版 `v8.35.0`：annotated tag 对象 `7047ed1d7e27713e838537a9f0e729568a0e0871`，commit `cb584b71326470abb8865bee5dd8c1b4631cbf9c`，tree `6f46edae3521c5e6b6261705cb68a5828245f0ca`。上游许可为 AGPL-3.0-only；分发衍生程序时还需核对上游许可、源码提供义务及各依赖的许可。项目中的 patch 和 overlay 是本项目接入代码，不是原厂源码。

以下初轮命令在项目根目录 PowerShell 中运行，固定工作目录为 `output/signal-work-20261116/`。抓取和完整构建脚本当前使用该固定目录，不接受另一个源码目录作为构建目标。**当前机器已存在开发运行版本，不要直接重跑这些初始化命令覆盖在用源码。** 后续修复副本的构建方式见文末。它们不制作安装包；禁止将真实 `data/`、浏览器会话或密钥作为构建和测试数据。

## 工具和源码

需要 Windows x64、Git、Python 3、VS 2022 C++ Build Tools 和 Windows SDK。上游锁定 Node **24.22.1**、pnpm **11.24.0**、Electron **45.2.1**；本次使用的系统构建工具为 VS Build Tools 17.14.45、MSVC 14.44.35207、SDK 10.0.26100.0。系统级工具安装需有明确授权。

准备脚本要求 Node 解压到 `output/signal-work-20261116/tools/node-v24.22.1-win-x64/`，pnpm 安装到 `tools/pnpm/`。Node 可从 [Node.js 官方发行目录](https://nodejs.org/dist/v24.22.1/) 获取 Windows x64 ZIP，并先用同目录 `SHASUMS256.txt` 校验；本次 ZIP 的 SHA-256 是 `d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5`。解压后用该 Node 附带的 npm 安装固定版本：

```powershell
$env:PATH = (Resolve-Path 'output/signal-work-20261116/tools/node-v24.22.1-win-x64').Path + ';' + $env:PATH
$env:npm_config_cache = (Join-Path (Resolve-Path 'output/signal-work-20261116').Path 'npm-cache')
npm.cmd install --prefix 'output/signal-work-20261116/tools/pnpm' pnpm@11.24.0
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' --version
& 'output/signal-work-20261116/tools/pnpm/node_modules/.bin/pnpm.cmd' --version
```

获取固定提交的完整文件树：

```powershell
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' scripts/signal/fetch-source.cjs
```

该脚本使用官方 Git tree 和 raw 服务，逐文件验证 Git blob SHA-1，结果写入 `source-fetch-all-files.json`；`--build-files` 会跳过大型测试 fixture，不能作为完整源码验收。已存在文件与上游 blob 不一致时，脚本保留该文件并报告失败，继续处理其他文件；它不是只读检查，也不是 Git checkout。

**不要在已应用 overlay 的 `upstream/` 上用抓取脚本恢复原版。** 当前补丁修改的上游文件会被识别为不同内容并拒绝覆盖；其他缺失文件和结果记录仍可能被写入。重建原版前应先停止使用该目录的进程，并将现有 `upstream/`、本地变更和所需构建证据保存在单独位置；保留 `integrations/signal/overlay/`、`patches/` 和官方 commit/tree 来源记录。之后才在空的固定 `upstream/` 路径重新抓取并核验，不能删除现有成果来强行通过检查。

## 原版构建与隔离验证

```powershell
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' scripts/signal/build-source.cjs
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' scripts/signal/verify-isolation.cjs
```

修改托管客户端的窗口回执时，用同一版本的 Node.js 运行桥接回归。它通过本机 WebSocket 加载实际 overlay，依次验证显示失败、后续隐藏、后台未读上报和无效指令断开。

```powershell
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' --test tests/signal-overlay-bridge.cjs
```

`build-source.cjs` 核对上游版本及官方 commit/tree 元数据，以提交时间设置 `SOURCE_DATE_EPOCH`，按序执行 frozen-lockfile 依赖安装、Electron 官方 `install.js` 和 `generate`。Node/npm、pnpm、Electron 和 node-gyp 缓存使用工作目录下的隔离位置；`PYTHONUTF8=1` 处理中文路径下 node-gyp/MSBuild 文件编码。Electron 45 npm 包不通过 postinstall 下载桌面运行时；官方 `install.js` 从官方发行源获取 Windows x64 ZIP，并用包内 `checksums.json` 验证、解压到该包的 `dist/`。网络失败时，可在依赖包已安装后将事先从官方发行源取得的 ZIP 核对并放入 downloader 缓存，再重跑构建：

```powershell
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' scripts/signal/cache-electron-runtime.cjs 'output/signal-monitor-20261116/electron-runtime/electron-v45.2.1-win32-x64.zip'
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' scripts/signal/build-source.cjs
```

示例 ZIP 路径为本次下载位置；在其他机器上需指向本机已有的官方同版本 ZIP。缓存脚本以锁定的 Electron npm 包内校验和复核文件，不会覆盖不一致的现有缓存。原生依赖还可能下载 Electron 头文件及 Signal 官方 native 工件；`sqlcipher`、`ringrtc` 等使用上游提供的工件，不能称所有依赖均从源码编译。

隔离验证应针对**尚未应用本项目补丁的原版生成结果**运行。它使用上游包内官方 Electron，通过测试 launcher 在原版 bundle 加载前拦截系统协议注册和登录启动，并在测试中覆盖 `app.getAppPath()` 以定位原版资源；先做不加载 Signal 的 guard 预检。两个未关联 profile 的 `storagePath` 由原版配置处理，同目录第二实例锁和优雅退出也纳入检查。结果及日志写在 `output/signal-work-20261116/isolation/` 下的新目录；运行会启动本地窗口，但不连接真实账号。本次通过证据见 `output/signal-work-20261116/task-1-report.md`；该测试替身及未关联状态是结果的限制。

## 应用接入并重新生成

在保留原版验证证据后，对固定版本文件执行检查和应用：

```powershell
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' scripts/signal/apply-integration.cjs 'output/signal-work-20261116/upstream' --check
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' scripts/signal/apply-integration.cjs 'output/signal-work-20261116/upstream'
& 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe' scripts/signal/build-source.cjs
```

`--check` 核对原版 blob、补丁后的 SHA-256 和 overlay 冲突；`ready` 表示可应用，`already-applied` 表示当前补丁与 overlay 已存在且一致。不一致或部分应用会报错并保留现有内容。应用后须重新 `generate`；上面重跑的构建脚本包含该步骤。窗口宿主源码在 `integrations/signal/windows/`，可用 `node scripts/signal/build-window-host.cjs <输出目录>` 编译；它和宿主集成需要另行验证，不能由原版隔离结果推定通过。

历史构建、原版隔离和 mock 测试各自只能证明对应环境和路径。真实账号登录、真实平台收发、附件、翻译及长期运行尚未由本文件验收；不将 mock 结果当作真实平台结果。

## 实际绘制与显隐握手修复副本

2026-11-17 的后续修复使用 `output/signal-paint-fix-20261117/upstream/`：源码、资源和 bundles 为独立复制文件，`node_modules` 是指向初轮已锁定依赖的目录链接。不能删除初轮依赖目录，也不要在此副本执行 install、rebuild、prepare 或完整 `build-source.cjs`，它们可能通过 workspace 链接改到旧目录。需要更新依赖时先建立完整独立依赖环境。本次只从来源 patch/overlay 修改源码，再生成当前副本的 bundles，没有手改生成文件。

在项目根目录检查当前来源一致性：

```powershell
node scripts/signal/apply-integration.cjs output/signal-paint-fix-20261117/upstream --check
```

在当前副本重新生成 JS（先确认没有进程使用它，生成后必须重新验证和登记哈希）：

```powershell
$signalRoot = (Resolve-Path 'output/signal-paint-fix-20261117/upstream').Path
$signalNode = (Resolve-Path 'output/signal-work-20261116/tools/node-v24.22.1-win-x64/node.exe').Path
$signalPnpm = (Resolve-Path 'output/signal-work-20261116/tools/pnpm/node_modules/pnpm/bin/pnpm.cjs').Path
$env:PATH = (Split-Path $signalNode) + ';' + (Resolve-Path 'output/signal-work-20261116/tools/pnpm/node_modules/.bin').Path + ';' + $env:PATH
$env:pnpm_config_verify_deps_before_run = 'false'
Push-Location $signalRoot
try { & $signalNode $signalPnpm exec rolldown -c --minify; if ($LASTEXITCODE) { throw 'Signal bundle 构建失败' } }
finally { Pop-Location }
```

实际验收 helper 为 `output/signal-window/run-tmMDd1/native/SignalWindowHost.exe`。本机 mock 用例位于 overlay 的 `ts/test-mock/messaging/flymeTranslation_test.node.ts`，通过真实 helper 嵌入隔离父窗，并使用正式协议2显隐握手执行Electron showInactive/hide；测试不额外调用show绕过产品路径。复跑时在上面的工具环境中额外设置 `FLYME_SIGNAL_TEST_HOST_ROOT` 为项目绝对路径、`FLYME_SIGNAL_TEST_WINDOW_HOST` 为该 helper 绝对路径、`FLYME_SIGNAL_TEST_EMOJI_INDEX` 为 `output/signal-work-20261116/fixture-emoji-index-en.json` 的绝对路径，TEMP/TMP 指向项目内隔离目录；在副本运行 `pnpm exec mocha --full-trace ts/test-mock/messaging/flymeTranslation_test.node.ts`。测试显示唯一标题后，需要让该隔离父窗处于前台；不向真实账号输入或发送。

TypeScript 使用锁定 Node 执行 `node_modules/@typescript/native/bin/tsc --noEmit`，不是旧 TypeScript 6 入口。最终诊断仍与原版相同：仅可选 macOS `fs-xattr` 缺失，不能写成完整类型检查通过。最新结果、运行记录及未验证项见 [Signal 验证记录](../../docs/signal-integration-20261117.md)。

## 输入焦点与发送翻译修复副本

`output/signal-input-translation-20261117/upstream/` 和同级 `native/SignalWindowHost.exe` 配套使用协议 3。此副本仍使用上述锁定的 Node、pnpm、Electron 和依赖。重建时将构建命令中的 `$signalRoot` 指向这个副本。登记前运行 `apply-integration.cjs <副本目录> --check` 并核对运行清单中的三个 bundle 哈希。运行时路径以 `runtime/signal/runtime.json` 为准。用户要求的前台验收在实际 Flyme 的 Signal 标签内进行。[本轮验证](../../docs/verification.md)

## 受管客户端断连恢复

本次开发运行时使用 `output/signal-recovery-20261117/upstream-final/`。宿主桥接断开时，受管 Signal 调用自身的正常退出流程。新受管实例遇到同一账号的单实例锁时，以退出码 75 通知 Flyme 等待目录释放；只有该启动结果会触发限时重试。独立 Signal 沿用上游单实例行为。开发源码使用同一固定版本的工具链独立构建。可运行 `node scripts/signal/apply-integration.cjs output/signal-recovery-20261117/upstream-final --check` 核对来源，运行时在启动前验证清单中的 bundle 哈希。
## 8.36.0 独立更新组件

本地候选来自 Signal Desktop 官方标签 `v8.36.0`，提交 `9825e3d4dd695eb1231f84f3598fdd4ee75416f7`、Git tree `e4c848b2a3e1d3ba2838ba1139e4014e3fe399bc`。此版本沿用现有 Flyme 源码补丁；`patches/v8.36.0.json` 单独固定该版本每个补丁目标的原始 Git blob 和应用后的 SHA-256。工作区默认捆绑版本仍按 Flyme 自己的运行清单确定。

重建时，在干净的上述提交检出目录执行 `node scripts/signal/apply-integration.cjs <源码目录>`。使用上游锁定的 Node 24.22.3 和 pnpm 11.24.0，在该源码目录运行 `pnpm install --frozen-lockfile`、`node node_modules/electron/install.js`、`pnpm run generate`。将环境变量 `SOURCE_DATE_EPOCH` 设为该提交时间戳 `1795099114`。Windows 下沿用本文件的 `PYTHONUTF8=1` 和 VS C++ 工具。可选的离线 Electron ZIP 为 v45.4.1 win32-x64，`cache-electron-runtime.cjs <ZIP> <工作目录>` 会使用该工作目录的 `upstream/node_modules/electron/checksums.json` 校验后缓存到 `electron-cache`。

在项目根目录使用同一 Node 执行 `node scripts/signal/build-update-payload.cjs <已生成的定制源码目录> <新输出目录>`，此时 pnpm 和该 Node 都需在 PATH 中。可供组件更新器处理的完整载荷位于输出目录的 `resources/signal`。它包含由当前源码生成的窗口助手、独立 Signal 客户端和安装清单。打包过程核验三个定制 bundle、ASAR 外部原生资源和上游自动更新禁用状态；定制组件由 Flyme 负责更新。

本地构建记录在 `output/signal-upgrade-836/`。Windows 运行上游完整 TypeScript 检查仍报 macOS 可选依赖 `fs-xattr` 缺失，其他文件无类型诊断。

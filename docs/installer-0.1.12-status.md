# Flyme 0.1.12 本地交付核对

2026-10-29 后续发布：按用户上传最新版的明确授权，已将本文最终 r2 原件发布到[服务器下载站](https://104.194.153.247/free/)，主入口从 0.1.10 切换为 0.1.12；本地与服务器文件哈希一致，公网下载检查通过。[发布回执](../output/download-publish-0.1.12/results.json)。本次未重建或执行安装器，本文下方“仅本地交付、未上传”保留本地验收完成时的事实，原始交付 JSON 不改写；电话号码关联及真实平台验收边界继续保留。

最终 r2 安装器已完成本轮功能、性能、11 项实际安装生命周期及独立系统清理复核，可以交付内部试用。[交付回执](../output/switch-message-performance/run-yVJwA9/delivery.json)记录最终文件身份和验证边界。本轮依据用户要求修改已有发送确认，并排查本地切换和消息链路，不更换 WebContentsView，不修改浏览器 UA 或登录流程。原版 Free 只读复用既有静态证据，没有新增解包或运行。

## 改动与根因

- 切换账号/平台原先复制、序列化、同步保存及备份整份配置。导航现在独立原子保存，完整配置只在配置变更时提交；公开状态在复制前排除私有历史，同次主进程推送和返回复用一份快照。
- 完整配置提交含私有唯一身份，避免主配置内容重复时旧导航 overlay 再次生效；导航或配置写入失败不把内存选择伪装成成功。
- 普通 WhatsApp 的联系人备注扫描排除消息正文和自有控件引发的无关变更，保留原生列表、标题、转发候选和周期校准。
- 修改原有翻译后二次确认：四种范围内平台的原生输入含汉字时，首次 Enter/发送只翻译并填回同一输入框，第二次独立操作提交当前译文或编辑稿。非汉字原生输入直接交网页发送，不调用发送翻译。取消该路径的宿主弹窗，不新增发送入口、模式或配置。辅助输入和附件维持各自合同。

## 已取得的证据

记录根目录为 `output/switch-message-performance/run-yVJwA9/`。所有性能数字属于重写版的隔离负载；原版没有运行，不能据此称与 Free 同速或更快。

- `storage/report.json`：12MB 私有历史的 Store 选择账号中位数从 42.09ms 降至 1.67ms；这是本地逻辑与温热文件系统测量，不是整页呈现时间。导航 SHA ABA 的前后复现分别保存在 `storage/aba-before-results.json`、`storage/aba-after-results.json`。
- `before-4-large-06/results.json`、`before-8-large-02/results.json`：相同最终 driver 和 fixture 的修复前基线，分别 4/8 个真实活跃客体、约 9MB 配置、40 次切换和 100/200 条合成来信。原生身份、来信翻译、未读更新、账号隔离及正常退出均通过。不是关闭标签数替代负载。
- `native-staged-send/run-TjBgGY/results.json`：旧候选的 27 项主流程通过，但末项受控延时真实 insertText 显示晚译文会拼接到用户新稿，整体验收因此被退回；未发生发送。修复在浏览器 beforeinput 边界阻断已失效的机器插入，保留人工输入，不新增 IPC 恢复权限；也补齐回填期间重复 Enter 的尾事件拦截。
- `native-staged-send/run-L9b8bx/results.json`：最终 `c845a6a7…` 生产 preload 的 30 项实际 Electron 检查通过，涵盖四平台 Enter/按钮两步发送、非汉字零发送翻译调用、编辑、失败/取消保稿、IME/Shift+Enter、回切账号及受控晚写期间继续编辑/同 editor 换会话。最后两项真实原生 delegate 均执行并完成一次，页面保持可见与焦点，新稿逐字保留且发送数不变。独立复核见 `native-staged-send/final-independent-check.json`；没有单独记录 beforeinput.defaultPrevented，不把源码因果判断写成事件级日志实测。
- `unit-final-v4.log`：最终源码 998 项 Node 检查通过。`chat-final-v4-results.json` 的 16 项聊天回归通过。桌面 UI 26 项见 `output/playwright/desktop-run-QbMTuw/desktop-results.json`；之后仅增加 preload 的 Enter 尾事件一行，相关逻辑与实际聊天回归重新通过，桌面 UI/主进程/配置源码保持相同身份。
- `performance-comparison.json`：独立复核同 driver、fixture、运行时、8,990,137 字节合成私有历史、40ms 本机服务延迟及平台组合；每个客体心跳均增长，无重载。4/8 活跃会话的点击→原生挂载 P95 分别为 67.7→10.6ms、54.6→10.1ms；点击→两次客体 rAF 为 194.8→63.3ms、159.7→66.3ms；来信→译文 DOM 为 201.7→140.2ms、183.1→142.8ms。100/200 条消息无漏译、重译、串号；普通/纯净 WA 原生到达计数与生产未读刷新均逐账号核对。4 会话角标 P95 为 205.9→213.6ms，没有改善，8 会话为 218.6→176.4ms。
- `stress-8-large-01/results.json`：最终源码 8 个活跃客体持续 180 秒，100 次切换、896 条消息，漏译/重译/串号/后台未读缺失均为 0。挂载 P95 12.1ms，两次客体 rAF 86.3ms，译文显示 148.1ms。计时后另由原生窗口截图核对末批 107–112 的消息和译文，所有自有进程正常退出。三分钟不代表长期运行或内存泄漏验收。
- `enhancements/browser-zyBS6g/results.json`、`enhancements/browser-summary.json`：以禁用/旧/新/新/旧/禁用顺序分别启动独立 profile，只替换两份已知增强 preload 的注册路径，其余生产主进程、桥接与状态不变。100 个联系人、200 条初始消息及 8.2 秒内 80 条追加消息场景下，旧备注扫描两次均为 48，新版均为 8；ScriptDuration 约 148–153ms 降至 54–68ms。消息场景 LayoutCount 均为 40；不能把样式计算减少说成所有网页布局更快。启用组的备注持久化显示、原生标题替换、转发候选显示及清理均通过，周期校准保留；六个自有实例全部正常退出。这是增强模块的受控诊断，不是原版或完整真实平台性能验收。

这些性能结果是一次顺序、本机、温热文件系统的隔离观察；两次 rAF 是呈现机会，不是显示器像素呈现证明。输入回显指标在测试明确设置客体焦点之后计时，不能冒称产品自动恢复系统焦点。API 延迟为本机固定 mock，真实网页加载和外部服务速度仍分开记为未验收。

## 最终安装器与数据边界

[Flyme 0.1.12 r2 Windows x64 安装器](../release/Flyme-0.1.12-installer-r2/Flyme-0.1.12-windows-x64-setup.exe)为最终交付，115341727 字节，SHA-256 `627ad460ced614ce8cc9a6ed9b192094a6a272e6b36b2a62ec3319dbcb47c6fb`；328 项载荷清单 SHA-256 `b4ccac9f024179b47bff519ba49e67d7a36dd60debaccb5ec1ae30289d92321f`。95 项输入冻结、83 份业务源码、运行时和依赖字节核对见 `source-final-release-r2.json`、`final-payload-check-r2.json`、`final-r2-independent-review.json`。

安装器内确切载荷的项目外运行见 `output/package/run-oSDcpN/package-results.json`，5 项检查通过；83 份业务源码、9 包／167 份依赖文件逐项匹配，不借用祖先 node_modules，真实本机 HTTP/CONNECT、远端 DNS 与错误认证对照通过。该旧检查脚本的退出码来自 Windows shell 启动器，没有独立记录 packaged main 的退出码；不能把它单独写成实际主进程 exit 0 的证据。最终原生 30 项及性能检查另有实际主进程和已观测 PID 的完整退出记录，包运行是否残留由独立精确路径 CIM 复核。

[最终实际安装 11 项](../output/installer/installer-results-Free-Rebuild-installer-test-kkyrJd.json)通过：全新安装、运行中拒绝覆盖、同路径升级、0.1.11 r3→0.1.12、真实锁文件卸载失败后的完整回滚、卸载重装、未知文件及测试 DPAPI 凭据保留、快捷方式归属与冲突保护。新 `state.json.navigation.json` 夹具与完整 data 树一并核对保留；这是隔离文件／测试登录标记，不能替代真实平台登录状态验收。真实 Windows Run 键只读前后 SHA 相同，本次 UUID 测试启动项根已清理。真实用户数据未用于测试。

首个 0.1.12 安装器（SHA `9dd4b84b…`）业务和 11 项安装流程通过，但随包使用说明仍是旧版标题，已 HOLD。r2 只更正专用说明模板，独立重算差异仅 README 与生成清单；业务、运行时和 helper 完全相同，仍对 r2 重新执行了全部安装流程。根项目 README 并非随包说明的来源，专用模板为 `scripts/package-readme.md`；此前核对时的错误比较没有计为通过。默认沙箱无法启动 NSIS 的失败构建与日志继续保留，随后在已授权构建范围内成功编译，没有修改编译器或业务白名单。

本轮仅本地交付，未上传或部署。安装或升级前正常退出旧版，包括托盘。[独立只读清理](../output/switch-message-performance/run-yVJwA9/installer-cleanup-independent-r2.json)确认两种品牌的六个测试快捷方式、固定安装登记和本次 UUID 测试启动项均不存在；真实 Run 哈希未变，安装目标与本次项目外载荷的精确路径进程均为 0。旧的 PowerShell 转义失败与默认权限不可访问记录保留，最终结果由修正命令后的实际宿主只读查询确认，未把错误当作“不存在”。

电话号码关联仍未完成根因定位及实际验收；真实平台登录、外部翻译服务耗时、真实收发/送达及长时间运行不由隔离测试替代。

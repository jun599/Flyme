# 2026-11-01：翻译恢复与顶部开关（源码，未打包）

本轮修改四个业务文件，保留此前已完成的主线程写盘修复。版本号仍为 0.1.15，没有构建安装包或更新下载站。用户反馈来自“之前的版本”，具体安装版本及那条真实引用消息的结构未提供，不能把夹具通过写成远端实机已修复。

## 改动与根因

| 问题 | 已确认的原因 | 当前处理 |
| --- | --- | --- |
| 翻译需要刷新才显示 | 请求完成时消息节点短暂卸载、来源元数据或正文短暂不匹配，旧代码丢弃结果后永久保留 `loading`；同一节点恢复后被相同内容扫描短路 | 当前代际、当前记录的已结束请求改为 `invalidated`，只在后续扫描重新核对完整身份后恢复排队；永久移除和换对象仍丢弃 |
| 服务失败遇到短暂卸载 | 原错误分支也会遗留没有请求在运行的 `loading` | 先保留 `failed` 状态；消息合法挂回后显示手动重试，不因重新挂载自动调用服务 |
| 开关与语言名称混在一起 | 语言名称前的复选框同时承担开关功能 | 移除语言名称前的复选框，在对应语言下拉右侧分别显示“发送翻译”“接收翻译”滑动开关 |
| 连续改两个设置时相互覆盖 | 渲染端用各自读取的旧账号完整 `translation` 发送保存，后一个请求覆盖前一个字段 | 复用 Store 已有合并契约，只提交当前改动字段；语言选择、两种开关、账号默认和会话覆盖各自保留 |

没有更换容器、沙箱、IPC 协议或平台适配方式；`currentIncomingMessage` 的代际、消息 ID、完整正文、物理行、方向、时间、星标、来源及图片签名校验保持原样。没有增加自动刷新账号、自动发送或原文失败回退。

业务来源：`src/chat-preload.cjs`、`src/renderer/index.html`、`src/renderer/styles.css`、`src/renderer/app.js`。其余 82 项运行源码与 package 输入相对上轮冻结保持不变；完整 86 项前后身份见 [performance-sources.json](../output/mention-refresh-fix-20261101/performance-sources.json)。

## 引用回复的证据边界

已有原版静态材料表明普通版/纯净版对外层消息模型取 `body/caption`，引用预览不作为另一条正文上传。现有已保存的当前 WA 真实结构仅覆盖普通消息，没有用户那条引用预览 DOM。不能删除引用过滤、把未知来源当已确认来源，或用猜测的 WhatsApp 类名冒充真实结构。

本轮对现有选择器契约补充 `blockquote`、`.reply`、`.reply-message`、`.quoted-mention` 四种**人为构造**布局，覆盖引用内不同 ID/方向、外层回复的内联提及及引用独立更新。只翻译外层实际回复正文；引用预览不进入翻译和普通 AI 上下文，也不因引用文字更新重译回复。这证明这些选择器下的本地逻辑，不是远端旧版截图的结构验收。

## 已完成的验证

| 验证 | 结果与证据 |
| --- | --- |
| 完整 Node 回归 | 1104/1104，[日志](../output/mention-refresh-fix-20261101/unit-complete-final.log) |
| 项目桌面回归 | 27/27，[报告](../output/playwright/desktop-run-nYrooY/desktop-results.json)；正常完整加载主界面，账号/Session 隔离、开关与发送确认流程通过 |
| 原聊天回归 | 16/16，[本轮日志](../output/mention-refresh-fix-20261101/chat-final.log)；普通、历史、两步发送、失效与取消保护保留 |
| WA 普通/纯净完整正文和引用 | 30/30，[报告](../output/chat-message-content/run-WlIiK1/results.json)；包含图片附言、重复段落、空媒体、历史手译、引用正文及上下文 |
| WA 普通/纯净、TG K/Z 拆挂时序 | 20/20，[绿色报告](../output/mention-refresh-fix-20261101/electron/run-GMIBFj/results.json)；冻结修复前源码恰好 8 项失败，[红色报告](../output/mention-refresh-fix-20261101/electron/run-X8Khvl/results.json) |
| 顶部开关实际 UI 操作 | 7/7，[报告](../output/translation-toggle-ui-20261101/run-FchJtP/results.json)；实际主进程/渲染端、同一轮连续改两开关、语言独立、作用范围、两账号切换、最小窗口/AI窄容器、重启与恢复默认 |
| 群翻译确认流程 | 13/13，[报告](../output/group-translation-dialog/run-yCVpm4/results.json)；确认/取消和新增/编辑仍按原契约执行 |

时序测试使用真实 Electron DOM、生产 guest preload 与 ChatBridge，只在测试派生 preload 中控制回包瞬间拆挂。自动成功恢复有 2 次 guest IPC、1 次 mock 服务调用，证明复用了已有缓存；服务拒绝挂回后只有可信手动点击才调用第 2 次服务。永久移除和同 ID/正文换 peer 时，带标记的旧结果未曾短暂进入 DOM。此处“服务一次”仅覆盖自动翻译；显式重译遇到同一拆挂时序的 API 次数不在这项承诺内。

新增专项检查可分别运行 `node tests/chat-refresh.cjs`、`node tests/translation-quickbar.cjs`；现有普通/附言检查继续使用 `npm run test:chat-content`。这些命令均使用独立测试目录，不用 `npm start` 代替隔离测试。

首次普通权限测试受文件硬链接/本机网络沙箱限制，原始失败日志保留；随后以已授权的项目隔离开发测试范围运行，完整通过，没有修改测试断言来规避权限限制。早期引用夹具选择器误把包裹行当直接消息行，已纠正测试定位，保留原失败记录。

## 启动错误与隔离状态

一轮顶部 UI 测试在 `firstWindow` 创建后就做了错误的隔离目录断言，随后关停仍在执行 `loadFile` 的测试应用，触发生产启动错误弹窗。其错误文字与用户截图相同，但该轮没有在断言前记录 PID，不能把窗口归属写成独立确认。测试已改为等主界面完整加载后检查身份；后续完整桌面及两次重启 UI 均正常。生产 `main.cjs` 未改，不吞掉真实启动错误。

全部操作使用独立 output profile、公开聊天夹具与 mock 服务；没有读取真实 `data/`、操作真实登录账号、外发消息、运行/解包原版 Free，或新增付费调用。顶部 UI 自有测试进程清退及可重建运行时副本清理见 [cleanup.json](../output/translation-toggle-ui-20261101/cleanup.json)。完整原始证据保留。

## 性能与未验证项

使用相对本轮改动前的冻结源码 A 与当前 B，按 A/B/B/A 执行四场。两端都包含上轮写盘修复，每场均为 **8 活跃会话、40 秒、40 次切换、200 条新消息、8MiB AI 历史、40ms 回环 HTTP mock**；不是关闭标签数量代替活跃规模。四场合计 800 条消息、160 次切换、160 次已聚焦输入，无漏译、重复、串号、后台未读缺失；完整源、运行时及夹具身份一致。独立逐消息/逐账号复算及端口、PID 核对见 [independent-abba-analysis.json](../output/mention-refresh-fix-20261101/performance/independent-abba-analysis.json)，运行时副本清理见 [performance-cleanup.json](../output/mention-refresh-fix-20261101/audit/performance-cleanup.json)。

| P95，毫秒 | 修复前 A1 / A2 | 修复后 B1 / B2 |
| --- | --- | --- |
| 点击切换 → 主进程挂载 | 9.96 / 9.32 | 12.87 / 11.65 |
| 点击切换 → 客体两个 rAF | 73.22 / 75.29 | 91.98 / 74.68 |
| 新消息出现 → 译文 DOM | 146.70 / 139.70 | 149.40 / 141.00 |
| HTTP headers → 译文 DOM | 10.27 / 12.57 | 10.26 / 6.76 |
| 已聚焦输入事件 → 同客体下个 rAF | 13.50 / 13.20 | 13.00 / 14.80 |

**不能声称全项等速。** 挂载 P95 在两个 B 样本均高约 2–4ms；第一个 B 的两帧等待较高，第二个 B 则接近 A。B2 还有一次 55.05ms 挂载尾值、126.97ms 两帧尾值，保留原始记录，没有用平均值掩盖。跨进程时钟不确定度约 2ms，不据子毫秒输入请求差异宣称更快。rAF 只是渲染机会，不是物理像素呈现；输入探针在压力段结束后单独运行，不能当作压力下的每次键盘延迟。上述是在指定本机负载中测得的差异，尚不能单凭它们归因到这次四文件变更的某一分支。

对 B2 尾值的静态核对发现同一切换窗口附近有一次导航 worker 写盘 wall-duration 48.39ms，没有注入慢盘。worker 与主进程 epoch 未独立映射，缺少细粒度主进程 trace，不能把时间重叠写成主线程阻塞因果；已有宿主 59ms 长任务发生在 warm-before 阶段，后续计数未增，也不能用于解释该尾值。[尾值核对](../output/mention-refresh-fix-20261101/audit/performance-b2-outlier.json)与[独立指标说明](../output/mention-refresh-fix-20261101/performance/independent-abba-summary.md)保留原始范围。

首次受限启动及一次独立前台激活超时均为 0 消息，保留失败原件，未计入四场。后续由主 Agent 单独选择唯一标题/可执行路径匹配的窗口，经 `sky.activate_window` 激活，再放行 before/after 闸门；实际主进程确认前台条件并正常退出。没有通过脚本模拟 Windows 前台激活或放宽测量条件。

最终证据由本轮 [delivery.json](../output/mention-refresh-fix-20261101/delivery.json) 汇总。此前写盘修复的故障注入和真实按键结果见[上轮核对](input-latency-20261101.md)，不把旧数据当成此次性能重跑。

真实平台网页加载、外部翻译耗时、真实消息送达、长期运行以及远端旧版引用消息仍未由本轮本地夹具验收。原版 Free 未运行，没有等速或完整等价结论。安装包按用户“先不要做安装包”要求保持原样；源码修改不会自动进入已经安装的旧版本。

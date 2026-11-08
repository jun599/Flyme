# Flyme 0.1.16：切换尾延迟与本地安装交付

后续发布状态：2026-11-01 已按用户部署最新版的明确授权，将本文同一 0.1.16 原安装器发布到[正式下载站](https://104.194.153.247/flyme/)，主入口从线上 0.1.13 更新为 0.1.16。文件哈希一致，页面与下载检查通过，不添加更新记录，旧 `/free/` 地址继续跳转。[部署回执](../output/download-publish-0.1.16/results.json)。以下“仅本地交付／没有上传”保留本地验收完成时的事实，原始交付 JSON 不改写；本次未重新执行客户端或安装生命周期验收。

本轮已定位并修复进入页面激活与译文显示关键路径的一项冗余文件操作；最终业务、测试与构建输入已冻结。同份源码的安装器构建、实际安装生命周期 11 项及独立系统清退核对通过，可以本地交付。没有运行原版 Free、访问真实 `data/`、操作真实聊天或调用外部翻译服务，也没有上传或部署。原版等价、真实平台网络和长期稳定性不在本次通过结论内。

## 根因与修复

实际调用链为 `selectAccount → selectNavigationAsync → AtomicWriter ACK → 激活页面`，译文链为 `翻译结果 → 持久缓存 ACK → guest 显示`。此前将热写移入 worker 后，主线程仍有意等待保存确认；worker 每次执行的递归 `mkdirSync` 即使目录已存在也可能发生长等待。不是每次切换重写约 9MB 主配置，也不能仅凭与其他 worker 慢段同窗，把此前的 121.87ms 唯一归因到某次调用。

新的 180 秒自然诊断中，最大挂载 68.03ms 的导航请求包含 61.54ms `mkdirSync`，最大响应头到译文 DOM 185.43ms 的缓存请求包含 162.38ms `mkdirSync`。相应操作的线程 CPU 计数为 0，主线程仍心跳、没有重叠 GC，ACK 传递约 0.12／0.33ms；另有自然 `writeFileSync` 约 255ms、CPU 计数 0 的记录。证据支持文件 API 的非 CPU 等待进入关键路径，不能进一步唯一指认物理磁盘、杀软、文件系统锁或系统调度。

只修改 `src/atomic-writer.cjs`：正常直接写临时文件并原子替换；仅写入返回 `ENOENT` 时创建目录后重试，并再次核对主配置，避免目录和主配置同时消失时产生孤立导航文件。保留 ACK 后才提交状态、失败反馈、不确定结果语义、原子 rename、路径限制与退出等待。没有改容器、沙箱、消息识别、翻译策略或发送权限。

最终 writer SHA256：`063d23655867d00a8601d042d42c17eaad24d0e41d53b1abdbc6008455b2fb98`。新增四项正式测试，writer 共 13 项；旧代码的冗余 mkdir 红测及中间版本遗漏主配置复核的实际竞态红测均保留。

诊断与红绿证据：

- [自然窗口逐请求分析](../output/tail-latency-fix-20261101/diagnosis/natural-analysis.json)、[诊断解释](../output/tail-latency-fix-20261101/diagnosis/natural-review.md)。自然诊断附加心跳／GC／时钟校准，不能当普通速度 A/B。
- [Node 自然等待探针](../output/tail-latency-fix-20261101/diagnosis/run-k0CKN1/results.json)、[分离 worker／main CPU 与等待的控制探针](../output/tail-latency-fix-20261101/diagnosis/run-bI32C8/results.json)。CPU 时间读数有 Windows 计时粒度限制。
- [受控目录延迟与错误合同](../output/tail-latency-fix-20261101/writer-review/probe-results.json)、[主配置删除竞态红测](../output/tail-latency-fix-20261101/writer-review/primary-race-red-physical.json)、[最终正式测试回执](../output/tail-latency-fix-20261101/writer-review/formal-final-delivery.json)。

## 当前源码回归

本轮实际重新运行：Node 1244／1244，桌面 27、聊天 16、正文／图片附言／历史／引用 30、拆挂刷新 42、窗口生命周期 7 项通过。测试前后 260 项源码、测试及构建输入一致；不把历史结果计为本次重跑。

- [Node 日志](../output/tail-latency-fix-20261101/npm-test-final.log)
- [桌面](../output/tail-latency-fix-20261101/desktop-final.log)、[聊天](../output/tail-latency-fix-20261101/chat-guest-final.log)、[正文与附言](../output/tail-latency-fix-20261101/chat-message-content-final.log)、[拆挂刷新](../output/tail-latency-fix-20261101/chat-refresh-final.log)、[生命周期](../output/tail-latency-fix-20261101/window-lifecycle-final.log)
- [260 项最终冻结](../output/tail-latency-fix-20261101/source-final-release.json)：SHA256 `0e844008ee9bb5c19fe9596fcef47affb11b8fdff066d2adc445806f54c759cf`。

本版包含此前尚未打包的输入回显写盘移出主线程、独立收发翻译开关、拆挂翻译状态恢复及九项审查修复；其各自红绿和边界仍见对应历史文档。这里报告的是最终累计源码的重新回归，不把单项修复前后的速度对照合并归因于本次 writer 变化。

## 普通窗口速度对照

按 A/B/B/A 串行运行，每场 8 个活跃 guest（WA 普通／纯净与 TG K/Z 各 2 个）、约 9MB 配置（其中 AI 历史 8MiB）、40 秒、40 次真实信任点击切换、200 条消息及固定 40ms 回环 HTTP mock。40 次已聚焦输入在压力段后单独测量；原生可见与聚焦门不计入性能。源码、运行时与夹具逐文件哈希一致，A/B 仅 writer 与版本元数据不同。

| 指标 | 基线 P50／P95／最大值 ms | 修复版 P50／P95／最大值 ms |
| --- | --- | --- |
| 点击到原生挂载（各 80） | 7.88／11.66／43.08 | 7.71／11.82／33.07 |
| 点击到 guest 两帧（各 80） | 60.78／88.39／91.68 | 60.91／87.91／108.32 |
| 消息到识别（各 400） | 73.67／84.87／94.54 | 73.21／83.38／96.79 |
| 本机 HTTP（各 400） | 46.54／59.58／75.22 | 46.54／61.45／79.22 |
| 响应头到译文 DOM（各 400） | 3.26／8.69／58.18 | 3.12／11.04／46.78 |
| 消息到译文 DOM（各 400） | 125.10／145.40／186.30 | 124.60／146.40／178.60 |
| 后台消息到宿主徽标（各 351） | 77.22／189.32／211.82 | 77.10／196.48／220.29 |
| 同 guest 输入到下一 rAF（各 80） | 6.10／14.40／15.30 | 7.00／13.90／16.40 |

四场共 800 消息、160 切换及 160 输入，无漏译、重复、串账号或后台未读缺失。修复版在正常压力段导航与缓存各自 `mkdirSync` 为 0；基线每场分别为 40／200，正控制有效。普通负载没有重现此前 122ms 挂载，不能宣称已经消除所有系统尾延迟。翻译 P95 增约 1ms、响应头到 DOM P95 增约 2.35ms、后台徽标 P95 增约 7.17ms，guest 两帧最大值也增加；这些描述统计不证明完全等速或显著加速。rAF 是绘制机会，不是物理屏幕呈现。

[独立原始链与哈希审计](../output/tail-latency-fix-20261101/performance/independent-abba-analysis.json)验证四场 `01-A-baseline`、`02-B-candidate`、`03-B-candidate-r2`、`04-A-baseline`，以及正常退出、精确 exe/PID 与本机端口清退。原 `03-B-candidate` 在 before 人工原生激活门超时，压力尚未开始；失败原件保留，不算通过也不参与四场统计。

以上是本机生产入口和隔离平台夹具。真实平台加载、电话号码关联、第三方服务延迟和长期稳定性没有被替代验证；没有 Free 运行基准，不能宣称与原版等速。

## 安装交付

本地安装器：[Flyme 0.1.16 Windows x64](../release/Flyme-0.1.16-installer/Flyme-0.1.16-windows-x64-setup.exe)，115408478 字节，SHA256 `1e0b4b2d18d13a8b4a157920002e9b323c252019e7eed4cace4debed8bba844e`；[校验文件](../release/Flyme-0.1.16-installer/Flyme-0.1.16-windows-x64-setup.exe.sha256)。此前 0.1.15 原安装器 SHA256 仍为 `11e745490867b37309072d850e3ed078fd93f7be878c7c442ee1160d33e79b8e`，未覆盖。

root 亲自执行的[独立载荷核对](../output/tail-latency-fix-20261101/audit/payload-review.json)通过：260 项冻结输入、85 份源码、9 个依赖包／167 文件、330 项安装清单（含清单自身共 331 个实际文件）匹配；没有额外文件、真实 data、浏览器会话、密钥、开发测试日志或原包分析材料。manifest SHA256 为 `8710eba04c17bd660c3dbb65e22c2d3c96875412c0ac0e94f48edf2775f8f0d6`。

- [便携载荷仓库外运行 5 项](../output/package/run-B2KJXr/package-results.json)、[实际安装载荷仓库外运行 5 项](../output/package/run-iw0hGP/package-results.json)均通过。使用系统 Temp 的独立 cwd／数据目录，清除依赖搜索环境，实际检查 SOCKS5 HTTP／CONNECT、远端 DNS、错误认证拒绝及正常退出，不能依赖祖先 node_modules。
- [安装事务自测 11 项](../output/installer/self-test-Uw94qf/results.json)通过，含写入／journal 失败、未知冲突文件保留和部分卸载恢复。
- [同一安装器的实际生命周期 11 项](../output/installer/installer-results-Free-Rebuild-installer-test-XSG57G.json)通过：真实冲突快捷方式拒绝、新装完整哈希、锁文件卸载失败回滚、运行中拒绝升级、同目录升级、卸载重装、0.1.15→0.1.16、公开登录 marker／导航／DPAPI 及未知文件保留。测试仅位于唯一 `Free-Rebuild-installer-test-XSG57G` 目录；注册及快捷方式依既有授权临时建立与清理，真实 Run 前后摘要一致。

额外进程采样不替代实际安装测试：首轮 observer 在 target 创建前因某个后代进程 exe 路径不可读而中断，原 wrapper 因此 exit 1，`integrationError=null`；原安装测试没有重跑且 11 项通过。随后附着同一测试 Node 的恢复 observer 正常结束；4 个临时卸载 worker 捕获了 PID、创建时间及精确隔离 target 引用，但 exe 路径仍不可读。不能将 null 路径当退出、不能宣称完整取得全部历史 worker 身份或路径。安装测试中的旧保护 PID 8624 前后均不存在，只能证明该标识状态一致，不代表取得当前真实 Flyme 实例的前后身份基线。

[最终独立清退](../output/tail-latency-fix-20261101/audit/installer-cleanup-independent-final.json)通过，SHA256 `f33ed5ebe76e02455b4e31a5eb7ade27f9ae8347dc91944a6485b16a6c1dc851`：12 个已知精确路径进程与唯一 target 命令关联为 0，276 条观测身份及 2 个树外 PID 的原身份均已退或明确重用；4 端口无监听、6 链接／固定登记／本轮 UUID 不存在，真实 Run 摘要仍匹配。CIM 查询含当前审计 Node 的 PID、exe、创建时间及相同查询机制的正控制。3 个 PID 已被新进程复用且新路径仍未知，以不同创建时间证明原身份退出；没有终止这些新进程。4 个历史 exe 路径未知的卸载 worker 也分别按 PID／创建时间确认原身份当前不存在。

只读审计工具的三项偏差保留原件：首次 URL 断言漏认了经本机 SOCKS 映射的固定 `.invalid` 夹具域名；Windows PowerShell 5 默认编码误读无 BOM UTF-8 路径；最后对已明确创建时间不同的重用 PID 仍要求新 exe 可读，属于过严断言。均按未改的实际合同和原始数据修正，仅重跑只读审计，没有改业务、削弱原安装测试或重新运行安装器。[首轮失败](../output/tail-latency-fix-20261101/audit/cleanup-attempt1-before-native-failure.json)、[编码失败](../output/tail-latency-fix-20261101/audit/installer-cleanup-independent.json)、[重用判定失败](../output/tail-latency-fix-20261101/audit/installer-cleanup-independent-accepted.json)不改写为通过。

6 份本轮可重建性能 runtime 副本已在独立哈希／进程核对后[安全清理](../output/tail-latency-fix-20261101/runtime-cleanup.json)，共 2312011545 字节；保留源快照、profile、原始报告和失败证据。安装生产者过程见[交接](../output/tail-latency-fix-20261101/installer-build-acceptance.md)，最终根复核见[交付回执](../output/tail-latency-fix-20261101/delivery.json)。本轮仅本地交付，不更新远程下载站。

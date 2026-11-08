# 四处缺陷修复与整套交互回归

日期：2026-10-26（America/New_York）。本轮按[上线前检查](prelaunch-review.md)的PRE-01…04修复，不改变其他保留能力范围。只运行本项目重写版与隔离fixture；原版入口、原生模块和安装器未运行，真实data/账号/API未操作，未打包或发布。原提示音作为已提取的静态WAV复用，不是执行原版程序。

**结论：四处确定缺陷已修复，对应回归及现有整套本地交互回归通过；原版全部保留能力仍未完成。** 不以这次通过取消后面的未实现和未验证清单。

## 修复与直接证据

| 问题 | 最终实现 | 对应回归 |
| --- | --- | --- |
| PRE-01 代理凭据错误路由 | 认证仅在当前有效账号/view、独立HTTP(S)代理开启、实际生效快照一致且挑战host/有效port匹配时解密。关闭/系统代理、错地址/端口、网站认证、旧view/旧配置及解密失败不回退保存凭据。Session代理设置串行化，首次未知或代理四字段变化先清HTTP认证缓存，再设代理/关闭旧连接，成功才提交快照；配置中/失败不使用旧快照。 | 代理helper6组、真实main函数8组；专项R使用实际Electron login listener发起匹配/disabled/错host-port/网站/退休view挑战。D另有真实localhost HTTP407正例。 |
| PRE-02 关闭态遮挡 | 去掉覆盖整个标签的绝对定位操作层，名称、已关闭标记、⋯和打开/关闭按钮都在正常布局。压缩态两行保留所有操作；不是隐藏菜单或只留右键。 | P对横版/竖版/压缩态逐个做名称及按钮中心hitTest、真实鼠标菜单/打开/关闭、键盘、取消不写盘、同ID分区/Storage重开；不允许右键fallback抵消原入口失败。 |
| PRE-03 角标字段未接通 | 从runtime.newMessages重建权威Map，onView消费顶层observedNewMessages，删除旧unreadCount路径。关闭/移除清理；实际展示、非最小化且聚焦时视为已读。失效/旧view消息不增加计数。 | R的两个真实demo guest产生新消息，验证账号+平台角标、历史前插/节点重挂去重、读取清除、隐藏/失焦累积、返回/聚焦清除及关闭清除。仍只代表本地观察消息，不冒称官方未读。 |
| PRE-04 声音依赖系统通知 | 宿主固定声音事件与messageNotice独立；renderer复核账号/静音/开关后播放原静态assets/message.wav。系统通知silent:true，避免双声。失败显示真实提示。 | main测试覆盖通知模式×声音×静音×前后台24组合及系统通知不可用；R验证通知off时实际play成功、时间推进、运行中非零音频信号、与原WAV逐字节一致，以及声音关闭/静音/播放失败分支。 |

代理认证缓存清理使用Electron的[clearAuthCache](https://www.electronjs.org/docs/latest/api/session#sesclearauthcache)，针对Session的HTTP认证（含Basic/Digest），不调用clearStorageData、不删除Cookie、Storage或登录目录。同配置普通重建不重复清理。配置失败会销毁仍归属当前任务的半建view并保留真实错误，不留下可复用的空白成功记录。

音频文件SHA-256为`21e65dbd4456fc80f5423e6aa35b3eafbab2ea87a121cd910aee111324935c15`，70044字节，约0.794秒。原提示音资源来源登记在[source-provenance.md](source-provenance.md)。浏览器播放和非零信号已验证，物理扬声器及用户系统音量没有人工听音验收。

## 本次实际验证

最终代码为13份JS/CJS/HTML/CSS，加1份固定WAV，共14份身份文件；所有实际报告均须与当前文件一致，单元检查不当作真实平台验收。

| 套件 | 实际结果与证据 |
| --- | --- |
| U：npm test | [81/81通过](../output/acceptance/four-fixes-final-unit-results.txt)，无跳过，新增14组针对代理边界、认证缓存、计数及声音策略。 |
| R：npm run test:fixes | [9组通过](../output/four-fixes/run-geHYZz/results.json)，应用及runner自然退出0，14份起止一致；含实际WAV播放、角标与native认证监听。 |
| P：npm run test:interaction | [23/23通过](../output/interaction-parity/run-aKjKhG/results.json)，failed/errors/blocked为空，runner及两次应用自然退出0，无孤儿guest；14份身份文件起止一致。 |
| D：npm run test:desktop | [24/24通过](../output/playwright/desktop-run-I8GBWI/desktop-results.json)，最终身份重新运行，应用与runner退出0。 |
| L：npm run test:local | [13/13通过](../output/local-workflows/run-GZJkoR/results.json)，failed/pageErrors为空，两次应用自然退出0（378/288ms），runner退出0、14份起止一致。 |
| G：npm run test:chat | [9组通过](../output/acceptance/four-fixes-final-chat-results.json)，runner退出0、14份起止一致；未独立断言fixture应用自然退出，不扩大结论。 |

[整合manifest](../output/acceptance/four-fixes-integration-manifest.json)保存报告哈希、14份文件哈希、实际runner/应用退出范围与原WAV字节身份。主Agent逐份复核当前源码与起止身份一致，没有用边改代码时的旧通过记录充当最终结果。

实际截图：[横版关闭态](../output/interaction-parity/run-aKjKhG/closed-controls-horizontal.png)、[竖版关闭态](../output/interaction-parity/run-aKjKhG/closed-controls-vertical.png)、[压缩态](../output/interaction-parity/run-aKjKhG/closed-controls-compressed.png)、[账号/平台角标](../output/four-fixes/run-geHYZz/noncurrent-message-badge.png)。这些是当前壳层画面，不作原生网页合成像素等价证明。

历史失败保留不覆盖：[首次上线前真实菜单失败](../output/interaction-parity/run-lEALiQ/results.json)是修复目标。专项脚本的[run-yzH2Cj](../output/four-fixes/run-yzH2Cj/results.json)未先实际读取B账号却假定计数归零；[run-3hwToi](../output/four-fixes/run-3hwToi/results.json)在Windows单窗口blur未真正失焦，失败于环境前提。最终用真实选择读取、同应用隔离空白窗口切焦点建立前提，保留原计数和声音断言，未改产品代码掩盖失败。原音频换入前的合成音阶段P/D、R结果也只作该阶段记录，不充当最终身份结果。

## 仍未完成或未验收，不因本轮修复而删除

| 分类 | 明确剩余内容 |
| --- | --- |
| 已有静态证据，但未实现完整链路 | 逐消息手译/失败重译、己方消息翻译；Signal原生/LINE扩展及其他网页容器的完整消息适配；语音翻译、批量/定时任务、环境保存/复用/模板；自定义UA、原代理测试/粘贴解析、认证SOCKS；完整三语言、TG汉化、WA归档、原启动/任务栏/托盘模式。 |
| 已有本地实现，但不能用fixture代验 | WhatsApp/TG真实登录、私聊/群/频道、双向翻译、引用/编辑/附件/附言、权限/通话/下载、完整Cookies/IndexedDB/SW登录恢复；用户自己的OpenAI模型/额度/网络与Google持续可用性；真实代理出口和系统通知/托盘全路径。 |
| 稳定性与环境尚未验证 | 至少3活跃账号并发、实际目标活跃规模、8小时运行、断网/睡眠恢复、内存趋势、所有DPI/分辨率；50/100个关闭标签不能替代活跃网页性能。 |
| 原版证据仍未决 | 截图56/30与包内部分CSS220/105/44的最终级联及清晰度原因；部分原NSIS/原生/远程适配链、快捷回复UI caller、消息级智能回复入口及原通知/语言异常分支。原版继续不运行，不猜测补齐。 |
| 交付尚未执行 | 当前未打包；旧release不能代表当前源码。最终产物、干净环境启动、运行时供应链/签名、素材再分发来源授权等没有本轮验收。 |

原厂激活/计费/云配置同步/分配更新/清理worker及配置导入仍按用户范围取消；Google和用户自购OpenAI保留，不搭建本软件配套后台。日志继续使用有限安全诊断，明确不恢复原始HTML、存储和正文转储；IP继续绑定捕获账号的实际session/代理。全72编号追踪保留在[验收结果](acceptance-results.md)，不把局部回归通过当作原版全部功能完成。

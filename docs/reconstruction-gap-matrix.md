# Free 本地复现差异清单

2026-11-12 Telegram 识别续修：已移除 Z/A 对象、来信、附言与语音接入中的固定部署表，统一为当前页面声明脚本的结构识别；Free 的响应截获/代码改写没有照搬，保留现有容器、沙箱和账号/会话守卫。两份真实官方脚本、换名 fixture 与限定实机验证分别列于 [本轮报告](telegram-module-discovery-20261112.md)，不把结构兼容改进解释为所有未来版本、真实 K 或长期负载通过。

2026-11-10 最新对照续修：用户取消 Windows 任务栏聚合角标，其余四项代码问题及 TG 新消息提醒、TG K 相册分组已修改并进行隔离验收，见[本轮六项状态](parity-fixes-20261111.md)。本轮为源码修改，0.1.31 原安装包未更新；下表仍是历史基线，不能据此重新把旧问题列为当前故障。

2026-10-28，0.1.7当前范围仅双WhatsApp、Telegram K/Z和公共本地功能。旧五万身份固定暂停点已由页面级IndexedDB摘要账本、有限热缓存及累计计数替代，真实Chromium六万初始身份和五千突发检查通过。媒体任务、附言保护、WA号码解析、TGZ语音、发送跳过/星标配置、代理检测及已有中英文消费者已补齐；[当前实现与交付状态](installer-0.1.7-status.md)及[冻结回归](../output/acceptance/watg-017-final-dRHZba/results.json)优先于下面历史基线。“已实现/隔离通过”不等于真实平台或长期负载已验收，也没有Free原版同速结论。

2026-10-27速度与稳定性补充：跨平台后台预热遗漏及页面/账号旧回执回退已在生产链修复，并取得隔离Electron实际流程证据。消息检测的5万身份容量保护已明确可见，失败轮询不再反复全扫描；相同满额集合重载仍不能恢复，自动无损的长期恢复仍缺可靠原生前沿/安全淘汰依据。不得把刷新提示或本机短时测量写成该能力完成、真实平台已验收或与Free同速。当前状态以[本轮汇总](../output/acceptance/speed-stability-current.json)和[验证记录](verification.md)为准。

> 这是实现前差异基线，G01–G37 保留用于追踪，表中源码行号及“当前”均指分析阶段。最新已修复、仍缺失和未验收状态见 [inner-function-audit.md](inner-function-audit.md)、[verification.md](verification.md)；[acceptance-results.md](acceptance-results.md)属于早期验收快照，不要把本表历史差异当作当前实现结果；本地决策见 [implementation-decisions.md](implementation-decisions.md)。

核查基准为用户提供的 Free 2.4.48 x64 安装包、已有离线静态材料、用户截图及 2026-10-26 当前工作区源码。本轮只分析和编写文档；没有修改业务代码、安装或运行原版，没有执行配置导入或操作真实账号。

当前实现具备独立 Electron 容器和部分本地功能，尚未达到“原版保留功能的完整本地复现”。本清单中的“不同”不等于已经决定如何修改；原版规则尚不完整的项目先查明或明确替代规格。

最新范围：配置导入取消；不部署本软件配套服务器、不保留原厂后台及中转。翻译保留Google和用户购买的API，助手使用用户购买的AI API。本轮只更新文档，代码中的现有入口尚未删除。

## 判定方式

- **不同**：原静态材料与当前源码可以明确对照出不同规则。
- **部分**：有一部分流程或字段，完整链路没有覆盖。
- **缺失**：已找到原功能证据，当前对应模块或状态没有实现。
- **未验收**：实现存在，尚缺真实平台或完整操作路径证据，不能据此判为不可用。
- **待查**：原版规格仍不充分，不以自行设计补齐。
- **取消**：用户已明确移除，既不列为遗漏，也不复用原模块。

P0 表示后续开发必须先处理的数据、发送或系统边界问题；P1 为核心流程；P2 为其余功能及表现。优先级不代表延期项目已被取消。

## 账号状态与配置模型

| 编号 | 判定 | 差异及影响 | 当前证据 |
| --- | --- | --- | --- |
| G01 | 不同 P1 | 当前分组为全局列表；原版存在按平台保存的分组与默认组规则。分组树和成员归属不能只靠界面补齐。 | [core.cjs](../src/core.cjs:83)、原版 [renderer-findings.md](../evidence/analysis/renderer-findings.md:108) |
| G02 | 不同 P1 | 当前排序是全局账号数组交换；原版有平台顺序、平台内账号排序、跨组与多选拖动。 | [core.cjs](../src/core.cjs:179)、[app.js](../src/renderer/app.js:493) |
| G03 | 部分 P1 | 当前主要保存一个 selectedId；原版记忆每平台最后选中实例。跨平台返回行为未等价。 | [core.cjs](../src/core.cjs:83)、[app.js](../src/renderer/app.js:388) |
| G04 | 不同 P1 | 当前关闭会话销毁视图且必要时清空 selectedId，没有原 isOff 关闭态；列表仍可显示，但不能完整表达原生命周期。 | [main.cjs](../src/main.cjs:187)、[core.cjs](../src/core.cjs:172) |
| G05 | 部分 P1 | 当前一套全局翻译 provider/endpoint/model/key；账号只显示只读通道。原版真实服务器地址也有全局 SERVER_URL 路径，但通道、账号配置及共享覆盖是另一层。不能笼统把原版说成“每账号独立 endpoint”，也不能据此取消账号通道能力。 | [main.cjs](../src/main.cjs:215)、[app.js](../src/renderer/app.js:442)，详见 [消息规格](spec-messaging-services.md) |
| G06 | 缺失 P1 | 当前没有聊天对象级语言/翻译设置；原 guest 存在 hg-local-trans-<curUser> 的覆盖链。 | [main-se8le.decoded.js](../evidence/analysis/main-se8le.decoded.js:366)、当前 [core.cjs](../src/core.cjs:62) |
| G07 | 缺失 P1 | 原版共享设置不是简单复制整个账号对象；当前没有对应共享模型、覆盖优先级及传播流程。 | [消息规格](spec-messaging-services.md)、[界面规格](spec-ui-workflows.md) |
| G08 | 不同 P1 | 原默认账号模型开启收发翻译、禁止中文；当前新增表单关闭这些开关。原版实际初始状态还受套餐和已保存配置影响。本地默认策略必须显式列入产品决策。 | [renderer-findings.md](../evidence/analysis/renderer-findings.md:89)、[app.js](../src/renderer/app.js:434) |

## 消息翻译与平台支持

| 编号 | 判定 | 差异及影响 | 当前证据 |
| --- | --- | --- | --- |
| G09 | 缺失 P0 | 群组开关当前 disabled，存储无 isGroup，扫描不区分群与私聊。开启接收翻译后，匹配到的群消息仍可能发给所选 API；置灰不能解释为群聊已被排除。 | [app.js](../src/renderer/app.js:457)、[chat-preload.cjs](../src/chat-preload.cjs:138) |
| G10 | 不同 P1 | 当前是Unicode Han检测，发送翻译关闭时也拦普通发送；原containLanguage同样是CJK/Han字符正则而非中文语种识别，原hook另有发送开关、源/目标语言、Signal与发送者例外。主要已确认差异是触发条件和作用范围，不能把现有规则视为原语义等价。 | [chat-preload.cjs](../src/chat-preload.cjs:168)、[chat-bridge.cjs](../src/chat-bridge.cjs:133)、[消息规格](spec-messaging-services.md) |
| G11 | 不同 P1 | 当前发送翻译一律进入宿主模态确认；原有 transConfirm、双输入框及平台 hook 分支。过期/取消/去重可复用，交互规则仍需完整接入。 | [chat-bridge.cjs](../src/chat-bridge.cjs:93)、[renderer-findings.md](../evidence/analysis/renderer-findings.md:119) |
| G12 | 部分 P1 | 当前以首次可见 DOM 为历史基线，只翻译匹配的新节点。原历史翻译开关、缓存、手动重译及译文显隐尚未统一复现；晚到旧历史可能被当前 DOM 方案误判。 | [chat-preload.cjs](../src/chat-preload.cjs:138)、[README](../README.md) |
| G13 | 未验收 P1 | WA 与 TG K/Z 存在 DOM 适配和隔离 fixture，但没有真实第三方登录/收发验收；fixture 不能证明当前平台网页兼容。 | [chat-preload.cjs](../src/chat-preload.cjs:5)、[verification.md](verification.md) |
| G14 | 部分 P1 | 当前 20 个网页/自定义入口不能当作 20 个消息适配。WA 两入口共享一套适配，其余主要为网址容器；demo 不计入真实平台。 | [core.cjs](../src/core.cjs:7)、[chat-preload.cjs](../src/chat-preload.cjs:282) |
| G15 | 缺失及待查 P2 | Signal 原生嵌入、LINE 扩展没有对应实现。原本地入口不能因删除原厂后台而自动取消；生命周期、副作用和可独立替代方式仍需核清。 | [系统规格](spec-system-boundaries.md)、[平台与消息规格](spec-messaging-services.md) |
| G16 | 部分 P2 | 自定义网页当前依赖用户填 CSS 选择器，能覆盖有限文本；不是原各平台内部 hook 的完整替代。 | [core.cjs](../src/core.cjs:75)、[chat-preload.cjs](../src/chat-preload.cjs:282) |
| G17 | 未验收及待查 P1 | 附件选择、上传、附言、引用、编辑消息、语音不能因网页入口存在而算完成。当前普通文件选择可能仍由网页工作，尚无完整保护与真实验收证据。 | [main.cjs](../src/main.cjs:74)、[验收标准](acceptance-plan.md) |
| G18 | 缺失及待查 P2 | 原语音翻译有服务端调用，当前没有用户自有语音服务接入；删除原厂服务不等于已决定删除语音产品能力。具体协议与交互范围待消息规格确认。 | [renderer-findings.md](../evidence/analysis/renderer-findings.md:129)、[消息规格](spec-messaging-services.md) |

## 界面与账号操作

| 编号 | 判定 | 差异及影响 | 当前证据 |
| --- | --- | --- | --- |
| G19 | 部分 P1 | 窄侧栏、水平标签和新增弹窗局部接近截图；完整导航层级、菜单、AI助手、纵向/折叠布局及空/错/多账号状态未成套校准。 | [index.html](../src/renderer/index.html)、[styles.css](../src/renderer/styles.css)、[界面规格](spec-ui-workflows.md) |
| G20 | 缺失 P1 | 原纵向分组树、压缩模式和布局切换没有对应当前状态模型；单纯调整宽度无法实现。 | [app.js](../src/renderer/app.js:150)、[renderer-findings.md](../evidence/analysis/renderer-findings.md:39) |
| G21 | 部分及待查 P1 | 当前菜单只有编辑、打开、前后移、关闭会话和移除。原另有刷新全部、关闭全部、查看IP、译文显隐、日志等入口；“关闭全部”的原静态实现还有仅遍历现存 webview 的覆盖限制，不能仅按菜单名定义。 | [app.js](../src/renderer/app.js:493)、[界面规格](spec-ui-workflows.md) |
| G22 | 不同 P2 | 当前网页缩放最低50%，原界面范围10%–200%；账号缩放持久化与重开恢复也未完整对齐。 | [main.cjs](../src/main.cjs:207)、[renderer-findings.md](../evidence/analysis/renderer-findings.md:112) |
| G23 | 部分 P2 | 当前全局设置主要为主题、托盘关闭、拼写和API。原启动、任务栏、历史翻译、双输入框、确认、去句号、标签、TG汉化、WA归档、声音通知、助手等选项只覆盖子集。系统相关开关需单独判断保留范围和权限，不默认执行。 | [core.cjs](../src/core.cjs:143)、[界面规格](spec-ui-workflows.md) |
| G24 | 部分及待查 P1 | 当前字体、颜色和局部尺寸已调整，但没有全部页面同条件视觉基线。包内外层平台导航声明220/105px、独立账号列210/105px、顶栏44px；用户截图约56px窄栏/30px顶栏，两类证据不吻合。原因未确认，旧56/30测试只验证截图目标，不能证明2.4.48原包布局等价，也没有证据归因DPI/GPU。 | [styles.css](../src/renderer/styles.css)、[界面规格](spec-ui-workflows.md) |

## 网络和网页能力

| 编号 | 判定 | 差异及影响 | 当前证据 |
| --- | --- | --- | --- |
| G25 | 不同 P1 | 当前关闭独立代理后设 direct，原静态路径回到 system。系统代理环境下行为会不同。 | [main.cjs](../src/main.cjs:64)、[main-findings.txt](../evidence/analysis/main-findings.txt:45) |
| G26 | 部分 P1 | HTTP认证与无认证SOCKS已有；带认证SOCKS被明确拒绝。原有本地转换链，不能按协议选项存在就算相同。 | [core.cjs](../src/core.cjs:59)、[系统规格](spec-system-boundaries.md) |
| G27 | 缺失及待查 P2 | 原有代理测试、IP查看/指纹、粘贴拆分。粘贴格式为原代码特定分隔方案，不能称支持所有标准代理URI。 | [界面规格](spec-ui-workflows.md)、[系统规格](spec-system-boundaries.md) |
| G28 | 缺失 P2 | 当前所有权限 request/check 均拒绝；摄像头、麦克风、通知等不能算可用，也没有完整权限管理流程。 | [main.cjs](../src/main.cjs:72) |
| G29 | 缺失 P1 | 原有账号/平台未读、声音、系统通知和应用角标；当前没有同等状态链。原通知部分条件与UI字段还有静态不一致，不能直接照搬成正确规格。 | [界面规格](spec-ui-workflows.md)、[renderer-findings.md](../evidence/analysis/renderer-findings.md:113) |
| G30 | 未验收 P2 | 网页下载保存已有，但文件对话框、取消、代理下载及真实附件操作缺少完整平台验收。 | [main.cjs](../src/main.cjs:110)、[verification.md](verification.md) |

## 快捷回复 助手与数据

| 编号 | 判定 | 差异及影响 | 当前证据 |
| --- | --- | --- | --- |
| G31 | 部分 P1 | 当前快捷回复为文本增改删、搜索、复制，未接入当前聊天草稿/发送。原快捷回复、智能回复与群发的实际规格应逐分支核定，不能仅凭桥名承诺附件或批量已支持。 | [app.js](../src/renderer/app.js:521)、[消息规格](spec-messaging-services.md) |
| G32 | 不同 P2 | 当前AI非流式、多轮、最多50对完整问答；原有SSE追加回答、100个问答项和不同助手模式。用自有API替代原服务仍需保留明确的本地行为规格。 | [core.cjs](../src/core.cjs:318)、[app.js](../src/renderer/app.js:583)、[消息规格](spec-messaging-services.md) |
| G33 | 缺失 P2 | 当前AI有复制与清空，未实现原单条问答删除和完整助手显示模式。 | [app.js](../src/renderer/app.js:569)、[renderer-findings.md](../evidence/analysis/renderer-findings.md:134) |
| G34 | 取消 待移除 | 用户明确不需要配置导入。当前导入会置空AI历史的代码事实仅保留为历史缺陷；后续删除界面入口及处理路径，不再修建导入恢复功能。本轮没有改代码或执行导入。 | [core.cjs](../src/core.cjs:109)、[core.cjs](../src/core.cjs:209)、[core.cjs](../src/core.cjs:246) |
| G35 | 部分 P1 | 当前配置备份不包含Cookies/登录会话/代理凭据/API密钥；删除账号保留浏览器分区。原环境保存/复制是另一个流程，现未实现完整对应。 | [main.cjs](../src/main.cjs:148)、[main.cjs](../src/main.cjs:186)、[系统规格](spec-system-boundaries.md) |
| G36 | 未验收 P1 | 当前损坏配置保护、凭据加密、会话隔离和API错误已有旧测试记录；没有本轮重跑，也未验证用户自己的API和真实平台长期运行。旧测试结果只覆盖其具体场景。 | [verification.md](verification.md)、[output/playwright/desktop-results.json](../output/playwright/desktop-results.json) |
| G37 | 不同 P2 | 当前表单与核心部分输入上限不一致：例如快捷回复UI允许50000字符，而核心为20000。应作为统一校验契约整理，不能让表单承诺无法保存的内容。 | [app.js](../src/renderer/app.js:523)、[core.cjs](../src/core.cjs:201) |

## 已明确取消的原厂部分

配置导入取消。原厂账户/Token激活、会员/计费/字符余额、工单/计数器、云同步/云配置、服务器分配、原厂更新与远程原生下载、中转后台、security清理及系统权限改写不纳入复现，也不为重写版部署配套服务器。翻译使用Google或用户购买的API，助手使用用户购买的AI API；聊天平台自身正常联网保留。

删除上述后台不自动取消语音、未读、群聊、快捷回复、助手、原生/扩展入口等本地产品能力；无法从现有静态材料还原的部分列未决，不伪造可用状态。

## 后续实现的顺序约束

1. 先明确G09的消息范围，并按G34取消配置导入；当前仅更新规格，代码保持不动。
2. 账号生命周期、分组排序和配置覆盖模型确定后，再接对应界面与快捷条。
3. 平台按功能列验收，不能以网址入口或demo结果代替真实平台。
4. 先核实原版疑似不一致分支，再明确保留或修正的产品决策；不自行复刻缺陷，也不悄悄扩大原规则。
5. 完整审阅和验收前，不以旧release构建代表当前源码，不重新制作安装包。

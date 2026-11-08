# 本地功能贯通审计与缺失清单

2026-10-28：当前0.1.8已补WA未读快刷/尾读并完成独立窗口负载与安装检查，最新结果见[0.1.8说明](installer-0.1.8-status.md)。下方0.1.7/0.1.6记录属于历史；933项Node及66组受影响Electron为本轮重跑，未变链按源码差异复用。

2026-10-28，0.1.7实现更新：用户已授权补齐范围内确定缺口并更新本地安装包。原生媒体任务、手动附件附言保护、普通WA未加载号码、TGZ手动语音、发送跳过规则、跨会话星标翻译配置、代理检测、既有中英文消费者及WA到达容量链均已有执行实现。翻译模型设置新增可保存并实际参与请求的提示词；独立检查发现的代理清理阻塞、部分媒体ACK丢失、汉字绕过、重试缓存旧值、到达故障无提示及TGZ旧回调取消新任务已修复。不能再将下方0.1.6的同名缺口当作当前状态。

当前85项生产文件冻结，922项Node与15个Electron脚本144组隔离流程已通过；[最终源码回归汇总](../output/acceptance/watg-017-final-dRHZba/results.json)复用相同源码已经通过的记录，仅补受影响检查。仍须区分代码实现、公开夹具验证与真实平台验收。通知实际投递、最终性能及安装产物结果以[0.1.7交付说明](installer-0.1.7-status.md)为准；原版未运行，没有同速结论。归档提示原版最终动作等未决语义不冒称已对齐。

2026-10-28 最新范围：用户明确仅保留 WhatsApp 普通版/纯净版、Telegram K/Z，以及这些账号需要的公共本地功能。其他平台不再作为开发或验收待办；下方早期全平台记录只作历史证据。越南语专项按用户要求跳过并保留实现，不记为通过；提示音低优先级不等于取消语音消息翻译。

本次只读复核确认当前78份生产源码及package/lock共80项仍与0.1.6冻结记录一致。范围内仍有原生媒体任务投递、手动附件发送前附言翻译保护、发送侧部分跳过规则、跨会话星标配置、TG Z语音链等确定缺口；普通WA文字任务的未加载手输号码支持比原版窄。代理检测、部分已有guest文案消费者、WA到达事件容量超限后的无损自动恢复仍未闭合；正常系统通知有失败证据。原版语义未决、仅缺真实验收和本地行为选择均单列，不把它们混称代码缺失。独立附言预览、同名变量或未证实的独立星标设置界面不作为复刻义务。详见[消息/任务独立核对](../output/speed-interaction-review-20261027/current-parity-messaging-review.json)及[窗口/系统独立核对](../output/speed-interaction-review-20261027/current-parity-window-system-review.json)。本轮未改业务代码或安装包，未恢复自动跟进。

2026-10-28 018补验：[汇总](../output/acceptance/front-018-current.json)记录中文、英文实际系统保存框各取消/保存一次及两份公开CSV逐字节核对通过；越南语按用户最新要求停止专项，保留实现，未记为通过。匿名Telegram官网用生产设置完成开启中文、中文冷重启、关闭恢复及关闭后冷重启，三次正常启动、11检查点通过；普通本地窗口/当前显示子视图可见且动画帧递增。78份业务源码、package/lock和016安装器未变；未操作用户安装框、真实账号或常驻实例。历史结论仍绑定当时版本。

2026-10-28 017只读更正：[附言复核](../output/local-preferences-20261028/caption-behavior-review-017.json)证实手动附件发送前翻译，未证实两套picker存在独立翻译预览入口，不以自造UI作为原版义务。[归档复核](../output/local-preferences-20261028/ws-archive-consumer-review-017.json)区分原版字段赋值链与当前实现：重写只有core布尔存储，没有控件、guest下发或消费者；原版读取条件与提示动作仍未闭合。016业务源码与安装器保持冻结，无新增运行验收。

2026-10-28 当前0.1.6：旧Signal/LINE开窗与复用已前置拒绝，保留配置和登录目录。Q03本地任务媒体选择、有限预览、保存/编辑/重开及完整引用清理已接；保存/复制成功与后续列表读取失败分开，防止误重提。原生执行器保持`supportsMedia=false`，媒体上传/提交与附言翻译仍缺。[最终810项Node及47组Electron隔离检查](../output/acceptance/serial-016-quCnHr/results.json)验证78份src及package/lock一致；媒体界面两次实际正常进程重启及旧平台IPC均已核对，但不等于真实平台/原生系统框验收。[0.1.6候选安装状态和缺口](installer-0.1.6-status.md)另列。真实PID8624未重启；018已补验匿名TGK在线前台链和中文/英文实际系统保存；离线/真实登录、上一安装器拒绝根因及正常通知`0x803E0114`仍有缺口。下方旧段落绑定当时冻结状态，800项为最终刷新错误修复之前的中间记录。

2026-10-28 0.1.5冻结记录：S01新增20个已有控件三语消费者，合计25个唯一词条；普通WA备注/跟进/导出流程与重启语言锁定的9组隔离检查通过，715项单元和desktop26通过，标准平台后台偏好已按原版对齐。但系统保存框取消保存、正常前台S02及新安装器实际安装均未通过，详见[本版状态](installer-0.1.5-status.md)。媒体实际callee已有字节，[015合同](../output/local-preferences-20261028/media-minimum-contract-015.json)明确诊断await不构成提交门，不再笼统记作缺sendToChat体；固定认证代次/取消提交边界仍未闭合，未启用executor。WA归档消费者、其余平台与长期容量恢复等缺口仍在。

2026-10-28 后续0.1.4：S02的TG K部分已接设置保存、官方原生中文语言包、关闭恢复及状态链，隔离分区/重启流程通过，匿名官网仅部分通过，连续冷加载仍有明确缺口。705项单元、5个Electron脚本69组及新安装器检查另见[0.1.4交付说明](installer-0.1.4-status.md)，不能套用旧通过数。WA归档提示消费者、原Free同版字典逐字等价、媒体/附言及未适配平台仍有缺口。Q03的TGK文字任务、S01的五个已有guest按钮启动三语来自已交付0.1.3。下方较早日期的描述只代表当时状态。

2026-10-27速度与稳定性续验：跨平台后台预热和页面/选中账号的旧回执竞态已修复，530项单元及12个Electron脚本123组检查通过，证据见[本轮汇总](../output/acceptance/speed-stability-current.json)。N04容量保护现在显式暂停、同页去重不清空，后台标签也显示警示，DOM旧通知路径不能绕过暂停，失败后不反复扫描集合；刷新只在新基线缩小并留下余量时恢复。相同5万身份集合重载仍暂停，自动无损的长期恢复仍未实现，不将它列为已修完或仅差测试。真实跨平台投递、长期负载、此前Windows通知拒绝及下表其他缺口继续保留；本轮正常实例未整体重启加载业务更改。

2026-10-27 当前实现修订：下表已按最新源码更新 A01、T11、Q03、Q04、S02、N04、D03；此前日期、测试数字和真实操作记录作为历史证据保留。新增 WA 原生到达/连接、辅助框双步提交、手动语音翻译、本机冷启动环境模板及文字任务管理链已经接入，但 Node/VM 通过不等于 Electron 全链或真实平台通过，本轮实际运行结果由[验证记录](verification.md)另记。S02 仍无消费者；TGK 任务 owner、媒体任务及未适配平台仍是代码缺口，不能统称“只差测试”。

2026-10-27 本地功能续批：已接入原逐消息智能回复及11情感、原三语主界面、认证SOCKS5本地转换和Windows自启的显式设置事务。用户随后明确要求去掉聊天区独立悬浮情感图标，该浮条及拖动保存取消；双输入框内情感选择与翻译/智能回复保留，不清既有用户偏好。发送情感仅OpenAI通道能表达；Google不接收情感，接收/显示翻译按原固定正常。三语主包各206词条已接，但自有说明缺原译文时中文回退，guest的282唯一提示词条未接入。删除浮条前272项单元及11组串行检查已通过；最新源码与真实验收以[验证记录](verification.md)最新节为准，不把旧快照当最终结果。系统自启开发验证替换了原生API，没有实际注册或重启Windows。

2026-10-27 导出轮次范围修订：用户已明确取消整套“聊天联系人分组”，包括新增/改名/删除、成员归属和筛选；这不取消宿主账号分组，也不取消 WhatsApp 群成员导出。普通版导出已新增独立预加载、有限 IPC、CSV 序列化及原子保存，真实弹窗及用户保存在桌面的联系人文件已取得证据；完整兼容和最终验收见 verification 的最新记录，不能把下面的早期缺失状态当作最终结果。

2026-10-27 既有进度记录：普通 WhatsApp 的 C01–C03、WA01–WA02及T06–T09已取得指定真实会话的操作证据；C04的当前owner/别名已读到，跨owner及旧双源合并仍未造真实样本。该阶段219项Node通过，前阶段为154项，均不代表全部Free或全部平台等价，也不是本轮最终源码的测试数。下表保留原51项并逐项区分代码、有限实机与未验收。新增本地置顶只在原生模块形态已匹配时成对启用原生菜单与列表 hook，不提供自创替代按钮。普通版/纯净版范围已由原静态 guard 和用户选择确定：完整资料、内联备注、置顶、拖宽只加普通版，己方气泡翻译适用于两种版本。标签仍保留原DOM maxlength10与placeholder100的差异；phone/LID跟进是只合并显示，保留双方记录，并非删除旧记录的迁移。

原始审计日期：2026-10-26（America/New_York）。当前结论仍是未全部完整复现，存在确定缺失、仅保存字段、有限适配和未验收项。原始审计子任务只读源码与静态资料，没有运行原版或访问真实data。主任务另经明确授权取得脱敏控件结构，并在指定的同一个真实 WhatsApp 纯净版会话发送两条固定公开测试消息；本表保留其有限出站验证结果，详见 [真实路径报告](real-whatsapp-review.md)。

`implemented-local`仅指代码从入口到实际作用的链路存在，不等于真实平台已验收；`persisted-only`是只保存字段；`missing`是确定缺代码/入口；`intentional-replacement`是现有本地替代。原 JSON 的 `regression-in-progress` 是发表时修复中的历史状态，本表 T03–T05 已更新为“本轮修复并获有限真实验证”，不表示全平台或整套交互通过。原发表时哈希、证据与分类保留在 [JSON](../output/acceptance/deep-local-function-audit.json)，不将其冒充最终源码快照。

## 联系人备注的完整范围

原core.bin C1620xx–1819xx有联系人资料侧栏（昵称/备注200字符/性别/国家/邮箱/标签/复制）和跟进记录（新增/编辑/移除）。点击[data-type=lw-contact-info-open-btn]打开；C175278 change→h；C180570以app、initiateMember（平台当前登录账号ID）、followedMember（联系人ID）调用/remark/saveOrUpdateMemberRemark，本地lw-nickNameById只是缓存；C177081读取/getMemberRemark及/listMemberFollow。空串也走保存链。main-s3loYR.decoded.js L2865起有LID/phone备注合并。当前已新增对应本地Store、有限IPC与普通WA侧栏/内联展示，并完成指定真实会话核对；账号名称不能替代联系人备注。

原完整侧栏在type.endsWith(pure)时直接return，共享Name/列表增强也有明确pure guard；普通WhatsApp iTrema.js C201958有g_saveRemarks调用。工单notes在core C108932走/accountInfo/api/editNotes，属于已取消工单后台，不能把它与联系人备注混同。原备注的云持久化需要本地替代，而不是连产品能力一起取消。

## 逐项链路结果

原审计发表时的51类快照为：15类有本地执行链、9类有限实现、13类确定缺失、3类仅保存字段、4类现有替代实现、3类修复中、1类原规格未决、2类明确取消、1类外部未验收。下表保留这51项并更新本轮T06–T09、C01–C04、AI01–AI02、WA01–WA02和D04；原13类缺失及旧比例仅是历史快照，不再代表当前分类。这里的“替代实现”不算原版等价，也不意味着用户已取消原功能。“有本地执行链”仍需具体运行证据，不能按按钮数量算完成率。

本轮真实WA已确认旧message-in/out、data-icon和消息JID假设失效；[脱敏DOM](../output/acceptance/wa-real-structure.json)及[React标识形状](../output/acceptance/wa-real-identity-shapes.json)只保留控件结构/本机哈希，不保留实际联系人标识。

| ID | 分类 | 功能 | 入口到作用/缺口 |
| --- | --- | --- | --- |
| A01 | 平台目录已接，适配覆盖明确有缺口 | 平台目录与入口 | 23个入口含demo，不等于22个平台都有收发增强。两种WA、TG K/Z已有适配；Google Chat/Voice/Messages、LINE Business、Zoom仅按已确认静态合同接入，当前网站实机未验。Messenger/Instagram/Facebook/Facebook Business、Max、Zalo、Twitter/X、Snapchat、TikTok、Teams目前缺聊天适配，不能标为仅未测试；Signal/LINE明确不可用，新增账号及旧账号打开/重开在Session与缓存复用前拒绝并显示平台原因。custom/demo按显式页面合同处理，不冒充其他平台适配。 |
| A02 | 可用平台已接通本地链 | 账号新增/编辑/关闭/重开/删除 | renderer accountModal/confirmCloseWindow→trusted IPC→Store→WCV/session；旧Signal/LINE仅保留查看/选择、关闭和移除配置，打开/重开失败不提交、不改选中项或清登录目录。新增guard已有Node/VM回归，真实GUI路径未验；保留目录不证明真实平台登录持续有效。窗口名称不是联系人备注。 |
| A03 | 已接通本地链 | 平台账号记忆与session隔离 | currentByPlatform/store→selectPlatform→persist:free-rebuild-ID；真实Cookie/IndexedDB/SW全部恢复矩阵仍需实测。 |
| A04 | 已接通本地链 | 平台/组/横竖独立排序与多选跨组 | renderer drag handlers→move/reorder IPC→horizontalOrder/verticalOrder/groupOrder；持久化链已存在，不能代表活跃大规模性能。 |
| A05 | 已接通本地链 | 单个/批量关闭确认与范围 | captured IDs + dialog token→live交集→atomic metadata removal→destroyView；不删除浏览器目录；不是全部保存账号都被关闭。 |
| A06 | 已接通本地链 | 菜单/缩放/单个及批量刷新 | coordinate menu→navigate/accountAction→WCV recreate or reload; TGZ origin SW reset；网页容器行为有本地链，真实TG重置副作用未验；原reloadAll本就直接reload。 |
| A07 | 明确替代交互 | 查看窗口IP与安全日志 | captured account WCV/session→fixed IP URL; bounded diagnostic protocol→local file；IP服务/实际出口未测；日志不复制原HTML/storage/chat body dump。 |
| T01 | 已接通本地链 | Google/OpenAI服务配置与调用 | settings form→encrypted service config→translate/askAIStream→actual HTTP client；仅用户选定服务直接调用；mock不证明用户key、额度、当前网页网络。 |
| T02 | 有限本地实现 | 账号/对象/平台共享翻译配置 | quickbar/Account form→Store.effectiveTranslation→ChatBridge.configure→guest config；本轮已恢复指定真实WA纯净版会话的稳定标识并验证出站配置生效。跨对象/账号隔离及全部平台配置组合未因此验收。 |
| T03 | 本轮修复并获有限真实验证 | 真实WA会话/输入框/发送适配 | 有界React元数据识别稳定会话与消息方向、真实aria发送按钮→prepare→宿主确认→有限原生insertText→网页提交。指定真实WA纯净版会话两条批准文本各出现一条精确匹配的己方记录且草稿清空；不证明服务器送达、其他会话或全部编辑器状态。旧fixture的假JID/固定图标不再作为该真实路径证据。 |
| T04 | 本轮修复并获有限真实验证 | Enter与禁止汉字 | 同一真实会话中Enter触发Google中译英并等待确认；确认文本改成汉字被宿主拒绝，零新增己方记录且保留草稿；Enter和发送按钮验证的额外兜底拦截次数均为0。prohibitChinese仍有发送开启、源zh、目标非日/韩等条件，未将其宣称为无条件语种拦截。 |
| T05 | 本轮修复并获有限真实验证 | 不需翻译文本/中文符号规则 | 原源zh无Han不调API并replaceZhSymbol的分支已接通；真实按钮提交固定英文WA rule check 02显示跳过规则，翻译调用计数1→1，精确网页己方记录一次。首条真实Google调用计数0→1；中文符号映射和其他全平台skip分支未因此全部真实验收。 |
| T06 | 真实路径已核对/仍有限 | 接收/历史自动翻译 | 当前普通WA已核对既有来信译文、原午夜历史条件、真实off/on及公开手动重译；新到达触发仍待另一端消息。仅当前账号/会话，不代表其他平台或所有加载竞态。 |
| T07 | 已实现并部分实测 | 逐消息手动翻译/失败重译/切通道重译 | guest手动/旧历史/失败按钮→retry→固定Google/GPT枚举→主进程HTTP→气泡。真实Google手动与刷新通过；GPT重译菜单、真实失败后点击重试尚未实测，不能用右侧文本框替代该结论。 |
| T08 | 已接通/部分实测 | 己方消息手动/自动译中文 pauseTransFromSelf | 全局原单选组→保存→下发→两种WA己方气泡，原发送目标语言→我的语言；普通WA已观察己方译文。关闭发送后的手动/自动、星标暂停例外有单元；独立星标配置仍未实现，没有真实星标样本。 |
| T09 | 已实现并实测 | 译文缓存 | 本地translation-cache.json按from→to语言桶持久化，成功缓存/请求合并/清除epoch及发送反向缓存有回归。全新主进程打开同一真实会话，14个译文节点、0次新增翻译调用，配置/缓存/联系人文件字节未变。旧发送原文缓存不能凭重译反推恢复。 |
| T10 | 已接通本地链 | 显隐译文/清自有译文 | accountAction→guest fixed command→own translation nodes；仅对自有节点生效，不代表关闭后续请求或清平台消息。 |
| T11 | 双输入双步链已接，原生模式确认保留 | 二次确认/双输入 | 辅助框首次Enter只翻译并通过受限stage命令填入原生草稿；再次Enter或辅助框发送才提交，不再以宿主弹窗代替该双步。Google Chat按当前合同启用辅助框，其他平台由doubleInput控制；原生输入模式仍按confirmSend走宿主确认或已开启的直接提交。页/对象/配置/编辑器/任一草稿变化拒绝旧结果，失败保留原文且不发送。旧指定真实WA宿主确认/汉字拒绝证据保留，但不证明新增stage/commit-staged及全部取消组合已实机验收，也不宣称原全部模型条件逐项等价。 |
| T12 | 已接通本地链 | 去译文末尾句号 | checkbox→saveSettings→main.translateFor.replace末尾一个句号；普通文本已接通，不是删除全部标点；无效适配或无API调用时不会产生译文。 |
| T13 | 有限本地实现 | 群/频道翻译与未知对象暂停 | stable ID/type→host contextPolicy + guest translationPauseReason→incoming/outgoing；保护链存在，但类型识别由adapter决定；WA screenshot unknown不是群开关没勾的问题，不能仅靠手动标私聊伪造稳定ID。 |
| T14 | 已接通本地链 | 独立手动文本翻译/选中文本翻译 | context menu selection→manual panel→translate IPC→HTTP response/copy；是通用文本工具，不等于消息级重译或全部真实网页hook。 |
| T15 | 有限本地实现 | 自定义网页高级适配 | save incoming/composer/send selectors→custom adapter；detectContext仍要求网页自身data-free-conversation；没有用户可配置identity selector，普通第三方页面仅填3选择器不足以自动翻译/填草稿，属于显式页面合同。 |
| C01 | 真实路径已核对 | 联系人备注和内联备注 | 普通WA资料侧栏/列表与标题输入→有限IPC→本地ContactStore；保存、清空、重开与三处同步已实测。另一可见备注保存不影响当前peer，原值恢复。普通增强明确排除纯净版；账号名称仍不是联系人备注。 |
| C02 | 真实路径已核对/部分待验 | 联系人昵称/资料/标签与复制 | 普通WA原8字段顺序、300px侧栏、长度、折叠、change保存、性别及已有标签已实测；标签保留maxlength10/placeholder100原差异且原标签顺序恢复。复制只核控件结构，未覆盖用户剪贴板实测。 |
| C03 | 真实路径已核对 | 联系人跟进记录新增/编辑/移除 | 原200字符弹窗→本地有限IPC→文件；新增、编辑保留ID/创建时间、删除取消/确认、Esc/空白及立即关闭时机已实测。只删除本轮唯一UUID记录，原记录与资料恢复。 |
| C04 | 已实现/有限实机 | 联系人标识合并与隔离 | 普通WA+真实登录owner+peer；已证phone/LID别名取最新资料，跟进仅合并显示并保留双方物理记录。真实当前owner/LID及2个别名/确认phone字段可读；旧双源记录合并、跨登录owner隔离主要由单元证明，未切换真实账号造样本。 |
| C05 | 普通WA数字号码已接入，真实打开待验 | 按号码/账号主动打开新对话 | 原普通WA工具caller已确证：talkDialog→handleOpenChat(null,c.us Wid,true)。已恢复表单、数字提取、Enter/确定、防重复与固定主进程能力；使用当前原生Wid。@用户名当前解析未证，执行前明确拒绝，不将其他平台算作已实现。回执只表示发起请求，不冒称已打开或已发送。 |
| C06 | 用户已取消范围 | 工单备注 notes | orderId→/accountInfo/api/editNotes；属于明确取消的原厂工单/计数器后台，与联系人备注不同。不能为移除工单而一并删联系人备注需求。 |
| Q01 | 已接通本地链 | 快捷回复文本库 | replyModal→saveQuickReply→Store→list/search/category/copy/fillChatDraft；本地文字链真实存在；原quickMessage UI caller未完整恢复，不能称原全部媒体/排序/群发等价。 |
| Q02 | 原逐消息链已接，完整真实路径待验 | 智能回复与情感 | 新消息下按钮固定replyId，以所点来信为终点向前取最多10条非空双方文本，优先已有译文，X/Y顺序按原；先定锚点再读正文，不读之后或更旧无关正文，单条超2000整次拒绝。OpenAI用我的语言及固定11情感，结果按原regex处理，只替换原生/辅助草稿，不发送；页/对象/草稿/情感变化拒绝晚到结果。双输入框内情感及guest情感localStorage保留；独立浮条与拖动保存由用户明确取消，旧位置数据不主动删除。旧宿主末尾10条入口保留为附加工具，双向来源未证的平台不冒称原逐消息支持。服务错误固定脱敏，现有真实私聊不默认上传。 |
| Q03 | 文字任务与本地媒体草稿已接，原生媒体发送仍缺 | 群发/多实例群发/定时任务 | 管理UI→保存暂停意图→显式开始→同账号串行调度→发送前持久sending→固定原生callee→成员记录已接；含多实例分配、日期/每日窗口、暂停/继续/停止、失败与未明结果核对、重启恢复和持久失败停止。普通WA仅已确认可发送会话的文字路径；TGK已依据固定公开源码合同接入rootScope/worker/slot一致性身份、号码解析及可信号码恢复引用、原生身份去重、两阶段prepare/commit和权限/费用检查；暂停准备、页面/owner/同owner会话代次变化阻断晚提交，实际提交超时仍保留守卫。TGK文字任务的历史隔离Electron11组仅绑定当时源码，真实TG登录/收发仍未验。本轮任务媒体经原生选择器→自有库/草稿→桌面预览协议→引用保存/编辑/重开/复制/同平台分配→完整快照GC已接；取消/晚结果、持久失败恢复与复制竞态有Node回归，016媒体Electron九组通过；选择器返回公开测试路径，未验真实原生媒体投递。21扩展名为有限白名单、50项为本地限制，单文件100MiB；SVG可存不预览。原生执行器仍为supportsMedia=false，媒体上传/提交明确阻断，不静默漏附件；附言仅保存既有messageList原文，无逐项编辑或手动翻译按钮，详见[016合同](../output/local-preferences-20261028/media-draft-ui-contract-016.json)。原生Promise超时后仍由账号守卫保留到settle，禁止未明状态重发或提前解除；回执不等于送达。WPP仅作公开源码调查，未留未使用依赖/隐藏回退。未做真实群发或真实定时发送验收，原队列已知缺陷不照搬成成功标准。 |
| Q04 | 手动语音链已接，媒体/附言仍缺 | 语音翻译与媒体/附言翻译 | 两种WA及TGK逐消息可信点击→原生对象绑定音频Blob→有界二进制IPC→单独audioModel的自购转写API→既有文字翻译→原气泡，已接生产代码与本地文字持久缓存。取消/身份变化拒绝晚结果，翻译失败手动重试复用转写文字，缓存写失败保留结果并明示，原音频不落盘。使用固定公开native合同迁移，不假称恢复原厂缺失远程helper；真实网站音频提取/用户音频模型及质量未验，历史/自动上传规则未确证所以不自动上传。媒体发送及附言翻译仍缺，平台原生上传/通话不等于本软件能力。精确合同和限制见[语音合同](../output/acceptance/voice-source/contract.md)。 |
| AI01 | 真实路径已核对 | 独立OpenAI助手流式问答/模型列表 | 用户配置真实返回，模型列表观察134项；实际助手1次提交/请求、2次增量更新、UI/renderer/磁盘逐字一致，唯一测试问答已UI删除。模型答OK.导致原严格OK断言失败保留，另证软件链一致。wire-SSE未独立抓包。 |
| AI02 | 已实现/部分实测 | AI历史/整项删除/清空/复制/填草稿 | 本轮实际保存一组公开问答并仅删除该组恢复空历史；其他历史、复制、填草稿未由该次操作覆盖。原100问答项上限及删除范围另有单元。 |
| AI03 | 明确替代交互 | 助手模式 | local helperStyle panel/page→own API UI；原官方ChatGPT网页模式未复刻；网页容器与自有API不能等同。 |
| S01 | 原主界面三语已接，覆盖有界 | 三语言 locale | 原主包zh-CN/en-US/vi各206键，经静态AST纯字面提取；选择单key立即持久化、重启生效，失败与未保存输入受保护。仅翻译自有静态标签/模板，不改账号/联系人/消息/API结果；新增解释文案无原键时回退中文。guest原294字面属性/282唯一键中，五个自有气泡按钮及普通WA备注/跟进/导出等20个已有控件，合计25个唯一词条接入原三语字面值；由主进程启动语言快照下发，保存语言后旧/新guest均待整程序重启才变化。其余词条没有消费者，不做全页替换，不能称所有页面全部三语完成。018中文/英文实际系统保存框取消/保存及CSV落盘通过；越南语按用户要求跳过，未记为通过。 |
| S02 | TGK在线匿名链通过、离线待验；WA消费者缺失 | TG汉化 tgChinese / WA归档提示 wsArchive | TGK单选项保存后由专用宿主桥调用当前官网官方原生语言包，按分区保存baseline、跟踪实际写入并在可靠归属下关闭恢复；保护可观察的平台语言选择，不改全域Map/Intl。隔离Electron11组历史记录保留；018正常生产启动在匿名官网通过英文基线、开启中文、中文冷重启、关闭恢复英文及关闭后冷重启，共三进程/11检查点。原生MTProto屏蔽/整站离线、人工同语言选择归属及真实登录未验；无调试器或测试直接语言setter，不推定后台隐藏初始化已完成。原Free两份同版字典仍缺，不能宣称逐字、覆盖率或原关闭语义等价。当前重写WA归档仅有core布尔存储，无控件、guest下发或消费者；原版初始赋值链不等于当前接通，WA未读按archive过滤是另一固定规则。实现边界见[IPC契约](ipc-contract.md#telegram-k-官方语言接管014-开发)，原件见[S02静态合同](../output/local-preferences-20261028/s02-original-contract.md)，通过范围另见[验证记录](verification.md)。 |
| S03 | 已接通本地链 | 主题/启动最小化/硬件加速/拼写 | UI→settings→nativeTheme / startup flag / disableHardwareAcceleration / session spellcheck；代码贯通；系统主题/不同GPU/真实拼写环境效果和全部窗口组合仍未实测。 |
| S04 | 本地窗口与自启事务已接，真实登录待验 | 任务栏/托盘/关闭策略与自动启动 | 任务栏三模式、关闭两策略及旧盘兼容保留。自启新旧profile默认false，只有用户明确更改并保存autoLaunch才写自有exe路径哈希命名的user项；同值/普通保存/启动只读，设置后核对，持久失败回滚native与窗口。Electron44无openAsHidden，启动最小化沿原win.minimize链。开发检查stub原生API，没有真实注册/Windows重登验收；官方getter只能枚举匹配exe，不声称全局无同名项。 |
| N01 | 已接通本地链 | HTTP(S)代理/系统代理/账号认证边界 | save→session setProxy→scoped login callback + clearAuthCache；本地代码和HTTP407 fixture链存在；真实系统代理/切网/所有协议端到端仍未验。 |
| N02 | UA/表单/认证SOCKS5已接；检测仍缺 | 代理测试/专用粘贴解析/自定义UA/认证SOCKS | 原UA和代理字段/拆分保留，认证SOCKS5经每session独立、随机认证的loopback HTTP桥，远端DNS、凭据编码、变化重建和关闭释放已接；失败不回退直连，HTTP原认证边界保留。SOCKS4凭据模式仍未确证，明确拒绝；无认证SOCKS4/5保留。原IP检测依赖已取消服务，不照连或假成功；用户实际代理出口未验，IPv6与本机TCP/CONNECT证据不替代真实出口。 |
| N03 | 有限本地实现 | 摄像头/麦克风/通知许可与下载 | native session permission handlers→origin/session grants→save dialog；流程已接，但真实通话/附件取消失败/代理下载/系统全路径未验，不能因可见按钮算支持。 |
| N04 | WA原生到达/连接已接；正常系统通知失败，未完成 | 角标/声音/系统通知 | 两种WA已有ChatCollection只读未读汇总，过滤归档/列表排除/社区/静音，聚焦不清平台角标；所有标签角标绝对定位。独立原生Msg add链要求isNewMsg=true、fromMe=false、hasSynced并排除初始集合/历史，去重后进入声音/系统通知，能力ready时屏蔽旧DOM来信通知以免双响；未读上涨不算新来信。连接仅认原生Socket枚举，未知灰色，DOMready/online不冒充已连接。普通WA真实到达、未读、状态色及受控窗口流程的13项历史阶段检查保留；正常实例无debug抑制且非只读，原生序号2、宿主未读1、activity ready。固定本机通知probe在show事件后收到异步failed，HRESULT -2143420140；系统通知输出失败，不把show当成功或归因某一Windows设置。源码已补规范化失败日志与设置持续提示，488单元/26组desktop/6组activity串行通过；真实实例仍保留修复前现场，新反馈尚未加载验收。用户两次未听到声音后明确声音不重要，本批听感为user-deprioritized/unverified，不作为交付阻塞。临时本机Inspector已关闭；纯净版真实后台事件及OS总角标仍未验。TG/其他平台仍缺可靠原生到达/连接合同，不能由WA推定全部完成。详见verification最新节。 |
| D01 | 已接通本地链 | 配置持久化/凭据加密/损坏保护 | trusted IPC→normalize→temp/backup/rename→public redaction；真实断电、加密系统不可用恢复及全部迁移矩阵未验；不能把安全导出当会话备份。 |
| D02 | 用户已取消范围 | 配置导入/原厂后台 | import UI/IPC removed; original activation/billing/sync/update excluded；用户明确取消；本地备注/翻译/平台能力不随后台整体取消。 |
| D03 | 本机冷启动事务已接，登录恢复未验 | 环境保存/复用/模板 | 固定账号菜单→可信IPC保存/应用意图→正常重启→单实例锁下、任何账号Session打开前复制并校验分区→结果/恢复日志已接。仅同平台、同Electron/Chromium/OS/架构；拒绝链接/越界，按清单哈希校验，阶段目录和journal支持中断恢复，替换前保留旧目标备份；删除模板不删账号分区或备份。模板仅浏览器环境，不含本软件配置/API密钥/备注，不恢复原强崩溃+延时xcopy。文件事务完成始终不等于登录恢复，真实站点登录、机器/用户绑定及完整运行规模未验。 |
| D04 | 真实外部覆盖有限 | 真实平台/真实API/长时规模/交付 | 已有指定纯净版两条出站及历史普通WA备注/置顶/拖宽/历史/手动/己方、用户API与助手UI证据；新到达、其他平台、媒体/系统、长期规模及完整DPI仍未完整验收，原版未运行。当前0.1.6已打包，810项Node、47组Electron隔离、项目外载荷5组和实际安装9组通过；018另核对中文/英文实际系统保存及匿名TGK在线链。0.1.5安装器访问拒绝根因仍未知，不沿用旧安装结果或将当前通过当作真实账号整体验收。 |
| WA01 | 真实路径已核对 | 普通WA客户端本地置顶增强 | 原生getPinLimit=Infinity、setPin本地映射与FlatList稳定分区已接通；真实更多菜单4个本地置顶、取消/重置顶、排序及刷新恢复通过，原map精确恢复。不是服务器/跨设备无限置顶，纯净版按原guard不启用。 |
| WA02 | 真实路径已核对 | 普通WA聊天列表/聊天内容分割线拖宽 | 原6px hg-drag-cloumn、clientX-left+6、完整flex和hg-drag-position已实现；真实鼠标拖宽、drawer联动、刷新恢复通过，原宽度字节精确恢复。纯净版按原guard不启用。 |
| WA03 | 用户已取消范围 | 普通WA聊天联系人自定义分组 | 用户已确认整套取消，不加入新增/管理、成员归属和筛选。静态表单及迁移证据保留在 contact-groups-static-20261027.json；宿主账号分组是另一功能。 |
| WA04 | 指定普通账号真实文件与交互已验 | 普通WA联系人/群成员导出 | 原工具菜单→600px双栏选择→当前内存聊天/群成员→三列 BOM CSV。真实全选46联系人保存46行；3群8成员展开后按原整行去重保存5行；混合49个来源保存49行，三文件与快照逐字节相同。原生保存取消无文件并保留选择，重开清空；配置与备注字节未变。当前网页旧属性缺失迁移固定原生formatter/群判断，不推定旧网页逐字等价；不保证远端全量或完整手机号。 |

## 证据与限制

逐行原规格/原偏移与发表时源码身份见[历史审计JSON](../output/acceptance/deep-local-function-audit.json)。原版只有静态证据，没有运行。T03/T04/T05的范围与过程见[真实路径报告](real-whatsapp-review.md)和[两条真实消息记录](../output/acceptance/wa-live-verification.json)；记录保留了此前未到原生发送的失败准备，未把不确定提交自动重发。早期219项Node及隔离检查是对应历史源码的证据；本轮源码、运行命令与结果以[验证记录](verification.md)最新节为准，Node通过不替代Electron或真实平台。TGK文字任务及本地媒体草稿链已接入，真实站点仍未验；代码仍缺任务原生媒体上传/提交与附言翻译、WA归档提示消费者以及A01列出的整个平台适配；TGK汉化匿名官网在线开关/冷重启链已通过，离线及真实登录未验；WA新arrival、已接的静态合同平台、语音与环境真实效果、多活跃规模/长时及最终交付另属未验收，不能混为同一类。

新增用户置顶/拖宽反馈：静态白名单AST常量替换确认普通WA插件覆写WAWebChatPinBridge.getPinLimit返回Infinity，并本地记录hg-pin-chat；追加hg-drag-cloumn根据鼠标clientX调整#side父级flex、写hg-drag-position恢复。该项现已实现且普通版真实菜单/拖动/重载核对通过；原静态pure guard已确证，纯净版不启用这组普通增强。完整片段、原替换offset、解码器方法在[pin/resize静态证据](../output/acceptance/deep-local-pin-resize-static.json)。本分析没有导入或执行原脚本。

偏移说明：C/原始start/end为从0起的JavaScript UTF-16文本偏移，不是UTF-8字节偏移；派生行号只用于保留片段定位。静态AST工具未执行原程序的DOM、网络、native或入口。

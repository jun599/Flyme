# 源码组成与来源

2026-11-12 Telegram 接口识别改进：`telegram-module-contract/service/worker` 与 `telegram-native-preload` 为本项目实现，借鉴 Free 已有静态证据中的当前脚本定位方式，以 Acorn 8.15.0（MIT）做结构分析，取代固定 hash/别名表。分析在 Worker 中执行，同一模块跨账号复用结果；只返回接口别名与能力，不执行下载源码。保留沙箱和账号/会话校验，未新提取、安装或运行 Free。详见 [识别改进与验收](telegram-module-discovery-20261112.md)。下方固定构建描述为历史状态。

2026-11-10 对照六项续修新增的 Telegram K 公开静态合同仍固定在 `morethanwords/tweb@b494470fa4ebbd7bb64fa9378f202944dc8158fd`：AppImManager/Chat 原生 getter、Solid history storage、更新/通知 getter，以及 newMedia 的 GIF/相册分类。来源 URL、定位和 SHA 见 [当前会话前沿合同](../output/parity-fixes-20261111/tg-k-sync-frontier-contract.md)、[媒体来源清单](../output/parity-fixes-20261111/media-contract/sources.json)。Z/A 复用官方已声明 ESM、源码映射和已核固定导出；详见 [TG 实现](../output/parity-fixes-20261111/tg-implementation.md)。这些 TS/JS 材料只读分析，不作为运行依赖或载荷执行，不是恢复的 Free 源码；本轮未新增提取或运行 Free。任务栏聚合角标按用户要求取消；[本轮源码状态及验收边界](parity-fixes-20261111.md)优先于下方历史版本描述。

2026-10-28，0.1.7当前源码：范围限定为双WhatsApp、Telegram K/Z及公共本地功能。新增媒体原生提交与逐项回执、本地列表只读同步、附言保护、代理独立会话检测、翻译提示词/缓存代次、页面级到达去重账本、Windows通知身份和TGZ有限原生语音绑定。这些模块是本项目编写的适配与保护，不是原厂恢复源码。当前随包来源说明以 `scripts/package-source-provenance.md` 为准；下方0.1.6“媒体仍阻断”等描述是各版历史状态。源码与交付物最终核对见[0.1.7说明](installer-0.1.7-status.md)。

TGZ绑定只接受已核对的Telegram官网入口/共享ESM构建与对应导出，使用官网自身下载worker；公开文件和源码映射仅用于静态合同核对，不作为发行载荷。未知构建拒绝；未操作真实账号或音频。当前官网证据与符号定位保存在 `output/acceptance/watg-017-tgz-voice-route-review.json`，异步取消修复独立回归在 `output/acceptance/watg-017-tgz-voice-lifecycle-followup.json`。原版Free本轮未新增提取、安装或运行。

2026-10-28：0.1.6新增本次编写的任务本地媒体库、草稿桥接与桌面默认session有限预览协议；选择、追加、删除及任务文本附言字段依据原包任务表单静态证据，数据所有权与文件格式是本项目选择。单文件100MiB，最多50项和有限21种扩展不冒称原版所有格式已等价。媒体发送仍阻断；用户内容不经过界面字典。普通WA已接入的guest词条由5个扩至25个，原其余消费者未全接通；旧表格的五词条状态保留为历史来源说明，不能当作本轮当前完成度。

2026-10-28已制作本地0.1.2安装器，实际验收与未完成范围见[交付说明](installer-0.1.2-status.md)。下面此前轮次的“未打包”是历史状态。安装器使用官方NSIS 3.13 ZIP工具构建，载荷只复制明确白名单、生产源码和锁定依赖，不包含本分析文档、原包材料或真实数据；用户版来源说明来自`scripts/package-source-provenance.md`。未上传或发布远程版本。

本文当前源码合同已更新本轮0.1.3的TGK文字任务及五个guest按钮语言接入；0.1.2交付记录保留为独立历史证据，不用旧验证结果代替本轮验收。

本地业务源码是本次任务独立编写的，依据原软件的静态逆向结果和用户截图重建行为与界面。它不是恢复出的原厂开发源码，也不能称为全部从零原创。

| 目录 / 文件 | 来源与用途 |
| --- | --- |
| `src/main.cjs`、`core.cjs` | 本次编写：Electron主进程、配置、会话、代理、翻译/AI客户端及本地存储 |
| `src/preload.cjs`、`chat-bridge.cjs`、`chat-preload.cjs` | 本次编写：受限IPC、发送确认、文本DOM适配；平台选择器参考原包静态证据 |
| `src/background-views.cjs`及`main.cjs`中的`initialLoadTask`/激活处理 | 本次编写：按已访问平台和现有横竖顺序串行预热后台网页，前台不等首次文档加载完成，已挂载当前标签直接复用。参考原保留多视图及逐个懒加载的静态流程；跳过关闭态、补全缺失顺序及按精确平台ID隔离是明确实现选择，不声称恢复原厂调度器或测得原版速度 |
| `src/renderer/account-status.js`、`src/account-status.cjs`及page-state协议 | 本次编写：宿主/渲染端共享状态判定与标签颜色。running只证明网页应用界面就绪，平台连接未验证；通用page-state不接受connected声明。双WA另有经独立nonce校验的原生Socket状态，可信connected才标已连接，原生未知保持灰色。状态色按用户最新要求设置，不把原dom-ready解释为服务器连接 |
| `src/translation-queue.cjs`及聊天桥接/HTTP取消链 | 本次编写：聊天翻译执行与等待队列、发送准备留位、旧任务Abort及槽位释放。全局8、incoming6、每账号incoming2/outgoing1、等待256均为本项目资源参数，不是原Free恢复值；普通翻译队列不等于原定时/批量/群发任务 |
| `src/message-jobs.cjs`、`message-platform.cjs`、`native-submit-guard.cjs`及任务管理界面 | 本次编写：本地任务字段、分配与调度、普通WA固定文字调用及TGK owner/session互证、纯解析目标去重与来源号码恢复、两阶段文字提交、持久执行记录。保存固定paused不发送；提交未明不重发，真实调用未结束仍锁定原账号。媒体任务仍未接通，真实TGK未验，不把文字调度算全部群发等价 |
| `src/activity-bridge.cjs`、`whatsapp-activity-preload.cjs` | 本次编写：双WA共用、与文字翻译分离的原生新消息及连接状态观察。现代接口依据公开固定提交的元数据合同，证据在 `output/acceptance/whatsapp-activity-source/source.json`；没有注入第三方完整库，也没有执行原Free通知代码。新到达与Socket状态尚需真实网站验收 |
| `src/audio-client.cjs`、`voice-bridge.cjs`、`voice-preload.cjs` | 本次编写：手动语音提取、限量二进制桥接、自购OpenAI转写、文字翻译、取消及文字缓存。现代WA/TGK原生合同和固定公开提交见 `output/acceptance/voice-source/source.json`；不加载完整wwebjs/tweb，也不执行原厂上传代码。仅合同fixture通过不能证明真实录音/API可用 |
| `src/environment-templates.cjs`及模板界面 | 本次编写：冷启动复制/应用浏览器分区的完整性清单、事务恢复和备份，独立于已取消的配置导入；不保证跨机器凭据或真实网站登录恢复。只读检查模式不执行待办模板事务 |
| `src/contact-store.cjs`、`contact-bridge.cjs`、`whatsapp-contacts-preload.cjs` | 本次编写：普通WA联系人资料、备注、跟进及有限IPC；表单结构、样式和事件语义参考原core、iTrema及common.css，云持久化改为本地文件 |
| `src/whatsapp-enhancements-preload.cjs`、`translation-cache.cjs` | 本次编写：普通WA原生置顶/列表hook、原6px拖线及语言缓存；不加载或求值原Free脚本，当前网站的原生模块必须实机核对 |
| `src/contact-export.cjs`、`contact-export-bridge.cjs`、`whatsapp-export-preload.cjs`、`export-file.cjs` | 本次编写：按普通WA静态导出规格重建选择、字段展开、CSV与有限保存通道。扳手SVG及对话框CSS参考原core静态资源；不执行原g_downloadExcelFunc。CSV转义/公式文本保护与可靠保存回执为明确修复，不能称原字节等价 |
| `src/whatsapp-tools.cjs` | 本次编写：按普通WA已确认caller重建数字开聊与逐项已读的固定网页动作；不复制原伪造Wid或执行原工具脚本。当前网页接口签名另以只读证据核对，实际动作成功仍分项验收 |
| `src/smart-reply.cjs`及`chat-bridge.cjs`、`chat-preload.cjs`中的逐消息入口 | 本次编写：原消息下按钮、截至选中消息合计最多10条、译文优先、X/Y来源、我的语言、11情绪及填框语义参考静态COMMON/core；原厂aiReply改接用户OpenAI。锚点/草稿/对象变化拒绝、服务错误脱敏及单条超2000整次拒绝为明确本地边界，不宣称原服务输出或全部确认交互等价 |
| `src/openai-client.cjs`、`permissions.cjs` | 本次编写：依据官方接口文档实现流式回答/模型列表，以及按实际来源和媒体能力校验会话许可 |
| `src/diagnostics.cjs` | 本次编写：本地分类日志、白名单诊断与轮转；不复用原版包含HTML、浏览器存储和聊天正文的日志转储 |
| `src/proxy-auth.cjs` | 本次编写：独立代理认证目标、实际生效配置与凭据解密边界校验；不加载原生代理模块 |
| `src/session-proxy.cjs` | 本次编写：每Session认证SOCKS5路由、远端DNS及连接释放；使用下述公开proxy-chain依赖。原electron-session-proxy只作静态阅读，未加载执行；本机端口/认证/绑定策略有明确安全调整 |
| `src/login-startup.cjs`、`src/renderer/settings-intent.js` | 本次编写：依据原autoLaunch字段和Electron 44.4.3官方合同接入用户显式改动、路径派生自有身份、回读及失败回滚。原默认true改为false，不默认改Windows；不传已移除的openAsHidden。代码接通不代表真实Windows登录已验收 |
| `src/renderer/index.html`、`styles.css`、`app.js` | 本次编写：原生HTML/CSS/JS界面；布局参考用户提供截图及原CSS规则，没有直接运行原Vue混淆产物 |
| `src/renderer/locales.js`、`i18n.js`及`chat-preload.cjs`五标签查表 | locales.js的三语206-key数据来自原主包静态字面对象，由白名单AST提取；不是本次自写译文。i18n.js及五标签有限适配由本次编写，保护模板插值和用户数据。原guest282唯一key中现有25个固定标签接入启动locale快照（5个气泡按钮及20个备注/工具/导出词条），其余257 key的消费者尚未全部贯通；不扫描正文或猜译补齐 |
| `src/demo.html`、`src/tray.png` | 本次创建的本地演示及简单图标 |
| `src/renderer/ui-icons.js`、`sidebar-rail.js`、`sidebar-rail.css` | 本次编写的固定语义 SVG 与侧栏控制。收缩柄尺寸/颜色参考原 `style.27e721d7.css` 的 `.content .fold-btn`（UTF-16 范围 34462 附近），切换语义参考解码 index 的 C22360/C22384/C33851；箭头和导航 SVG 是新绘路径，不称原厂路径。窄栏沿用截图 56px、展开参考原 220px，原另一模式 105px 与截图关系未确证；此前标签管理图标悬停方案已被用户后续取消，当前所有平台均去除该入口 |
| `scripts/`、`tests/` | 本次编写的启动/运行时准备脚本与回归测试；测试使用已有Playwright工具 |
| `src/renderer/assets/*.png` | 从用户提供的安装包中提取的平台静态图标及logo；不属于本次原创素材，未据此判断再分发授权 |
| `runtime/` | 已存在的Electron 44.4.3 Windows x64缓存运行时，包含Chromium/Node及第三方许可文件；不是本次编写的浏览器内核。2026-11-14 起 prepare-runtime 固定官方 ZIP 名与 SHA-256，并检查 73 个展开文件；展开摘要来自既有运行时，原缓存 ZIP 已不存在，本轮未重下并重新推导。见[固定说明](../scripts/electron-runtime-lock.md) |
| `runtime/resources/app/` | 本次生成的入口stub，指向本项目`src/main.cjs` |
| `evidence/` | 原包解包、静态解码、REA证据与调查记录，属于分析材料，不是新写业务源码，不是程序运行依赖 |
| `release/` | 早期开发构建，已经过时；其中EXE是Electron运行时承载本项目代码，不是新写的原生C++程序，本轮未重新打包 |

当前业务代码不导入原包的混淆主进程、原生`hello.node`、清理worker、原厂登录/计费或远程更新模块。正常启动无需部署本项目后端，也无需原厂账户激活。

用户随后要求全平台去除账号标签的图标及三点入口，当前共享模板已统一执行，不再保留此前的标签悬停管理图标；固定SVG枚举仍不等于当前全部显示。数量角标采用不参与布局的定位。菜单背景用当前可见网页的内存截图，未采用原厂代码，且不是实时网页。WhatsApp未读汇总参考原main-iTrema未读轮询的过滤与计数规则；新实现只读当前已加载原生集合，不复制原代码对unreadCount的写入，不将聚合变化伪装为可靠新来信事件。真实网站字段与其他平台来源的验收边界见验证记录。

2026-10-27经用户授权重启重写版，临时只在127.0.0.1开放调试端口，以`FREE_REBUILD_METADATA_INSPECTION=1`暂停翻译/助手/发送、联系人与增强修改，仅开放未读和page-state读取；上下文及历史基线在身份/消息读取前早退。检查脚本`scripts/inspect-whatsapp-unread-live.cjs`只保存汇总数与字段类型，不读取聊天正文、联系人、草稿、密钥或完整模型。该模式及脚本均为本次编写，不属于原厂代码。

该次真实普通WhatsApp网页的52个已加载模型中，50个未读字段为number、2个为仅含字符串sentinel的普通对象，另有1个archive未初始化。旧读取器因此把整个账号记为unavailable。静态原件[main-iTrema](../evidence/analysis/main-iTrema.decoded.js)第2351/2377行和[main-s8f3ov](../evidence/analysis/main-s8f3ov.decoded.js)第974/985行分别使用`!chat.archive`及`Math.abs(chat.unreadCount)||0`。当前新写读取器兼容缺省归档和这一确证占位形状；占位不贡献数值，不调用其对象转换，其他未知形状仍报告unavailable，不静默伪造零。证据为[修复前](../output/acceptance/whatsapp-unread-live-1793139340170.json)与[修复后原生计数1、顶部角标1](../output/acceptance/whatsapp-unread-live-1793139465399.json)。这是重写版在当前网站的一次真实元数据观察，不是运行原版、全账号/平台验收或可靠新来信通知验收。

后台与消息队列的原包依据分别记录在[界面性能及状态静态分析](../evidence/analysis/ui-performance-status-static-20261027.md)及[消息队列静态对照](../evidence/analysis/message-queue-parity-20261027.md)。原guest的100ms批次与宿主并发consumer已静态定位，原powerFetch内部HTTP限流和原厂后台故障重试仍未确证/不在本地范围；没有用本次8/6等数值填补这些未知。取消信号现传至Google/OpenAI/Libre的HTTP请求，配置、页面、对象或会话变化后的旧结果不显示或落盘，不增加自动重发。渲染端复用标签节点和去重普通状态推送是本次性能实现，不能用本地fixture耗时替代原Free或真实平台长期性能结论。

`src/renderer/assets/message.wav`沿用安装包中已静态提取的提示音（SHA-256：`21e65dbd4456fc80f5423e6aa35b3eafbab2ea87a121cd910aee111324935c15`），仅作本地音频资源播放，不加载或执行原版业务代码。它与平台图片一样属于原包素材，不是本次原创素材。

消息翻译刷新图在 `src/chat-preload.cjs` 中以内联PNG保留，来自原包静态 `injectImgs[2]`；完整data URI的SHA-256为 `167ef5e2e26e30661a4d49bc4e4262d37758b6a73bb74b2d2128da30a5fec5dc`，解码PNG字节的SHA-256为 `947ef5b64be3bc1fc52a57acedb5d6e2029d54b09353f641cb581f06bcc70bcd`。联系人SVG和原CSS规则也参考静态原件，不将这些资源称为原创设计。

本批早先静态提取过情感浮条PNG，即原包`injectImgs[0]`，只按JSON解析，未执行原core；完整data URI SHA-256为`1fbb21f4e5e35be33956a5a65ddbb4d1a6cae7b0cc18abdfe7c14f6c87070464`，1573字节PNG SHA-256为`6f195e9bab421119f2623576d10085fd1006a1182b2e0116eb5cf7fb0a7bf709`。用户随后明确取消独立悬浮情感条，当前chat-preload已移除该PNG及浮条DOM/拖动/定时保存，不保留隐藏空壳或自创移位入口。辅助框11情绪、本地选择值与逐消息智能回复继续保留；旧每平台位置数据不因此清空。原样式/资源定位作为历史静态证据保留，不算当前仍使用该素材：[逐消息静态定位](../output/acceptance/message-smart-reply-static.json)。

桌面字典一手文件为`evidence/app/dist/index.ff5b4a48.js`，SHA-256 `b0c6ffa2473a8ee5c0fffa1e5300a2c801ef883589e32100fb092092328a528a`，原UTF-16范围`[555370,577026)`。支持`zh-CN/en-US/vi`，选择即保存、重启生效；未覆盖的作者说明仍回退中文/原key，没有用猜译填满。guest原294条属性、282个唯一key及重复项语义另存静态证据。[偏好与字典来源](../evidence/analysis/local-preferences-static-20261027.md)

本轮guest仅复制“手动翻译／点击翻译／翻译失败，点击重试／刷新／智能回复”五key的原英/越字面值，中文直接保留key；来源为原`core.bin`（SHA-256 `1edb0667f473dd78260529bf7be56de3927e59cb1ec3eab2fcafb9a93dcc51d0`）的g_t字典，UTF-16 `[1815,35208)`，遵循最后属性获胜。宿主以进程启动locale下发，guest首条有效配置锁定，设置变更待正常重启；其余277 key仍未接，不改其他菜单/新增提示、聊天正文、译文、草稿或用户数据，也不调用自动翻译补全。精确五项来源与范围见[原文字面证据](../output/local-preferences-20261028/s01-guest-button-source.json)。

## TGK 文字任务的固定公开合同

原包静态依据是`evidence/analysis/main-se8_le12.decoded.js`中的owner self、getAllUsers、resolvePhone及sendText调用；原版硬编码accountNumber:1和手输分支未await发送的缺陷没有照搬。现代迁移依据 [morethanwords/tweb@b494470fa4ebbd7bb64fa9378f202944dc8158fd](https://github.com/morethanwords/tweb/tree/b494470fa4ebbd7bb64fa9378f202944dc8158fd) 的rootScope、apiManagerProxy、appPeersManager、appUsersManager、appChatsManager及appMessagesManager原始源码。它们只作惰性文本调查，不把完整tweb作为运行依赖，也不执行原Free脚本。原件hash、固定Git blob身份、保存副本hash及REA覆盖限制见[本轮来源报告](../output/tgk-jobs-20261028/report.md)；具体当前合同以[最终合同](../output/tgk-jobs-20261028/final-contract.md)和[IPC契约](ipc-contract.md#本地文字群发与定时任务)为准。

独立实现读取实际tab槽位、页面myId/唯一self与worker owner，不从URL或phone猜登录身份。同页user_auth/account_switched/logging_out推进epoch，切走再切回同owner也使旧准备失效。保存前纯解析全部菜单/号码为canonical原生peer，按身份去重，任一失败不部分保存；来源号码只从用户输入或原任务已存引用进入targetReferences，不保存access_hash/native对象。恢复缺失User模型时重新resolvePhone且必须匹配已存canonical ID，号码换绑明确阻断；未规范化旧任务须重新保存核对。多实例先全局去重再分配，逐实例核owner/session，最终无await同步复核源账号和全部所选record/导航后单次写入任务集合；保存/更新/复制均为paused，不发送。

执行采用只读prepare、宿主取消/当前attempt复核及同步commit，只有commit调用一次固定sendText；取消已开始的调用不声称撤回。原生Promise仅记录submitted，不能等同收件人delivery；拒绝或结果不明保留uncertain且不回退重发。权限/费用未知、付费或Premium限制明确阻断，不批准Stars花费。四路只读管线、准备slot期限和资源上限是本地实现选择，不能称为原Free值。媒体及附言任务仍未实现，真实TGK登录、收发及当前网站兼容仍未验收；这些源码合同不构成本轮测试或安装验收通过记录。

## 新增公开依赖与有意差异

0.1.4开发中的`src/telegram-localization.cjs`与`src/telegram-localization-bridge.cjs`为本项目独立编写；根据同一固定tweb提交的I18n、CommonStorage和IndexedDB合同适配。没有把tweb源码、整套官方词库或原Free两份缺失字典拷入发行依赖。语言包由用户启用后通过其Telegram网页的官方原生路径取得；不访问原厂Free资源服务、不使用本软件后台。该现代路径与原Free的Map.value/Intl代理及关闭不回填有意不同，不能称完全等价。来源与确证限制见[固定源复核](../output/local-preferences-20261028/s02-native-route-review.json)及[actor写入边界设计](../output/local-preferences-20261028/s02-actor-design.md)；网页内部接口可能变化，未知合同明确不可用。源码合同与实际运行结果分开记录，原生Promise或一次回读不代表重启或物理刷盘通过。

认证SOCKS5使用固定`proxy-chain@3.0.1`，公开来源为[Apify proxy-chain仓库](https://github.com/apify/proxy-chain)及锁文件记录的npm发行件；许可证为[Apache-2.0原文](../node_modules/proxy-chain/LICENSE)。版本、发行URL及完整性由`package.json/package-lock.json`固定，当前锁定完整9包依赖闭包；没有直接修改node_modules上游源码。传递依赖的版权/许可按各自随包文件保留，不能将公开库称为本次原创或原Free恢复件；今后打包还须随实际依赖闭包保留许可，本文不代表已经打包或发布。

原静态桥依赖`electron-session-proxy`，新实现使用每Session的`127.0.0.1`随机OS端口和随机本机认证，区别于原随机50000–59999端口、未限定监听与无本机认证。上游转换`socks5h:`保留远端DNS方向，失败不静默改为直连；这是依据原功能重建并明确收紧本机暴露边界，不是依赖或端口行为的逐字复用。

Windows登录自启依据版本匹配的[Electron 44.4.3 app合同](https://github.com/electron/electron/blob/v44.4.3/docs/api/app.md)和[Windows实现](https://github.com/electron/electron/blob/v44.4.3/shell/browser/browser_win.cc)编写。44已移除openAsHidden，启动最小化由普通窗口路径消费；自有项身份/显式变更/失败回滚与原直接应用配置不同。[原规格与边界](../evidence/analysis/login-startup-native-contract-20261027.md)区分了源证据、代码选择和未做的真实系统验收。

Google网页翻译和用户自定义翻译/AI API均保留，可调用远程或本机地址。它们是用户选择的可选HTTP服务，与被移除的原厂后台功能分开；第三方聊天平台本身仍需联网并由用户登录。

## 语音服务固定公开测试样本

`src/renderer/assets/voice-test.wav` 仅供用户点击“测试语音服务”时上传，来自公开 [whisper.cpp JFK 样本](https://github.com/ggml-org/whisper.cpp/blob/master/samples/jfk.wav)，截取前四秒 PCM 帧并重建 WAV 头；未下载或内置任何模型。上游原文件 SHA-256 为 `59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e`；本项目样本为 16000Hz／单声道／16-bit PCM，128044 字节，SHA-256 为 `f670520c560d2c5a62a76fd38e1e33f03b2525c16c02f0001278137037f26030`。来源是肯尼迪公开演讲，不是用户或联系人的录音；上游仓库为 MIT 许可。完整来源及派生记录见 [test-audio-provenance.json](../output/voice-service-20261108/test-audio-provenance.json)。

上述是来源和当前代码契约，不是通过清单；实际测试、真实平台/服务/系统验证另读[验证记录](verification.md)。原版未安装或运行；本轮打包及安装验收以对应交付记录为准。

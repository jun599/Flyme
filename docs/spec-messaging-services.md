# 消息、翻译与服务规格（静态取证）

原包包含消息翻译、对象级语言配置、二次发送确认、智能回复、语音解析以及部分平台的群发/定时任务代码。它们不是一个“云功能开关”：原厂登录、字符计费和原厂 SSE 后台可以移除，但本地配置、输入控制、历史、确认、消息显示等能力应分别保留或替换服务。**Google、自有远程/本机翻译 API、自有远程/本机 AI API 在重建范围内保留。** 本文不以新实现反证原版行为，也不把 22 个目录项计为 22 个已验证适配。

最新范围确认：翻译使用Google或用户自行购买的API，助手使用用户购买的AI API。程序作为本地客户端直接接入所选服务，密钥、地址和适用的模型在本机配置；不搭建本软件配套服务器或原厂中转，不恢复原厂账号、计费、云同步/云配置、服务分配或更新后台。配置导入取消。下文保留原接口的静态证据，不代表需要实现相应服务器。

## 取证边界与定位约定

- 只读 `evidence/app` 原文件、`evidence/analysis/main-*.decoded.js`、`renderer-decoded` 与旧报告；额外把原有 `dist/core.bin` 作为文本阅读。该文件是单行 JS 文本，包含实际函数体，不是“只有二进制不可读”的资源。本次没有执行、导入、eval、启动原包，也没有新解包、联网、动态下载或读取真实用户数据。
- “静态确证”指已追到可读的调用、赋值、条件或存储代码；不表示运行成功。“部分”表示入口、协议或某段调用已确证，但适配条件、外部实现或完整闭环仍有缺口。“未知”不是断言不存在。
- `C` 是原文件从 0 开始的字符偏移（PowerShell/.NET UTF-16 字符索引）；`B` 是相应前缀的 UTF-8 字节数。`L` 是已有解码件从 1 开始的行号。压缩的单行文件还给出字符位置，不能只靠行号定位。解码过程可能改变长度；**不能把解码件偏移直接当原文件偏移**。
- 下文简称：`MAIN`=`evidence/app/dist-electron/main/index.js`；`COMMON`=`.../se8le.js`；`PRELOAD`=`.../s3loYR.js`；`HOST`=`evidence/app/dist/index.d303b428.js`；`STORE`=`.../index.ff5b4a48.js`；`CORE`=`.../core.bin`；`LOCAL-AI`=`.../local.b85ed0bc.js`。`main-*.decoded.js` 位于 `evidence/analysis`，渲染解码件位于 `evidence/analysis/renderer-decoded`。

| 证据锚点 | 原文件位置 | 已有解码定位 / 内容 |
| --- | --- | --- |
| E-MSG-01 | MAIN C15885/B15885 | `main-index.decoded.js:L60`，全局 config 默认值 |
| E-MSG-02 | MAIN C32523/B32541 | 同件 L218，平台→脚本映射 `Si` |
| E-MSG-03 | MAIN C306771/B306885 | 同件 L3797–3890，`class me`、用户目录和文件存储 |
| E-MSG-04 | COMMON C21794/B21882 | `main-se8le.decoded.js:L330–429`，更新配置、对象配置合并 |
| E-MSG-05 | COMMON C34659/B34801 | 同件 L475–973，消息挂载、手动翻译、重试、智能回复入口 |
| E-MSG-06 | COMMON C74947/B75215 | 同件 L1001–1109，文本缓存 |
| E-MSG-07 | COMMON C84378/B84652 | 同件 L1110–1423，`translateApi` 请求与错误分支 |
| E-MSG-08 | COMMON C106537/B106915 | 同件 L1424–1435，`initTranslateData` |
| E-MSG-09 | COMMON C116451/B117251；C117738/B118544；C120042/B120848 | 同件 L1472、1490、1527，分区配置传播、对象差异字段 |
| E-MSG-10 | COMMON C122268/B123074；C145694/B146598；C159499/B160457 | 同件 L1565、1834、1973，语音挂载、请求、缓存 |
| E-MSG-11 | PRELOAD C980/B980 起 | `main-s3loYR.decoded.js:L21–46,L181,L395–450`，guest bridge、对象配置上报、100ms 请求批处理 |
| E-MSG-12 | HOST C36974/B36974 | 渲染解码同名 L1/C36974，`TranslateSetting` 及字段修改回调 |
| E-MSG-13 | HOST C53597/B53973；C60857/B61249 | 渲染解码同名 L1，同位置，账号配置读取、guest `fromLocalConfig` 处理 |
| E-MSG-14 | STORE C394856/B397196；C396504/B398844；C399649/B401989 | 渲染解码同名 L33/C394888、396536、399681，server/shared/current 配置存储 |
| E-MSG-15 | CORE C42760/B45658；C48122/B51036 | 原 L1，字符范围表、`containLanguage`；没有另写解码件 |
| E-MSG-16 | CORE C126585/B129676；C129199/B132292；C134027/B137194；C183259/B186504 | 原 L1，发送提示、双输入、确认判定、内容变化判定 |
| E-MSG-17 | CORE C132009/B135116 | 原 L1，`queryAutoReply` HTTP 请求和填回输入框 |
| E-MSG-18 | CORE C48227/B51141；C55297/B58233；C82808/B85807；C92890/B95948 | 原 L1，定时器类、cron-data、群发默认 hook、群发窗口 |
| E-MSG-19 | LOCAL-AI C11991/B12289；C13248/B13546 | 渲染解码同名 L1/C6778、7540，提交与 EventSource |

## 配置、服务与翻译优先级

| ID / 状态 | 入口 → 配置 / IPC / 服务 / 存储 | 正常行为、失败与限制 |
| --- | --- | --- |
| TR-01 静态确证 | 设置页 → `$electron.setConfigData` → MAIN 的 `config` store；HOST 注入 guest 全局值 | 默认 `pauseTransFromSelf=true`、`transOldHistoryFlag=false`、`dblInputStyle=false`、`transConfirm=true`、`autoTransVoice=true`、`removeEndpoint=false`。这些是软件全局行为选项，不是对象语言字段。HOST 注入 `inject_transConfirm`、`g_cfg_autoTransVoice` 等；pause/history 另有 watch 同步。E-MSG-01；HOST 原 C55350–59080 / 解码 L1。 |
| TR-02 静态确证 | 快捷条 → `setServerUrl(n)` → `SERVER_URL` → HOST watch → `window.g_serverUrl` → COMMON `apiConfig.url` / 请求 URL | **翻译服务器是宿主全局 serverUrl。** 快捷条虽然叫 `translateServe`，其选择回调实际写全局 `SERVER_URL`；不证明每个账号有独立 HTTP endpoint。账号/guest 对象内同名 `translateServe` 字段仍存在，不能混同真实发请求的 host。E-MSG-12/14；HOST 原 C53952/B54328；COMMON 解码 L365、1225、1558。 |
| TR-03 静态确证 | 快捷条字号/颜色 → `setSameChatShareConfig(currentApp.name,{fontSize,fontColor})` → 用户后缀 `SAME_CHAT_SHARE_CONFIG-<id>` → 同名平台各 Webview watcher | 共享键是平台 `name`，不是 appId；不同 WhatsApp 实例共享字号/颜色，名称不同的纯净版另为一项。此回调**只传字号和颜色**；不要根据 COMMON 的遗留 `localShare.translateServe` 推导宿主共享 endpoint 模型。E-MSG-12/14。 |
| TR-04 静态确证 | 添加/修改账号 → `APP_LIST-<id>`；选中工作态 → `CURRENT_APP-<id>`；`getAppOrigin(appId)` 从持久化 APP_LIST 找原设置 | 默认 sendFrom=我的语言、sendTo=对方语言，msgFrom=对方语言、msgTo=我的语言；读回再强制 `sendFrom=msgTo`、`msgFrom=sendTo`，不是四个可独立配置的方向。`setCurrentApp(e,t=false)` 始终写 CURRENT_APP，`updateAppList(...,t)` 只有 t=true 才写 APP_LIST；快捷条普通修改不能简化为“立即覆盖账号原始默认”。E-MSG-14；STORE 原 C399444/B401784，解码 L33/C399476。 |
| TR-05 静态确证 | HOST `getAppOrigin` + 平台共享项 → guest `initTranslateData` → `hg-origin-trans`；切换聊天对象 → `checkLocalTranslateConfig` | guest 有账号基准 `originInTransConfig`、对象覆盖 `hg-local-trans-<curUser>`、分区共享 `hg-local-share` 三层。有效合并顺序为 `{...originInTransConfig,...对象配置,...localShare}`，后者覆盖前者；localShare 实际字段为 fontColor/fontSize/translateServe。随后 `updateTranslate` 再强制 sendFrom=msgTo。对象标识 curUser 由各 adapter 提取，不能假设所有平台 ID 格式一致。E-MSG-04/08。 |
| TR-06 静态确证 / 失败部分 | guest `updateTranslate` → 对象 localStorage；`fromLocalConfig` → preload 仅拷贝 10 字段 → HOST 延迟200ms 更新 B/currentApp | 对象差异字段为 sendFrom/sendTo/msgFrom/msgTo/isGroup/openSend/openMsg/prohibitSendZh/switchType/gptModel。来源为 local-user 或与基准不同时保存对象配置；否则删除对象覆盖。HOST 合并 `{...app,...guest字段,...sameChatShareConfig[name],appId,isOff:false}`，该支更新当前工作态；未见直接把它当所有对象的 APP_LIST 默认写回。语言套餐不支持时有重置提示，但解码分支 `removeItem(ukey)` 的 ukey 在所读函数中未见定义，应列失败风险，不能声称重置路径已运行通过。E-MSG-04/09/11/13。 |
| TR-07 静态确证 | 修改账号原始配置 → `syncPart2OriginConfig`；部分字段同步 → `syncPartConfig` | 前者更新 origin 基准及 `hg-origin-trans`，再重算当前对象；后者更新 origin、已有 origin 存储并遍历全部 `^hg-local-trans`，浅覆盖传入字段。HOST 改显示名用后者；正式账号修改用前者。不可把普通对象快捷修改和账号默认修改合并为同一持久化操作。E-MSG-09；HOST 原 C54000–55300 / 解码 L1。 |
| TR-08 静态确证 | 快捷条模型/通道 → switchType/gptModel → COMMON 请求 body | 原值 CHATGPT=0、GOOGLE=1、DEEPL=2、TRIAL=3、YOUDAO=9。切通道根据语言 mapping 的同一语言 id 换该通道编码；GPT 型号另放 gptModel，普通通道删除该字段。HTTP 统一走原厂 `/translator/api/commonTranslate`，**Google 选项存在不证明原包直接访问 Google API**；gptModel 字符串不证明后台实际调用了对应模型。E-MSG-12/07；CORE 原 C42650；STORE 解码 L26。 |
| TR-12 静态确证 | COMMON `updateTranslate` 先检查 `window.userData.token`，无token立即return，再构造apiConfig | 原包把本地配置生效路径也接在原厂登录token之后（E-MSG-04解码L359–365）。取消原厂登录时必须用自有provider状态替换这道门槛，否则只删token会连带使本地配置/输入流程失效；不能据此把本地能力列为必须删除的原厂后台功能。 |

## 收发、历史、语言与发送控制

| ID / 状态 | 调用链与正常行为 | 错误、边界与未确证项 |
| --- | --- | --- |
| CHAT-01 部分 | 各平台 adapter 提取 text/msgBox/isSelf/from/to/getText/pause/isOld → COMMON `attachTranslateMessage` → `translateApi(...,true)` → guest proxyFetch → `fetch` 发宿主 → HOST `powerFetch` → callback → `.hg-translate-res`。对象切换调用 `checkLocalTranslateConfig`。E-MSG-05/07/11，平台证据见 PLAT-01–22。 | 消息提取和历史/群聊判断由 adapter 决定，common 不能独自保证所有平台。PRELOAD 有 `chatChange` sendToHost 名称，但 HOST 所读文件未找到同名处理，不能把它当已贯通的聊天持久化协议。 |
| CHAT-02 静态确证 | 接收/历史请求的第二实参为 true；请求 body 加 `isHistory:true,chineseRule:'1',polyTo`。非 retry 时先读缓存，再依据 pause → disableReceive（仅非自己消息）→ isOld 分别返回 -999/manual trans、-777/manual received、-888/old history；UI呈“手动翻译”。点击按钮以 retry:true 重新请求，绕过这些自动限制。E-MSG-05/07。 | `isHistory` 在此也用于消息展示侧请求，不能全部解释为“旧消息”；旧消息另有 isOld。pause 和 isOld 的实际计算仍受平台 adapter 控制。历史默认关闭；第三次手动操作有全局配置提示。 |
| CHAT-03 静态确证 | CORE `containLanguage(text,lang='zh')` 仅 `text.match(regex[lang])`；zh 正则覆盖汉字、CJK 扩展、兼容汉字，ja 为假名及部分符号，ko 为韩文字母/音节。E-MSG-15。 | **这是字符包含判断，不是语言识别器。** 日文汉字也命中 zh；无汉字的中文标点或拼音不命中。函数返回 match 数组/null，不是语言码或置信度。不要基于函数名编造自动检测语种服务。 |
| CHAT-04 静态确证 | COMMON `g_transBeforeIntercept`：source/sendFrom 以 zh 开头时要求输入包含汉字；否则返回 true。发送 `translateApi` 若该检查为 false，直接返回原文经 `replaceZhSymbol` 的 code0 结果，无远端请求。E-MSG-04 解码 L202–215；E-MSG-07 L1262–1269。 | 此前已跑 `isSkipText` 的平台路径还会跳过空白、数字/标点/emoji、邮箱、URL、部分长字母数字串（CORE C157661/B160836）。并非所有短消息或所有英文都必翻译。 |
| CHAT-05 静态确证 | `g_transAfterIntercept`：Signal 直接不拦；其余 source 以 zh 开头且 prohibitSendZh=true、结果含汉字时标记异常。发前 `g_sendBeforeIntercept`：disableSend 时不阻止；source 是 zh 且有汉字且禁发开启时显示“翻译结果中存在中文已阻止本次发送”，恢复文本，双输入 step复位。E-MSG-04 解码 L215–329。 | 结果检查对 ja/ko 目标有恢复输入分支；双输入或需要确认时可能只警告，其余可把响应 code 设为 -9998。`g_senderMap[text]` 有一次性允许分支；因此不能描述成“任何场景绝对禁止发中文”。开关标签要与这些条件一起还原。E-MSG-07 L1351–1373。 |
| CHAT-06 静态确证 / 平台触发部分 | 发送 hook → `confirmMsgChange` → 判断 sendPendding、disableSend、isSkipText、双输入 → `translateApi` → 直发或恢复译文+`showSendPenddingTip` → 再次 Enter → 发前拦截 → sendDone/resetSend。提示含“再次回车将发送给对方”、撤销按钮；可拖动且位置由 send2Host→宿主 localStorage `<平台name>-position` 保存。E-MSG-16；PRELOAD 解码 L181 等实际 hook 文本；HOST 解码 L1/C65600–67000。 | 原 `isUseDeeplSend()` 名称不能按字面解释成 DeepL：实际为 `!inject_transConfirm || !gptModelList.includes(getGptVal())`，意味着确认开启且选中受列表识别的 GPT 模型才走相应待确认路径。`confirmMsgChange` 用 beforeConfirmResult.includes(newText) 或相等检查；不是严格全文相等。具体平台 hook 是否匹配当前网页未经运行。 |
| CHAT-07 静态确证 | 双输入辅助栏 `createDefineSelfIptElm`：原文输入→第一次 Enter翻译并把译文写回目标输入框→step1→第二次 Enter调用 triggerSend；Ctrl/Meta+Enter插入换行；内容改变复位步骤。Google Chat 被 HOST 强制纳入双输入模式判断。E-MSG-16；HOST 解码 L1/C53000附近。 | `triggerSend` 初始为空函数，必须由 adapter 接入；不能把 common 中的表单和 step状态视为全平台可发送证明。 |
| CHAT-08 静态确证 | COMMON `checkTransCache` 以语言 id 的 `from->to`（及旧 `from2to` 迁移）组织内存缓存；历史/接收向按原文命中译文，发送向还记录逆映射。成功结果 cutTransExtra 后延迟1s `$electron.setItem`。guest bridge → fileStorageSet(transData) → MAIN `free-storage/<当前user.id>/transData.txt` JSON浅合并，磁盘写亦延迟。E-MSG-06/03/11。 | 文本 retry 绕过命中；所读分支 `retry || !isHistory` 直接不读命中，故不能声称发送译文总被缓存复用。缓存分桶不含 appId/聊天对象，不能声称逐聊天完全隔离；按 user.id 的跨实例可见性是静态设计。无 TTL / 大小淘汰证据；MAIN 内存cache的60小时不是此翻译文件的TTL。 |
| CHAT-09 静态确证 | 工作区“显隐译文” → 当前 webview注入/删除 `style#shw`，内容 `.hg-translate{display:none;}`。HOST 原 C170128附近，渲染解码 L15/C170142。 | 只是 CSS显示控制，不删除缓存、不停止请求。未见该style开关持久化；刷新后是否重建不能声称保持。 |
| TR-09 静态确证 | `/commonTranslate` POST JSON：customTraceId/from/to/text/switchType/emotion/isHistory/polyTo/retry，GPT通道另加gptModel；header access-auth-token；正常取 `data.result.translation[0]`，trim并把中英文分号换逗号；removeEndpoint时删末尾一个`.`或`。`。E-MSG-07。 | code800字符不够、4000登录失效并logout、30001请求过快、9999无译文；网络异常回code10000、提示换服务器/重启，单输入恢复原文；结束清g_sendTranslating。不能将字符余额错误当自有API也必须实现的本地协议。 |
| TR-10 静态确证 | 宿主 `genWrapFetch(powerFetch,2,getFastServer)` 仅对 URL含commonTranslate 的请求，在 Promise reject 后找快服务器、替换 protocol/host再请求；最多两次尝试。STORE 原末段 `genWrapFetch` / 渲染解码 L59/C581982；HOST L1/C51600。 | 应用 code非零若仍resolve，不走该层重试；AI/语音 URL不享有此wrapper重试。消息UI刷新/点击重试另设retry:true，Google重译明确把actionSwitchType设GOOGLE；GPT重译依赖原通道/模型。不是“所有错误自动无限重试”。 |
| TR-11 部分 | “群组翻译” isGroup 开启前弹消耗字符确认，取消还原false；账号/对象配置传到adapter。E-MSG-12。 | 群/频道识别与消息过滤不是COMMON统一实现；不同adapter有各自chatConfig/isSelf/pause/isOld逻辑。本文逐平台只确证下表边界，没有静态完整还原每个平台群聊判定树；不能宣称所有群组/频道均覆盖。 |

## 快捷回复、智能回复、群发、AI 与语音

| ID / 状态 | 已追到的链路与正常行为 | 失败、持久化与未确定部分 |
| --- | --- | --- |
| QR-01 部分 | 主窗口 preload 的 `$electron.getItem/setItem` 明确绑定 `fileStorageGet/Set('quickMessage',key,...)`；MAIN文件名映射为 quickMessage.txt，按当前user.id保存。`main-de55fl.decoded.js:L317`（原 de55fl C30366附近），E-MSG-03。 | 对已解码主/渲染文件做 quick/quickMessage/快捷回复 搜索，只见这条存储桥与枚举，未贯通快捷短语UI、增删编辑/排序、选择填入/直接发送 caller。CORE中也没有quickMessage调用。远程t.min.js内容不在当前取证结果内；不能把接口存在写成完整快捷回复已实现，也不能断言功能不存在。 |
| QR-02 静态确证 | 消息下方“智能回复”按钮：非自己消息、showReply且满足 parentId/g_smartReplyStatus条件才显示；从当前消息往前取最多10条 `[data-auto-reply]`，优先译文否则getText，标 X/Y，反转后 `queryAutoReply` → `/translator/api/aiReply` POST → 填到辅助/平台输入框。body含result、emotion、sourceLanguage、id=autoreply、sentences=1，message/language/context为空。E-MSG-05 L931–969；E-MSG-17。 | UI写“消耗100字符”只是原厂展示/计费语境。成功仅填框，仍须用户回车翻译/发送；失败无译文时提示再次生成。所读queryAutoReply无catch，不能虚构统一网络错误恢复。它与SSE助手是两条协议。 |
| QR-03 部分 / 明确空分支 | HOST为guest注入 Ctrl/Meta+Q → `$electron.updateIntellectReply`；PRELOAD把它sendToHost。E-MSG-11 L181；HOST解码 L1/C56800附近。 | HOST收到 `updateIntellectReply` 的分支是空语句（C65000附近），不能根据快捷键或IPC名认定切换智能回复面板已贯通。独立消息“智能回复”按钮有上述真实caller，应与此空分支区分。 |
| CHAT-10 静态确证 / 平台发送部分 | CORE群发窗：选择/手填对象、去重、随机挑消息、延迟范围、开始/暂停/继续/停止、逐对象日志；调用平台 `getAllUsers`、`sendLinkerFormat`、`createSendAction`。纯净版 type.endsWith('pure')直接不建该窗。WhatsApp和Telegram-K有媒体picker分支；默认hook最初为空实现。E-MSG-18；CORE原 C86400–89500。 | 通用UI出现不证明平台有可用发送实现；createSendAction默认为()=>[]而群发调用期待Promise。未接适配可能失败，不能“22平台均可群发”。自动发送成功/失败日志只是本地Promise结果，不等于收件人已送达。 |
| CHAT-11 静态确证 / 执行部分 | 多实例群发：guest postBatSend→HOST batSend；宿主筛同type且batSendStatus为真的实例，把phones切片分配给其 `g_mutilBatSend`；CORE填群发窗再触发开始。PRELOAD解码 L181；HOST L1/C65627附近；CORE C35778/B38674。 | 零可用实例时未见明确错误反馈；分配不是全账号无条件广播。GoogleVoice另有gvBatSend/setGvBatSendStatus send2Host分支；本次未贯通其全部接收端，单列未知。 |
| CHAT-12 静态确证 / 平台接入部分 | 定时任务仅CORE guard允许telegram-k/whatsapp。`cron-data` IndexedDB/store，key `_jobs_`；支持立即/定时、每日周期、执行/过期时间、待发送队列与成员状态、续发，5秒调度。失败catch把成员标fail再推进；每步保存状态。E-MSG-18。 | 依赖平台覆盖createSendAction及调用g_timerTaskTnitialization；WA原iTrema C324588附近有调用文字，但字符串混淆分支未完整还原。本次不把“有调度器”提升为两平台媒体、定时、重启续发均已实际验证。代码 `membersRecord.length>20&&membersRecord.length` 没有执行截断，不能声称历史最多20条。 |
| AI-01 静态确证 | `/gpt-helper/local` → Enter提交（Shift不提交）→ 创建{token,q,a,pendding,error} → 原厂URL `/translator/api/chat?token=...&prompt=...&verify=...` → encryptParam → EventSource → JSON content累加。E-MSG-19。 | `onerror` 把pending置false、写历史并close；未见单独done事件解析。收到非JSON且尚无答案时把原data记为error。不能把onerror统一解释成“网络失败”或“正常完成”；服务器结束约定未知。请求前签名失败的恢复亦未见。 |
| AI-02 静态确证 | SSE本地历史写 `GPT_HELPER_LOCAL-<userId>`，最多数组length100；加载只显示有a且非error记录并反转；可删单条/清空、选中文本右键复制，问题点击填回。E-MSG-19；STORE key定义解码 L33/C388000附近。 | 这些是可保留的本地能力。原厂token、verify、价格查询和原厂SSE不可用，不等于应删历史/复制/再次提问UI；自有AI provider可替换该服务边界。 |
| AI-03 部分 | `/gpt-helper/index`另嵌官方ChatGPT网页，URL与SSE local助手分开。`index.6104ccc7.js`原资源，旧renderer报告已定位。 | 网页容器不能证明自有模型API/SSE协议相同、网页可登录或可离线运行。 |
| AI-04 静态确证 / 平台音频提取部分 | adapter `attachTranslateVoice`→COMMON渲染音频翻译块；先语音缓存，再pause/isOld/autoTransVoice限制，手动点击retry；getVoiceInfo返回ArrayBuffer/type/fileName，上传 `/translator/api/gptVoiceTranslate`，参数gptModel='gpt-4o'、sourceLanguage/language/emotion/uuid/retry。E-MSG-10。 | 有“音频获取中/解析翻译中”、无结果、获取失败、服务器异常点击重试。语音缓存按from2to与voiceChaceKey写transData；不是独立音频云历史库。模型参数不能证明后台模型。 |
| AI-05 部分 | HOST遇fetchType upload组FormData；retry时尝试加载unpkg FFmpeg core JS/WASM并转码，失败fallback原音频，其他字段加入FormData。HOST原C63300–64500 / 解码L1。 | 本次未访问这些资源。原厂语音流程不是纯本机识别；原始文件获取、平台格式、ffmpeg可加载及上传服务均未验证。重建可接自有远程/本机语音能力，不能静默伪造识别结果。 |

## 平台适配证据矩阵

`M`=在映射脚本内读到 `attachTranslateMessage({...})` 的实际调用及消息字段；`U`=同脚本有 `checkLocalTranslateConfig` 调用。下表M给**原脚本UTF-8字节B**，其余辅助位置按标记给原字符偏移C；这些平台文件多数为单行混淆JS，当前没有对应平台专用解码件，故原L1、解码L不适用。M/U只是可定位的调用代码，不代替整个adapter控制流还原，尤其不能排除混淆死分支、页面选择器失配或外部模块缺失。发送hook还涉及PRELOAD和MAIN响应改写，不能以M代表收发全通过。

| ID | 目录项 / type | 包内证据（`dist-electron/main`） | 状态与可断言范围 |
| --- | --- | --- | --- |
| PLAT-01 | WhatsApp纯净版 / whatsapp-pure | s8f3ov.js：M B39450；U C60912；语音调用C48968 | 部分：独立脚本与消息/对象/语音入口；CORE群发窗明确排除pure。 |
| PLAT-02 | WhatsApp / whatsapp | iTrema.js：M B155819；U C171189；语音C165098；getAllUsers C241086 | 部分：消息/对象/语音及联系人枚举代码；有定时初始化调用文字，发送/定时完整有效性未知。 |
| PLAT-03 | Signal / signal | fG0a9g.js：M B31098；U C10893；translateApi C15069 | 部分：原生独立应用+WebSocket桥路径；不等于普通webview适配，所需子应用/native运行未知。 |
| PLAT-04 | TelegramZ / telegram-z | sidk4T.js：M B68264；U C87806；语音C107643 | 部分：包内消息/对象/语音调用；MAIN另改写InputText模块。网页版本匹配未知。 |
| PLAT-05 | TelegramK / telegram-k | se8_le12.js：M B113981；U C132318；translateApi C81452；语音C96903 | 部分：消息与发送调用存在；CORE定时支持guard不等于平台发送全部完成。 |
| PLAT-06 | Line / line | mw1fq.js：M B82319；U C62551；translateApi C86142；语音C75507 | 部分：包内扩展/脚本/令牌header路径与消息调用；扩展3.5.1对当前网页兼容未知。 |
| PLAT-07 | Line_Biz / line-business | iGsTfd.js：M B35341；U C37611；translateApi C55875 | 部分：独立商业版脚本，不能复用Line普通版已验证结论。 |
| PLAT-08 | Messenger / messenger | Olf6el.js：M B58456；U C73134 | 部分：与Facebook/Instagram共用脚本；三站实际选择器分支/发送hook分别未知。 |
| PLAT-09 | Instagram / instagram | 同Olf6el.js，M B58456 | 部分：共享脚本映射确证，不能当三套独立完整实现。 |
| PLAT-10 | Facebook / facebook | 同Olf6el.js，M B58456 | 部分：共享脚本消息入口；平台DOM/webpack动态分支未运行。 |
| PLAT-11 | FB_Biz / facebook-business | eSkfgp.js：M B30008；U C37043；translateApi C48144 | 部分：独立business脚本与发送调用；实时兼容未知。 |
| PLAT-12 | Max / max | cB9Y7a.js：M B12189；U C21690 | 部分：消息/对象调用；MAIN对Max动态JS还有发送/渲染hook注入，正则匹配未知。 |
| PLAT-13 | Zalo / zalo | oO6sPs.js：M B15873；U C18412 | 部分：该M对象含pause但未见isOld字段，不能从别的平台直接套用旧消息行为。 |
| PLAT-14 | Twitter / twitter | onQ7js.js：M B22653；U C30202 | 部分：该M含pause但未见isOld；当前X网页地址/结构兼容未知。 |
| PLAT-15 | GoogleChat / google-chat | pubvzz.js：M B40411；U C46159 | 部分：主映射使用pubvzz，额外`google-chat copy.js`不能自动作为活动adapter；HOST有强制双输入判断。 |
| PLAT-16 | GoogleVoice / google-voice | s_Tsxi.js：M B46422；U C55777；translateApi C30690 | 部分：消息/发送入口与群发专用IPC名称；群发后续执行未全贯通。 |
| PLAT-17 | GoogleMessages / google-messages | ekHbeJ.js：M B38753；U C63954；translateApi C52527 | 部分：消息附加showReply条件；HOST对此平台sandbox=true；当前协议与语音覆盖未知。 |
| PLAT-18 | Snapchat / snapchat | Yh9vgx.js：M B18536；U C20255；translateApi C32305；urlChange C22922 | 部分：消息、发送、路由变动入口；M未见isOld字段。 |
| PLAT-19 | Tiktok / tiktok | Il6bsE.js：M B28003；U C34341 | 部分：消息入口；MAIN还改CSP，不能将CSP改写等同发送完整可用。 |
| PLAT-20 | Zoom / zoom | nEsfbc.js：M B32863；U C38406；translateApi C89339 | 部分：消息与发送翻译调用存在；语音/群发/当前网页匹配未知。 |
| PLAT-21 | Teams / skype | fYee9p.js：M B26107；U C29522 | 部分：目录显示Teams而type仍skype；不能凭名称认定现代Teams所有聊天类型支持。 |
| PLAT-22 | Chrome / custom-app | HOST快捷翻译表单disabled(custom-app)；目录URL用户填。dist/custom-app.js末段仅toReversed补丁/PublicKeyCredential getter；MAIN/HOST映射未列custom-app adapter | 未知/容器确证：可作自定义网页容器，不存在“任意网页通用聊天适配完成”的包内证据。 |

额外映射项 Tinder、ChatGPT、phound、bumble、textnow不属于这22个首页目录项；其中部分映射脚本在当前包不存在。不能通过映射计数或文件个数增加支持平台数量。`dist/index.html` 还引用远程 `filecenter.../trans/t.min.js`，当前静态证据无法还原其内容/版本/对上述平台的增补，也没有下载它。

## 重建保留范围与验收缺口

- **TR-90 保留要求（非原版已实现结论）**：翻译支持Google及用户购买的API；显式区分服务类型、模型、语言与实际endpoint。程序直接作为客户端请求所选服务，不需要本软件配套服务器或原厂中转。实际供应商接口、Google接入形式和协议尚未提供的细节保持未决，不凭密钥名称假设兼容。是否需要账号级/对象级endpoint不能以原版translateServe字段推断。未配置或连接失败显示真实状态。
- **AI-90 保留要求（非原版已实现结论）**：助手使用用户购买的AI API，地址、密钥和适用模型在本机配置；保留提示、流式输出、取消、错误/重试、历史、复制及填回输入框的本地能力，不搭建本软件AI服务器。原SSE没有清晰完成事件的缺陷不照搬；二次确认/撤销与禁中文开关按明确规则实现。
- **QR-90 待补证/设计**：快捷回复原存储桥已证实，UI及真实caller未贯通。后续规格应明确短语新增/编辑/排序/删除、作用域、填入还是直接发送；这些不能从quickMessage枚举臆造为原版事实。
- **PLAT-90 未运行可确认上限**：本文只能证明包内目录、脚本分发、公共处理与部分调用代码。网页当前DOM/webpack、账号登录、群/频道识别、发送确认真正阻断、未读/历史提取准确性、音频下载、媒体群发、重启定时续发、原生Signal子应用以及全部远端API都尚未运行验证。没有一个“已通过平台”数字可由本次静态调查得出。
- **CHAT-90 后续验收边界**：若后续获准做重建验证，应使用自有测试页、虚构消息、隔离profile及用户明确配置的provider，分别验证对象切换/基准修改、发收翻译、失败恢复、确认撤销、缓存、语音、回复填回和每个平台adapter；当前任务没有执行这些操作，也不将文档完成写成产品端到端完成。

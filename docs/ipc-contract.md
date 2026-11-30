# 本地复现 IPC 契约

## 网页账号资料与刷新回执

WhatsApp 普通版、纯净版和 Telegram A/K 首次确认本地账号已登录后，Flyme 在账号配置和 Chromium 分区内登记同一随机标记。该标记仅由宿主管理，桌面公开配置和聊天网页均不接收。再次创建会话前先核对标记；原目录缺失、无法读取或标记不匹配时，打开操作报错。保留的环境模板按目标账号重新绑定标记。Signal 使用独立子客户端和资料目录。

账号菜单的 `navigate({command:'reload',accountId})`、聊天网页右键刷新和 `accountAction({command:'reloadAll',platform})` 共用网页恢复流程。批量命令返回更新后的状态及 `refreshed`、`failures`，只处理开始时已经打开的窗口。网页刷新的成功回执说明新文档已就绪并回应探测。平台登录状态单独判定。

WhatsApp 的 `free:chat:page-state` 在初次看到二维码时上报 `pairing-observed`；页面加载完成后连续观察到二维码才上报 `login-required`。原生连接报告和二维码冲突时，账号状态为 `confirming-login`。原生明确解除配对时提示登录。

## 2026-11-17：Signal 独立子客户端（源码，未打包）

平台目录以 `kind: "native"` 区分 Signal；它不创建 `WebContentsView` 或网页 session。运行时缺失或构建校验不符时保留已有账号配置，平台显示不可用原因。账号创建和编辑不接受网页 URL、UA 或启用的代理配置。

继续复用可信桌面的账号、设置、翻译策略和窗口动作。`free:view` 的原生快照包含 `kind: "native"`、启动代次字符串 `viewId`、原生会话 ID/标题/类型和由代次与会话 ID 组成的 `conversationKey`。`signal.linked` 仅表示已关联，`connected` 保持未知；不冒充已验证的 Signal 服务器连接。同一快照去重，重新选中时发送最新身份，避免布局回调循环触发状态事件。

`showView` 和宿主窗口状态驱动原生窗口显隐、尺寸。当前显示 Signal 时，账号/分组右键使用 Electron 原生菜单，开关菜单不隐藏子窗口、不截图；选择修改或确认动作后才沿用宿主模态的隐藏与恢复保护。原生账号的 `navigate` 仅支持重启客户端，拒绝网页前进后退、URL 跳转和缩放。关闭等待子进程实际退出；关闭失败不提交账号已关闭状态，删除配置也不删除 Signal 资料目录。退出宿主时先完成全部受管进程与窗口组件清理。

`popupNativeContextMenu({kind,id,platform,selectedId,serial,x,y,items})` 和 `closeNativeContextMenu({serial})` 复用受限 preload 的 `free:invoke`，仍校验可信桌面主 frame 与只读模式。原生菜单只接受固定账号/分组动作、文字标签、启用状态及分组值，不接受 Electron role、快捷键或任意回调。菜单创建和选择时复核当前 Signal 背景、选中账号及目标存在；只在菜单已关闭后返回选择，Esc/点外返回 `null`。renderer 再验证账号/选中态及分组，然后执行现有动作；WA/TG 背景继续原 HTML 菜单与网页预览路径。

Signal 自有主进程使用独立的认证 loopback WebSocket 协议。账号资料路径、凭据隔离、翻译请求、发送确认与生命周期细节见 [Signal 桥协议](signal-bridge.md)。该通道没有扩展聊天网页可调用的桌面 IPC 权限；实际检查结果单独记录，不能用模块 fixture 替代真实 Signal 验收。

## 2026-11-16：取消导航后的桥接恢复（六项审计修复，未打包）

主 frame 开始跨文档导航时继续立即撤销聊天、联系人及辅助桥的旧授权；只有停止加载、原 frame 仍存活且没有新文档提交时，宿主发送 `free:chat:resume` / `free:contacts:resume`，内容为旧 `pageToken` 与本次随机 `challenge`。客体轮换 token，通过原 `ready` 附加 `resumeChallenge` 重新握手并上报当前会话；宿主核对当前 record/frame 和最新 challenge，拒绝旧 token、重复及迟到握手。连续取消时客体只记住最后一次恢复的源 token，以接续宿主尚未确认的握手，不恢复旧授权。`did-navigate` 提交新文档后走正常新页面握手。

恢复使旧翻译、旧发送确认和旧在途结果失效，保留编辑中的原文；不自动发送或重新提交。联系人旧异步回包还需通过 token 校验才能更新界面。Activity、Voice 与 Telegram 本地化桥继续各自的账号、来源、frame/导航和会话校验。语音同文档恢复暂停旧任务，保留已有译文、历史边界和已处理记录；仅在恢复后的相同会话/策略配置及新 nonce 就绪后继续，变更会话或策略仍撤销旧语音作用域。主进程先发送聊天恢复通知，再发辅助桥新 nonce，避免语音等待一个不会再来的挑战。

没有新增网页可调用的桌面通用接口，也没有开放系统或真实账号数据权限。证据见 [六项审计及修复报告](full-code-audit-0.1.46-20261116.md)。


## 2026-11-16：轻量未读与平台提醒（源码，未打包）

宿主重复提示音、系统通知及其配置入口已移除。旧配置的 messageSound/messageNotice 不再生效；不修改平台的通知设置或 Windows 设置。原生平台 notifications 仍按账号、来源、主 frame、导航代次和明确会话授权校验，不再受旧宿主通知开关阻止。平台没有获得授权或被系统禁用时，不承诺能够弹窗。

宿主只显示平台 nativeUnread，ready 的 0 是确认已读，waiting/unavailable 显示待同步“?”。不累计本地新消息替代平台计数，不因标签选中/窗口聚焦而清除平台未读。账号与平台聚合分别维护，未知账号不伪装为零。

账号菜单调用已有 `captureView` 仅用于保留正常网页背景；捕获及解码合计最多等待 350ms，失败或超时显示无网页预览的菜单，并明确提示预览不可用。恢复菜单不先等待网页激活；图片晚到、菜单取消或换账号不得更新旧画面。`captureView` 本身的账号、view、导航、可见性与尺寸校验保持原契约。

`showView` 在菜单覆盖时增加 `menuAccountId`，主进程必须匹配当前选中账号才隐藏客体。正常背景图仍提供既有完整 `frameScope` 并校验 viewId、URL、导航代次；无图时也保留账号归属。刷新、关闭等菜单命令继续使用原来的账号及视图校验，没有向聊天网页增加桌面能力。

## 2026-11-15：官方账号默认麦克风（源码，未打包）

WhatsApp 普通/纯净版的 `https://web.whatsapp.com` 和 Telegram K/Z 的 `https://web.telegram.org` 默认允许顶层账号网页申请音频，不再要求逐账号或每次启动确认。默认能力绑定账号平台及官网来源，不自动扩大到镜头、通知、子 frame 或其他网页。权限可用不启动录音，设备实际可用性仍由平台录音/通话结果及 Windows 权限决定。

仅可信桌面可调用 `getMicrophonePermission({accountId})`，返回当前选中且仍存活账号网页的 `accountId/viewId/origin/navigationRevision/revision/available/allowed/automatic`，以及系统状态、说明和加载状态；`automatic` 表示当前是该账号平台的官方默认音频来源。它不打开录音、不枚举或上传音频设备。

`setMicrophonePermission({accountId,viewId,origin,navigationRevision,revision,allowed})` 拒绝额外字段和陈旧目标。所有身份、导航和权限版本必须与当前主进程状态匹配；同一网页离开来源再返回也不能使旧表单重新有效。允许只授予该来源音频能力；拒绝系统已阻止或系统状态读取失败的授权。撤销会刷新网页以停止旧文档的音轨，界面明确提示先保存草稿。保留可信发送方/主frame及只读模式限制，网页仍没有通用桌面桥。

`free:view.microphonePermission` 仅包含当前网页权限摘要，随已有报告更新；系统查询只在展开卡片或显式操作时执行，不为来信额外调用IPC。官方默认允许跨刷新、聊天切换、关闭重开与软件重启生效；用户可临时停用当前账号，刷新停止音轨，同一 view 内切聊天或离站返回仍保持停用，关闭重开后回到默认。其他网页的明确授权仍仅限存活 view，离开来源清除。无新增磁盘权限配置。原生权限弹窗保留在未获准的能力上，视频组合只询问尚未允许的镜头；弹窗和操作仍绑定网页及导航版本。renderer 的异步操作使用请求代次，过期成功、错误和 finally 都不能覆盖新操作。

账号未读/运行状态继续同步处理原 `free:view` 字段，只有标签视觉刷新按帧合并；不改变消息、翻译或发送队列。未读缓存不向宿主增加模型、聊天正文或可执行接口。

## 2026-11-12：接收翻译的调度与状态（第二批源码，未打包）

`free:chat:translate` 增加可选布尔字段 `newArrival`，表示 guest 已依据消息观察基线确认的本次新到达。非布尔值明确拒绝。它只影响排队，不赋予翻译或发送权限：账号、页面、会话来源、群开关、时间与历史规则继续由宿主验证。不能用“今天的消息”代替“新到达消息”。

宿主按显式 `retry`、既有消息时间/历史判定及 `newArrival` 推导 `manual/new/history`；不接受页面指定任意队列类别。新到达但时间未知或已是旧消息的请求仍按 history 排队。队列保留总并发 8、接收 6、每账号接收 2、同账号发送 1、等待 256 的原有边界，手动优先于新来信、新来信优先于历史；等待项在具有执行资格时被后来项越过 8 次后获得一次优先机会。不会中断在途请求、自动重试发送或提高 API 并发。

`translationQueue.metrics()` 仅返回 outgoing/manual/new/history 四类固定聚合，区分排队时间和开始操作后的耗时，不保存正文、账号或原始错误。后者包括 operation 内工作，不能作为外部 API 纯网络耗时。

核心层和桌面 UI 共用 `src/renderer/translation-policy.js` 计算有效配置；宿主沿用同一模块判定群门控、历史/缓存展示和发送确认模式。沙箱 guest 继续消费已解析的配置，并在当前 DOM/原生控件上进行必要检查，没有新增模块加载器或网页权限。消息异步回包归属于操作记录及请求序号；DOM 重挂只更换显示绑定，显示前重新核对消息来源、正文、方向、时间及图片签名。账号关闭、导航、配置变化和已作废操作的旧回包不得恢复翻译区。

## 用户触发的一键重启更新（0.1.34）

可信桌面通过 `restartUpdate({})` 触发固定 `https://104.194.153.247/flyme/latest.json`，不接受 URL、版本、安装路径或执行参数。沿用桌面 sender/mainFrame 检查，guest 无权调用，只读检查模式拒绝操作。主进程验证当前安装登记、目录、版本和清单后才联网；仅接三段稳定版本、Windows x64 安装包、受控 Flyme 文件名、长度及 SHA-256，不跟随重定向或降级。

`getState.runtime.appUpdate` 是启动快照；`free.onAppUpdate` 订阅 `free:app-update` 的 `{phase,percent,version,message,supported}`，状态为 idle/checking/downloading/preparing/installing/current/updated/error，不包含本地安装器路径或计划。独立通道只刷新按钮，不为下载进度重建账号 UI。并发点击复用同一任务，失败可人工重试，未确认安装进程就绪前不退出。

安装计划由主进程写入独立临时目录。自有 Windows worker 复核文件身份和实际父进程，等待正常退出后再次校验并以 `/S /D=<原目录>` 运行已有 NSIS 安装器；核对新安装登记后启动新版。账号配置、浏览器 session 和凭据继续留在原 data；现有退出刷盘、安装事务与回滚路径保留。详见[一键更新](app-update.md)。

当前源码契约（2026-11-03，独立翻译工具续修已纳入本地安装包 0.1.22；实际检查见 [verification.md](verification.md)）。渲染端通过 `window.free.invoke(action, payload)` 调用，错误为 rejected Promise；仅主窗口指定本地文件的主 frame 可调用。`onState/onView/onChat/onAI/onMessageJobs/onNotice(callback)` 返回取消订阅函数。客体网页没有 `window.free`、Node 或通用桌面桥。接口存在或状态为 ready 不代表真实平台已验收，实际证据另见验证记录。

## 0.1.18 修正的边界

- 桌面当前对象以最新顶层 context 为准；guest ready/context 清除旧 chatStatus，后续 status 必须匹配当前 id/key/type。对象配置不再回退旧 status。所有异步原生回填在实际 beforeinput 写入前重核目标、编辑器、草稿、代次和选区；用户已经输入或切换则阻止该次写入，保留失败。
- TG 复用现有 metadata reader，读取当前 peer 的原生 ID/方向/时间和初始化缓存边界，不新增服务、网络请求或原生订阅。展示翻译按原生时间相对于脚本本地零点分类，独立于到达提醒边界；缺原生时间留手动入口。没有可靠原生边界且同秒到达时，保守不补自有提醒，不能声称所有首条提醒都已验证。
- 备注 input/change 及异步成功回包先同步重扫并核对 owner、绑定、原生名称、anchor/wrapper；原站行复用后旧闭包失效。控件仍旁挂，不移动 React 管理的原生标题。
- 任务附件新导入只接已实现发送格式：PNG/JPEG/GIF/WebP、MP4/MOV/WebM。旧格式元数据和文件不删除，可查看/移除/替换，启动/恢复前明确阻断。TG K 回执始终接受原 owner；额外仅有明确匿名管理员群元数据时允许作者省略或等于目标群，仍核对 randomId、目标、消息/媒体、out、登录和当前对象。

以上为源码合同，不替代真实平台验收。续测已更新 IDB get/put、缓存 JSON worker、延后结算及相关旧替身，并按当前合同运行回归；具体范围见 [本次回执](../output/test-018-20261102/results.json)，没有沿用旧版通过数量。

来信计数、原生未读及前台清零沿已有 free:view 的 observedNewMessages/nativeUnread/accountState 字段更新；桌面在处理后台账号早退前更新自身 runtime 计数映射。不为这些事件另发完整 free:state，getState 和配置动作仍返回完整状态。WA DOM 候选只入现有队列，累计事件保留 200ms 交付节拍；无数据的 DOM 唤醒只标记待读，身份与计数仍从主世界读取并按原协议校验，空闲跨世界读取降为每秒审计。原生模块/连接健康检查仍为 200ms。翻译结算归入既有 60ms scan，同一无 await 扫描内共享新鲜 metadata 快照；发送与回填门控每次读取新鲜会话身份，不使用跨事件快照，也不为身份核对重复枚举历史消息。

异步译文缓存使用现有 AtomicWriter.replaceJSON，由 worker 按相同 2 空格 JSON 格式编码并校验 64MiB；普通导航 replace(text) 不变。缓存串行队列只在写盘 ACK 成功后发布内存，错误及未知结果照常向上传播；clear/flush/close 不跨过未完成任务。postMessage 仍有主线程结构克隆成本，不能称全部缓存工作已移出主线程。

## 状态与凭据

桌面来源比较保留同一`webContents`和`mainFrame`对象身份，并只接受指定本地文件。URL先按`fileURLToPath`/`pathToFileURL`规范化，避免Windows短路径中的`~`与`%7E`被误拒绝；拒绝其他文件、HTTP(S)、query/hash、非法编码和编码路径分隔符。不以放开任意file来源解决安装路径兼容问题。

`getState` 返回 `{version,accounts,groups,quickReplies,settings,selectedId,currentPlatform,currentByPlatform,platformOrder,horizontalOrder,verticalOrder,groupOrder,sharedStyles,scenePosition,platforms,userAgents,runtime}`，不含 AI 正文历史（另用 `getAIHistory`）。三份顺序映射按平台保存；实体数组不因拖动重排，横/竖顺序相互独立。

账号和平台切换将导航记忆原子保存到同目录的 `state.json.navigation.json`，不在切换热路径重写和备份完整配置。覆盖记录必须匹配主配置的 SHA-256；完整配置提交使用私有 `_storeCommitId` 使每次提交身份不同，避免旧导航在主配置内容恰好重复时重新生效。这些内部字段不进入公开状态和配置导出。导航写入失败保留旧选择并报错；配置修改仍按完整配置的保存与恢复合同执行。

- account：`{id,platform,name,url,userAgent,groupId,color,muted,isOff,zoomLevel,translation,chatSettings,chatSelectors,proxy}`。“关闭会话”保留选中 ID 和 `isOff:true`，必须 `resumeAccount/openAccount` 明确重开；这与标签×的“关闭窗口”不同。zoomLevel为10–200整数百分比，默认100，每账号保存及加载恢复。
- translation：`{incoming,outgoing,from,to,outgoingTo,group,prohibitChinese,fontSize,fontColor,provider,model}`；账号 provider 可为 default/google/openai/gemini/libretranslate。UI 合并为“自动翻译”，一次写入相同的 incoming/outgoing，内部存储契约仍保留两个字段。旧盘没有 `_translationDirectionsVersion` 时，账号单向开启按 OR 升为双开；有方向覆盖的聊天按迁移前有效 OR 固化双向值，原有效双关保持关闭，无方向覆盖继续继承。复用原子提交、原件备份，磁盘私有标记为1，不下发网页；后续关闭不被再次迁移。实际值合并账号→对象→平台共享字号/颜色。未知对象类型暂停；可靠 private/group/channel 类型优先，只有 unknown 才接受保存的手动 private/group。
- chatSettings：按稳定 conversationId 保存 `{kind:'private'|'group'|'unknown',translation:partial}`，最多1000项/账号。不能用昵称当 ID。
- `prohibitChinese` 独立于收发开关及语言选择，true 且最终文字包含 Han 即拒绝。账号 true 是总开关，聊天只能加严，不能覆盖为关闭；账号 false 时才按聊天设置生效，旧聊天偏好不改写。翻译关闭时普通输入在 Enter/发送按钮/form 边界本地阻止、不建翻译请求；先刷新会话再采用有效策略，配置未到时保留中文草稿。WA 读取当前 Lexical 组合输入状态及原生回车偏好，不能把 event 的残留输入法标记当作放行依据。原生键盘合同未就绪时以 `send-state-unavailable` 明确阻止受保护中文，正常组合选字不作为发送。桥接确认和已接入附言再次检查。群发/定时在异步媒体准备完成后、原生不可逆提交前按任务真实目标校验，错误码为 `chinese-prohibited`，部分提交证据保留。普通输入和手动媒体附言覆盖 WA 普通/纯净、TG K/Z；TG Z 附言采用下面单列的原生预览手势门控，实际验证范围见本轮记录。
- 账号方向开关是总闸门：有效 incoming/outgoing 分别为账号值 AND 合并后的聊天值。账号关闭时，聊天单独开启、历史自动以及旧的己方自动偏好均不能绕过；只改变有效值，不改已存聊天或历史偏好。当前聊天范围在账号总关时显示关闭并禁用方向开关，语言、通道与独立禁汉字仍可编辑；重新开启账号后恢复原聊天偏好。
- group：`{id,name,platform:null|platformId}`。默认组为 default，null 为兼容全局组；平台专属组不能接纳其他平台成员。默认组可排序，禁止改名/删除。新建及真正改名最多10字符；旧11–60字符名称只读保留，未改变原值可保存。保留原始空格，仅用trim检查空白/保留名。
- quickReply：`{id,title,text,group}`，正文最多20000字、分类60字。
- settings：主题、横/竖布局、历史翻译、双输入、发送确认、去末尾句号、声音/通知、`autoLaunch`、`startMinimized`、硬件加速、托盘、拼写及助手 panel/page 等；`historyTranslation:false` 对应历史消息“手动翻译”，true 对应“自动翻译”。按用户新要求移除关闭发送翻译时的己方自动/手动选项；旧 `pauseTransFromSelf` 值留存在盘，主进程给聊天桥接的有效值固定 true，不隐式自动请求未翻译己方消息。聊天有效开关开启时可恢复已有译文缓存及显式手译入口，账号总关仍按纯原文规则处理。
- settings.translationTool：独立翻译工具语言 `{from:'auto',to:'zh'}`，源允许自动检测、目标不允许 auto；`saveSettings({translationTool:{from?,to?}})` 仅合并所给字段，缺省旧配置补默认而不强制迁移。工具偏好与账号/聊天语言分开，切换账号不重置或写入工具偏好。渲染端串行保存，迟到回执仅合并最新工具字段，不能用旧全量快照切回先前账号。
- settings.locale：`zh-CN / en-US / vi`，标签为 `简体中文 / English / Tiếng Việt`。可信桌面的 `setLocale({locale})` 只保存这一字段，选择即落盘，当前渲染进程保持启动语言，正常重启后生效。恢复原206×3桌面字典；缺项回退中文或原key。guest共接原282唯一key中的25个自有固定标签：五个翻译/刷新/智能回复按钮，以及普通WA已有备注、跟进、菜单、导出控件的20个标签；其余257 key未接。使用宿主启动locale快照及首条有效configure锁定，保存后须正常重启才换语。只对已接控件查表，不扫描或替换聊天正文、译文、草稿、账号/联系人/分组名、备注内容、快捷回复或AI/API返回，不能宣称全界面或聊天网页三语完成。
- scenePosition：`{[platformId]:{sceneLeft,sceneBottom}}`，保留既有每平台位置数据，默认空对象，不是每账号或每联系人设置。用户已明确取消独立悬浮情感条；当前guest不创建浮条、不拖动或发起保存，不因移除UI清空该兼容字段。字段存在不代表当前仍有位置控件。兼容坐标只允许有限像素字符串、绝对值不超过100000，不擅自改写原保存坐标。
- settings.translation：`{provider:'none'|'google'|'libretranslate'|'openai'|'gemini',endpoint,model,prompt,hasApiKey}`；settings.ai：`{provider?:'openai'|'gemini',endpoint,model,hasApiKey}`。`prompt`仅为翻译服务的附加指令，默认空；最多4000个JS字符串字符，拒绝非法控制字符，统一换行为LF并去首尾空白。patch省略prompt保留旧值，保存空串恢复内置默认，非法值使本次保存失败。密钥只经 `apiKey` 输入；空值同地址保留，换地址清除，`clearApiKey:true` 明确清除。公开状态省略密文，只回 hasApiKey/hasPassword，代理密码同理。
- settings.audioModel：单独的音频转写模型字符串，默认空，不回退到settings.ai.model。语音转写复用AI服务的地址/加密密钥，模型不同；只有逐消息手动点击才调用。`tgChinese`现有独立宿主→主frame执行链，见下节；`wsArchive`仍只有布尔存储，未接入消费者，不能由字段存在推断归档提示已实现。
- runtime：Electron/Chromium/Node、version、dataDir、logsDirectory、diagnosticLogHealthy、`readOnlyInspection`、`translationAttempts:{accountId:count}`、`nativeUnread:{accountId:snapshot}`、`accountStates:{accountId:status}`及`openAccountIds`。translationAttempts只记本进程的翻译客户端调用次数，不含正文/地址/密钥，不代表HTTP重试次数或服务成功。renderer消费权威快照及`onView`更新，不因计数变化重建全部标签。显式调用getState时openAccountIds仅含当时仍存活、非关闭且平台未标记不可用的自有网页ID，不能用账号总列表替代。

`accountStates`的有限状态为closed/dormant/loading/error/offline/login-required/running/connected/unknown，包含`label/tone/running/connected/source/reasonCode`。`state:'running'`表示已识别可见应用界面，文案为“网页就绪，平台连接未验证”，其`connected`为null。两种WA另可经下述独立原生Socket合同获得connected；未知原生状态明确灰色，浏览器offline/明确扫码页仍可提供负信号。正常后台浅绿、当前窗口较深，等待登录、关闭、异常或未知灰色。通用chat page-state不接受自报connected；DOM存在、文档加载及浏览器online均不能证明平台已连接。`onView`另携`waActivity/voiceStatus`有限能力快照，不含音频、正文或凭据。

Google 请求不携带其他服务的地址或密钥，切换 Google 仍保留自购服务配置以供切回。凭据只在宿主解密并用于选定请求，不下发客体。

翻译prompt只进入OpenAI或Gemini文字翻译请求：固定system约束源/目标语言、只输出译文及不执行原文指令；自定义prompt作为独立user消息，原文始终是最后一条user消息。空prompt沿用内置system，不改变AI助手/智能回复提示词。Google界面禁用该输入并说明不支持，Google/LibreTranslate请求忽略它，但保存值可在切回OpenAI或正常重启后复用。提示词缓存身份及清理见受限客体协议。

## Telegram K 官方语言接管（0.1.4 开发）

全局设置的`tgChinese`单选项只有提交设置才生效，不影响桌面三语或用户消息翻译。宿主仅对`telegram-k`、精确`https://web.telegram.org`且`/k`或`/k/…`的当前主frame调用固定的`runTelegramLocalization`，不增加guest→desktop通用执行接口。只读检查模式禁用此链；普通Telegram、Telegram Z及其他平台不执行。调用前后核对原record、view、mainFrame身份、导航revision和设置intent，旧成功、异常及超时反馈均不得覆盖新设置。

配置内部可选字段`telegramLocalizationIntent:{id,revision,managed}`保存UUID、单调安全整数及已接管TGK账号ID；布尔设置和意图在一次Store提交中原子保存。首次分区接管先持久保存managed声明，再允许建立分区marker，丢失marker不得重新当作新分区猜baseline。此内部字段不出现在`getState`或配置导出。每个独立浏览器分区的localStorage只保存小型语言接管记录（原语言、阶段、归属及包元数据），不保存词条、聊天或凭据。同分区的Telegram内部账号共享语言；不同本程序账号分区独立恢复。

页面actor使用当前官网`I18n.getLangPackAndApply('zh-hans',true)`原生路径，串行处理实际请求和存储尾部；同时检查真实原生写Promise及固定`IndexedDB tweb-common/session/langPack`只读回读。只回传`state/appliedLanguage/baselineLanguage/persisted/reason`有限状态，不回传语言包或网页内容。超时只报告未完成，原请求settle前不释放守卫、不重发。排队上限8，普通维护预留一个原生回声位置；新人工选择显式拒绝尚未启动的旧选择，超量明确返回busy，不把正在执行的原生请求假称取消。此上限是本地资源保护选择，不是原Free值。

可观察的原生语言选择先撤销我方归属；人工请求及可归属回声以人工代次保护，不因我方On/Off保存而失效，新人工选择、marker变化、页面或原生对象失效仍能使旧结果失效。同码选择确有原生调用时也撤销，未产生任何调用的已选单选项点击不可观察。marker损坏、丢失、旧进程未完成操作或接口变化明确不可用，不猜恢复语言；初始化失败不得因再次保存设置变成永久等待或重新bootstrap。

`onView.telegramLocalization`为上述有限快照或显式null；UI仅在实际`appliedLanguage==='zh-hans'`时显示就绪，`persisted:false`明确表示尚未确认本地缓存。主机检查无响应与原生请求无响应有不同提示，均不能当作调用取消。`off`仅表示接管关闭；有可靠归属时恢复保存的baseline，人工接管或旧操作归属不明时保留平台语言，不能据`off`一概声称恢复英文。已提交事务及新读可见不等于断电物理刷盘。

这是依据当前官方网页实现的适配，不等于原Free缺失字典的逐字复现，也不复制其全局Map/Intl代理。当前验收进度以[验证记录](verification.md)为准；字段或接口存在不是重启、真实账号或整站覆盖通过证据。

代理认证另核当前账号/view/Session生效快照、独立代理启用及HTTP(S)挑战host/有效port；系统代理、异址或旧配置不取保存凭据。认证SOCKS5由主进程的每Session路由器建立独立HTTP loopback桥，见下述边界；上游凭据不交给网页。Session配置串行化，首次未知或配置变化先清HTTP认证缓存再设置代理并关闭旧连接，失败不提交可信快照、不静默改直连；不清Cookies/Storage/登录目录，同配置刷新不重复清理。

## 桌面操作

自定义账号的 `userAgent` 最多2048字符且拒绝控制字符；空值优先取平台默认 UA，custom 的默认值是原包目录的 Firefox preset，不能解释成系统默认浏览器。`getState.userAgents` 提供原 Chrome/Firefox 两个固定值；编辑 UA 会重建该账号 view，保留 session。`parseProxyInput({value})` 仅供可信桌面表单自动拆分，返回 `{protocol,host,port,server,username,password}`，不写配置、不测试连通；凭据只在独立字段中保持原始空格。保存继续经原加密边界。歧义粘贴明确失败，原字段和已存配置保留；存量 server 无变更时不规范化改写，以免同址空密码被误清。

`checkProxyAvailable({accountId?,proxy,requestId?})`是保存前的独立检测，不保存账号、不改现有账号Session、Cookies或连接。宿主校验/合并代理凭据后，在无持久分区的临时Session配置同一代理，只请求固定`https://api.myip.com/`，不接收网页/表单给出的检测URL；禁重定向、不使用Session Cookies，响应上限8192字节。成功返回`{ok:true,ip,country,countryCode,latencyMs,provider,checkedAt}`并显示有限结果；失败由原生提示明确选择取消保存或继续使用该代理，返回`{ok:false,continueSaving}`。继续不等于检测成功，也不回退直连。

`cancelProxyCheck({requestId})`仅取消匹配的当前检测，返回`{ok:true}`。一次只运行一个检测，总超时15秒涵盖配置和请求；取消/超时不等待可能挂起的清理。迟到配置不能复用到新检测，未释放操作最多4个，清理失败单独记录；关闭表单或输入变化后的旧结果由renderer意图代次拒绝。检测错误仅出固定脱敏文案，不回显代理URL/密码或原始网络异常。该固定公网服务的IP归属结果不证明所有聊天平台都可连接。

窗口设置 `clientShowType` 为1任务栏、2托盘、3二者；`clientCloseType` 为1最小化、2退出。新配置默认1/1；旧 `closeToTray` 只读迁移为3/1或3/2，旧隐藏行为以 `legacyCloseToTray` 保留，显式选择新策略后解除。保存先校验，再暂存系统托盘/任务栏状态，持久化失败回滚；托盘创建失败不能让窗口失去入口。公开 `runtime.windowPresentation` 含请求/实际模式和可达回退错误，不含凭据。`runtime.nativeModalDepth` 表示自有原生保存/权限窗口的嵌套深度；非零期间禁止重新挂载聊天view，最后退出才恢复当前选中页。

账号网页在创建及代理配置完成后即可挂载前台，`initialLoadTask`另行跟踪首次文档加载，不让慢响应阻塞前台显示。重复选择已挂载的当前标签复用同一WebContentsView，不重载网页、不重复保存选中配置；切换已打开账号同样保留原视图与草稿。隐藏工作区只卸下可见视图，关闭会话才释放客体，均不删除登录分区。

Signal/LINE目录项仍不可用。旧配置读盘保留记录且不改写原件，可查看/选择、关闭或移除配置；新增及`openAccount/resumeAccount`内部以`PLATFORM_UNAVAILABLE`拒绝，消息含平台与原因。Store在提交前、公共重开动作在取消其他账号确认前、主进程在Session创建、pending缓存及已挂载复用前校验；失败不改变选中项、`isOff`或磁盘，不清登录目录。非关闭旧记录的启动状态为`error/reasonCode:'platform-unavailable'`，关闭项仍为closed；失败只隐藏实际选中的不可用A，不隐藏或污染仍选中的B。

`BackgroundViews`启动后先处理最近访问的平台，再按完整平台目录及各平台当前横/竖顺序，逐个准备尚未创建且非关闭态的账号；缺失排序项按存储顺序补齐，不加载标记不可用的原生/扩展平台。调度不等待当前前台文档完成。显式前台打开独立于后台队尾，准备中的同账号由`directClaimed`标记接管；后台scope超时不得销毁已被前台或任务接管的view。

网页创建失败在共享Promise中按创建操作绑定原账号、原record及原viewId；前台切到B后，A的迟到错误只能更新仍有效的A。关闭、删除、同ID重建、失效的纯后台scope不再推送账号错误；纯后台已报告的超时在清理原record后仍保留。错误继续reject供刷新/任务调用方识别，不能吞成成功。自动`showView`不因渲染重复创建已失败的网页；显式选择/刷新可重试。没有账号归属的错误走可信桌面`free:notice {type:'app-error',error}`，不借当前选中账号。诊断只附正安全整数`operationId/viewId`；迟到代理清理仅记原账号原view的`proxy-cleanup-failed`，不改当前UI。

正常一次等待一个后台首次加载，默认30秒超时后取消旧scope并继续其他账号；失败不自动循环重试。同账号旧Promise未结束时不重叠后台创建，总未结束任务上限200，与现有账号上限一致。关闭、删除、配置变化和退出使旧scope失效；主进程在代理await后及导航前再次核验，过期清理后同步实际状态。超时错误在真实加载成功后可清除，不能覆盖其他页面错误；登录分区始终保留。本调度不代表已验证原版同机速度、多账号长期占用或真实平台通知能力。

桌面页面导航使用递增`pageSerial`保留后一次用户意图。平台选择、取消发送确认、隐藏view及相关账号操作的await续体必须核对其所有权；过期导航回执不再次应用旧状态或切页。主进程实际业务结果仍返回，失败仍展示；该序号不是网页可调用的IPC权限或持久配置字段。

`autoLaunch:false`为本地默认，与原默认true是明确权限差异。普通启动只读Windows自启状态；只有`saveSettings`包含自有布尔`autoLaunch`、且新旧值确实变化时才写OS。同值保存、无该字段及仅改`startMinimized`都不写系统项，也不自动修复外部禁用状态。renderer仅在开关实际改动后提交该字段。系统项以当前exe规范路径哈希命名，固定空参数；禁用前确认唯一的自有user/name/path/args项，有冲突则拒绝，其他项不改。事务为原快照→native设置→回读核对→同步配置提交，失败尽力恢复原项；恢复失败单独报错。外层窗口显示事务也回滚，不能将部分成功报成全部保存。

公开`runtime.loginStartup`包含`available/registered/enabled/conflict/otherLoginItems/changed/openAsHiddenSupported`及有限错误；不含其他启动项明细。读取不可用时registered/enabled为null，不能解释成已确认没有自启项。Electron 44已移除`openAsHidden`，当前不传这一参数；`startMinimized`只由正常窗口启动链最小化。getter仅枚举指定exe，路径哈希降低键名冲突，不能证明系统全局没有异exe同名项；没有用注册表、worker或计划任务扩大枚举/改写范围。对应版本合同见[静态与官方合同](../evidence/analysis/login-startup-native-contract-20261027.md)，代码接入不等于已验证真实登录后自动启动。

通常写操作返回完整公开状态；以下注明其他返回形状。

| 操作 | 输入与语义 |
| --- | --- |
| saveAccount / deleteAccount / selectAccount | 保存账号（无id新增）/关闭窗口并移除其本地元数据 `{id}`/选择 `{id}`；UI的×、菜单关闭窗口和闭态关闭均先确认并绑定目标ID，取消不改数据；select 不重开关闭态。关闭窗口不删除浏览器分区 |
| suspendAccount / resumeAccount / openAccount | `{id}`；关闭释放客体但留分区，重开恢复同ID |
| selectPlatform | `{platform}`，恢复该平台最后选中账号 |
| saveGroup / deleteGroup | `{id?,name,platform?}` / `{id}`；默认组受保护，删组迁回默认 |
| moveAccount / movePlatform / moveGroup | `{id或platform,direction:'up'|'down'}`，具体集合受平台约束 |
| moveAccounts | `{ids,groupId,beforeId?}`，仅同平台选中集合，只改变竖版顺序及分组，失败不部分提交 |
| reorderAccounts / reorderPlatforms / reorderGroups | 对目标集合完整重排，必须无重复、无遗漏；账号排序显式传`layout:'horizontal'或'vertical'`及platform，组排序按platform |
| saveConversationTranslation | `{accountId,conversationId,kind?,translation:partial}` |
| clearConversationTranslation | `{accountId,conversationId}`；恢复账号基础值 |
| saveSharedStyle | `{platform或accountId,fontSize,fontColor}`；只共享样式 |
| saveQuickReply / deleteQuickReply | `{id?,title,text,group}` / `{id}` |
| saveSettings | settings patch；仅相关翻译/AI设置变化使在途操作失效，主题/布局不应中止回答 |
| checkProxyAvailable / cancelProxyCheck | `{accountId?,proxy,requestId?}`临时检测并返回成功IP/国家或明确继续保存选择 / `{requestId}`取消当前匹配检测；不提交配置，不开放任意检测URL |
| setLocale | 仅`{locale:'zh-CN'或'en-US'或'vi'}`；选择即保存单字段，返回公开状态，不重填设置表单或触发其他系统偏好写入 |
| deleteAIHistory | `{index}`，删除一整对问答 |
| exportConfig | 原生保存对话框，返回 `{cancelled,path?}`；不含会话/凭据，**没有 importConfig** |
| copyText | `{text}`，返回 `{ok:true}` |
| showView | `{visible,bounds?:{x,y,width,height},frameScope?}`；模态/其他页面隐藏native guest，恢复时等待当前激活完成。菜单使用frameScope绑定原账号、viewId、URL和导航修订，变化则拒绝旧背景；返回 `{ok:true}` |
| captureView | 可信桌面专用 `{accountId}`，只捕获当前已显示、未最小化且无原生模态的网页。返回 `{frame:null}` 或 `{accountId,viewId,url,navigationRevision,frame:<PNG data URL>}`。捕获前后校验同record/账号/导航/边界。仅用于菜单背景，不落盘、不传给guest；只读结构检查模式不允许 |
| navigate | `{accountId?,command:'back'|'forward'|'reload'|'stop'|'home'|'ip'|'openExternal'|'zoomIn'|'zoomOut'|'resetZoom',requireOpen?:boolean}`；显式目标的home/back/forward/ip可作用于非当前已打开账号，其余操作要求目标仍为当前。ip在捕获账号的原session/代理网页中打开固定IP站点。普通reload重建WebContentsView，保留分区/缩放，闭态重开；`requireOpen:true`仅用于reload，要求原视图仍打开且未销毁，不复活已关闭账号。已打开Telegram Z按用户明确授权注销当前origin的ServiceWorker再原view重载，异步返回也复核账号未关闭，返回`refreshMode:'service-workers-reset',resetCount`。缩放每步10%，边界10%–200% |
| window | `{command:'minimize'|'maximize'|'close'|'restart'}` |
| accountAction | `{command:'reloadAll'|'suspendAll'|'closeWindows'|'home'|'toggleTranslations'|'openLogDir',platform?,accountId?,ids?}`；reloadAll只刷新现存客体，suspendAll为暂停会话；closeWindows另见下述固定集合契约 |
| clearTranslationCache | 无payload；取消语音任务并清 `voice-cache.json`、语音内存文字与自有语音结果，再清宿主文字内存、`translation-cache.json`及合法提示词sidecar，包含重启后尚未加载的sidecar。持久化成功后，并行清所有已ready网页的自有文字译文，单网页失败不阻断其余网页；持久化失败或仍有效网页的回执失败须reject，后者明确本地缓存已清空及未确认的账号。返回`{ok:true,pendingPageCount}`；未ready或清理中导航的网页计入pending，桌面明确其页面译文未确认，不假称全部清完。不自动刷新或重试。旧在途结果不得回写，保留平台消息、草稿、账号及登录目录 |
| getMessageJobs / messageTargets | 无payload读带revision的本地快照；可传`{subscriptionId}`建立本次工具增量订阅 / `{accountId}`取固定平台reader当前允许的候选；后者只读不发送。TGK按实际槽位及页面/worker owner互证，返回ownerId/sessionId与已核权限的候选或明确失败 |
| openTaskMediaDraft / addTaskMedia | `{accountId,jobId?}`建立独立草稿 / `{draftId}`由宿主原生选择器添加一项；不接收文件路径，返回媒体草稿快照，详见本地任务媒体契约 |
| removeTaskMedia / closeTaskMediaDraft | `{draftId,itemId}`移除当前草稿项并返回快照 / `{draftId}`关闭并取消在途导入，返回`{closed:true}` |
| saveMessageJob / updateMessageJob / copyMessageJob | 保存暂停意图 / `{id,...input}`编辑未执行任务 / `{id}`复制为新暂停任务；字段和绑定见下述消息任务契约 |
| saveDistributedMessageJobs / messageJobAction | 同平台多实例分配并保存暂停任务 / 固定命令控制与未明结果核对；保存不代表授权立即发送 |
| getEnvironmentTemplates | 返回 `{templates,startupResult}`，仅本机模板元数据和上次文件事务结果，不返回分区文件内容 |
| requestSaveEnvironment / requestApplyEnvironment / removeEnvironment | `{accountId,name}`保存意图 / `{templateId,accountId}`应用意图 / `{templateId}`删模板；前两项返回restartRequired并在正常冷启动执行，详见环境契约 |

精确排序参数见 `Store.mutate`，UI 不自行重写整份配置；不存在通用任意文件写入或外部配置执行入口。

`accountAction({command:'openLogDir',accountId})`要求目标仍是当前账号。先向打开的网页请求有限诊断，再写`dataDir/logs/account-<id>.json`与分类`main.log`并打开实际目录，返回`{directory,snapshotPath?,collection:'complete'|'partial'|'not-open',guestCollected}`。采集超时/换页记partial，关闭网页记not-open；写盘或打开目录失败必须reject，不假称完整采集。主日志5MiB轮转。快照不收集正文、昵称/JID、URL、原始HTML、浏览器存储或凭据；这是对原日志敏感内容的明确调整。

账号菜单操作必须传入打开菜单时捕获的accountId，群翻译确认绑定当时账号/对象/范围及服务；变化后拒绝授权。账号搜索、分组、当前账号设置、适配检测、智能回复及网页导航/缩放保留在主设置原工具卡；账号菜单的工具/适配入口仍先校验当前账号再进入该卡，不增加账号栏省略号抽屉。独立“翻译工具”和“AI 助手”固定紧跟快捷栏开关列，窗口右侧空白可以变化，按钮不对齐右边框；可用空间不足时换行并靠左。快捷回复保留原导航入口，翻译面板只提供独立翻译；打开这些入口不生成回复、不回填或发送消息。主设置的旧手动翻译按钮移除，避免与独立工具重复。

原版“关闭全部窗口”的已挂载集合移除，与内部suspendAll暂停会话不同。此前新增批量移除配置代码被自动审批拒绝；用户随后明确授权“按原版恢复批量关闭，并保留登录目录”，现在已按该范围接入，不再是审批阻塞。

`accountAction({command:'closeWindows',platform,ids})`只接受显式平台及确认时捕获的唯一ID集合（最多200项）。宿主再次与同平台、非关闭态、仍存活的自有网页取交集，原子保存窗口元数据后关闭对应网页；跨平台、已关闭/已删除和确认后新开的窗口不受影响。返回完整公开状态加`closedWindowIds/skippedWindowIds`。不删除浏览器目录、不退出网页登录；没有对renderer开放通用deleteAccounts动作。确认列明平台、数量和窗口名，取消不写盘；完成期也校验确认归属，避免关闭后来打开的提示框。

## 翻译、助手与智能回复

- `translate({text,from,to})` → `{text}`。独立翻译工具只使用全局 `settings.translation` 服务，显式传入面板自身语言；不读取账号/聊天语言、服务覆盖、自动翻译开关或当前选中账号，不累计某账号的 `translationAttempts`。仅点击翻译或 Ctrl+Enter 后请求，复制不回填/发送；来自网页右键的明确选中文本只带入输入区，不自动请求。服务及去末尾句号配置变化拒绝旧结果，输入/语言/清空变化以请求代次阻止迟到成功、错误或 finally 覆盖新结果。账号切换本身不使独立工具请求失效。聊天自动翻译仍走原 guest 协议，不允许页面指定服务地址或密钥。
- `testTranslation({draft?})` → `{text,elapsedMs}`，固定 `Hello world`；`testAI({draft?})` 同形，固定 `Reply with OK.`。`listModels({kind:'ai'|'translation',draft?})` → `{models:[id]}`，按 provider 读取对应官方或旧自定义接口。Gemini 使用原生分页 `models` 并按生成能力过滤。不传草稿时保留已保存配置快照语义；传草稿时复用保存校验，不写 Store、不修改在线服务或清理聊天翻译队列。草稿不接受 `apiKeyEncrypted`；空 Key 仅同地址继承已存密钥。独立草稿请求在退出时取消，渲染端以每种服务的版本及内容签名拒绝旧响应。IPC 仍只允许可信桌面主 frame。
- 设置页的翻译、AI、语音均提供 OpenAI 官方、Gemini 官方及已有自定义兼容服务入口；翻译另有 Google/暂不配置及已有 LibreTranslate。官方地址自动填写且只读，立即提供已核对的模型目录，填 Key 后自动验证列表；官方入口没有自定义模型输入。Gemini 保存独立 `provider:'gemini'`，使用原生生成/流式生成接口。旧兼容地址与配置不自动迁移。每种服务变更后须测试当前草稿再保存；普通偏好保存不要求重测。Google 网页翻译隐藏模型、地址和 Key，与 Gemini 是不同服务。

2026-11-11 第一批续修：共享 Google 文字 GET 每1200码元分段最多两次尝试，共用原20秒总预算；正常成功无额外等待。仅HTTP408/429/500/502/503/504和固定瞬时传输码可补试一次，默认退避250ms，有效Retry-After超过1秒或剩余预算不足时保留错误，不截短后抢先重试。解析、空译文、凭据/参数、证书及无法确认的网络原因不重试；已成功分段不重新请求。该规则覆盖调用同一Google文字服务的收发显示、独立工具、附言及语音转写后的文字翻译，不增加原生发送、媒体提交、语音上传/转写或OpenAI付费POST重试。

2026-11-11 第二批策略统一：`free:chat:config`顶层增加布尔`accountGroupTranslation`。账号自动翻译关闭时，全部消息内翻译入口、译文及分隔线隐藏，历史/手动文字和语音均不得越过总闸；成功缓存保留。账号自动翻译开启而账号群/频道开关关闭时，仅私聊可翻译；群和频道使用同一总闸，聊天覆盖只能进一步关闭。Core与桌面有效设置均按账号group和聊天group做AND，不改写原聊天偏好。WA已确认原生消息按自身来源类型判断，不将当前聊天的设置套到另一个消息来源。

群策略关闭由接收桥返回既有`{code:-777,manual:'received',text:''}`停用结果，不当作HTTP/服务失败；来信、历史、缓存展示和重试都在策略门后。发送正文/媒体附言把已知群策略关闭视作发送翻译停用：无汉字或未禁止汉字时保留原文交给原站，禁止汉字时独立拦截，零翻译请求。共享prepare/confirm的身份与严格会话门不放宽。消息内语音的显示、begin/run及在途继续同样服从账号自动总闸与群门，在提取/上传前拒绝；独立翻译工具及全局固定公开样本服务测试不改。[本批行为与验证](second-batch-20261111.md)。

独立Google工具及Google服务测试在`withCurrentService`登记取消控制器；保存翻译服务/去末句号配置实际变化或程序退出会中止网络/退避并清理控制器，旧结果不能回填。账号切换、同值保存、界面或AI配置变化不取消独立工具。聊天路径沿用原页面/有效配置的取消信号和消息去重；退避最多占用已有槽位1秒，不新增调度器或全局冷却策略。
- `askAI({requestId,messages:[{role:'user'|'assistant',content}]})` → `{text}`，同一时刻只允许一个普通助手请求。`onAI` 收 `{requestId,stage:'delta'|'done'|'error',delta?,text?,error?}`。`cancelAI({requestId?})` 中止 HTTP；不保存不完整回答为成功结果。
- `getAIHistory()` → messages；`saveAIHistory({messages})` → `{ok:true}`，最多100问答项/200消息。流式成功后由可信渲染端持久化，失败/取消保留问题。
- `fillChatDraft({accountId?,conversationKey,text})` 仅对当前账号、稳定且未变化对象执行 fill-draft，等待客体验证回执；不发送。
- `generateSmartReply({accountId?,conversationKey,replyId?})` 先检查对象/群策略，再向客体显式取上下文，使用配置的 OpenAI 生成一次回复。旧宿主按钮省略replyId，仍取末尾至多10条并追加草稿，是明确保留的替代入口。原消息下按钮的replyId来自下述点击快照，取截至所选消息的上下文，用我的语言`translation.to`及固定情绪生成，并执行`fill-smart-reply`替换原输入框；不能用调用方自造ID跳过快照。结果 `{text,filled,reason?,contextScope:'both-sides'|'incoming-only',scopeReason}`，两条路径都不发送。对象/账号/服务变化取消或返回未填原因；消息、情感、原生或辅助草稿变化也会阻止锚定填入。
- `confirmChatSend({requestId,action:'send'|'fill'|'original'|'cancel',text?})` → `{ok:true}`。取消等待客体确认；点击已触发或状态无法证明时明确失败，不能把关闭宿主弹窗当撤回。

`onChat` 正常事件含 `{requestId,accountId,accountName,stage,original,text?,error?,from,to,inputMode,automatic,stagedNative?,translationRule?}`，stage 为 translating/ready/error/cancelled/cancel-failed/sent。按用户新要求，WhatsApp 普通/纯净版和 Telegram K/Z 的原生文字输入不再使用宿主确认弹窗：含汉字时第一次 Enter/发送翻译并填回原生输入框，第二次独立操作才提交当前译文或已编辑译文，第二步不再调用翻译；不含汉字时直接交给网页发送且不调用发送翻译。此范围的原生请求标记 `stagedNative:true`、`automatic:false`，旧 `confirmSend` 布尔值仍保留存储兼容，但不改变这条两步规则，设置保存不再改写它。对象、页面、配置、草稿变化及禁止中文保护继续生效；任何失败都不自动发送原文或重试发送。附件附言及辅助输入框保留各自已有合同。

准备尚未建立request时失败，另发`{stage:'blocked',accountId,code,error}`，不带正文。未知对象、输入框/按钮缺失、配置未就绪或准备失败须在当前工作区显示阻止原因，不得因没有requestId而静默丢弃。

`onView` 含 `{accountId,viewId,url,navigationRevision,title,loading,error,canGoBack,canGoForward,chatStatus,waEnhancements,conversationId,conversationKey,conversationType,effectiveTranslation,nativeUnread,accountState}`；`waEnhancements` 为下述普通 WhatsApp 增强的有限状态或 null，选中文本额外含 selection。未知/未登录/不支持必须如实显示。相同普通状态去重，切回视图仍强制发送当前快照；显式selection动作不因正文相同而被去重。

`onNotice`仅保留宿主 app-error 操作错误；不再发布 message-sound。网页不暴露此桌面订阅。

两种 WhatsApp 新增只读 `free:chat:unread`：guest 主frame、精确 `https://web.whatsapp.com` 来源、当前pageToken及平台均须通过校验。payload只允许 `{pageToken,source:'whatsapp-native',state:'ready',count}`（整数0至10亿），或 `state:'unavailable',reason:<固定错误码>`，不接受正文、联系人、会话ID或“新消息”标志。独立读取当前已加载 ChatCollection 的未读字段和原列表可见性getter，过滤归档、社区及有效静音；不写原生未读。`runtime.nativeUnread` 是唯一未读数值来源，ready 时显示，选中/聚焦账号不清除；unavailable不能解释为确认零未读。首次、历史或模块重建的汇总不触发声音/系统通知；页级事件仅经下述 ActivityBridge 合并提示重读，不从汇总推断精确来信。

2026-11-15 调度调整：健康 WhatsApp 原生集合事件只标记变化模型，来信快速读取仍为最多每100ms一次，普通已读/归档等同步仍每1秒读取；完整核对改为每3秒，静音到期可提前。集合增删/重置、身份替换、时钟回拨及元数据异常走完整读取或明确不可用，释放旧监听器；没有事件接口时仍每1秒完整读取。没有修改原生未读值或消息到达的授权契约。

内部 main→guest `free:chat:presentation({active:boolean})` 控制备注/分隔线，以及聊天辅助输入框、生成/翻译状态提示的可见界面维护。宿主依据当前挂载视图、工作区、原生弹窗与窗口显示/最小化状态发送；有效新文档ready后强制重送，切换时仅通知变化账号。该通道不向网页主世界暴露，不重发翻译配置，不暂停原生连接、来信、翻译、草稿校验或任务，不授予保存/发送权限。回前台在一次扫描中重新读取会话身份、核对待处理草稿并更新布局；任何备注保存仍强制核对owner、peer、revision及原生行绑定。

Telegram K/Z 复用同一只读未读协议，source 固定为 `telegram-native`，要求账号平台与官方 `https://web.telegram.org` 来源及版本路径匹配：K 仅 `/k`，Z 仅 `/a` 或 `/z`。ready/count 范围与字段白名单不变；unavailable 原因仅 `origin-unconfirmed/module-unavailable/models-unconfirmed/inspection-paused`。导航重置保留原平台source，以失效状态清除旧ready来源。Telegram 界面说明为“Telegram 未读计数”，按平台口径展示，不混称消息条数或对话数。原生计数与当前会话及收发翻译开关独立；前台查看账号不清原生计数，初始、历史和增减同步不制造新来信、提示音或系统弹窗。

内部main→guest `free:chat:refresh-unread({pageToken})`只携当前chat页token。宿主先核有效record、账号、数量及匹配平台的`source:'whatsapp-native'|'telegram-native'`，仅向该账号当前guest发送；失败记录固定诊断，不阻断原到达计数和提醒。preload拒绝旧token、额外字段、非WA/TG、已停止页面及不满足`metadataAllowed`的请求，复用固定reader在100ms快请求／1秒后备节流中重读真实聚合，再经既有`free:chat:unread`上报变化；不从arrival数量推算未读，不授予网页调用新IPC的能力。

Telegram K/A（内部仍为 telegram-z）刷新提示保留 free:chat:telegram-arrival 通道，只接受 {pageToken,configRevision,source:'telegram-native',state,reason,revision}。revision 仅表明平台状态可能变化，不代表新消息数。主进程继续核验主 frame、官方来源及版本路径、当前账号/view/token/configRevision；递增版本调用 onUnreadRefresh，重复和旧版本不触发刷新。不传正文、联系人、peer 或媒体地址。telegramActivity:{state,reason} 只表达未读监听状态，不据此断言翻译/发送失败。

2026-11-11：首次 reader/原生对象就绪采用文档完成后15秒的初始化宽限，就绪立即启动，不等满时限；曾 ready 后失效立即报告。新增固定原因 `reader-loading/reader-unavailable/native-initializing/module-not-declared/module-load-failed/context-contract-unavailable`，等待与已确认故障分开。Z 同文档失败的原生 ESM import 会缓存失败；不通过重复 import 或修改 URL 猜测恢复。故障提示的“重新检测”先提示保存草稿并征得刷新确认，核仍为同一选中、未关闭账号，以 `navigate(reload,requireOpen:true)` 建立新文档。恢复提示不保证其他收发/翻译模块健康。

K 保留原生账号 slot/owner、自身用户和同步状态核验，监听 history_multiappend 等状态事件；A 保留当前用户、自身用户、登录/连接核验，订阅原生 action。事件只标记未读可能变化，合并读取，不进行逐条消息 ID 去重、时间摘要、提醒计数或通知静音 RPC。文字/语音上下文与任务能力仍独立；K 语音初始前沿及其 peer/mid/history 校验保留。

快请求按最近一次读取至少100ms合并；普通scan及后备轮询仍按1秒节流，被节流的请求保留trailing读取。两者共享一个timer并取最早deadline，快请求可提前普通timer，连续请求不延后已排定的读取；无DOM变化的聊天也可由原生到达催促读取。timer回调重核当前状态/元数据许可，pagehide清理待读timer，重复聚合不重复IPC。100ms是读取节流间隔，不是消息到屏幕的硬时限。平台真实计数下降、清零和unavailable保持原语义，`nativeUnread`优先级不变，不累计本地来信掩盖轮询等待。

原版使用`!chat.archive`和`Math.abs(chat.unreadCount)||0`，静态定位为[普通版解码](../evidence/analysis/main-iTrema.decoded.js)第2351/2377行及[纯净版解码](../evidence/analysis/main-s8f3ov.decoded.js)第974/985行。真实只读检查发现52个模型中50个未读字段为number、2个为仅含字符串sentinel的普通对象，归档字段有1个undefined；旧的“所有模型必须完全初始化”校验因此使整个账号unavailable。当前兼容缺省归档及这一确证的占位形状，后者依原计数规则不贡献数值，且不调用对象转换；其他未知对象、异常或非法计数仍返回unavailable。此次真实证据只确认一个普通WhatsApp账号由[修复前不可用](../output/acceptance/whatsapp-unread-live-1793139340170.json)变为[原生计数1与顶部角标1一致](../output/acceptance/whatsapp-unread-live-1793139465399.json)，不等于其他账号、平台及新来信提示已全部验收。

`free:chat:page-state`只接受当前登记主frame、pageToken和固定字段`{pageToken,pageReady,pageReadySource,connection:{state,source}}`。pageReadySource为application-ui/chat-adapter/local-demo或空；connection.state只允许unknown/offline/login-required，来源为browser-network/platform-ui。WA应用或登录UI信号另核精确原点，local-demo只用于demo及file来源；拒绝正文、任意附加字段及connected声明。同页重复状态去重，非同文档主导航清旧状态。

所有平台共用账号标签模板：不含平台图标及三点管理按钮，右键/ContextMenu/Shift+F10保留菜单，×先确认。数量角标绝对定位，不参与名称、关闭按钮或后续标签排版，大于99显示99+。菜单显示前捕获并解码当前网页画面，再暂时卸下原生view以显示HTML菜单；关闭后恢复同一view并清除图片。画面绑定的是实际显示账号，不是被右键的其他账号；不是实时网页预览。

## 受限客体协议

只有登记的 WebContentsView 主 frame 可用 `free:chat:*`。ready/context/status/new-message 上报被宿主逐账号绑定；`free:chat:translate` 接受 `{pageToken,direction,text,conversationId,conversationKey,conversationType?,timestamp?,star?,isOld?,retry?,actionSwitchType?,sourceKind?,sourceConversationId?,sourceConversationKey?,sourceConversationType?}`。direction 通常为 incoming，普通/纯净版 WhatsApp 和 Telegram K/Z 另接受原生消息元数据确认的 self；不能依赖气泡 CSS 猜测方向。WhatsApp 必须匹配当前 ready 的 pageToken。来信语言为有效配置 `from → to`，己方气泡为 `outgoingTo → to`；网页不能指定地址、密钥或任意模型。发送前翻译另走 prepare-send，为 `to → outgoingTo`。群/频道默认关闭；发送目标仍需可靠身份及类型，展示翻译的独立来源规则见下。

按用户最新规则，有效 incoming 关闭时，在读取缓存和检查服务之前返回 `{code:-777,manual:'received',text:''}`，即使 `retry:true` 也不能绕过；原生消息来源、对象/群、主 frame 和只读校验仍先执行。guest 关闭时不调用翻译 IPC，旧重试也失效；移除整块 `[data-free-translation]`，译文、绿色虚线、手译/刷新/气泡智能回复入口均不出现，只保留原站消息。不是隐藏文字后留下空翻译块；原文 DOM 和缓存不清理，迟到结果不能重新显示。跨会话来源关闭而当前视图开启时，来源的 `manual:'received'` 也隐藏整块翻译区；旧的更多翻译、重试和智能回复回调不能绕过关闭状态。手动翻译仅在有效开关开启后提供。

账号开启后，WhatsApp 按语言方向和正文复用持久缓存；命中缓存不属于新 API 请求，未命中才应用己方暂停和历史模式：历史手动的未缓存旧消息返回 `{code:-888,manual:'old',text:''}`，历史自动才发请求。`historyTranslation` 保存值不因账号关闭而重写，关闭时该偏好完全不作用。可信 `star:true` 仍排除旧消息限制，但不能越过账号总闸门。跨会话星标继续以可靠原生 remote 填写三个 `sourceConversation*` 字段，宿主按来源读取对象配置；星标列表不能作为发送目标。DOM/ID/正文相同但来源变化仍使旧结果失效。时间/星标/界线缺失且历史手动时返回 `unknownAge:true`，不猜年龄。以上纯原文规则是用户要求对 Free 缓存优先语义的有意改变。

全新配置与缺失字段采用 `translation.provider:'google'`、`historyTranslation:true`、`removeEndpoint:true`。已明确保存的服务、历史手动和去句号关闭仍保留；账号翻译通道为 `default` 时跟随全局服务。默认历史自动不绕过账号/聊天有效开关，去句号仍仅去除最后一个中文或英文句号。

两种 WhatsApp 的 `retry:true` 仅允许当前选中账号，且有效 incoming 必须开启；可绕过缓存、己方暂停及历史手动限制，不能绕过自动翻译关闭状态。仍检查 frame、pageToken、消息来源/群策略、只读模式、服务与下述队列容量；其他平台原有接收开关/服务检查不因此取消。客体按钮只对真实用户点击提交重试。`actionSwitchType` 仅允许 google/gpt，且须同时 retry：google 固定 Google；gpt 使用已保存的 `settings.ai` 地址/模型/密钥及 `settings.translation.prompt`，不是智能回复提示词；省略时使用有效翻译服务。不向客体索取地址/密钥/模型，不静默换服务兜底。成功返回 `{text}`（独立消息来源另带实际 provider）；错误 reject，客体显示“翻译失败，点击重试”。未指定 actionSwitchType 的成功重译覆盖对应自动内存结果，TGK/Z 亦如此，已在途旧自动结果不得反向覆盖；显式服务覆盖不合并默认内存 key，其持久写入仍按有效提示词身份及共享语言桶处理。失败不抹掉旧缓存。普通请求签名绑定配置修订和当前对象；独立原生消息/星标来源签名绑定账号、pageToken、网页修订、来源三元组、实际有效语言/服务及设置，界面选中状态变化不撤销同一来源的译文，实际配置更新仍取消旧任务并阻止回写。

`TranslationQueue`为聊天翻译设置全局8项执行上限，其中incoming最多6项；同一账号incoming最多2项、outgoing最多1项，待执行最多256项。发送准备优先取得可用槽，队列满明确reject；正常请求排队，不再以“超过120条/分钟”制造失败。这些数字是本项目自有资源参数，未从Free逆向得出；原100ms IPC批次与并发宿主consumer的静态证据不证明原HTTP并发上限。页面、对象、相关配置变化及关闭会话取消旧任务，AbortSignal传至Google/OpenAI/Libre实际HTTP；取消立即释放逻辑槽，旧结果不能回写。仅切换后台保留incoming，失效的是旧outgoing确认；退出取消所有队列。发送失败仍保留草稿，不自动重试、重发或退回原文。定时/批量/群发使用下述独立MessageJobs调度，不属于这一普通翻译队列。

WhatsApp 普通版、纯净版和 Telegram A/K 的限时群文字使用单次展示请求。客体在翻译参数中附加 `ephemeral:true` 和独立的 `ephemeralRequestId`（UUID），宿主沿用来源、翻译开关和群权限校验，跳过内存与磁盘的译文缓存。即使普通消息恰好同文，也独立处理。客体可通过 `free:chat:cancel-ephemeral({pageToken,ephemeralRequestId})` 取消该页面的请求。请求结束时宿主释放对应记录。译文只随原消息气泡展示。这项约束适用于 Flyme 本地，翻译服务仍会收到待译文字。

上述网页平台准备群文字草稿时，只有当前原生群明确关闭自动删除，客体才随 `prepare-send` 传 `groupExpiryDisabled:true`，允许宿主预存译文与原草稿的反向对应。限时设置启用或无法确认时，草稿仍可正常翻译和确认发送，宿主跳过这次预存。已发送气泡仍依该条消息自身的期限处理。

可缓存的成功译文按`from->to`语言桶保存。当前缓存命名空间由有效服务提示词身份及`removeEndpoint`共同生成，使用`translation-cache.prompt-<hash>.json`；旧的无格式身份缓存保留，不覆盖或混读。来信、重译及发送/附言反向写入仍由既有`cacheFor`解析，主体签名和配置修订使旧在途结果失效。清缓存枚举所有严格命名的sidecar（Windows大小写别名亦覆盖），包括重启后尚未加载的文件；写入前检查异常链接，无关文件保留，失败不能假报全部清空。

Telegram K/A（内部标识`telegram-z`）展示译文使用单独的`telegram-scoped-v1`命名空间。条目键是平台、宿主账号、会话、默认/显式重译通道、服务类型/地址/模型/提示词及原文的摘要；不含密钥或临时页面/配置代次。同账号同会话有效设置不变时，切换聊天、消息重挂或重新打开可读取已有成功译文，不再因历史规则重新请求。开关、群权限、当前页面和会话校验仍先于缓存读取；手动刷新仍重新请求，默认翻译与显式改用AI/Google不混用。旧TG无范围条目无法可靠确定账号/会话/服务，不自动认领；正常翻译一次后按新身份保存。WhatsApp普通/纯净版和发送/附言的既有缓存身份不变，不为每个TG群创建单独缓存文件。

发送准备成功时，先写“发送译文→原输入”的反向语言桶，再进入确认/提交阶段，因此缓存存在不证明消息已发送。清缓存代次同时约束来信、发送及附言的在途写入。缓存文件只保存语言、文本及译文，不另设服务凭据或prompt字段。`new-message`的本地观察计数只统计对方消息；现代WA的新来信基线与按时间判定历史是两项独立规则。

`free:chat:blocked-send`还必须带当前 pageToken、conversationId、conversationKey 及固定 code；宿主校验主 frame、代次、当前账号和对象后才能转为 blocked 提示。网页不能自带任意提示正文。现代 WhatsApp 发送目标仍要求唯一标题/选中行的原生身份互证，覆盖主列表和归档 grid；不凭昵称或气泡外观猜目标。模型允许已核字段 getter；PN/LID 别名只取原生 chat.contact.phoneNumber 的可靠 WID，不从显示号码拼接。归档不是会话类型，JID 继续区分私聊、群聊及频道。展示翻译逐行读取 React msg/msgKey 的原生 remote/fromMe/稳定消息 ID/t/star，校对 DOM 行 ID；`sourceKind:'native-message'` 与三个 `sourceConversation*` 字段将这一来源送至宿主。消息来源可独立于输入框、选中行及整批集合就绪；单条来源矛盾仍不使用，普通界面状态变化也不得把旧译文填入复用的另一条消息。宿主按来源读取对象覆盖、群策略、语言、服务和缓存。 原生已证 PN/LID 别名内，展示来源优先选已有对象覆盖；只有一份则复用该份，双份固定 PN 优先，无覆盖时也优先原生 PN，不改写或迁移两份配置，发送上下文仍沿用严格核对的标题/选中身份。迟到的可靠别名明确了现存覆盖时，该新事实优先于旧默认来源；旧本地记录/回包失效，同策略的默认别名变化不重复请求。原生集合稳定 ID/顺序锚仅用于新消息观察基线；集合加载不再整体阻断可识别消息的翻译。历史手动判断仍使用原生时间和本地零点界线，未知时间不推断为新消息。此链路仅处理已渲染消息，不对未打开聊天列表预翻译。

宿主 `free:chat:config` 下发 `{platform,translation,settings,conversationTypes,conversationKey,serviceReady,serviceProvider,customSelectors,configRevision,contextOnly}`。settings 仅含readOnlyInspection/metadataInspection标志、historyTranslation、pauseTransFromSelf、doubleInput、confirmSend、removeEndpoint、宿主启动时固定的locale及当前平台scenePosition；不含服务凭据。只读时下发 historyTranslation=false、confirmSend=true，不回写用户偏好。serviceProvider用于实际翻译服务对应的客体控件，不能将其当作客体选择任意服务的授权。guest第一条有效配置固定已接自有控件的启动语言，后续configure不随设置保存动态换语；无效locale回退中文。当前合计25/282唯一key：五个气泡按钮与普通WA备注/跟进/菜单/导出20个固定标签；不扩大到纯净版或只读模式原本没有的能力。动态联系人、备注、消息、译文、草稿等不经过该查表，不调用自动翻译补齐其余257 key。

`contextOnly:true` 仅标记宿主因 UI 对象状态上报而重发的配置。WhatsApp 仅取消旧发送准备/草稿命令，保留仍匹配原生来源的展示翻译；网页导航、账号关闭和真正配置更新取消所有相关任务。Telegram 原生会话 reader 与输入框解耦：K 从同一原生 peer 的类型及 broadcast/megagroup 字段辨别，Z 从当前官方已适配模块的纯 getter 读取 chat.type；类型缺失、冲突或接口未适配明确暂停并在后续扫描重读，不以负 ID 将频道一律归为群聊。该 reader 不含 Node、凭据或发送能力。

`FREE_REBUILD_READONLY_INSPECTION=1`只用于明确授权的实机结构检查：桌面仅允许getState/getAIHistory/showView/window，不持久修改用户设置。聊天 guest 不扫描正文、不读草稿、不创建辅助输入；键盘/点击/提交/input/输入法事件在自有拦截或读稿前早退，原网页的人手事件交由平台处理。内部 guest command 仅允许 get-diagnostics；正文上下文、准备/确认/取消提交、填稿及原生 insert-text 在宿主和客体各自拒绝，翻译/助手不调用外部服务。普通 WhatsApp 联系人能力停用，增强能力只报告等待状态、不安装修改 hook。正常运行不设置该环境变量；调试端口也不属于日常启动配置。

`FREE_REBUILD_METADATA_INSPECTION=1`同时开启上述readOnlyInspection，仅额外放行只读未读汇总及page-state协议，以验证真实网页→IPC→顶部角标链；不开放正文、草稿、联系人、API或发送能力。两种检查模式中，聊天对象识别和历史基线在读取身份或消息模型前早退。普通READONLY模式仍暂停原生未读及page-state读取。检查时使用的临时调试端口须仅绑定127.0.0.1，结束检查后恢复正常启动；检查模式不是正常运行设置或验收通过标志。

两种只读启动还跳过环境pending处理；如存在未完成环境journal则拒绝本次只读启动，不能为了检查未读而自动恢复/替换目录。MessageJobs以readOnly加载，仅校验读取，不执行重启恢复写入或启动调度，commit/mutate/tick禁用；因此只读/元数据检查不改任务文件、环境模板或pending状态。退出清理不把这些只读加载项变成写操作。

command仅固定动作：fill-draft/fill-smart-reply/get-context/get-diagnostics/clear-translations/show-translations/hide-translations，以及受draftId约束的stage/fill/send/cancel。`get-context`必须同key/编辑器/页面代次，回执`{messages:[{sender:'self'|'other',text}],scope,scopeReason}`，最多10条完整消息，最终X/Y标记及换行文本合计不超过30000个UTF-16码元；incoming-only不得混入self。通用读取没有消息时成功返回空列表，由主进程提示无上下文。WA/TG K/Z/demo提供可识别双向；TG K/A（原 Z）逐消息入口按原生元数据读取当前已加载的最新双方原文；点击的消息只用于校验请求来源，不作为历史终点。custom旧宿主入口只承诺来信。Google三项、LINE Business、Zoom为已确认静态合同的有界适配，可靠方向/消息标识不足时仍须暂停相应能力，不据此宣称真实站点已支持；其余Meta/TikTok/Teams/Max等没有聊天适配。读取本身无API请求。

页面级动作 `clear-translations/show-translations/hide-translations/get-diagnostics` 绑定账号 WebContents、主 frame、pageToken 和页面代次，不绑定当前 conversationKey，也不读取或取消待发送草稿。未就绪、页面变化及真实超时仍明确失败，超时文案说明具体动作；只读检查仍只允许诊断。显隐命令按同一页面的点击顺序执行，仅成功回执后更新宿主显示状态；新页面重置状态，旧排队命令不能作用于新页面。`get-context` 继续绑定会话与来源快照，`fill-draft/fill-smart-reply` 及实际提交继续保留相应草稿、编辑器和会话校验。切换工作区／打开普通弹窗会立即关闭旧发送确认并发出取消，不等待旧网页取消回执；取消失败仍报告，迟到回包不得恢复旧确认或替换新弹窗。

逐消息入口为`free:chat:smart-reply({pageToken,configRevision,conversationId,conversationKey,replyId})`。只接受当前选中、登记guest主frame、当前token/配置修订/对象及精确字段，不接受正文、地址、模型或任意提示。客体仅真实点击已翻译的对方消息按钮时创建replyId，绑定锚点DOM/稳定ID/原文、页面代次、对象、原生和辅助草稿以及情绪快照。宿主回调只接`{accountId,conversationKey,replyId}`，用带该ID的`get-context`取正文；不是由网页invoke直接上传任意上下文。

带replyId的`get-context`要求双向来源已适配，点击消息的稳定ID、原文、对象和草稿快照继续校验；从当前会话最近至多300个可见候选结构中倒序取最多10条非空完整原文，再恢复时间顺序，不足10条按实际数量。点击早期消息也不改变最新上下文范围；不读取未加载历史。已有译文不进入AI上下文。WA先按每行原生/收藏来源过滤其他会话，仅本行原生PN/LID别名证明可认作同一对象；未知/冲突方向、重复ID或失效快照拒绝。更早整条消息超过30000码元预算时停止，不截断；最新完整消息本身放不下则报错。客体仅回固定`SMART_REPLY_CONTEXT_LIMIT/SMART_REPLY_CONTEXT_INVALID`，宿主从sender/text重建X/Y标记，不信任网页拼接正文。300候选、30000码元是当前重写边界，不冒充原包限制。

`fill-smart-reply`必须携同一replyId；生成期间来源消息、对象、编辑器或任一草稿变化均拒绝填入。按钮鼠标按下保留原焦点，忙碌用aria状态和单请求约束，不禁用正在聚焦的DOM按钮；键盘Tab/Enter/Space仍可操作。回填前检查网页仍聚焦且焦点仍为点击时的元素；用户转到搜索框或其他窗口后保留结果，不抢焦点。双输入启用且可用时替换辅助原文，否则替换点击时的原生草稿；不追加、不按Enter、不自动发送。两个入口均使用AI助手服务，并按我方语言生成。客体IPC只回`{generated,filled,reason}`；API已生成但未回填不能再显示为生成失败。主进程将可用结果和来源账号/会话通过`free:smart-reply-result`仅发送可信桌面，复用上次结果入口；仅保留本次运行最近一条，不自动弹窗、不落盘。服务异常不覆盖上次可用结果，固定脱敏错误不含原始服务响应或密钥。

智能回复服务错误按固定 `AI_INPUT/AI_CONFIG/AI_HTTP/AI_NETWORK/AI_TIMEOUT/AI_CANCELLED/AI_INVALID_RESPONSE/AI_INCOMPLETE/AI_REFUSED/AI_LIMIT/AI_UNKNOWN` 分类；仅 HTTP 类保留100–599数字状态。上下文超限、未就绪、已变化、忙和回填失败使用固定 `SMART_REPLY_*`，不把网页错误正文映射成服务错误。未知内部异常明确为未知，不统称网络。JSON/SSE 拒答不作为成功草稿，SSE MIME 按大小写不敏感的 essence 识别，取消/超时中止读流并释放锁。诊断仅登记 `smart-reply-failed` 及固定代码，不写上下文或服务响应。

原情绪固定为正常、幽默、快乐、兴奋、激动、自豪、感激、悲伤、沮丧、愤怒、失望；默认正常。用户最新要求取消独立悬浮情感条，当前只保留双输入辅助框内的select，按原仅在OpenAI翻译通道显示；没有自创移位入口。客体保留原`hg-last-scene`选择值，选择立即保存并使旧生成/确认失效；关闭双输入不强清已保存的情绪。`prepare-send`可带这11项之一的emotion，非法值拒绝；只有OpenAI发送翻译使用该提示，Google忽略。来信及己方气泡的显示翻译固定正常，网页不能额外指定其情绪。缓存维持原from/to语言桶，不以情绪新增分桶。

`free:chat:scene-position({pageToken,configRevision,conversationId,conversationKey,position:{sceneLeft,sceneBottom}})`仍保留有限兼容处理，只接受当前主frame/账号/token/修订/对象和像素字段，不授予通用写文件能力。独立浮条及其DOM、鼠标监听、5秒定时保存已按用户要求删除，当前网页UI不再发起此调用；保留桥接和存量数据不能写成位置交互仍可用。此次删除是用户主动取消范围，不是未说明的简化。

contenteditable替换走内部`free:chat:insert-text({commandId,pageToken,conversationKey,text})`，只允许已经活跃的send/fill/stage/fill-draft/fill-smart-reply/cancel命令，不能脱离命令编辑网页。宿主同时核对主frame、当前账号、token、对象及修订，并用原生webContents.insertText等待输入；普通、stage及智能回复首次替换须等于批准全文，追加草稿须保留批准片段，取消/失败恢复仍限同一有效命令。每命令最多两次，账号级拒绝并发，不排队重试。完成后客体精确核对完整草稿及编辑器/对象/代次；取消等待旧编辑settle后才以新的cancel命令恢复，不能将关闭确认框当作已撤回或已恢复。

两步回填的原生编辑在浏览器 `beforeinput` 边界再次核对原稿、对象、焦点和选择范围，阻止已排队但现已失效的机器插入；真实用户默认输入继续放行。该保护不新增 IPC 权限或跨会话恢复授权，不以编辑已发生后的 Promise 报错代替草稿保护。

双输入通过 `prepare-send` 的 `inputMode:'auxiliary'` 显式区分，未填时为 native。辅助框和范围内原生中文输入复用已有同 draftId 的 `stage` 和 `free:chat:commit-staged({pageToken,draftId,conversationKey})`，不是新增另一套发送入口。首次取得译文后客体填入原生草稿并返回 `{ok:true,staged:true,submitted:false}`；宿主收到回执才发 ready，此步不点击网页发送。第二次独立 Enter/发送才提交，宿主验证 ready、同页/账号/对象，辅助模式另要求双输入仍开启；原生两步允许用户可信编辑译文，提交可见编辑稿。原生准备稿取消或提交失败保留当前编辑稿，初次翻译失败保留原文；页面/对象/编辑器变化使旧请求失效。`free:chat:staged-status({pageToken,draftId,state:'error',error})` 只报告匹配请求的错误，不是任意网页提示通道。辅助原文和原生译文的既有失效保护保留。Node/隔离 fixture 检查不代表真实平台发送或服务端送达验收。

`free:chat:ready`携带每次preload生成的 `{pageToken,historyBoundary}`；historyBoundary 是脚本初始化日的本地零点，切会话不重置。宿主仅接受不晚于当前时间的有效本地零点毫秒值，否则记为未知，不以当前时刻替代。WhatsApp 消息从固定 own 数据字段读取 timestamp 秒值（`__x_t`）及布尔 star（`__x_star`）；非星标消息 `timestamp*1000 < historyBoundary` 才算旧，星标不受此历史限制。新配置的历史自动翻译默认开启，已保存的历史手动选择保留。历史模式仅在有效自动翻译开启时作用；历史手动不表示“打开会话前的所有消息均不处理”：今日消息、命中缓存或显式手动重试另依上述规则处理。

`get-diagnostics`必须与当前ready token一致，可在无稳定会话时采集，只允许适配器/能力/会话类型、三个有限计数和最多100条分类事件。宿主再次白名单校验，不写pageToken或conversationKey。顶层非同文档导航开始即废弃旧token及等待回执，新ready前不得接受旧页完整采集；子框架和同文档导航不冒充新preload。

所有发送/填草稿命令核对上下文、草稿/编辑器及页面代次；宿主同时检查配置修订、对象修订和回执来源。只观察网页草稿清空不能证明平台送达。客体命令超时明确报错，不自动重复提交。

普通 WhatsApp 的联系人资料另走 `free:contacts:ready/context/invoke`，不与 chat pageToken 混用。仅预先登记、仍存活的普通 WhatsApp WebContentsView 主 frame 且来源为 `https://web.whatsapp.com`（无非默认端口）有效；纯净版、其他来源/frame 和只读模式均无此能力。ready 的 `{pageToken}` 重置该页 revision=0/context=null；非同文档主导航或销毁撤销能力。

联系人 context 为 `{pageToken,revision,ownerId,peerId,aliases?,visiblePeerIds,visibleAliases?,profile?}`。revision 必须为严格递增安全整数；收到新修订先清旧 context，校验失败不会继续使用旧能力。ownerId 来自固定 reader 解析的 `last-wid-md` 登录标识并去掉设备后缀，不使用桌面窗口 ID；宿主绑定本页最近校验的 owner，不接受 invoke 改换 owner。peerId 为匹配页头与选中行的当前对象，可为空。标识经归一化，`s.whatsapp.net` 转为 `c.us`；owner 只接受数字账号的 c.us/lid。当前及可见列表的别名最多为一组 lid/c.us 对，不任意合并标识；可见 peer 最多300个，visibleAliases 只能属于本次列表。profile 仅保留受限电话及最多100字符昵称，不含聊天正文。

`free:contacts:invoke` 的所有动作必须携带与已确认 context 完全相同的 `{pageToken,revision,ownerId,peerId,action}`，保存范围由宿主 context 重建，网页额外 scope 字段不改变对象。读取仍受上述页面/owner/修订绑定；保存、跟进及复制还要求该 view 为当前选中账号。

| 联系人 action | 输入与范围/返回 |
| --- | --- |
| read-visible | 只读本次 visiblePeerIds 白名单，不接受任意读取集合；返回 `{[peerId]:{nickName,remarks}}`，允许尚无当前 peer |
| save-visible-remarks | `{targetPeerId,value}`；目标仍须在同修订可见白名单，且为当前选中账号；仅改该行 remarks，返回 `{nickName,remarks}` |
| read-current | 须有可靠当前 peer；返回 `{peerId,info,records,createTime,updateTime,profile,tags}` |
| save-field | `{field,value}`；只改当前 peer：nickName≤100、remarks≤200、sex为0/1/2、national≤20、mail≤100、label≤100；返回当前资料与 profile/tags |
| follow-add / follow-edit / follow-delete | `{text}` / `{id,text}` / `{id}`；跟进正文1–200字符；编辑/删除须在当前对象已确认别名范围内唯一匹配原记录；返回当前资料与 profile/tags |
| copy | `{field:'all'或followedMember/phone/nickName/remarks/sex/national/mail/label}`；宿主写系统剪贴板，返回 `{ok:true}`；不调用网站或外部服务 |

联系人资料保存在 `dataDir/contact-notes.json`，按实际 owner/peer 隔离，仅凭当前元数据确认的 lid/c.us 别名关联读取。客体重新扫描后才 invoke，登录 owner/当前 peer 改变时丢弃旧界面结果；可见列表读取另检查修订后才应用。切换登录 owner 清本页显示缓存，不删除原 owner 的本地资料。

普通 WhatsApp 的置顶/列表/分割线增强只上报 `free:wa:enhancements-ready({pageToken})` 与 `free:wa:enhancements-status({pageToken,pinHook,listHook,divider,reasonCodes,readOnlyInspection})`。宿主再次限定普通 WhatsApp 自有主 frame 和精确来源，status 须匹配该增强页独立 token；pinHook/listHook/divider 仅 waiting/ready/unavailable，reasonCodes 最多12个、各为1–60字符小写字母/数字/连字符。宿主公开的 readOnlyInspection 使用自己的启动标志，不信任客体同名值；有限状态经 onView.waEnhancements 转发，不携带正文、联系人或存储值，也不是任意网页执行入口。

增强初始为等待，只有配置显式 `platform:'whatsapp'` 且 `settings.readOnlyInspection:false` 才启用；纯净版或只读不安装 hook。非同文档主导航清增强 token/status，旧页状态不可覆盖新页；禁用/离页撤销仍由本代码持有的 hook 和分割线修改。enhancements-ready 仅建立页代次，status 内 ready 仅表示代码报告该适配入口可用，均不代替真实置顶、重排、拖拽或重载恢复的验收证据。

真正退出（不含关闭到托盘）先设置关闭屏障、停止激活和新建网页、取消请求并关闭自有客体；已在代理配置或加载中的创建任务返回后仍须检查屏障。重启使用 relaunch+quit 同走清理。关闭后晚到的showView/activate不能复活网页。

## 认证SOCKS5本地路由

`SessionProxyRouter`只在主进程接收已校验的账号proxy与凭据解密函数。仅带认证的SOCKS5创建`proxy-chain` HTTP桥，绑定`127.0.0.1:0`由OS分配端口；每桥有独立随机本机密码。Session只收到本机HTTP规则，其认证回调还要求当前账号/view/Session生效快照、准确的127.0.0.1与桥端口。上游用户名/密码只由宿主送给上游，不交网页、不混用其他账号凭据；用户名与密码各限255个UTF-8字节。

上游转换为`socks5h:`，HTTP转发及CONNECT目标名称交给SOCKS端解析，不把目标预先改成本机DNS结果。无认证SOCKS及HTTP(S)仍按对应原生规则使用。改配置串行清认证缓存、设置新规则、关闭旧连接；新桥失败不自动退回直连或system。替换/关闭账号释放该Session桥与连接，应用退出等待全部释放；清理失败单独记录，不删除Cookies或登录目录。同配置重开可复用Session，不能把本机监听已创建等同于真实出口已连通。

原桥的随机50000–59999端口/未限定监听及无本机认证不沿用；loopback随机端口和随机认证是明确安全改造，不称原字节等价。新依赖为公开`proxy-chain@3.0.1`，非原包`electron-session-proxy`执行件；来源与许可见[source-provenance.md](source-provenance.md)。

## 普通 WhatsApp 导出与工具

独立通道 `free:contact-export:ready/context/invoke` 只接受预先注册的普通 WhatsApp 自有主frame、精确 `https://web.whatsapp.com` 来源及非只读模式。它与聊天、备注通道的token互不通用。ready建立独立pageToken，context提交递增revision及标准化登录ownerId；调用必须匹配当前页代次、修订和owner，保存与工具动作还要求该账号当前选中，并在异步边界重新校验owner。导航、销毁或上下文变化撤销旧能力。

0.1.10 的 `open-broadcast` 复用此通道，只接受上述身份字段及 action，不接受收件人、消息、任务或任意桌面动作参数。可信扳手菜单手势发起意图；桥接在异步 owner 校验前后重验当前账号/页面，再通知可信 renderer 打开既有群发编辑器。返回 `{ok:true,requested:true}` 仅表示打开请求已提交，不表示任务创建、发送或送达。普通 WhatsApp 的工具菜单首项为“群发工具”，纯净版不新增此入口；实际创建或启动任务继续使用既有消息任务契约。

0.1.20 在用户明确新打开工具、导出选择、快速对话或发起全部已读时，经过现有 active/owner/并发与对话框门禁后，递增 revision 并重新发送同页 `ready/context`。这样即使主导航取消后旧文档仍存活，也能重建已撤销的有限登记。进行中的操作不会触发新握手；旧导出 `save/cancel`、旧表单提交和发送动作不自动续期或重试，原有主 frame、来源、当前选中账号和异步登录 owner 复核全部保留。该入口握手与已开始群发任务的主进程调度相互独立。

`begin({candidates})` 建立一次导出意图；`save({intentId,selectedIds,rows})` 按冻结候选顺序验证和序列化后由宿主打开原生保存框；`cancel({intentId})` 取消意图。网页不提供目标路径。取消和失败不冒称保存，成功只消耗对应意图；临时文件完整写入并同步、重新验证后在同一同步段检查当前作用域并原子重命名，不在提交后追加可能把成功误报失败的异步校验。当前候选上限10000、行100000、字段10000字符、文件32MiB，超限明确失败，不静默截断。CSV内容和联系人标识不写入诊断报告。

同一有限通道另提供 `quick-chat({phone})` 和 `mark-all-read({})`；只调用自有固定网页函数，不接受任意模块、脚本或路径。数字号码为1–64位，未确证的用户名在动作前拒绝；返回requested只表示原生开聊请求完成，不证明已打开或已发送。全部已读先固定当前未读集合，再逐个重新校验并执行，报告部分完成和不确定项，不自动重试。只读plan不执行已读修改。真实动作验收范围另见验证记录。

## WA 连接与未读刷新提示

ActivityBridge 保留独立 challenge/pageToken、精确官网来源、主 frame、当前 record 和账号非关闭校验。非同文档导航撤销旧能力；dom-ready 才发新 challenge，重复 ready 不重置 revision。只读检查停用活动模块。

free:wa:activity 仅接受 {pageToken,challenge,source:'whatsapp-native',state,reason,connection,unreadRevision}。revision 是合并刷新版本，不是来信数；重复或旧版本不重复请求。connection 继续使用有限 Socket 枚举，消息订阅模块不可用不掩盖已确认的 Socket 连接。

Msg.add/change:type、Chat 的未读与集合变动、Socket 同步变动仅标记 dirty；每 200ms 合并，空闲每秒检查连接及模块替换。刷新提示让对应 guest 重读平台未读，既不读取消息正文/ID，也不遍历历史、计算摘要、创建/写入/删除 IndexedDB 或申请存活锁。重连不建历史基线。旧真实临时库本次不自动删除。

翻译所需的新消息/历史观察状态、译文缓存、发送防重复与任务记录独立保留。不得为了移除提醒账本而删除这些业务边界。

## 手动附件附言（2026-11-08 更新）

独立`caption-preload`装入普通/纯净WA及TG K/Z主frame。WA在已确认ATTACH预览的真实发送手势之前处理附言；普通文字的prepare、回填与最终发送明确排除该预览。捕获同批models、caption、mediaPrep、原附件、目标、owner/Socket及配置；异步翻译完成前阻止原事件，保留原生预览，失败在不改变编辑器布局的状态浮层显示原因。同批相同附言仅翻译一次，不读取、复制或重新编码图片/视频，不为此手动路径新增格式、文件大小或50项限制；支持范围由原生网站决定。

全部附言准备完成且原预览/配置/附件仍一致，才重放同一发送按钮一次。`AttachMedia.sendToChat`和已确认的`WAWebSendHdImagePair.sendHdImagePair`同步消费同模型/childPrep/source的批准，只替换原options.caption，保留原receiver、参数、媒体和原Promise。共享Prep不再安装WA异步hook；原生转发始终透传。手动非空附言需要保护却没有批准时明确阻断，不把它改成普通文字发送。已交原生意图的批次可跨正常UI切换或关闭翻译继续原目标，不因原站先关闭预览而误丢；实际owner、Socket代次、模型/原附件或原生入口变化仍拒绝。

附言准备仍受45秒总超时约束，失败保留预览；Google文字GET按上文分段有限补试，原生发送不自动重试。原生意图45秒未结算仅报告结果未明并移出强批次Set，精确批准留在WeakMap；关闭功能后必要的两个薄hook及Socket监听保留到迟到调用结算或pagehide dispose，避免晚调用绕过译文/禁中文。无轮询、自动补发或超时撤回声明。`caption-prepare-failed`、`caption-native-not-submitted`、`caption-native-uncertain`经现有blocked-send映射固定提示，不把网页动态错误或附言正文放入页面消息/诊断日志。

TGK固定`manager/appMessagesManager/sendGrouped`保留原5秒手势合同，不接任务媒体低层提交；其最多50个待处理原生请求和单项45秒超时不外推到WA预览批次。失败不重试、不退回原文。

TG Z 单独依据公开 Web A 的 AttachmentModal/Tiptap 原生合同：在预览发送按钮、对应原生快捷键、正文外 Enter 和静默/定时发送菜单的真实用户手势处先拦截。首次中文仅请求上述有限翻译桥，并通过原生 editor.commands.setContent(...,{emitUpdate:true}) 回填；第二次独立手势才交回原生操作。不包装底层 sendMessage，也不提前调用发送后再尝试恢复附件。翻译关闭时禁止中文仍独立生效；原生 owner/对象/文档/附件/配置变化使在途及已回填批准失效，可信用户编辑撤销旧批准，失败保留原附言。

`free:chat:caption`仅接受`{pageToken,configRevision,requestId,conversationId,conversationKey,conversationType,text}`，text最多12000字符。宿主核当前选中账号、来源主frame/token/配置、稳定附件目标和群策略，按`to → outgoingTo`经outgoing翻译队列返回`{text,translated,skipped?}`；不接受服务地址、模型、密钥或文件。跳过规则不绕过禁止中文。`free:chat:caption-cancel({pageToken,requestId})`只取消所属在途翻译。

2026-11-12 附言接入异常：`free:chat:caption-adapter-state` 仅接受 `{pageToken,configRevision,conversationKey,phase,state}`，phase 限 configure/next/resolve/inspect/stage/invalidate/arm/disable，state 限 failed/ready。宿主验证所选账号、主 frame、平台来源与路径、当前页面/配置/会话；仅发布固定阶段提示，不传网页异常正文、附言或凭据。相同作用域同阶段失败仅报告一次，阶段恢复只清对应提示，不宣告发送成功、不重试发送。读取/批准抛错时立即取消尚未提交的准备请求；原生 submitting/已交接媒体保持原 Promise 和迟到结果校验。清理本身失败另报清理阶段，不伪装已取消；仅下次可信用户手势再次尝试清理，不由定时器重发请求或媒体。TG Z 回填异常同样保留预览并要求用户显式重试；关闭页面只作资源释放。

TGK原生hook在译后、调用前同步复核同一options/caption、目标、原生对象及登录epoch/槽位；user_auth/account_switched/logging_out使旧意图失效。等价配置按pageToken/configRevision接收。WA上述前置事务不修改原站媒体编辑器内部状态，翻译失败时原生发送尚未启动；交回原站后的失败或未明不冒称撤回或已送达。没有新增独立附言编辑界面，API完成或DOM草稿清空均不等于媒体送达。[旧版低层hook历史](wa-native-forward-20261105.md)、[本轮修复](wa-media-caption-20261108.md)。



2026-11-09 媒体补充：WA 预览候选须具有可解析的真实 chat，不能以 `onSendMedia` 回调引用保持不变为事务条件。未捕获预览票据但已进入明确 AttachMedia／HD 的同一次原生调用，按原模型、owner、目标、连接、参数与附言绑定有限翻译请求，成功只改 `options.caption` 再继续同一方法，不接共享 Prep、不补发、不另发正文。前置失败保留预览；原生入口阶段失败可能需重选附件，不能伪称预览保留。详见 [0.1.27 修复](wa-caption-send-20261109.md)。

`free:chat:caption-attempt({pageToken,conversationId,conversationKey,attemptId})` 只表示当前页面／选中账号／准确目标的新媒体尝试，含无附言路径；宿主每 record 单槽、不持久化。仅清同处旧 `caption-*` 错误，不宣告原生受理或送达。三个 WA 附言事务错误通过 `blocked-send` 带原 attemptId／原目标，迟到旧错误不覆盖新尝试。可选 reason 仅接受 `account-changed`、`target-changed`、`session-changed`、`media-changed`、`native-entry-changed`、`config-changed`、`caption-changed`、`translation-failed`、`chinese-prohibited`、`invalid-caption`，不传动态错误或正文；其他普通消息 blocked 契约不变。

### WhatsApp 个人动态（2026-11-11）

普通/纯净 WA 的个人动态仅精确识别固定原生 Wid `status@broadcast` 与原 AttachMedia 入口，不把普通聊天目标规则放宽到广播。`configure` 顶层 `accountProhibitChinese` 只来自账号总设置，不继承最后聊天覆盖。动态不进入聊天附言翻译队列：空/非中文附言原样交原生，中文仅按账号总禁中文拦截；总禁中文关闭时原样交原生。原媒体、caption、privacy、audience、options、receiver 和返回 Promise 均保留；提交前仍核当前 owner/session，已有可信 STATUS 手势快照还核原附件与模型未变。缺少手势快照本身不否定已确认的同步原生入口。没有新增动态自动翻译。

- `free:chat:status-blocked({pageToken,configRevision,code})`：code 仅 `chinese-prohibited/status-context-unavailable`，固定文案反馈当前账号。
- `free:chat:status-attempt({pageToken,configRevision})`：只表示合法新尝试，只清同账号旧动态错误，不表示已上传或送达。

两信号均校验官方 WA 顶层 frame、当前选中且未关闭的普通/纯净账号、token/revision、非只读及精确字段；不传附言、图片、peer、owner 或异常正文。提示为账号/文档作用域，同文档聊天 key 更新不误清；切账号、关闭或新文档后清理。普通聊天与附言错误作用域不变。

## 逐消息语音翻译

`VoiceBridge`独立注册两种WA及TGK/Z，只接受对应精确来源的主frame；TGK要求`/k`，TGZ宿主接受官方`/a`或旧`/z`入口，当前固定提取器只启用已匹配的`/a`部署。readonly、关闭/删除view均拒绝；手动操作还要求当前选中账号，自动操作可属于仍挂载的后台账号。宿主dom-ready发`free:voice:challenge({challenge})`，preload用`free:voice:ready({pageToken,challenge})`建立独立页能力；导航/销毁废弃旧nonce。`free:voice:status`只报`{pageToken,challenge,state:'ready'|'unavailable'|'paused',reason,count}`，count上限100，不含音频或文字；`new-voice-unconfirmed`表示不能可靠判断新来信，仍可手动处理。TGZ另有`native-module-loading/unsupported-native-build`原因。ready不代表已调用API或真实音频验收成功。

公共能力字段为`{pageToken,challenge,configRevision,conversationId,conversationKey,anchor,automatic?}`，省略`automatic`等同手动。anchor是本页生成、绑定当前真实原生消息对象和气泡的随机值；不能用于选择文件或其他联系人。自动操作须满足有效的账号／聊天自动翻译和群频道策略。每条操作如下：

- `free:voice:begin(common)`：由可信逐消息按钮点击或下面的新语音识别流程调用；宿主核当前页、对象、配置修订及已有contextPolicy。语音开关关闭、独立audioModel或服务地址为空先拒绝，不读取或上传音频。返回`{requestId}`，新任务取消同账号旧任务。
- page-world固定callee为WA消息模型`downloadMedia`及原生Blob缓存/forceToBlob、TGK已绑定document的`appDownloadManager.downloadMedia({media:doc})`，或下述TGZ精确ESM下载。消息/对象/气泡不一致、声明大小未知或超25,000,000字节、模块不匹配均不提供假可用入口；不接受网页提交的URL、路径、脚本或下载模块名称。
- `free:voice:transcribe({...common,requestId,data:Uint8Array,mimeType})`：精确字段、白名单MIME与非空二进制再次校验，上限25,000,000字节；guest不得额外指定模型、endpoint、密钥或文件路径。宿主从`Store.voiceService()`解析独立语音配置，再按当前文字服务／语言翻译。返回`{transcript,text,cached,cacheSaved,cacheErrorCode?}`，失败是固定脱敏错误的rejected Promise，不自动重试。
- `free:voice:cancel({...common,requestId})`：取消对应本页任务，停止后续API并拒绝晚回显。WA/TGK不调用未经证实的共享下载取消器；TGZ只用本次progress callback请求原生取消。取消不证明网络已停止，尤其worker未初始化时的排队请求仍可能晚到；旧Blob不能继续上传/显示，旧progress也不能取消后来重试的新任务。

TGZ先核页面实际引用的固定入口`/a/assets/index-NeLJdjHU.js`及共享`/a/assets/InputText-uDC29-rO.js`的路径、字节数和自有元数据表SHA-256；公开资源fetch不带Cookies、拒绝重定向并有10秒abort。随后在主世界import网页已用的同一规范化URL，不加query/fragment或建立第二份模块状态；未知部署明确不可用。运行时不读output/evidence/sourcemap，也不打包网页或原厂代码。

该精确namespace的`Xp/Po/Eo/Vr/wr/br/Tu/Du/em/tm`分别用于global getter、当前列表、指定消息、voice/audio、媒体hash、固定调用/取消及状态观察。提取器核当前公开owner/self、thread列表与会话、唯一外层`.Message`的HTML ID/消息ID、原生message及voice/audio对象，排除scheduled/ephemeral/TTL。`br(doc,'download')`必须严格等于`document<id>?download`；只调用`Tu('downloadMedia',{url,mediaFormat:0,isHtmlAllowed:false},ownProgress)`。返回必须为完整Blob、fullSize/Blob.size等于捕获size、无Progressive arrayBuffer且MIME一致合法。ApiVoice没有mimeType/fileName，使用下载结果MIME；ApiAudio另核自身MIME。只返回该条有界字节/MIME，不向宿主回传namespace、全状态或凭据。每个异步边界复核owner/list/message/media/page；关闭/换页取消并移除自有`em`观察器（`tm`），旧回调不影响新task。

转写用multipart `/audio/transcriptions`，音频模型独立，不把文字模型名当音频模型。客户端响应按流限制2MB，主进程转写文字最多12000字符以符合既有文字翻译边界，不截断后假成功。鉴权、限流、超时、取消、非法响应分别处理，拒绝重定向，错误不含服务正文或密钥。参数语言列表需符合所选模型合同，当前消息级路径不猜原生音频语言并自动填写。

`voice-cache.json`用既有TranslationCache保存文字：audio→transcript桶按音频hash和转写服务/模型身份取转写，正常语言桶再按文字服务身份取译文；该缓存不写原音频、API地址或凭据，服务身份只以hash入键。转写成功而文字翻译失败仍缓存转写，用户手动重试不二次调用转写API。缓存保存失败保留当前结果和内存文字并返回cacheSaved:false；损坏缓存保留原件并明确报错，不能静默置空。纯fontSize/fontColor变化只重设完成节点样式，不清结果或再次调用。清缓存成功后宿主另发`free:voice:clear({pageToken,challenge})`清自有语音结果，旧nonce无效；持久清空失败不清旧结果。

页面、原生消息／媒体、聊天对象或服务配置变化使在途任务失效；每个异步边界及回气泡前复核。仅切换宿主选中账号取消旧手动任务，后台账号的有效自动任务继续。WA自动处理要求原生消息集合`add`、`isNewMsg`、非己方和已同步连接；TG K/Z要求原生消息序号前沿、时间及本人标记。首次扫描、换聊天、重新开启语音都建立历史基线；旧消息挂载、己方消息和无法确认的新旧消息不自动上传。DOM重挂复用同一消息操作状态，失败只提供手动重试，不自动循环请求。

独立语音设置为`settings.voice={provider?:'openai'|'gemini',enabled,reuseTranslation,endpoint,audioModel,apiKeyEncrypted}`。默认关闭；新配置有独立服务商、地址及模型，复用文字密钥要求同一服务商和地址。缺 provider 的旧配置保留原跟随地址语义，不自动迁移。Google 文字可配任一独立语音服务，也可复用其保留的同类 API 凭据。公开快照只含`hasApiKey`。语音配置变化通过独立`free:voice:config({enabled,automatic:true})`通知guest并取消旧语音任务，不改变文字配置代次或队列。

`testVoice({draft?,translationDraft?})`只上传内置4秒公开WAV，返回`{transcript,elapsedMs,translation?,translationError?}`；有草稿时转写后用指定文字草稿译为中文，失败单独返回 translationError，转写失败仍拒绝请求。无草稿旧调用维持只测转写。`voiceModels({draft?,translationDraft?})`按用途返回语音模型；Gemini 生成方法本身不能证明音频能力，按已核对目录过滤。两者复用可信主frame、草稿不落盘及取消约束；旧保存配置调用拒绝设置变化后的迟到结果。Gemini 大音频走 Files 时仅清理本次创建的文件，失败或无法确认清理明确报告。文字队列和发送确认不受语音测试影响。

语音API独立并发1，最多16个在途任务元数据；活跃音频最多25 MB，等待音频合计最多25 MB，取消立即释放。语音缓存复用异步AtomicWriter，退出等待写入清理；不占文字ChatBridge队列或同步写盘。原生接口匹配、真实音频解密／下载、自购模型权限／额度和实际转写质量仍需各自验收；本协议不包含媒体发送、通话或附言翻译。

## 本地群发与定时任务

2026-11-15 Telegram A 扩展：内部平台键仍为 `telegram-z`，桌面显示 Telegram A（原 Z）。任务白名单在普通 WA/TGK 上增加 A，使用独立固定 `runTelegramAMessage`，不让 K runner 猜测 A 接口。新 `jobs` 能力与 context/arrivals/voice 独立；A 主世界只允许官方 `/a/`。目标为不经 Number 转换的 `menu_<有符号1–20位原生ID>`，保存仍核已选群集合、owner/session、视图导航代次、号码来源和同平台分配。

A 列表通过官方 promise actions 加载 active/archived 并核完整标记。普通群/超级群/私聊保留不可发送项及原因；论坛等需要话题选择的类型禁用，频道本轮不列为群目标。任务请求不依赖当前 DOM 会话或故事页。A 媒体逐项、首项附言，PNG/JPEG 和官方支持的视频按原生媒体路径，其余允许格式可能作为原文件发送；不合成 K 相册。

A 文字原生本地集合关联确认后，受信执行器调用 `recordTextSubmission({submitted:true,ownerId,targetUid,messageId})`，仅接受当前在途 scope/attempt，耐久保存成员 `textReceipt:{messageId}`。媒体继续使用逐项回执。已知本地提交不因清理超时、迟到网络失败变成可重发；原生 Promise 真正结束前保留同群锁。网络后续失败保留原站失败状态并记录固定日志码 `NATIVE_SEND_AFTER_LOCAL_FAILED`，不记录正文或身份。没有把本地接纳解释为服务器送达。

A 底层官方发送存在 `clearDraft:true`：准备及最终原生提交前仅检查本次目标的有意义草稿，存在时明确 `target-draft-present`，其他目标和工具不受影响。进入原生异步上传后才新写的草稿仍存在官方接口的清理竞态；本轮不修改平台代码、不绕行原始 RPC、不补写真实草稿。详见 [证据与验收范围](telegram-a-tasks-20261115.md)。

这组接口仅可信桌面经`free:invoke`调用，客体网页没有保存/开始任务的IPC能力。任务正文/目标只用于已授权任务界面和执行，不写入分类诊断日志。2026-11-10 源码改为按群发工具生命周期订阅增量进度；旧安装包仍采用各自版本的合同。

- `getMessageJobs()`返回`{version:1,jobs,runtime,revision}`；runtime含started/closed/halted、storageError/observerError/schedulerError、activeAccountIds、pendingJobIds及pendingMembers（jobId/accountId/uid/attemptId）。后三者包含活动执行与尚未真正结算的迟到执行。`getMessageJobs({subscriptionId})`以非空、最多100字符的字母/数字/下划线/短横线token建立本次工具订阅，同时返回完整快照和token。渲染端先监听再读取，按revision丢弃迟到数据。
- `onMessageJobs`随后接收`{subscriptionId,revision,jobs,removed,runtime}`，jobs只含变化任务，removed为删除ID。50ms内合并最新状态，渲染端按动画帧更新；不是逐状态审计流。关闭工具调用`unsubscribeMessageJobs({subscriptionId})`；只接受当前token，不让旧弹窗退订新弹窗。无订阅时不构造进度快照、不计时推送；调度、耐久写入与后台发送继续。桌面文档导航/进程退出清退订阅。
- `getMessageJobMetrics()`只向可信桌面返回内存中的固定阶段耗时、缓存命中/读盘跳过/字节统计和主进程资源峰值，最多200条阶段样本；不记录正文、目标、路径或密钥。资源采样只在任务调度/实际媒体Promise在途时启用，进程重启清空，不构成服务端送达或真实平台网速证据。
  - `interval-configured` 是本次随机选中的间隔预算；`interval-remaining` 是启动状态落盘（普通群发）或结果落盘（定时任务）后距下一对象可启动的剩余时间，属于计划值。普通群发从首次身份核对前起算，下一群不再等待本群上传或提交结束；同一群仍串行。定时任务保持任务内逐项处理，间隔从处理结束起算。
  - `dispatch-overdue` 是到期至实际分配的延迟，包含同目标占用、原生容量等待、持久化排队及事件循环延迟，不能单独解释为调度器卡顿。
  - `target-cycle` 是调度器处理本对象的完整周期；`target-prepare` 包含两次身份核对、发送状态落盘及前置等待；原 `target-total` 仍是执行器耗时（含实际目标排队）；`media-queue` 是媒体在实际目标守卫处的等待，`target-finalize` 是结果处理与落盘。超时后原生调用可继续在途，迟到的执行器计时可能长于该调度周期。
  - `state-save` 是一次全局状态保存耗时，`binding` 和各媒体细分阶段仍保留。细分项与周期存在包含关系，不能把所有阶段总和当作发送总耗时；这些计时不改变任务间隔、提交结果或账号／会话校验。
- `messageTargets({accountId,ownerId?})`调用固定原生reader，返回ready/ownerId/sessionId/targets及`targetState:ready|loading|error`。ready表示原生发送能力，不代表群清单已完整同步；可选ownerId将刷新绑定到原列表身份。普通WA按已校验`@g.us` ID分类，非COMMUNITY的已加载会话即使权限尚未就绪或禁发仍列出，并用`selectable:false/reasonCode`说明；缺失名称显示带ID的占位。同步/资料未就绪为loading，单项读取异常保留其他对象、返回error及failedCount；全局接口/身份失败明确返回error，不伪装空列表。TGK按实际tab槽位、页面myId/唯一self及指定槽位worker owner互证；联系人菜单保留已加载history、非bot/777000的范围，群排broadcast/migrated，再核原生权限与费用条件。四个并发只读管线是本项目资源上限，不是Free或Telegram原值。不把原站已加载集合称为远端所有会话。
- 工具打开时读取列表，并提供手动刷新；仅明确loading时按1/2/4秒最多补读三次，保存期间延后、关闭即取消。刷新按稳定ID保留勾选和输入草稿；已选群消失/变禁发时保留不可用行，可取消选择但不可重新选入。接口失败不清掉旧选择，也不允许凭失败快照保存。健康群不被其他行资料未就绪或部分失败拖累；prepare/resolve/commit仍核实际目标的原生可发送权限，选中目标自身异常必须失败。任务进度更新不重读或重复扫描对象清单。
- `saveMessageJob(input)`的允许字段为`accountId,kind,title,targets,targetSource,messageList,mediaDraftId,mediaList,stepMin,stepMax,sendType,dailySend,specifiedDate,hours,minutes,outTime`；`mediaDraftId`与兼容旧调用的`mediaList`互斥，实际引用与草稿作用域见下节。UI勾选对象时携带`targetSource:{accountId,ownerId}`，宿主核对来源账号、owner/session、view/navigation，异步解析后再次核对；该字段不落盘，也不能替代实际执行账号的校验。编辑、多实例保存同样适用，显式允许从来源A向所选实例B分配目标。platform/ownerId仍由宿主重读原账号绑定，网页/桌面表单不能自填owner绕过。原生解析返回的群ID集合必须与输入所选群一致，不允许合法格式的另一个群替换；号码转PN/LID保留原规则。kind为broadcast/cron；发送方式immediately/scheduled；周期once/everyDay。新任务固定paused，保存和复制均不发送。
- `updateMessageJob({id,...input})`只允许原账号/平台/登录owner相同、未执行且无未明结果的任务；`copyMessageJob({id})`重验身份后复制为新暂停任务。普通WA/TGK保存、更新、复制均先完成下述原生目标解析；失败不新增任务、不部分覆盖原任务。
- `saveDistributedMessageJobs({accountId,accountIds,...input})`最多100个不重复同平台实例。源账号先完成全部目标解析并按canonical身份去重，再分配；所选实例逐个复核owner/sessionId。宿主捕获源账号及所有所选实例的record/navigationRevision；在单次`createMany`持久写前，无await地同步复核这些账号仍为同平台、非关闭、同record、未destroyed且导航修订相同，随后一次保存任务集合，不因检查后段实例而遗漏已关闭的前段实例。各实例执行时仍须在自己的原生账号重新核目标/权限，不能借用其他实例的模型或access_hash。
- `messageJobAction({command,id?,uid?,submitted?})`的command仅start/pause/resume/stop/remove/retryPersistence/resolveUncertain/retryFailed。开始或继续才进入waiting；未明成员必须显式核对submitted布尔值并重验原登录owner，核对后先暂停，不自动发送下一条。只有明确未提交的fail可手动retryFailed。

2026-11-15 未打包源码：waiting／waitSending 已授权，不显示会重置间隔的“继续”；paused／可恢复 blocked 且存在 waiting 对象时，可明确开始／继续其余对象，即使本任务另一对象原调用仍未结束。已在途及未明成员不会再发。`runtime.pendingJobIds`用于禁止改写、删除本任务和整任务失败重置；`pendingMembers`用于禁止核对此成员仍在途的结果，其他群或其他任务不再造成账号级 UI 锁。`retryFailed`要求本任务无未结束执行，可重试明确未提交的失败项或仅剩余明确未提交的附件；已提交与未知附件不重发。核对未明结果仍需原登录 owner，处理后暂停。`retryPersistence`耐久恢复后唤醒已授权队列，不取消用户暂停／停止。命令在途防重复、进度更新保留操作按钮和删除二次确认；关闭工具只退订进度。

同群授权顺序以内部耐久字段 `queueOrder` 为事实来源，不接受表单自填。start/resume 在同一次保存分配递增顺序；暂停让出未开始目标，恢复加入队尾，原在途目标锁保留。每次调度按该顺序构造临时目标优先表，各账号分别轮转独立目标，失效游标清理。A=[X,Y] 先启动、B=[Y,Z] 后启动时，Y 必须先 A 后 B，X/Z 可并行；重启不因创建顺序或同毫秒时间戳倒序。旧版未保存历史启动先后，只能稳定迁移已授权任务；字段非法或重复时报存储错误并保留原件。已授权定时任务的窗口开启／关闭独立安排唤醒，到点重新计算目标优先权，不提前提交或修改 cron 完成后间隔。调度器关闭时保留已有 paused/stopped/outTime 意图，进入原生调用但尚未确认的成员仍记 uncertain。

任务仅支持普通WA及TGK；两种WA和TGK/Z的聊天/语音能力不等于四者都支持群发任务。边界为最多1000个任务、每任务10000个唯一目标/1000条候选文本、文本12000字符、间隔0–86400秒。普通WA先规范号码/菜单前缀及`s.whatsapp.net`，缺少模型的号码用固定`WAWebWidFactory.createWid`及`WAWebFindChatAction.findOrCreateLatestChat`解析，以原生返回的PN/LID及实际collection成员身份去重，不自行猜LID或拼假Chat。保存的`targetReferences`只保留用户号码或已可信引用；重启后恢复必须仍解析到同一canonical目标，号码换绑拒绝改投。TGK使用原生resolvePhone及peer/权限检查，新解析User不要求先有history。

媒体按账号＋目标调度，不让一个群的上传阻塞同账号其他群或其他账号；不新增全局并发数或媒体总字节上限。同账号的到期任务按目标轮转，新任务追加队尾，仍核自己的间隔、时间窗口与暂停状态。尚未取得有效提交证据且执行器未结束时，取消或外层超时不提前释放该目标占用。0.1.39保留原执行的晚到结果，以账号/platform/owner/uid/attempt核对；晚成功可恢复未开始对象，用户主动暂停/停止保持。媒体读取、传输、原生准备、耐久意图、原生提交、耐久结果各按原索引进入一次，续期实际进度；普通来信及重复阶段不续期。每阶段仍使用原60秒无进展超时，不人为延长或取消超时。

同任务、同账号网页的已校验不可变File可复用。宿主以资产元数据和文件stat身份生成不含路径的摘要，命中时跳过重复读盘/hash/base64/guest解码；每次仍stat复核，文件身份变化重新读取并校验。guest缓存还绑定owner/epoch/TGK槽位，只保存File及不可变解码元数据，不复用原生目标、准备结果或发送意图。每目标仍独立准备、禁止中文校验、耐久意图和逐项提交结果；任务删除/媒体引用变化、导航或网页销毁释放相应缓存。内部`retain-cache/clear-cache`只由宿主调用，不新增网页桌面能力。

主进程已按`supportsTaskMedia`启用下述有限媒体执行器；不支持的格式/旧引用仍在调用前明确`media-unsupported`，不静默丢附件仅发文字。菜单候选仍只列已载入的已确认集合，手输号码解析不是远端完整联系人枚举。

TGK保存前内部固定动作`resolve-targets`接受`{operationId,ownerId,targets,references?}`，只读解析号码/已选择peer，全部成功才返回`{ready:true,resolved:true,ownerId,sessionId,submitted:false,targets,references}`；targets统一`menu_<原生peerId>`并按首次出现身份去重，菜单与一个或多个phone映射同User只保留一个成员。失败无部分targets。宿主验证返回的canonical集合、引用来源及完整性，再重读同owner/sessionId、复核原view/导航后才落盘。references仅来自用户输入号码或原任务已存引用；宿主将它存为`job.targetReferences:{canonicalUid:digitsPhone}`，桌面表单不能自填此字段。编辑/复制保留仍选中成员的有效引用，多实例按分配成员切分引用；不保存access_hash或原生对象。保存结果固定paused，不授权或触发发送。

普通WA/TGK执行内部均采用`prepare→宿主复核→commit`：prepare异步核owner/session、目标及原生合同，只保存页内准备slot，不发送；宿主await后再核signal、原view/导航及当前调度attempt。文字commit同步复核原生epoch/目标后只调用一次固定文字callee；媒体走下节逐项门。TGK的user_auth/account_switched/logging_out、WA的Socket状态/同步事件推进epoch，同owner切走再切回也使旧准备失效。取消准备不commit，即使清理cancel IPC丢失也不能晚发送；native已进入后不承诺撤回，匹配真实回执仍可保留，未知不重发。实际Promise持续受NativeSubmitGuard约束。

已存canonical User缺原生模型时，可用该成员的`referencePhone`固定resolvePhone恢复，但返回id必须严格等于已存canonical ID；号码换绑返回`target-reference-changed`、未提交，不改投新User。已加载有效模型不额外查询phone；没有引用或群模型缺失时明确失败，不猜获取方式。旧TGK任务含未规范化目标时阻断为`target-normalization-required`，需重新保存核对。费用查询只有已证无费用/豁免形状通过；付费、Premium限制或未知明确拒绝，不传confirmedPaymentResult/allow_paid_stars，不批准Stars消费。静态固定callee及参考提交见[来源合同](../output/tgk-jobs-20261028/final-contract.md)，真实TGK登录/收发仍未验收。

任务文件`dataDir/message-jobs.json`有大小/结构校验、临时文件+fsync+备份/重命名；损坏保留原件。JSON 编码、写入、fsync、备份和替换复用限定目录 AtomicWriter 工作线程；提交按序等待耐久 ACK 后才发布快照，失败保留 pendingState 并停止执行，关闭等待在途写入及恢复状态保存。普通群发按账号＋已保存目标分配独立scope，同账号不同群可并行，同一群跨任务按调度授权顺序执行；定时任务保留任务内逐项执行。每账号对接原生既有20个准备操作容量，满载在调度前等待，释放后唤醒，不把排队判为失败；无额外跨账号总并发或媒体总字节限制。发送前先核身份、持久sending与attemptId，再重验登录绑定并调用固定原生执行器。成员状态waiting/sending/complete/fail/uncertain；任务状态waiting/waitSending/paused/stopped/blocked/complete/outTime。成员complete须取得文字明确submitted或全部媒体的匹配回执；任务complete表示本轮执行结束，也可能包含明确失败。确认提交只算平台提交，不是delivery/收件人送达或已读；原生拒绝可能发生在部分或全部提交之后，记uncertain，不选WPP或其他后备callee重发。WPP只有公开源码调查，当前没有该运行依赖或回退路径。

`NativeSubmitGuard`另按账号＋prepare确认的实际目标跟踪原生Promise到settle。调度器Promise.race超时/abort不释放该目标守卫；同目标新提交进入FIFO队列，独立目标不等待。删除或解除未明仅检查相应任务／成员的在途作用域。联系人旧PN/LID别名仅保证实际目标不重叠、按身份确认后入队顺序；群ID在保存时固定，群顺序由调度器维持。只有原view实际destroyed才能提前释放，旧Promise回调不能删除新entry。重启遇sending转uncertain并blocked；不把进程退出视为未发送。调度器持久失败停止全部后续执行，retryPersistence只恢复存储并按是否已调用转成waiting/uncertain，不自动重发。日程采用本地日期窗口并保留每日边界，程序不运行时不承诺离线执行，也不建立Windows计划任务或服务。

2026-11-11 账号视图失效续修：`destroyView`通知`MessageJobs.accountUnavailable(accountId)`，捕获该账号全部active及late scope。准备阶段在异步持久化前标记关闭意图，持久暂停后中断并收为waiting/paused、submitted:false；已调用原生或legacy执行器的操作按未明确提交结果收为uncertain/blocked，保留已知及同attempt迟到ACK，不宣称撤回。排队写入及中断前均复核scope身份，不取消后来任务；保存失败也释放旧执行，保留halt/pendingState并向宿主报告。关闭群发工具只退订进度，切其他账号只切视图，两者均不触发此账号关闭路径。原60秒阶段超时保留，实际在途守卫按账号＋原生确认的目标隔离。

## 原生任务媒体提交（0.1.7）

仅普通WA/TGK，当前原生MIME白名单为`image/png,image/jpeg,image/gif,image/webp,video/mp4,video/quicktime,video/webm`，每任务最多50项、每项100MiB。新导入仅接受上述可发送格式对应扩展名；旧索引中的其他格式保留兼容，不据此开放新导入。不同账号以及同账号不同群的媒体任务独立执行；同一实际目标保持到原生Promise真正结算。别名解析到同一目标也排队，等待前取消临时准备操作、轮到后重新准备并复核相同sessionId和targetUid，避免使用15秒已过期的准备凭据。取消等待任务不启动上传；同一目标内附件cursor／相册顺序不变。完整媒体ACK耐久落盘后成员可记已提交，底层Promise仍在途时保持目标占用；迟到错误不能把已确认附件降为可重发。原生准备槽不再被只做目标解析的resolve-only操作占用，解析仍核身份、会话和取消。

宿主`TaskMediaBridge.submissionChunks`只从自有资产库按持久job/account/platform/owner/member/attempt/ref意图流式读入，每块最多1MiB，持续核取消/任务变化并完成SHA-256校验。固定page-world `runTaskMediaPlatform`处理`allocate/append/finish/commit-item/commit-album/release/sync-status`及宿主缓存管理动作；块可按有界base64穿过固定脚本调用，完整File及摘要/视频元数据核对后才允许原生提交。网页不传路径、URL或任选callee。`beginSubmit`只授权首个原生阶段；每次调用前等待异步耐久保存本次所有项的`uncertain`进度，匹配ACK后等待各项`submitted`保存成功再进入下一项或下一组。进度写盘失败停止后项并保留pendingState，不能假成功。

WA固定链捕获原始from/to/key及Chat，经OpaqueData、prepRawMedia/waitForPrep和MediaPrepSendToChat。0.1.39在保留原生上传/发送流程的前提下，可按本次MsgKey观察准确原生消息及其mediaData：消息同时存在于全局与目标Chat集合、from/to/type/caption一致、prepared filehash一致、媒体UPLOADED且持久媒体字段/size完整、未标失败，即返回native-media-local-accepted；不等待单钩、双钩或已读。仅key回调、旧气泡、未上传占位不算提交。观察只监听本条模型，结束清理；无法取得该能力时，仍等待原生SendMsgResult.OK及key/owner/peer一致。原生Promise继续运行，不取消平台后续发送和错误更新；任务已提交不表示对端送达。TGK固定实际accountNumber上传；单项使用`messages.sendMedia`，普通图片与视频的多项选择按顺序每组最多10项预上传后使用`messages.sendMultiMedia`（尾组1项仍用sendMedia）。含GIF动画时按原站caller规则整选择逐项sendMedia，附言仅首项；GIF解码尺寸并按容器帧延时生成seconds元数据，isAnimated=true，上传返回须为video/document而非photo。相册收到实际Animated document时不误交给分组RPC。这是原站`sendGrouped`的底层合同，避免其void外层丢失逐项ACK。每项从真实Updates关联randomId/messageId/owner/peer/media ID；同组所有实际`grouped_id`一致才确认相册完整成功，缺项或分组未确认保留确证项并记未明，不能重发整组。Telegram上传完成或本地气泡出现不代替上述Updates；WhatsApp提交标准见本段前述本地原生记录合同。任务chosenText在普通WhatsApp群发中作为首项附言、WA定时中为末项；Telegram相册仅第一组首项带附言。任务低层提交不重复进入手动caption hook，不宣称支持全部格式。

成员`mediaResults`项为`{index,assetId,status:'uncertain'|'submitted'|'not-submitted',messageId?,groupedId?,localUpdateState?,localUpdateId?}`，只接受对应保存引用/attempt的有限结果。groupedId仅来自Telegram已确认提交媒体的真实服务器分组ID。同attempt在超时/取消后的已知提交结果仍可补入；原执行结束后按用户意图恢复剩余对象，用户暂停/停止不会自动重开。已删除、人工核对或换attempt的任务不能被旧回调覆盖。取消停止后项或后组，不抹去匹配的真实提交结果。已有submitted媒体时禁止把整成员标not-submitted后整批重发；已提交索引保留，恢复只处理明确未提交的原索引，附言仍按原始首/末项位置，未知项不自动重发。正在执行时不可解除未明或移除记录。Telegram结果稳定身份比较不包含会异步变化的`localUpdateState`，避免网页显示同步误报原提交身份改变。

TGK的网页显示同步与服务器ACK分开：page内至多128条自有`localUpdates`，pending原生Promise保留到settle；ACK无需等待`processUpdateMessage`。有限`sync-status`只返回该owner/attempt的`{id,index,state}`，不含消息正文。宿主MediaLocalSync最多32个观察scope，每秒核原view/navigation/owner/member/attempt后查询，覆盖当前成员及每日任务归档；同一attempt的镜像只查询一次，回执身份一致才同步，pending最多30轮；`getMessageJobs`或任务快照可触发观察。仅将精确`localUpdateId=attemptId:index`、已submitted项的pending更新为applied/failed，终态幂等；不改发送结果、任务顺序或调度，不重发。blocked/仍pending明确留给网页核对，不伪报显示已完成。

0.1.14 依据实际当前 WA loader 核验，`WAWebMediaOpaqueData` 和 `WAWebMediaPrepSendToChat` 直接导出类／函数，不从 `.default` 读取。`WAWebMsgKey` 也为直接类，MsgKey 没有 `_serialized`；固定捕获其原型自有 `toString`，初始、回调及最终回执三个键均要求原生类实例、`fromMe===true`、remote 与目标匹配，再比较有界原生完整字符串。异步边界复核类、原型及方法身份，不读私有字段、不手工拼接 self／participant 后缀、不接受任意对象提供的 `toString`。Wid 的既有序列化合同与 MsgKey 不混用。

## 本地任务媒体草稿（0.1.7）

0.1.14 的拖入入口为可信桌面 preload 的 `free.addDroppedTaskMedia(draftId, file)`：用 Electron `webUtils.getPathForFile` 提取原生 File 路径，合成 File 的空路径明确拒绝，不将路径返回 renderer。通过独立 `free:task-media-drop` IPC 再次核对桌面 webContents、主 frame 和精确桌面来源，未注册到通用 `free.invoke` 的 action 表；聊天网页没有该桥。后续复用原有草稿／账号／只读校验、串行导入和 Store 文件校验。多文件在 renderer 顺序调用，任一失败停止后项、保留之前成功项；关闭草稿后晚结果失效。拖入和保存不会启动发送。

仅可信桌面的普通WA或TGK任务界面可用上述四个媒体动作；不增加客体文件能力。`openTaskMediaDraft({accountId,jobId?})`在编辑时从宿主完整任务快照读取原任务，要求原账号/平台匹配，建立独立草稿，不别名修改任务。`addTaskMedia({draftId})`每次由主进程原生选择器返回一个文件路径；renderer既不提交也不接收原生路径。空选择返回原快照加`cancelled:true`。草稿关闭、换表单或退出使晚picker结果失效，关闭同时取消在途复制；失败保留已有条目，不假成功。`removeTaskMedia`按条目ID移除并保持其他项顺序。

快照为`{draftId,accountId,mediaList,importing,cancelled?}`。新资产条目为`{id,assetId,name,type,size,sha256,legacy:false,available,previewable,error,previewUrl?}`；ID均为UUIDv4，type按扩展名固定，size为有限整数、sha256为64位十六进制摘要。只有当前可用且可预览条目才含`previewUrl:free-task-media://preview/<draftId>/<assetId>`。持久任务仅保存`{id,assetId,name,type,size,sha256}`，不保存预览URL、原生路径或新导入文件的二进制。旧条目投影为`{id,name,type,size,legacy:true,available:false,previewable:false,error}`，可删除；兼容的旧`mediaList`原记录仍可保留，但其中path/src/uint8Array不用于读文件、恢复预览或自动导入。

save/update/distribute可提交`mediaDraftId`，不得同时传`mediaList`。宿主在绑定/目标解析等最后一次`await`之后重新核草稿并同步取引用，随即入队并等待异步耐久写入；取引用前草稿已关闭或仍在导入则拒绝，入队后关闭工具不取消已受理的保存，pending期间GC保留引用。新建草稿可明确用于同平台另一实例及一次多实例分配，不能跨平台；编辑草稿固定原job/原账号。任务附言保存既有`messageList`，无逐媒体caption编辑或独立预览翻译按钮；原生网站手动发送的caption另走上节门控。[016原UI合同](../output/local-preferences-20261028/media-draft-ui-contract-016.json)只说明当时本地表单，不代表0.1.7仍无原生执行器。

单文件为1字节至100MiB，单草稿最多50项为本地实现限制。新导入扩展名为`png/jpg/jpeg/gif/webp/mp4/mov/webm`，按有限MIME和内容合同识别；不承诺覆盖全部`image/*,video/*`或完整解码。旧索引中曾支持的其他格式可加载并保留引用；不支持发送的格式在新文件复制前拒绝，不能冒称已经发送或预览成功。

文件流式复制至`dataDir/task-media/assets/<assetId><extension>`；`index.json`只存版本及有限资产元数据，另含extension/createdAt，最多100000条、32MiB。临时副本位于自有tmp，索引用临时文件、fsync和原子重命名提交。源文件不改写或删除；资产路径由宿主生成，目录junction/符号链接、非普通文件和hardlink拒绝，读取前核文件身份/大小。坏索引保留原件；未知文件及无索引归属的资产不自动清扫。

GC只使用宿主完整任务快照，保留当前mediaList、归档mediaList及旧归档submitted回执引用的已索引资产，并保留所有活动草稿及提交读取租约持有的资产；已存任务和复制任务共享引用，移除草稿项/关闭草稿不删除仍被其他任务或草稿引用的文件，也不删除源文件。复制在最后异步核对后确认源任务仍存在且媒体列表未变，变化则拒绝生成缺失引用。`runtime.pending`、`runtime.halted`或`storageError`存在时暂停GC，保护尚在MessageJobs.pendingState内的恢复引用；`retryPersistence`成功后重新按完整快照清理，清理失败单独记录，不把已落盘任务改报保存失败。

预览handler仅注册在桌面的`session.defaultSession`；账号guest分区不注册。仅接受规范URL中的活动draft/asset UUID能力，要求Electron提供的可信`initiatorOrigin`严格为`file://`或字符串`"null"`；缺失、JS null、HTTP来源及浏览器主动导航拒绝，不以referrer替代。只允许GET/HEAD及单个bytes Range；HEAD不打开流，合法Range返回206及精确范围，错误Range为416。关闭草稿或不再持有资产后能力失效；请求取消关闭输入流，底层路径异常不进入响应正文。

scheme只启用standard/secure/stream，不启用bypassCSP；桌面CSP仅在img-src/media-src允许该scheme，connect-src/object-src/frame-src仍受限制。响应固定no-store、nosniff及禁止脚本/对象/框架的sandbox CSP；只流式返回有限预览MIME，不提供SVG、HTML或任意文件。来源、Session和活动能力需同时成立，CSP本身不是文件授权替代。

renderer区分写成功和后续`getMessageJobs`读取失败：save/update/distribute/copy成功后先采用返回任务，前三项释放其提交草稿；列表刷新失败明确显示“已保存/已复制”，只重试读取，期间禁止再次保存/复制，不重复提交原写入。真正写失败仍保留草稿供恢复。本地保存、有限原生提交合同、隔离fixture结果及真实平台投递是不同证据；不因0.1.7接通执行器而宣称原版全等价、全部格式或真实系统选择/保存框均已验收。

## 本机网页环境模板

仅可信桌面可调用，不存在guest任意路径读写或导入外部模板执行入口：`getEnvironmentTemplates()`返回`{templates,startupResult}`；模板含id/name/sourceAccountId/platform/versions/createdAt/files/bytes元数据，不返回Cookie/存储内容。`requestSaveEnvironment({accountId,name})`和`requestApplyEnvironment({templateId,accountId})`只原子保存一次意图，返回`{operationId,kind,templateId,restartRequired:true}`；当已有pending/journal时拒绝新的保存/应用/删除。UI先确认草稿与设置已保存，再请求正常restart，不能把保存意图当作文件操作已完成。

`EnvironmentTemplates.runPending`只在单实例锁下、任何账号Session建立前的冷启动执行；运行中不复制活跃浏览器数据库。所有分区、阶段、快照和备份路径均由宿主按固定根目录与ID生成，拒绝越界、符号链接、硬链接和非普通条目。默认最多100000文件及4GiB，完整复制包括WAL/journal，复制前后重验源清单并校验每文件SHA-256；不通过过滤未知文件伪造一致性。

应用要求同平台、同Electron/Chromium/OS/架构版本；先校验模板，再阶段复制、备份旧目标、安装并核对。`environment-templates`内的pending/journal/catalog/last-result记录阶段；中断按已确认阶段提交或回滚，损坏元数据明确失败，不随意覆盖。旧目标保留本机恢复备份。`removeEnvironment({templateId})`只删该模板，返回含`removed:true,partitionsTouched:false`的结果，不删账号登录分区或旧目标备份；失败保留/回滚对应模板。

模板包含浏览器登录资料和网页本地数据，不包含本软件设置、API密钥、联系人备注。平台登录可能受Windows用户/机器加密和网站状态限制；文件事务complete始终携`loginRestorationVerified:false`，不能宣称跨机器可移植或真实登录恢复。该冷启动事务是对原强制崩溃+延时xcopy的明确安全改造，不称原字节流程等价；当前Electron/文件fixture及真实平台结果应在验证记录分别列明。

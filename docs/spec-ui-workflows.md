# 原版 UI 与本地账号工作流规格

最新重写范围：配置导入取消；原厂账号/计费/同步/云配置/服务器分配/更新后台及其入口不实现，不部署本软件配套服务器。翻译使用Google或用户购买的API，助手使用用户购买的AI API，在本机配置服务地址、密钥及适用模型。以下原版字段/控件作为历史证据保留，不能据此恢复原厂“服务器列表”或中转服务；当前阶段只更新文档，不改代码。

本规格以现存原包静态实现为准：可以确认主布局、22 个平台入口、多实例生命周期、两种账号排版、分组/排序、翻译快捷条、设置及资源。所有行为均为静态代码观察或明确标注的推断，没有原版运行验证。主任务记录的用户截图约有56px窄图标栏、30px顶栏，与本包外层平台导航220/105px、MainHeader 44px的CSS声明不吻合；截图版本、窗口尺寸、DPI及最终样式来源尚未确认，不把二者判为同一模式，也不把CSS声明当成截图实测值。

## 证据范围、定位约定与取消边界

- 只读复用 `evidence/app/dist`、`evidence/analysis/renderer-decoded`、`renderer-findings.md`，并聚焦读取已存在的主进程默认配置；本轮没有新增解包、执行/导入原 JS、启动原版、联网获取适配、接触真实 `data`。
- 复用 REA 记录 `ev_0444388d0035ea0ccddbab99144b595776ec47b8b280fd3606fd0371d3926420`（`evidence/analysis/rea-whole-summary.json`）。该记录覆盖状态为 `partial`，不是完整语义证明；以下结论由具体实现复核，不以旧摘要代替调用链。
- 下文 `O@` 是**当前原包文件按 UTF-8 解码后的 0 起始字符偏移**，不是字节偏移；`D@` 是对应 `renderer-decoded` 文件字符偏移，`L` 是其 1 起始行号。原包与解码副本的换行和替换长度不同，不能直接互换偏移。范围采用左闭右开。
- `S`＝静态实现确证，`I`＝由调用/状态推断，`U`＝当前证据不足；均不等于运行通过。状态“待验证”不代表可以删除该功能。
- 用户已取消：原厂账号激活/授权门禁、会员计费/充值、工单计数器、服务器分配更新、清理 worker。以下保留其历史入口证据用于识别边界；不把它们作为本地重建的必需门禁。其余本地功能不得因此一并取消。普通刷新页面、清空翻译缓存、日志目录与这些取消项不同。
- 本子任务未直接重新读取截图逐像素测量；56px窄图标栏/30px顶栏是主任务提供的截图观察口径，不是本子任务独立实测。本文没有把任何默认值或操作结果标为“截图确证”；包内视觉参数来自CSS/资源。截图差异仍需主规格关联原图，冲突见UI-07。

证据索引（路径均相对仓库根目录）：

| 引用 | 原包文件 / O@ | 解码文件 / L、D@ | 内容 |
| --- | --- | --- | --- |
| E-ROUTE | `evidence/app/dist/index.ff5b4a48.js` @490279–494000 | 同名解码 L59 @490337–494058 | 路由、前置守卫 |
| E-SHELL | `index.43619795.js` @16083、32212 | 同名解码 L1 @14117、19564 | MainHeader、平台导航与内容挂载 |
| E-HOME | `index.a2c0e682.js` @14685 | 同名解码 L1 @4181–6610 | 应用中心及新增入口 |
| E-DEFAULT | `index.ff5b4a48.js` @385417–388800 | 同名解码 L33 @385449–388832 | 平台目录、账号默认模型 |
| E-STORE | `index.ff5b4a48.js` @388800–401500 | 同名解码 L33 @388832–401532 | 缓存键、账号/分组/排序/切换/未读 store |
| E-FORM | `index.0d761ca2.js` @136644–178796 | 同名解码 L1 @71704–95743 | 新增/修改表单、校验、代理检查、保存 |
| E-QUICK | `index.d303b428.js` @36966–44855 | 同名解码 L1，偏移相同 | 翻译快捷条及状态更新 |
| E-GUEST | `index.d303b428.js` @50984–69800 | 同名解码 L1，偏移相同 | WebviewPage 生命周期、通知、闭会话/错误态 |
| E-WORK | `index.d303b428.js` @160666–184263 | 同名解码 L15–16 @160680–184278 | 分组弹窗、账号栏、上下文菜单、开关会话 |
| E-ACTIONS | `index.440f51c4.js` @964、5124 | 同名解码 L1 @876、3753 | 平台切换回退、Webview 操作与批量删除 |
| E-SET | `index.18a81b47.js` @156994–195474 | 同名解码 L1 @77638–97080 | 全局设置及保存 |
| E-ABOUT | `index.18a81b47.js` @148728、151616、191847 | 同名解码 L1 @72907、74783、95372 | 清缓存桥、关于页、设置页标签 |
| E-CONFIG | `evidence/app/dist-electron/main/index.js` @15885 | `evidence/analysis/main-index.clean.js` L60–79 | config 默认值、读写接口 |
| E-PARTITION | `constants.36f53bdd.js` @2587 | 同名解码 L1 @2029 | `persist:webview-page-`、窗口动作 |
| E-CSS | `evidence/app/dist/style.27e721d7.css` | 原 CSS 单行，见 UI-06 的具体 O@ | 布局、字体、主题、尺寸 |

除明确给全路径的行外，上表原包均位于 `evidence/app/dist/`，对应解码均位于 `evidence/analysis/renderer-decoded/`。身份锚点：主 renderer SHA-256 `b0c6ffa2473a8ee5c0fffa1e5300a2c801ef883589e32100fb092092328a528a`；工作区 chunk `3e569445320fdd96113003349678f89acd473538a5b2f89d1c63de95cd7bc76d`；CSS `45fe72671945688ab69c084fcdd8b73f02e00095f8a3ec373760242031547189`。

## UI-01 路由、菜单状态与内容保活

- **入口与行为：** `/`→`/login`；`/layout`→`/layout/home`。其子页为 `home` 应用中心、`set` 设置、`mine` 原厂个人中心、`appview` 工作区、`website` 内嵌账户网站；独立 `/gpt-helper/index` 与 `/gpt-helper/local` 是两种 AI 助手。
- **状态/持久化：** 实际主内容由 `currentMenuType` 控制：`0` 首页、`1` 设置、`2` 个人中心、`3` 网站，其余是平台 `type`；保存到 `CURRENT_MENU_TYPE-${userId}`。布局直接挂载 Home/Setting/个人页/网站，AppView 使用 `hide` class 隐藏，在切换设置/首页时并非简单销毁所有聊天页。
- **依赖：** 原始守卫查 TOKEN 与 userInfo，缺少时送登录页；`isLock` 还会重定向到 `lockScreen`。本路由表未声明 `lockScreen`，不能由这条分支推断存在完整锁屏页面。布局获取子账号配置有网络依赖；本地重建必须解除已取消的原厂门禁与本地工作区之间的耦合。
- **证据/级别：** E-ROUTE；E-SHELL D@34000–36474，E-STORE O@400923。**S**。未知：真实路由初始化顺序、云资料结果、历史未声明路由的可达性。

## UI-02 主壳、平台导航和顶部菜单

- **入口与行为：** 左侧 Logo/版本号；固定“应用中心”“24小时客服”；其下只展示已经添加实例的平台，聚合角标；底部 AI 小助手图标。平台可拖动排序，溢出时出现上下箭头；点击平台调用 `updateCurrentApp(type)` 并进入 `appview`。左侧折叠按钮切换外层平台导航容器的`is-fold` class；该容器是`.content_sidebar[data-v-dd9b96e0]`，静态CSS分别声明width 220px与105px。这是组件类状态及声明值，不是prop默认尺寸，也不是最终运行测量，不能用它解释截图约56px的窄图标栏。竖版账号列是另一个容器，见UI-03。
- **顶部菜单：** 依次“重启软件”“刷新服务器”“设置”“充值”“个人中心”，右侧窗口控制。重启先尝试 `clearCache`，不论成功与否约 1 秒后发 `relaunch`；不是 UI 文案意义上的纯重新挂载。“刷新服务器”、充值/会员入口属取消范围；“设置”、本地重启、版本显示、窗口控制仍保留。客服为外部链接，地址可被云资料替换；不能把固定兜底地址当当前有效客服。
- **状态/默认值/持久化：** 平台列表由 appList 去重产生，不是 22 个固定常驻按钮；排序保存到 `CHAT_SORT_CACHE-${userId}`。侧栏折叠是组件 ref，默认展开，未见该 ref 写入持久化。
- **依赖：** 版本/重启/窗口控制使用 Electron bridge；客服与 AI 本身是外部/远程依赖。**证据/级别：** E-SHELL D@14117–36474，E-STORE O@393000–397320。**S**。未知：各链接当前可用性及最终远程品牌覆盖。

## UI-03 横向/竖向账号排版与折叠

- **入口与行为：** SET-04 的 `tagSetting=0` 横版、`1` 竖版。横版账号条在工作区上方，带新增按钮、展开/收起与页签数；滚轮把 deltaY 加到水平 scrollLeft。默认 `he=true` 使用单行 `.fold`（flex/overflow）；点“展开”切为可换行账号条。竖版是平台侧栏右侧的账号/分组列，支持组折叠、列压缩、上下滚动、页签计数和组内新增。
- **状态/默认值/持久化：** `tagSetting` 默认 0，来自持久化 config；页面在 setup 时读取，提示重启生效。横版展开、竖版压缩、单组 collapsed 均是 ref/DOM class，未见持久化。账号次序和组次序分别持久化，详见 ACC-07/08。竖版账号列对应`.webview-side-header[data-v-629fe0ad]`，其width/flex-basis声明210px，压缩class `verticalOpenApp`声明105px；它与UI-02的平台导航外层不是同一元素，105px相同不能据此混用。
- **依赖：** 本地 store、Sortable、CSS；Signal 占位随容器 resize 调整。**证据/级别：** E-WORK O@162617–166000、170675–171800、172910–182200；E-CSS @51819–52140、53683–54250、55692。**S**。未知：未验证各窗口宽度下的实际溢出与 DPI 视觉效果。

## UI-04 账号上下文菜单及目标范围

右键账号记录弹出手动定位菜单。刷新窗口、修改窗口、日志目录、显隐译文、缩放只在目标是当前账号时展示；关闭会话、关闭窗口可作用于非当前账号。菜单还包括回到主页、刷新全部窗口、关闭全部窗口、查看窗口 IP、后退/前进；Dev Tools 仅在内部 `odt` 状态开启时出现。Signal 类型过滤回主页、批量刷新、查看 IP、历史导航、缩放；不能因为它没有 webview 导航而删除其开关/编辑能力。

| 操作 | 静态行为与状态 | 限制/未知 |
| --- | --- | --- |
| 刷新窗口 | 普通平台先 `isOff=true` 再 nextTick `false`，重建 webview；TelegramZ 的特殊分支解绑 service worker 后 reload | 静态记录原分支，不在分析期间执行；普通页面刷新不属于已取消的清理 worker |
| 关闭会话 | ACC-05，只设置 isOff、清未读并保存 | 保留账号，不等于 removeApp |
| 关闭窗口 | ACC-06，确认后 removeApp | 未见此 renderer 分支清除 partition Cookie/IndexedDB |
| 刷新全部窗口 | `useWebview.reloadAll` 查询 `webview[id^=appId.split('-')[0]]` 后 reload | 以 ID 前缀选择，包含被挂载页面；不能直接承诺“全部存储账号” |
| 关闭全部窗口 | 文案按当前平台提示；确认后 `useWebview.closeAll` 遍历当前 type 的 webview DOM 并 removeApp | 普通平台已关闭或尚未挂载实例没有 DOM，可能留在列表；Signal 分支另遍历 appList 删除该类型。UI 意图与实现范围须区分 |
| 回到主页 | webview src 写为账号原 url + `?` + Date.now | 不是容器应用中心，也不是浏览器历史首页 |
| 查看窗口 IP | guest 导航至 `https://whatismyipaddress.com` | 原实现使用 currentAppId，不是所有情况下都使用右键目标；会离开聊天页且依赖网络 |
| 后退/前进 | 按右键目标 webview 调 goBack/goForward | 未见 canGoBack/canGoForward 的禁用逻辑 |
| 显隐译文 | guest 中切换 `#shw` style，隐藏 `.hg-translate` | 临时 DOM 状态，未见持久化 |
| 日志目录 | 尝试 guest `hgSendWebviewLogs()` 后 openLogDir | 需主进程/guest 实现；异常被 catch，不能声称一定成功导出 |
| 缩放 | 每次 ±10%，10%–200%，重置 100；更新 guest factor 与账号 zoomLevel | 此项确实写 CURRENT_APP 与 APP_LIST；Signal 无该菜单 |

**证据/级别：** E-WORK O@162909、166737–170675；E-ACTIONS 原 O@9549、9953，对应 D@6774、7032；E-STORE O@400300；E-GUEST O@53500 的 lazy/isOff 条件。菜单与实现 **S**，未挂载批量范围影响为 **I**；没有操作运行验证。

## UI-05 翻译快捷条的完整控件与共享边界

- **入口：** 账号条工具图标，默认 `a='TranslateSetting'` 展开，再点收起；位于账号栏之后、webview 之前，是顶部两行表格，不是固定右侧栏。四列宽 30%/25%/25%/20%。
- **控件顺序：** 第一行发送翻译勾选＋对方语言、字体颜色、字号、群组翻译；第二行接收翻译勾选＋我的语言、翻译通道/模型、翻译服务器、禁止发中文。Chrome/custom-app 时整个表单 disabled。
- **状态：** sendTo 是发送目标且同步 msgFrom；msgTo 是接收目标且同步 sendFrom。切换通道通过语言映射 ID 转换四项语言码，不能直接沿用各服务的字符串代码。选择 GPT 模型时 `switchType=CHATGPT` 且记录 gptModel，选其他通道删除 gptModel。无效语言 fallback 恢复默认；服务器 fallback 调延时探测选择。
- **持久化：** 字号/颜色通过 `setSameChatShareConfig(currentApp.name,{fontSize,fontColor})` 跨同名平台实例共享；服务器通过 `setServerUrl` 写**全局** SERVER_URL，guest 使用 g_serverUrl。其他项更新 CURRENT_APP/工作态，经 guest 配置回传同步；不能把所有快捷项都描述为立即写 APP_LIST。展开状态是 ref，无持久化证据。
- **确认：** 开群组翻译提示当前群/频道都会自动翻译并消耗大量字符；确认后提交，取消恢复 false；关闭直接提交。弹层显示时暂隐藏原生 Signal 浮窗。
- **依赖/证据/级别：** 语言/通道/模型/服务器列表原来依赖云配置；本地配置与第三方真实翻译分开验收。E-QUICK、E-STORE O@396504、E-GUEST O@55000–55900。**S**。未知：云列表可用性、guest 适配对全部平台的实际效果、各聊天对象最终持久化详见消息规格。

## UI-06 原资源、主题、字体与几何标准

| 项目 | 原包静态标准 | 证据 |
| --- | --- | --- |
| 顶层字体 | `#app{font-family:Avenir,Helvetica,Arial,sans-serif}`；全局 reset，默认禁止选中文字 | E-CSS @16、@1300 附近；没有证据说明 Windows 必有 Avenir，实际 fallback 字形待运行确认 |
| 主色/主题 | light 默认：背景白、次级 #f5f5f5、正文 #333、主色 #47beb9；dark：背景 #1f1f1f、次级 #000、正文白、头部/卡片 #2a2a2a，主色变量仍 #47beb9 | E-CSS @2103、2954；主 renderer 原 O@482000–483800 的组件 override 对 dark 控件使用 #36ad6a，不能只抄一套 token |
| 平台侧栏声明值 | 外层`.content_sidebar[data-v-dd9b96e0]` width220；同元素`.is-fold` width105；其子sidebar_bg另有margin右/下10、padding左右20、圆角10，折叠局部覆盖margin-right20/padding0。不是最终可见图标栏实测宽度 | E-CSS @28111、28271、33374、33428；与截图约56px不吻合，见UI-07 |
| 固定导航/头栏声明值 | 固定导航width160/height48、间距8、圆角6、文字14；MainHeader的`.home_header[data-v-faa24e44]` height44、左右padding20、可拖动区域；外层`.nav-box[data-v-dd9b96e0]`另声明height44 | E-CSS @28921、24527、35186；不是截图约30px顶栏的实测结论 |
| 工作区 | content_comp有20px padding；聊天容器flex | E-CSS @35824、@49700附近；局部主题覆盖后最终色级联未运行测量 |
| 横向账号标签 | 高40、左右padding6、圆角10、margin 4px 6px 4px 0，背景#282828 | E-CSS @50054；主题覆盖需一并保留 |
| 竖向账号列声明值 | `.webview-side-header[data-v-629fe0ad]` width/flex-basis210，padding45px 15px 0 0；同元素`.verticalOpenApp` width/flex-basis105，padding45px 10px 0 0；账号min-height45、padding8px 6px、下距14、圆角10。此列在平台导航右侧，不是截图窄图标栏的同义名称 | E-CSS @53683、54111、55766 |
| 应用中心 | 卡片160×160、右18下30、圆角10、内边30、文字16；内部图标容器64×64 | E-CSS @65944及其后 app-logo 规则 |
| 新增/编辑弹窗 | card宽1000、圆角30、边框2px rgba(255,255,255,.15)；头部padding30px 50px；表单label110px右对齐 | E-FORM D@83600起；E-CSS @1200附近 |
| 翻译字体 | 默认16px、#18A058；字号列表10至29（20项，含端点）；色板白/#18A058/#2080F0/#F0A020/rgba(208,48,80,1)，还有颜色选择器 | E-DEFAULT、E-FORM O@136644 / D@71704；这是译文样式，不是整个应用字体设置 |
| 图标与图片 | appIcon 从包内22项 base64 PNG映射；SVG符号集承载 add、arrows、close、reload、minimize/maximize、more、move-tag、open/remove-session等；Logo、login背景、add-group、hover-website、favicon、message.wav | 主renderer原O@73229附近的symbol sprite与O@552806–553950 appIcon；现存 `renderer-assets/`、`renderer-icons.svg` 仅复用已提取产物，不重新生成 |

**级别：S**（CSS/代码/资产存在，仅确认声明）。以上尺寸没有经过原版computed style或像素测量。未知：用户截图版本、缩放、DPI、操作系统字体fallback、CSS级联/外部覆盖后的像素结果。截图不能替代缺失的函数证据；CSS也不能证明某张截图来自本包。

## UI-07 窗口控制与原版额外提示

- **截图与静态结构冲突：** 主任务记录用户原截图约56px窄图标栏、30px顶栏；包内外层平台导航width声明220/105px，MainHeader/nav-box height声明44px；另有独立账号列210/105px。复核`style.27e721d7.css`内所有相关选择器，未见把这些容器改成56px/30px的后续声明，也未见`@media`规则。该限定搜索只说明这份CSS没有发现相应尺寸覆盖，不能排除其他来源样式、不同包版本、视觉测量口径或运行缩放。两组尺寸目前不能对齐；不以比例反推DPI、不把截图窄栏等同is-fold、不把账号列和平台栏互换，也不宣称静态值就是原版最终渲染尺寸。
- **入口/行为：** 标题栏有最小化、最大化、关闭，均发 `handleWindow`；登录页隐藏最大化。内部 odt 开启才显示控制台图标。原始 Electron 版本迁移有警告：21系且出现 `electronIsNewVersion` 标记时提示已登录聊天应用可能退出，等待60秒才允许继续；这是特定包/运行版本条件，不是本地重建必须无条件展示的产品流程。
- **状态/持久化：** 窗口关闭行为由 SET-02 的 clientCloseType 决定；迁移标记在 localStorage，不是截图默认状态。**依赖：** 主进程 handleWindow；版本警告依赖 process.versions.electron。
- **证据/级别：** `index.71fe7e1e.js` 原O@2411、同名解码L1 D@2099 `WindowCtrl`；E-PARTITION；E-SHELL D@23200–26500。**S**。未知：当前 Windows 任务栏/托盘实际效果，本轮没有操作系统 UI 验证。

## ACC-01 平台目录与新增流程

- **入口/行为：** 应用中心卡片或工作区新增按钮；竖版可在指定组新增。检查当前 type 实例数达到100时显示“单应用上限为100个”，不打开弹窗；否则预填 name、showName、type，以“新增 平台名”打开 AppSettingModal，保存后进入工作区并选择新实例。
- **状态/持久化：** appId=`name-nanoid()`，不以显示名称做唯一键。目录元数据与表单合并，append到 APP_LIST；平台排序 child追加appId；目标分组 apps 前插；若平台首次出现，创建平台排序与default组。CURRENT_APP/CURRENT_APP_ID同步。默认组名是数据键 `default`，展示文案经本地化。
- **目录（22项，顺序来自 US）：** WhatsApp纯净版/`whatsapp-pure`、WhatsApp/`whatsapp`、Signal/`signal`、TelegramZ/`telegram-z`、TelegramK/`telegram-k`、Line/`line`、Line_Biz/`line-business`、Messenger/`messenger`、Instagram/`instagram`、Facebook/`facebook`、FB_Biz/`facebook-business`、Max/`max`、Zalo/`zalo`、Twitter/`twitter`、GoogleChat/`google-chat`、GoogleVoice/`google-voice`、GoogleMessages/`google-messages`、Snapchat/`snapchat`、Tiktok/`tiktok`、Zoom/`zoom`、Teams/`skype`、Chrome/`custom-app`。Teams的内部type仍为skype；不能按显示名重命名持久化type。Chrome url默认空；Signal目录url是Signal.exe；Line是包内扩展URL，其余为平台网页。
- **依赖/证据/级别：** E-HOME，E-DEFAULT，E-WORK O@166000–166737，E-STORE O@397320。表单/存储 **S**，第三方服务当前登录兼容性 **U**。这里的“账号”是本地聊天实例，不是已取消的原厂会员账号。

## ACC-02 新实例默认配置与保存范围

- **默认值：** zoomLevel=100；fontSize=16；fontColor=#18A058；openSend/openMsg=true；isGroup/openProxy/isOff/openCounter=false；prohibitSendZh=true；host/port/huser/hpwd为空。初始语言“我的中文/对方英文”，但具体码随原套餐适配：有道 zh-CHS/en、DeepL ZH/EN-US、其余 zh-CN/en。sendFrom=msgTo，msgFrom=sendTo。switchType原来跟套餐/试用分支，GPT模型取列表首项；不应把原会员状态继续作为本地新增的前提。
- **状态/持久化：** `translateServe` 默认来自 config，但弹窗打开会用当前全局 serverUrl覆盖；编辑也会覆盖。字号/颜色可继承同平台共享配置。读 APP_LIST 时补 zoomLevel100、prohibitSendZh=true，并把两个来源语言重新规范化。**没有证据说明 protocal 有默认 http**，开启代理时由校验要求选择。
- **依赖/证据/级别：** E-DEFAULT O@387744；E-STORE O@391655；E-FORM D@77500–78500。**S**。未知：离线重建的翻译通道/语言来源是待实现设计选择，不能冒充原静态默认值。

## ACC-03 新增/编辑弹窗、校验与保存

- **入口/行为：** E-FORM同一组件处理新增与编辑；必填窗口名。非custom显示翻译服务器、发送/接收开关、对方/我的语言、通道、群组、禁止中文、字号/颜色；custom改为网页地址与UA，并隐藏这些翻译项。开启独立代理才显示协议、主机、端口、可选账号/密码与自动解析输入。原计数器仅whatsapp/line/telegram-z显示且编辑时禁改，已取消。
- **校验/状态：** 定义必填showName/url/translateServe/四语言/fontSize/fontColor/protocal/host/port/workOrder规则，由已挂载form item触发；不能把隐藏字段也一律当用户必填。表单打开合并默认值/原始账号/同平台共享；关闭重置formModel为空。语言列表尚在获取时保存按钮disabled。代理凭据保存前trim；普通窗口名并没有同样的自动trim或唯一名校验。
- **编辑保存：** 从 `getAppOrigin(currentAppId)` 读取，不新建appId；调用 `setCurrentApp(model,true)`，落 APP_LIST。字号/颜色/服务器通过旧表单 `setSameChatShareConfig` 一并写共享对象；快捷条的共享字段更窄，不能混为同一实现。URL/代理变化由guest同步或重载处理；跨平台编辑入口被菜单限制到当前账号。
- **依赖/证据/级别：** E-FORM D@72861、77700–82300、83500–95743；E-STORE O@399444–400300；E-WORK O@168883。**S**。未知：错误URL的异常处理、所有平台guest响应以及edit修改URL的实际重载效果；未运行验证。

## ACC-04 平台/账号切换、保活与隔离

- **入口/行为：** 点平台恢复该type最后页签；缓存无对应appId则选第一个实例；平台无实例时回退其他平台，全部空时回应用中心。点账号调用setCurrentApp；记录 appId 与当前配置，设置lazy标记。已访问webview可留后台；did-finish-load触发lazyLoadWebview继续逐个准备实例，并非永远只挂载当前一个。
- **状态/持久化：** 用户隔离键有 APP_LIST、CURRENT_APP、CURRENT_APP_ID、CURRENT_MENU_TYPE、CHAT_SORT_CACHE、CHAT_SORT_GROUP_CACHE、SAME_CHAT_SHARE_CONFIG，后缀`${userId}`。平台最后页签 `hg-current-tab-cache` 是独立全局对象（按type），未加userId；不要假称所有缓存都用户隔离。每实例 partition=`persist:webview-page-${appId}`，持久会话隔离是代码设计，不是第三方登录保持的运行结果。
- **依赖/证据/级别：** E-ACTIONS D@876–2700；E-STORE O@388800–390000、399649、400617；E-GUEST O@52900–54100；E-PARTITION。**S**。未知：guest登录有效期、跨版本会话迁移、系统退出后的真实保存结果。

## ACC-05 关闭会话与重开

- **入口/行为：** 右键“关闭会话”无二次确认，设置isOff=true、清该实例未读并写 APP_LIST；WebviewPage的 `lazy && !isOff` 条件不再挂载内容。账号标签留下isOff状态与“打开会话/关闭该窗口”操作；当前内容显示“该窗口会话已关闭，您可以重新打开会话或关闭窗口”。
- **重开：** 在标签层打开会设置false、选择该账号、持久化；内容占位中的打开按钮只设false并持久化（当前页面已处于该账号）。会话ID与partition不改。
- **状态/默认值/持久化：** isOff默认false；此动作与窗口删除严格区分。**依赖/证据/级别：** E-WORK O@170497、170810；E-GUEST O@53500、66800–68500。**S**。未知：各原生/网页平台停止资源的具体时点，不能称此按钮清除了登录态。

## ACC-06 删除实例、最后账号回退和批量范围

- **入口/行为：** 标签关闭按钮、右键“关闭窗口”、已闭会话占位；先弹“确定关闭当前聊天窗口？”确认，取消保留。确认removeApp；删当前平台最后实例时移除平台排序项并压缩后续index，再回退可用账号/首页。
- **状态/持久化：** 删除APP_LIST记录、平台排序child、分组appId与未读；Signal另发原生delete。 renderer中没有普通webview partition清理调用，因此删除窗口与“退出第三方账号/抹除会话文件”不能画等号。原工单释放分支已取消，不能残留成必要删除条件。
- **依赖/证据/级别：** E-STORE O@397991–399444；E-WORK O@165500–166200、168883；E-ACTIONS。**S**。未知：主进程是否另清会话资料、批量删除未挂载实例的范围（见UI-04），需要实现时明确产品语义，不能用不完整原行为假成功。

## ACC-07 分组新建、重命名、删除与折叠

- **入口/行为：** 仅竖版有新增分组与组操作；group header点击切collapsed；header显示实例数，`+`在该组新增账号。default组不显示改名/删除菜单；压缩列也隐藏组菜单。分组对话框400px、确定/取消、输入最多10字符；空白名、超过10、等于本地化后的“default”提示错误；重名提示“分组名称已存在”。
- **状态/持久化：** cache结构`{[type]:[{group,apps:[appId]}]}`。新组unshift；重命名只改group名，保留apps；删组确认提示“分组中的窗口将移动到默认分组”，执行apps追加至default后删除组。未分组appId在读取时归并default并回写；组折叠仅DOM class，不持久化。trim用于空值/保留名检查，实际存储仍用输入原值；重复名比较严格，不自动标准化两侧空白。
- **依赖/证据/级别：** E-WORK O@160666–162200、174000–175800；E-STORE O@394000–396504。**S**。未知：异常缓存缺失default时 `removeAppNavGroup` 的索引回退存在边界风险；不宣称任意损坏缓存可恢复。

## ACC-08 平台、组与实例排序和多选拖动

- **入口/行为：** 左平台列表拖动调updateSortAppList；横版拖账号logo改平台child顺序；竖版组间拖动改组顺序；组内账号logo既是拖柄也可点击多选一起拖，支持跨组移动。Sortable多选插件已挂载，selectedClass=selected、forceFallback、fallbackTolerance4。
- **状态/持久化：** `CHAT_SORT_CACHE-${userId}`为`{[type]:{index,child:[appId]}}`；组排序独立写`CHAT_SORT_GROUP_CACHE-${userId}`。多选拖动按原分组收集选中项，移除来源后插到目标newIndex；横版顺序与竖版分组顺序是两套数据，不能承诺切换布局后完全相同顺序。首次历史迁移SORTED/GROUPED会补缓存。
- **依赖/证据/级别：** E-SHELL D@22400–23000；E-WORK O@163800–165300、176000；E-STORE O@390000–396504。**S**。未知：拖动键盘修饰/跨屏DPI实际手感未验证；不能只看库代码就承诺所有平台触屏行为。

## ACC-09 未读、声音、系统通知与聚合角标

- **入口/行为：** guest `updateUnreadCount` 输入数量；store按appId记录、按type聚合、全量求和。平台角标最大显示99；工作区watch总量调用setAppBadge。数量增加且>0、未免打扰、非独立Signal且页面未处错误隐藏态时，才进入声音/通知分支。点系统通知会切到相应账号并focus窗口。关闭会话/删除显式清该实例未读。
- **状态/持久化：** noticeList为内存态，不见localStorage保存；messageSound默认true，messageNotice默认1；免打扰另存OPEN_DISTURB。
- **实现偏差：** renderer原条件是`Q.messageSound&&play(); 0===Q.messageNotice || 1===Q.messageSound&&!document.hasFocus()`。后台分支读取了messageSound而不是messageNotice，并严格比较数字1；默认声音是布尔true，所以不能据“后台通知”文案声称该分支有效。messageNotice=2还被传给guest的g_notificationDisable；具体guest另见消息规格。
- **依赖/证据/级别：** E-GUEST O@60350–60860；E-STORE O@401019；E-SHELL D@29900–30600；E-WORK O@165200附近。**S**（含偏差）。未知：系统通知权限、平台真实未读同步与后台提醒；本轮没有运行验证。

## ACC-10 自定义网页与代理表单

- **入口/行为：** Chrome卡片新增custom-app，必填网页地址；UA选默认空值/Chrome/Firefox。新增时未以http开头就加https://，从域名生成`/favicon.ico`；图标失败会清ico回退通用图标。自定义平台不启用翻译快捷表单，使用本地custom-app.js preload。实际Webview UA优先账号userAgent，其次平台目录userAgent，再空串；custom目录带Firefox UA，因此表单“默认”空值会回退目录Firefox，不能据文案认定是Electron原生UA。另有guest `setUserAgent`消息强制设gvUserAgent（Chrome/106），需与普通属性路径区分。
- **代理：** http/https/socks5；开关默认false。填写协议/主机/端口，可选账号/密码；提供“自动解析拆分 协议://主机:端口:账号:密码”。实际是split('://')再split(':')，**不是标准代理URI解析器**，不能承诺`user:pass@host:port`、IPv6和含冒号密码均正确。代理参数变化且openProxy为真时保存前弹检测进度，调用checkProxyAvailable；成功显示IP/国家及“用于基于IP指纹”，失败可选择继续当前代理或取消。未改变凭据仅打开开关不一定触发这段检测。
- **状态/持久化：** 自定义URL/UA/ico及代理随实例保存，partition不变；代理测试结果是否生成完整指纹由bridge后续实现决定，单凭提示文案不能确证。编辑URL分支在复制model前后更新ico/UA的顺序与新增不同，应作为复核风险，不据此承诺编辑UA已正确落盘。
- **依赖/证据/级别：** E-FORM O@140491、142743、143127、148460 / D@74262、75463、75662、78825–82300；E-GUEST O@53100–54000、59279、65336、68915；主renderer原O@582404 getAppByJson和583403 gvUserAgent。**S**。未知：代理真实连通、认证、IP查询/指纹服务与custom URL异常处理。

## SET-01 设置入口、保存、即时与重启生效边界

- **入口/行为：** 顶栏“设置”进入设置页；默认tab=`setting`，另有“关于 Free”。页面读getConfigData作为reactive模型；保存校验后setConfigData(JSON字符串)，提示“保存成功，重启后生效”，通知含“立即重启”动作、约3秒。
- **状态/持久化：** config由electron-store合并写入（G.set），不是简单替换整个用户资料。保存同时更新user store中的pauseTransFromSelf、transOldHistoryFlag、tgChinese，guest有watch同步这些值；主题和语言另有即时路径，见SET-05。不能把所有项都描述为纯即时或全部只能重启生效。
- **默认值含义：** 下表是config**初次创建/缺键**的defaults，已有设置覆盖它们，不是用户机器当前实值。本轮未读真实config。
- **依赖/证据/级别：** E-SET D@77638–79800；E-CONFIG L60–79。**S**。未知：写盘失败的最终反馈（renderer没有等待保存回执），原版本差异配置迁移。

## SET-02 启动、任务栏/托盘、关闭与硬件加速

| 字段 | UI / 可选值 | 原默认 | 状态/依赖 |
| --- | --- | --- | --- |
| isStartupMinimize | 启动后最小化，开关 | false | config保存；启动窗口行为需主进程验证 |
| autoLaunch | 自动启动，开关 | true | config；系统登录自启能力属主进程/OS |
| clientShowType | 1任务栏 / 2系统托盘 / 3二者 | 1 | config；不是只提供“托盘开关” |
| clientCloseType | 1最小化系统 / 2退出系统 | 1 | config；影响标题栏关闭按钮 |
| disableHardPerf | 禁用硬件加速，开关 | false | config；需重启与主进程参数才生效 |

**入口：** 全局设置。**证据/级别：** E-SET D@80100–82000、@85400；主renderer原O@383450–384500的枚举/选项；E-CONFIG。**S**。未知：本轮未验证OS自启注册、托盘与GPU实际状态。

## SET-03 翻译与聊天偏好

| 字段 | UI含义 / 选项 | 原默认 | 依赖与确认边界 |
| --- | --- | --- | --- |
| pauseTransFromSelf | 关闭发送翻译时：true手动翻译成中文 / false自动翻译成中文 | true | 保存后user store同步；自动转换使用翻译服务 |
| transOldHistoryFlag | 历史消息：false手动 / true自动 | false | 提示原计费“字符只扣一次、翻看多消耗多”；该计费不能转成本地门禁 |
| dblInputStyle | 双消息输入框风格 | false | 提示输入到新增框，第一次回车翻译至原框、再次回车发送；具体guest操作另验；GoogleChat代码强制启用额外框 |
| autoTransVoice | 自动翻译语音 | true | guest收到g_cfg_autoTransVoice；不是本地语音引擎已存在的证明 |
| transConfirm | 开启翻译二次确认 | true | guest收到inject_transConfirm |
| removeEndpoint | 去掉译文末尾的句号 | false | guest收到g_cfg_removeEndpoint；不能理解为删除全部标点 |
| tgChinese | TG K版汉化，开/关 | false | 保存后user store同步；平台适配另验 |
| wsArchive | Whatsapp归档消息提示，开/关 | true | guest收到g_cfg_wsArchive |

**入口/持久化：** 全局设置→保存config；特定三项即时store同步见SET-01。**证据/级别：** E-SET D@82200–90600；E-GUEST O@57200–58400、@54900–56300；E-CONFIG。**S**（控件/参数传递），端到端效果 **U**。翻译云调用取消/替换不授权删除这些本地偏好。

## SET-04 排版与通知设置

- **tagSetting：** 0横版/1竖版，默认0；config保存，布局在setup读取，详UI-03。
- **messageSound：** true开启/false关闭，默认true；**messageNotice：** 0总是通知/1后台通知/2关闭，默认1。界面均为radio；实际通知条件偏差见ACC-09，不能仅据默认值认为后台通知可用。
- **入口/持久化/依赖：** 全局设置、config；原生Notification/应用badge、音频message.wav及guest未读输入。**证据/级别：** E-SET D@88031–91973；E-CONFIG；E-GUEST O@60350。**S**，真实通知行为未验证。

## SET-05 主题、应用语言与字体

- **入口/行为：** 主题light亮色/dark暗色，默认light。修改主题watch立刻setTheme；setTheme不仅更新DOM root class，还立即读旧config并写回theme，因此无需点“保存”就可能持久化。语言下拉为简体中文zh-CN、English en-US、Tiếng Việt vi；默认zh-CN。on-update立即setLocale，且模型locale改变；最终config由保存路径持久化。
- **字体：** 设置页没有独立应用字体家族选择器；UI字体来自CSS系统fallback，译文字号/颜色见UI-06/05。不能把译文设置描述成“全局字体管理”。
- **依赖/证据/级别：** E-SET D@78200、93400–95100；主renderer原O@383867语言列表、O@481811主题store；E-CSS。**S**。未知：locale初始化与翻译资源缺项时的fallback完整性、所有弹层在切主题后的最终级联。

## SET-06 Signal窗口模式与AI小助手

- **入口/选项：** Signal embed嵌入/float悬浮/split独立，默认embed；AI helperStyle=0官方/1Free，默认0。AI左栏按钮读取config，openWin(`/gpt-helper/${helperStyle===1?'local':'index'}`,{cache:true,reload:true})；不能把“local”路由名等同离线模型。
- **状态/持久化：** 两项保存config；原生Signal在切账号、切菜单、resize时同步bridge，打开表单/菜单会暂隐藏。AI历史的本地部分与真实问答服务分开，详消息规格。
- **依赖/证据/级别：** E-SET D@91973–93600；E-SHELL D@21540；E-WORK O@171600–172600。**S**。未知：原生三模式真实窗口管理、官方AI站点当前可用性、Free助手后端。

## SET-07 清空翻译数据与重启

- **入口/行为：** 全局设置“清除数据”行→“清空数据”按钮→确认文案“这将删除聊天中的翻译数据，是否确定清空？”。确认调fileStorageClear，成功提示清除成功并relaunch，失败提示清除失败。
- **状态/依赖：** 不是从这个renderer函数删除APP_LIST、partition或整个账号；实际文件范围必须由主进程fileStorageClear实现认定，不能把“清空数据”扩大成删除真实聊天。该本地功能不等于已取消的清理worker。函数把loading ref设true，但按钮未绑定此ref且catch未reset，不能声称有完整的禁重入UI。
- **证据/级别：** E-SET D@79500–79800、83000–83800；E-ABOUT D@72907–74700桥定义。**S**（调用/提示）；真实清理范围及删除结果由系统规格补充，当前没有执行。

## SET-08 关于、日志与被取消的历史更新入口

- **入口/行为：** 设置第二tab“关于 Free”，底部当前版本；关于卡有Logo、使用版本选择器、检测出新版本时的立即更新、日志目录。使用版本选项来自useAutoUpdate；点击更新是skipOuterLink(aboutInfo.webSite)，不是renderer直接安装。onMounted会触发clientUpdater。
- **状态/边界：** 日志目录与版本展示属本地保留；原厂更新/服务器分配更新、会员充值等远程链路已经取消，应在主规格逐一映射，不要保留会触网的原版挂载副作用。不能因此删掉整个设置或关于页本地内容。
- **依赖/证据/级别：** E-ABOUT D@74783–77600、95372–97080；E-SHELL D@14117。**S**。未知：替代更新策略由主规格决定，当前不宣称自动更新可用。

## 从规格推导的复现验收路径（尚未执行）

1. 应用中心新增普通平台实例→默认showName→改名称→保存→选中新账号→重启后同appId/配置与partition仍可定位；同平台第二账号不会共享登录会话。
2. 平台切换恢复最后页签→横版展开/收起→切竖版→新增/重命名分组→单选/多选跨组拖动→删除组后实例仍在default；重启核对两套排序。
3. 关闭会话后实例/排序仍在、内容显示关闭态→打开会话恢复原appId；删除实例有确认、取消无删除、最后一个移除平台导航。批量删除需显式覆盖已关闭/尚未挂载账号并验证目标范围，不能只看菜单文案。
4. 改对方/我的语言验证双向来源码联动；改字号颜色核对同平台共享；改服务器核对全局范围；群组开关取消恢复false；custom快捷表单禁用。
5. 新增custom URL/UA/图标失败回退；代理字段显隐、必填、解析、测试失败继续与取消；不使用真实账号/真实代理凭据进行规格验收。
6. 设置保存与重启生效分项验收；主题即时持久化、三种应用语言、0/1/2通知意图与实现修复分别记录。清空翻译数据只在已确认隔离的测试环境验证目标文件范围。
7. 同时核对原CSS尺度与用户截图：固定截图输入窗口尺寸、DPI、系统字体、主题与布局后才能比较；不得将新实现截图称为原版运行截图。

## 模块完整性检查与主规格整合事项

| 模块 | 静态核对状态 | 仍需整合/验证 |
| --- | --- | --- |
| 路由/布局/导航/顶部栏 | 已核入口与挂载 | 取消原厂门禁/云挂载副作用；lockScreen无本表路由 |
| 22平台目录/新增/编辑 | 已核默认、校验、保存 | 真实平台/原生Signal兼容；custom编辑分支风险 |
| 关闭/重开/删除/回退 | 已核store与DOM条件 | 删除partition策略、批量未挂载实例范围 |
| 两种排版/分组/排序/多选 | 已核数据结构与事件 | 真实拖动、溢出、DPI、异常default缓存 |
| 翻译快捷条/样式共享 | 已核字段与状态范围 | guest按聊天对象持久化、实际翻译/语音/汉化 |
| 通知/未读/badge | 已核原条件及偏差 | 修复后台分支时应声明偏差，不能称原行为已通过 |
| 全局设置/default/config | 已核renderer＋main默认 | OS启动/托盘/GPU行为、存储错误反馈 |
| 主题/字体/图标/CSS | 已核原资产与规则，仅声明值 | 截图约56/30与包内平台栏220/105、顶栏44冲突；版本/DPI/模式/最终级联未决，不能视作同模式 |
| 已取消云功能 | 已识别入口与依赖 | 不让计费/工单/更新条件阻塞其余本地工作流 |

供主Agent整合的关键发现：

- 平台type与显示名不等同（Teams=skype），账号主键是appId，不能按窗口名称合并会话。
- 快捷字号/颜色是同平台name共享；服务器是全局SERVER_URL；不能统一描述为每账号独立设置。
- “关闭全部”在原webview实现按DOM枚举，与全部APP_LIST记录存在差距；“关闭会话”只持久化isOff，不删除账号。
- 后台通知条件误用messageSound并与数字1比较，和UI文案/默认布尔值不一致。
- 代理粘贴是专用冒号分割格式；对标准URI、IPv6、特殊字符的支持没有证据。
- 主题选择已即时写config，语言有即时显示路径；整体“保存后重启”提示不能掩盖这些分项差异。
- 原包平台导航、账号列、顶栏、工作区、弹窗、顶部快捷条有明确静态选择器与组件证据；平台导航220/105、账号列210/105、顶栏44都是CSS声明，不是最终运行尺寸。用户截图约56px窄图标栏/30px顶栏与此不吻合；截图版本、DPI、模式和最终级联未决，应保留冲突，禁止将其强说成同一种模式。


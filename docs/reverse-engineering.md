# Free 2.4.48 静态逆向与复现范围

结论：这是 Electron/Vue 多平台、多账号聊天与翻译工作台。客户端持久化会话、组织应用和分组、设置代理、注入平台消息适配脚本，并向原厂后台请求翻译、AI、套餐和服务器资料。安装包足以重建客户端核心，不能恢复未随包交付的服务端。

## 样本身份与过程

| 样本 | SHA-256 |
| --- | --- |
| `D:\Free_2.4.48_x64.exe`（159,682,325 字节） | `def2bbccab48782c8ea6765220aded8360445ec58d87cc72e8067b71812cc42f` |
| `resources/app.asar`（143,160,696 字节） | `be70940998744683c7e4d9ffc8ccfe0f9e82a434174b20f5a775ffce911070a4` |
| `dist-electron/main/index.js`（997,224 字节） | `b854497e4325fcf88b9f8c0eefbc7f14ce9bb73979d6868a768eb9d6375f100d` |

1. REA `open_binary` 识别安装器为 PE/x86；文件版本是 2.4.48。7-Zip 进一步确证它是 NSIS 安装器，承载 `app-64.7z`，并非直接把安装器当业务程序反编译。
2. 只做静态解包，保留原文件；从 ASAR 提取出 package.json、Vue 渲染端、Electron 主进程、原生模块和平台脚本。
3. REA 对完整 ASAR 的 JavaScript 图分析首次超过客户端 300 秒等待限制；收尾时从账本发现其后台已完成并留存记录。通过导出后完整 JSON 解析读取摘要：10,622 个相关文件、读取64,293,534字节文本、10,049个JS解析、13项解析失败、6,528,945个AST节点、23,462项提取发现。整体覆盖为 partial，语义覆盖 partial/truncated，不能按全量成功宣称完全恢复。由于限制/未知列表很大，MCP摘要本身仍超过传输预算；缩减后的可读摘要为 `evidence/analysis/rea-whole-summary.json`。
4. 改为对 4 个原始关键模块做焦点分析，45,887 字节，REA 解析 10,264 个 AST 节点，4/4 文件解析成功，保留 15 个提取发现。图内仍有 2,363 项语义未知，主要来自混淆和动态表达式；这不是整个应用语义已恢复。
5. 两个独立只读子任务用 Babel/受限常量解释器处理字符串表和旋转器，进一步定位主进程、渲染器、翻译协议和存储调用。25 个解码渲染模块通过语法解析。解析器没有 eval、导入或执行原业务代码。

REA 证据：

- 安装器 PE 资源：`ev_1fd4912921a9f96a7a9f25ccf02414562e6eff18f96012a22b5cac97ca35d3a5`，资源覆盖 28 项。
- 完整ASAR的部分覆盖分析记录：`ev_0444388d0035ea0ccddbab99144b595776ec47b8b280fd3606fd0371d3926420`。记录完整留存不等于语义覆盖完整。
- 4 模块完整父记录：`ev_2897e5aeb8be0d531d90bb587d2a74031c61f823e1965564c913f7475e19e8de`。
- 摘要视图：`ev_858016506de42ca5a0d20d317d407e4b56f06c68fce0320456bd2855535399ce`。
- 证据包保存在 `evidence/rea-bundle.json`。模块原字节副本位于 `evidence/focus/`，其哈希可与 ASAR 解出的同名文件比较。

## 主要静态发现

| 问题 | 证据与结论 | 状态 |
| --- | --- | --- |
| 产品结构 | `package.json`：Electron 入口；前端为 Vue、Pinia、Vue Router、Naive UI | 已确证 |
| 页面 | 应用中心、账号工作区、登录、全局设置、会员账户、内嵌网站、AI 助手 | 已确证 |
| 多账号隔离 | `persist:webview-page-` + appId；app/config/user 等本地存储；渲染端按 userId 隔离元数据 | 已确证 |
| 平台目录 | 22 项，其中 Signal 是原生客户端、LINE 是扩展入口，其余为网页/自定义入口 | 已确证目录，未验证登录 |
| 主界面 | 主色 `#47beb9`，侧栏220px、头栏44px；可水平页签或210px垂直账号栏；翻译快捷配置位于网页顶部 | 静态 CSS 已确证，无原运行像素基线 |
| 翻译 | POST `/translator/api/commonTranslate`，原厂 token/verify 与服务地址；返回 `result.translation[0]` | 已确证协议，未请求原后台 |
| AI | 原厂 EventSource `/translator/api/chat`；历史最多100项 | 已确证客户端代码 |
| 语音 | `/translator/api/gptVoiceTranslate` 上传文件，仍依赖后台 | 已确证协议，未验证服务 |
| 注入适配 | 平台专用发送hook、消息提取、缓存、动态下载 `trans/t.min.js` | 已部分还原，当前平台兼容性未知 |
| 原生嵌入 | 子进程、WebSocket、hello.node 的窗口操作与参数加密 | 调用边界已确证，原生实现未反编译 |
| 系统清理 | security-worker 具有 Windows 服务、计划任务、注册表等清理分支 | 代码已确证，未执行；不能据此判断官方来源 |

详细定位：

- `evidence/analysis/renderer-findings.md`：路由、22个平台URL、CSS偏移、模型与前端API。
- `evidence/analysis/main-findings.txt`：主进程行为、源偏移、预加载、代理、翻译和原生边界。
- `evidence/analysis/main-locations.json`：关键字符串原始字符/字节偏移及身份。
- `evidence/analysis/renderer-decoded/`、`main-*.decoded.js`：用于阅读的静态转换结果，不能当作完整原源码。

## 复现选择

独立源码位于 `src/`，使用新的受限 IPC 与独立数据目录；复用了包内静态平台 PNG。多账号采用原生 WebContentsView 和持久 session，不采用 iframe。原厂 token、登录、计费和远程更新未接入。

已实现与缺口以 README 为准：根据用户真实截图把工作区修正为窄图标栏与多行账号标签，并接入WhatsApp/Telegram文本DOM适配及发送前确认。语音、群发、未读聚合、原生Signal嵌入仍未完整复现；原厂云端业务已按本地运行需求取消。DOM fixture通过不等于真实平台已验收，没有声称与原版完全等价。

### 新增账号弹窗与文字表现

2026-10-26复用已有解码材料，未重新全包分析、未运行原程序。`renderer-decoded/index.0d761ca2.js`的`AppSettingModal`约字符83100起，及`evidence/app/dist/style.27e721d7.css`约93300起的`data-v-d7058111`：宽1000px、左右padding50px、label110px、双列间距60px、large控件、保存按钮256×48/16px。以用户最新截图为准保持标题靠左。`renderer-decoded/index.ff5b4a48.js`约162493的NaiveUI common tokens表明正文14px、大号控件15px/40px，原CSS使用Avenir/Helvetica/Arial。当前表单据此重排，补足大号字号及文字对比度；在已读解码代码范围内未见强制DPI/缩放开关，不能据此认定原差距是GPU或Windows缩放导致。

`AppSettingModal`约78000/82000处的计数器调用`getIsAvailablePort`、`occupyPortUpload`，另链接原厂`/order`，是云端工单功能，依既定范围删除。原模型列表由云端下发，本地表单改为显示用户当前Google/API及真实模型配置。

`main-se8le.decoded.js`约11273处确证原版中文结果拦截：中文源语言且译文含中文、`prohibitSendZh`为真时阻止发送并恢复原文。本实现独立重写为显式可选的Han字符保护，范围覆盖已适配的译文/原文发送，默认关闭，边界见README。

群组开关`isGroup`及提示在`AppSettingModal`约77529处确证，`main-s3loYR.decoded.js`约135474处涉及平台内部`isGroupChat`。已读材料未建立可靠的群聊DOM判定，部分行为依赖远程适配脚本，故UI明确不可单独控制，不伪造已完成。

## 证据限制

没有运行原安装程序、原业务入口或清理 worker；没有读取用户真实账户数据、尝试原厂登录、请求原翻译后台、解密用户凭据或发送聊天消息。第三方平台、原生模块、服务端与动态远程脚本仍存在未验证部分。

单元测试和桌面测试只证明本次独立实现声明的有限行为，不构成原软件全局等价证明；没有调用 REA `verify_reconstruction` 声称等价。

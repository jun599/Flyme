# 原生 Gemini、OpenAI 与独立语音设置（2026-11-14）

本轮替代同日早先的 Gemini 兼容接口方案，仅修改源码；未升级版本、制作安装包或同步远程仓库。早先验证仍是当时版本的历史证据，不能作为本轮结果。

## 使用方式

翻译、AI 助手、语音各自选择服务、模型与凭据。OpenAI 官方地址自动为 `https://api.openai.com/v1`；Gemini 官方地址自动为 `https://generativelanguage.googleapis.com/v1beta`，官方地址只读。Google 网页翻译单独保留，无需模型、API 地址和 Key，因此隐藏这些字段。

选择官方服务后立即显示内置模型目录，无需先填 Key。填写 Key 后，离开输入框或打开下拉会查询该服务列表并按用途过滤；不在每次按键、来信或页面初始化时查询。目录不代表当前项目有权限，是否可用以测试为准。已有选择不会因查询失败被清空，也不会擅自选择另一个模型。自定义兼容服务仅为保留原有配置与用户明确选择的自定义服务，官方入口没有自定义模型输入。

先测试当前草稿，再保存生效。翻译使用固定 `Hello world`，助手使用固定 `Reply with OK.`；语音上传软件自带的 4 秒公开英语 WAV，先显示转写，再显示当前文字通道的译文。转写成功、文字翻译失败分开显示，不将一阶段成功伪装成全链路成功。测试不读取聊天内容，也不切换在线配置。失败保留草稿；编辑参数、切换服务或退出时旧结果失效。

语音识别模型独立于文字模型。文字选择 Google 时，仍可配置 Gemini 或 OpenAI 语音；识别结果交给当前聊天的文字翻译通道。新配置只有服务商及地址相同才允许复用文字 API Key，不能把 OpenAI Key 发到 Gemini，也不自动复制文字模型。禁用语音不要求服务可用；普通设置保存不强迫重测未改变的服务。

旧 OpenAI 兼容配置（包括旧 Gemini `/v1beta/openai`）不会自动迁移。旧语音缺少 provider 的跟随地址语义也保留，用户明确选择服务并测试后才切换。密钥继续由系统加密，客体网页没有密钥或通用服务调用接口。

## 实现边界

- Gemini 持久化为独立 `provider:'gemini'`。文字使用原生 `generateContent`，AI 流式回答使用 `streamGenerateContent?alt=sse`，模型列表使用原生 `models` 分页。认证放在 `x-goog-api-key` 请求头，不能放入 URL。原有 Google 网页翻译和 OpenAI 官方 Chat Completions 继续使用各自原路径。
- Gemini 转写使用音频输入和只转写、不翻译的固定指令。内联请求按 base64 后的实际 JSON 大小核对 20 MB 边界；超出时使用官方 Files API，沿用本地音频 25 MB 上限。只清理本次创建的随机命名文件；取消、失败和成功均处理清理。无法确认远端清理时明确报告，不称清理成功；额外清理最多等待 10 秒。
- 文字与语音的队列、模型、缓存和配置变更通知独立。原生 Gemini 缓存身份带服务与模型，不能误用旧兼容路径译文。AI 重译仍使用助手服务连接和翻译偏好，协议随实际助手提供方。
- 不改账号/会话来源校验、自动翻译/群开关、禁止中文、发送确认和媒体提交规则；新增 provider 贯穿现有聊天桥，不新增页面轮询。草稿测试使用独立取消控制器，不清理正在工作的聊天翻译队列。

## 官方依据与目录

2026-11-14 核对 [Gemini 模型列表](https://aistudio.google.com/docs/models)、[Gemini 3.8 Flash](https://aistudio.google.com/docs/models/gemini-3.8-flash)、[Gemini 3.5 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)、[原生生成接口](https://ai.google.dev/api/generate-content)、[Files 接口](https://aistudio.google.com/api-reference/files) 与 [OpenAI 模型目录](https://developers.openai.com/api/docs/models)。目录内 Gemini 两个模型均支持音频输入及文字输出；仅具有 `generateContent` 方法不能证明任意返回模型支持转写，所以语音按已核对目录筛选。

内置 OpenAI 文字选择为 `gpt-6.1-terra`、`gpt-6-luna`、`gpt-6-astra`，语音为 `gpt-transcribe`；Gemini 文字及语音为 `gemini-3.5-flash-lite`、`gemini-3.8-flash`。目录只是可选项，权限、限额和实际效果须使用自己的 Key 测试。

## 本轮验证

最终完整 Node 回归 **2702/2702**；隔离 Electron **107 项通过**：原生服务设置10、语音独立14、标准桌面28、提示词7、默认值及重启5、本地工作流13、中文/英文聊天按钮2、聊天输入与收发28。越南语专项按项目要求跳过，不记为通过。[结果、源码哈希及各报告](../output/native-services-20261114/results.json)。已查看新服务设置截图。

验证中发现并修复两处实际关联问题：独立语音不再被无关的未完成文字草稿阻断；普通保存不再给旧 AI 配置补 provider 字段，避免误判配置变化而取消在途 AI。保留严格的原 AI 配置不变断言、错误路径与首次失败记录。旧 VM 截取边界和 Electron mock 模块加载问题仅修正测试夹具，未通过放宽产品边界获得通过。

所有开发检查使用隔离数据目录、公开固定样本及 mock；未使用真实账号、用户密钥或真实付费 API。隔离检查不代替用户服务的实际联网、权限与音频准确率验收。原版未运行，真实安装包未验证；本轮不打包、不推送。

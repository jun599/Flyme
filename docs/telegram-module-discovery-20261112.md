# Telegram 接口识别改进与验证

日期：2026-11-12。用户要求借鉴 Free，不再只补文件名；账号、会话、发送与沙箱校验继续保留。

## 原因和技术对照

此前 Z/A 的 context、caption、voice 各维护固定部署/导出映射。官方更新构建 hash 或压缩后的导出名，即使接口结构未变，也可能同时失去对象、提醒、翻译、附言与语音接入。0.1.36 覆盖了当时官网，仍没有消除这一维护问题。

| 对照项 | Free 2.4.48 已有静态证据 | 本次 Flyme |
| --- | --- | --- |
| 当前脚本定位 | `main-index.decoded.js:9097–9102` 截获 InputText-* 响应，正则定位 `.getGlobal` 后暴露 tgHandlers。 | 读取当前网页声明的同源 InputText-* 模块 URL，分析 getter、当前列表选择器、观察者和时钟的结构，不绑定 hash 或压缩别名。 |
| 接入方法 | 改写网页响应，插件使用导出的内部接口。 | 下载源码只做 AST 分析，不执行或改写；正常 import 复用官网原有模块实例。现有 WebContentsView、contextIsolation、sandbox 保留。 |
| 运行开销 | 未运行原版，无速度测量。 | Worker 分析避免阻塞主进程；同一 URL 并发请求合并并缓存，三个消费者共享结果。失败明确报告，可通过重新检测恢复。 |
| 接口不匹配 | 原版静态行为不能证明未来网站兼容。 | 结构缺失/歧义拒绝，不试调用未知函数；语音缺失只禁用语音，不拖累文字及对象识别。 |

原生选择器另见已有 `main-sidk4T.decoded.js:747–772`。本轮没有新增解包、安装或运行 Free。当前实现仍依赖官网 InputText 模块族及已确认语义，未来原生接口实质变化仍可能需要适配。

## 接入与保护

- 新增共享识别器、Worker、主进程有限 IPC 和沙箱 bootstrap。账号的主 frame、平台、导航修订在异步结果返回前重新核对。
- context、caption、voice 使用同一模块实例；保留登录 owner、peer、消息、草稿、配置代次、取消、禁止中文与二次确认。
- 区分页面尚未声明模块、下载/加载失败、结构不匹配和语音能力缺失。补齐 VoiceBridge 对新错误状态的接收，避免错误停留为“加载中”。
- WhatsApp、TG K 的业务路径、文字翻译服务、群发调度和安装事务未因本次识别调整改变；共享附言/语音文件的其他分支由相关回归覆盖。

## 实际验证

| 范围 | 结果 | 证据 |
| --- | --- | --- |
| 完整单元 | 2319 项通过；最后 voice 状态白名单/提示增量另 108 项通过。 | `output/tg-discovery-20261112/unit-full.log`、`affected-unit.log` |
| 官方脚本静态识别 | 两份不同部署均识别 12 个所需接口，语法树分析不执行源代码。 | `output/tg-discovery-20261112/review/contract-proof.json` |
| 换 hash 与导出别名的 Electron 接入 | 对象 3、提醒 19、附言 9、语音 11、通用聊天 24 项通过。使用生产解析器/Worker/IPC/preload；未给解析器预置别名答案。 | `output/telegram-context/run-A1w2Db/results.json`、`output/telegram-unread/run-TjNB01/results.json`、`output/rea-fixes-20261105/tgz-caption/windows/run-ORP0NT/results.json`、`output/tgz-voice/run-kdht5Q/results.json`、`output/telegram-discovery-chat-20261112/results.json` |
| 桌面 | 28 项通过，账号、UI、IPC 和失败恢复流程。 | `output/playwright/desktop-run-d9O5ab/desktop-results.json` |
| 本机真实 Telegram Z | 当前官网共享模块 ready，context/arrivals/voice 能力就绪；用户指定私聊 matched，原生对象与 reader 一致，6 条消息元数据可识别，公开 Hello world 可定位；All 未读读取 ready。 | `output/tg-discovery-20261112/real-*.json`（metadata/public-metadata） |
| 已配置服务 | 仅固定公开 Hello world → 你好，世界，2585ms。没有上传真实聊天正文。 | `output/tg-discovery-20261112/real-public-service-*.json` |
| 实机恢复 | TG 自动翻译临时关闭后已恢复原 true/true；未改 WA、密钥、剪贴板，未发送消息，Inspector 均关闭。 | `output/tg-discovery-20261112/real-restore.json`、`real-restore-*.json` |
| 响应回归 | 20 个活跃轻量隔离页面、20 次暖切换：中位 51.06ms、P95 108.18ms；重复状态未重建账号标签，同账号激活复用视图。 | `output/ui-speed/run-ZoxeuI/results.json` |

切换耗时是点击到宿主状态确认，包含自动化轮询；不包含真实 Telegram 网络加载和外部翻译。未运行原版，无同速或更快结论。本轮没有重新收到真人新来信、发送媒体或处理真实语音；这些新识别后的动作由隔离窗口覆盖，前轮真实媒体记录不能改写为本轮重跑。真实 K 登录、群/频道逐项操作、系统弹窗送达、50–60 个真实账号长期负载仍未由本轮证明。

交付版本和最终载荷身份见 [0.1.37 本地安装包](installer-0.1.37-status.md)。

# 源码及第三方来源

Flyme 业务源码依据 Free 2.4.48 静态分析、用户截图与当前平台接口编写。Windows 客户端支持 WhatsApp 普通版/纯净版、Telegram K/Z、Signal 与公共本地功能。

- 随包的 Signal 子客户端基于 Signal Desktop 8.35.0，固定提交 `cb584b71326470abb8865bee5dd8c1b4631cbf9c`，采用 AGPL-3.0-only。Flyme 增加了账号隔离、受管窗口及本地翻译对照。随本版安装程序提供的 `Flyme-0.1.49-Signal-source.zip` 含对应源码、本地修改和构建脚本。[上游源码](https://github.com/signalapp/Signal-Desktop/tree/cb584b71326470abb8865bee5dd8c1b4631cbf9c)

- `src/`：本项目编写的客户端、持久化、账号 session 隔离、有限网页桥接、翻译与 AI 服务。平台图标、部分字典与内嵌图片来自原包静态素材，部分表单和样式参考原包规则；这些素材并非本项目原创。
- Telegram K 文字和媒体任务：依据已有原包静态调用及 [morethanwords/tweb 固定提交 b494470fa4ebbd7bb64fa9378f202944dc8158fd](https://github.com/morethanwords/tweb/tree/b494470fa4ebbd7bb64fa9378f202944dc8158fd) 原生 owner、账号槽位、目标解析、权限/费用、上传与提交合同编写。只调用有限方法；不批准 Telegram Stars 付费，不确定结果不自动重发。
- Telegram Z 接口识别：借鉴 Free 从当前 `InputText-*` 脚本定位原生接口的方式，在独立 Worker 中用 AST 分析官网声明模块的 getter、选择器和观察者结构，复用官网自身的 ESM 实例；不再使用固定构建 hash 或导出别名表。对象、来信、附言及语音共享识别结果；账号/会话/消息、文档大小、MIME 与完整 Blob 校验保留。不改写网站脚本，不随包复制 Telegram 客户端或源码映射；结构不匹配明确报告，不承诺未来接口任意变化仍兼容。
- WhatsApp 消息、号码解析和媒体任务依赖有限原生模块合同，网页变化可能使其拒绝。0.1.9 的会话识别同时支持主列表与外侧归档 grid，仍要求唯一可见选中行与标题的原生 JID 一致；不会用联系人显示名称或单独标题构造发送身份。提交 ACK、平台本地列表同步与接收方送达是不同状态。原生接口的认证代次、取消及逐项持久化守卫为本项目实现。
- 自有聊天按钮、备注、跟进、资料与导出固定词条复用原包已定位字面量；本版补齐既有中英文消费者，不代表全部原包词条逐字或越南语已验收。Telegram K 中文开关使用官网原生语言接口，不加载原包混淆汉化脚本。
- 附件存储、预览、有限流式传输、回执与本地显示状态同步模块为本项目实现。单项 100 MiB、最多 50 项及格式白名单属于明确的本地边界，不是恢复出的原厂存储格式。网页不获得本地路径、文件系统或桌面预览协议权限。
- 翻译提示词、缓存命名空间、有限任务调度、页面级 IndexedDB 去重账本、独立临时代理检测和按程序路径生成 Windows 通知身份均为本项目实现。0.1.8的WA原生到达仅催促重读真实未读聚合，100ms快读合并与1秒普通trailing读取修复角标等待，不从到达数伪造平台未读；这些调度边界属于本项目，不构成原厂性能等价证据。
- Electron 44.4.3 来自官方 Windows x64 发行件缓存，包含 Chromium 和 Node.js，`LICENSE` 与 `LICENSES.chromium.html` 原样保留。
- `proxy-chain@3.0.1` 为公开 Apache-2.0 依赖，用于认证 SOCKS5 代理；锁定的运行依赖闭包随包提供，许可在各 `node_modules/` 目录中。
- `acorn@8.15.0` 为公开 MIT 依赖，仅用来解析官网 JavaScript 的语法树，不执行下载的代码；解析器和许可随包提供。
- Google、OpenAI 及聊天平台属于外部服务，需要用户自己的账号与配置；本程序不提供这些服务或其商标授权。
- `src/renderer/assets/voice-test.wav` 为公开 [whisper.cpp JFK 样本](https://github.com/ggml-org/whisper.cpp/blob/master/samples/jfk.wav) 的前四秒 PCM 帧，重建 WAV 头，16000 Hz／单声道／16-bit，128044 字节，SHA-256 `f670520c560d2c5a62a76fd38e1e33f03b2525c16c02f0001278137037f26030`。上游原样本 SHA-256 `59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e`，仓库为 MIT 许可；这是公开演讲，不是用户录音，不含任何语音模型。只有点击测试按钮时才上传这个固定样本。

安装器使用 NSIS 3.13 构建。发行载荷不包含真实 data、登录会话、密钥、原安装器、分析材料、测试环境和调试日志。仅本地隔离流程经过开发检查，真实平台登录、附件投递、真实语音转写/翻译服务及长期运行尚需实际验收；测试机系统通知被禁用，实际弹窗投递未通过。原版未运行，不能宣称速度等同或更快；本说明不代替随版构建与安装检查记录，也不构成第三方素材或商标再分发授权。

Flyme 为当前产品显示名称。为兼容已有安装升级，Free-Rebuild.exe、既有安装目录、FreeRebuildLocal 登记、manifest product 及账号分区等内部身份保留；安装器只迁移 TargetPath 确认属于当前安装的旧快捷方式，未知或其他程序的链接保留。

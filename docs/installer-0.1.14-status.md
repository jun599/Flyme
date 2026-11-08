# Flyme 0.1.14 图片群发与拖入核对

业务修正、实际自聊图片及本地安装交付核对已通过，未更新远程下载站。[最终交付回执](../output/broadcast-media-fix-20261031/delivery.json)。记录根目录为 `output/broadcast-media-fix-20261031/`。仅普通 WhatsApp／Telegram K 原有媒体任务能力，不扩大纯净版或其他平台的原生任务媒体范围。

## 根因与修正

用户的“已完成 0/5、0/1”实际为每个对象 `native-media-contract-unavailable`、明确未提交，并非未点击开始。`complete` 只表示对象处理结束；界面现在区分执行结束、已提交、失败和未明，直接显示首个错误并展开失败记录，存储 schema 不变。

实际 WhatsApp loader 直接导出 `WAWebMediaOpaqueData` 类和 `WAWebMediaPrepSendToChat` 函数，原代码误取 `.default`。旧 fixture 也构造了错误 namespace，掩盖真实问题。[当前匿名网页旧／新生产函数对照](../output/broadcast-media-chain-20261031/anonymous-EMUQHP/results.json)确认旧 `finish` 拒绝、新预检通过；没有调用 commit。

实机又确认原生 MsgKey 没有 `_serialized`，公开序列化为原型 `toString()`。修正初始、回调和最终回执三处，固定原生类／原型／方法、持续核对身份，拒绝假对象和任意 `toString`；不读私有字段或手工拼接 self／participant 后缀。[18 项红绿与冻结回执](../output/broadcast-media-chain-20261031/key-fix/results.json)、[当前 PNG 调用链独立核对](../output/broadcast-media-chain-20261031/key-fix/return-contract-review.json)。最终 SDK 源 SHA-256 `62d7f53de1fc8a41fdcd432ae614449737ce6304741685249e892d704d63bf08`。

拖入通过可信 preload 的 `webUtils.getPathForFile` 和独立桌面主 frame IPC，未提供通用任意路径 action，也未扩大网页／OS 权限。复用原有媒体 Store、校验、预览和草稿生命周期，多项顺序导入，后项失败保留成功项。拖入和保存均不发送，保存仍暂停；取消、部分提交及不自动重发边界保留，容器和沙箱未换。

## 检查范围

| 检查 | 结果与证据 |
| --- | --- |
| 最终 Node | 1018 项、0 失败／跳过，`unit-key-final-host.log`；88 个业务／关键测试输入前后 SHA 一致 |
| 最终媒体原生夹具 | [7 项通过](../output/task-media-native/run-0HHbKl/results.json)，生产 UI／Store／调度／File／流式传输／键与回执，SDK 和服务端 Updates 为公开自编夹具 |
| 未变化路径 | 桌面 26 项 `output/playwright/desktop-run-rwNnxc/desktop-results.json`、聊天 16 项本轮 `chat-host.log`；之后只 SDK 与其测试改变，复用各自未变化部分 |
| 拖入界面 | [14 项通过](../output/task-media/run-dpRKGD/results.json)，原生 File、生产 preload／IPC／Store／预览、保存冷重开、坏文件保留前项、合成 File 拒绝及关闭晚结果隔离；该报告早于最终 SDK，只复用导入／拖放／提示路径 |
| 真实自聊 | [7 项通过](../output/broadcast-media-fix-20261031/live-media-results.json)，正常生产入口，用户明确授权唯一自己目标／公开 PNG／一次实际提交，原生回执 1/1、翻译尝试 0 |
| 实际图片 | [原生消息模型与回执对应](../output/broadcast-media-fix-20261031/live-native-image-proof.json)，DOM 同一消息 ID，320×180 图五处像素匹配；[仅公开测试图的裁图](../output/broadcast-media-fix-20261031/live-self-image.png) |
| 恢复 | 正常退出、清理本地测试任务后，[8 份设置／原空任务媒体元数据逐字节恢复](../output/broadcast-media-fix-20261031/live-state-restoration.json)，[独立哈希和进程清退](../output/broadcast-media-fix-20261031/live-cleanup.json)；临时备份删除、55331／65518 调试端口关闭，测试图片留在自聊 |

首次 SDK 实机在 File 进入上传接口前因旧 MsgKey 错误停止，原生数据构造函数只接收 chat／类型，没有上传图片。按确切代码分支和实际类型证据核定未提交后，正常解除并清理该测试记录，未自动重试。最终实际图片提交仍仅一张，没有向真实群或其他联系人测试，没有运行或重发用户原群发任务。自聊原生回执及可见图片不等于所有群组／收件人送达。

没有验证物理 Explorer 鼠标拖动手势；隔离与实机均用真实本地 File 加 DataTransfer 验证拖入链。Windows 窗口激活失败后使用正常产品关闭接口和实际网页 DOM／图片裁图，不冒称物理桌面输入通过。浏览器登录目录未复制或重置；普通外部 API、群发规模及长期运行未由本轮实测覆盖。

## 保留的偏差

一次早期匿名探针遗漏 `FREE_REBUILD_DATA_DIR`，专用入口未确认执行、立即退出；可能触达生产入口实例锁前的初始化。空测试目录及 exit 0 不能证明未访问真实目录，实际数据／网络访问范围仍为 unknown，没有计为通过。后续独立运行时、显式 data／只读护栏和身份核验不能追溯抹去该缺口。[启动偏差及进程审计](../output/broadcast-media-chain-20261031/probe-launch-deviation.json)。另一次 CDP 断点冲突在预检动作前退出，失败原件保留。

实机驱动还遇到内存 File 被安全拒绝、模态导航顺序、重复测试 input、自己目标尚未载入，以及 DOM 消息 ID／模糊缩略图与完整图片选择的差异。均保留原始失败，没有用这些失败冒充产品通过；开始前的失败 start=0。随后仅修正测试驱动、核对唯一自己与公开图片，才人工释放一次开始。

安装后首次独立清退脚本把 PowerShell 5 的 JSON 路径数组保留成嵌套数组，进程查询可能将五个路径拼成一个过滤值，原“进程 0”不能作为通过依据。主复核发现后暂缓交付，保留 [初次审计](../output/broadcast-media-fix-20261031/installer-cleanup-independent-attempt1.json)和对应脚本。已明确展开五个字符串路径及五个过滤条件，按 PID、相同路径及同一 OR 查询生成器均找到审计进程本身，再核对指定测试路径确无进程；[第二次审计](../output/broadcast-media-fix-20261031/installer-cleanup-independent.json)通过后才解除暂缓。未重跑或干预安装过程。

## 安装交付

安装包：[Flyme 0.1.14 Windows x64](../release/Flyme-0.1.14-installer/Flyme-0.1.14-windows-x64-setup.exe)。EXE SHA-256 `305a7858c8975c42722de74a8011fd9c16637574488597c82af9a7a2d1852b21`，115472451 字节；清单 SHA-256 `c45307dd6d4fc552fa10e932558a5a3d81e72109e155f881544555b9881976b1`，328 项载荷记录（含清单自身共 329 文件）。

- [独立载荷核对](../output/broadcast-media-fix-20261031/payload-review.json)：105 个冻结输入及 83 份源码无漂移，9 个运行依赖／167 个依赖文件完整；随包 README 为 0.1.14，Electron 44.4.3 不变，无真实 data、会话、密钥或原包分析材料。
- [项目外运行 5 项](../output/package/run-9FcBLU/package-results.json)：实际复制到 Temp，核对运行入口、隔离 data、随包依赖解析及 HTTP／CONNECT／SOCKS 行为，不依赖项目或祖先 node_modules。
- [实际安装生命周期 11 项](../output/installer/installer-results-Free-Rebuild-installer-test-QfV2Ek.json)：真实 NSIS 安装、运行时拒绝覆盖、同路径升级、0.1.13 → 0.1.14、锁文件卸载失败后完整恢复、卸载重装、DPAPI／导航数据与未知文件保留、同名及旧品牌外来快捷方式保护。回滚指失败事务恢复，不是降级测试。
- [独立安装后核对](../output/broadcast-media-fix-20261031/installer-cleanup-independent.json)：两品牌六条测试快捷方式、固定安装登记、本轮 UUID 登记均不存在；指定安装／包外程序及新旧安装器路径进程 0，55331／65518 监听 0，真实 Run 独立摘要与安装前后相同。仅只读核对，未清理真实数据或系统启动项。

未更新下载站；正式入口仍为 `/flyme/`，不改回 `/free/`。退出旧版后安装到原使用目录，保留该目录的数据。公开测试图留在获授权的自己聊天里，本轮没有重试原群发任务；建议先用自己的测试目标核对，再手动安排新任务。

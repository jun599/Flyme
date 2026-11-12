# Flyme 0.1.37 本地安装包

日期：2026-11-12。Telegram 接口识别改进已进入本地安装器。本轮未发布下载站、推送 GitHub 或覆盖真实安装。

- [Windows x64 安装器](../release/Flyme-0.1.37-installer/Flyme-0.1.37-windows-x64-setup.exe)：115598923 字节。
- SHA-256：`8a990ee73afd00463bf236b210e40d2ce3a6dced7138785a95eaafad461fde56`。
- PE 文件版本 `0.1.37.0`，产品版本 `0.1.37`。
- [交付回执](../output/tg-discovery-20261112/delivery.json)、[冻结源码](../output/tg-discovery-20261112/delivery-freeze.json)、[最终身份](../output/tg-discovery-20261112/final-identity.json)、[构建信息](../release/Flyme-0.1.37-installer/installer-build.json)。

## 本轮变化

借鉴 Free 从当前网页模块定位接口的方式，Telegram Z/A 不再由 context、caption、voice 各自维护固定构建 hash 和压缩别名。生产解析器静态分析当前官方模块的结构，在 Worker 中识别接口，三条消费链共享模块实例；同一 URL 并发识别合并、成功结果缓存。保留账号、主 frame、导航代次、登录 owner、会话与发送校验，以及原容器和沙箱。

与 0.1.36 相比，新增 4 份共享识别源码，修改 7 份接入/状态/提示源码，无源码删除；增加锁定的 Acorn 8.15.0（MIT）运行依赖。没有改变 WhatsApp 业务、TG K 业务、文字翻译服务或群发调度。具体原因、Free 静态证据和实现边界见[改进说明](telegram-module-discovery-20261112.md)。

## 实际验证

| 检查 | 结果与边界 |
| --- | --- |
| 单元与版本 | 完整单元 2319 项通过；最后状态白名单/提示增量 108 项通过；版本、运行依赖和更新器 33 项通过。 |
| Electron 实际调用链 | 换构建名和导出别名的对象 3、提醒 19、附言 9、语音 11、通用聊天 24 项通过；桌面 28 项通过。使用生产 AST、Worker、IPC 和 preload，不预置识别答案。 |
| 本机真实 Telegram Z | 当前官方模块的对象/来信/语音接口 ready；指定私聊对象与原生模型一致，6 条消息元数据可识别，公开 Hello world 可定位；原生 All 未读读取 ready。仅公开短句调用已配置服务，得到“你好，世界”，2585ms。 |
| 实机恢复 | 临时关闭的 TG 自动翻译已恢复原 true/true；未发消息，未动 WA、密钥或剪贴板；临时 Inspector 均关闭。 |
| 切换与 UI | 20 个活跃轻量隔离页面、20 次暖切换，中位 51.06ms、P95 108.18ms；重复状态未重建账号标签、同账号复用视图。该值含自动化轮询，不代表真实网页加载、50–60 真实账号负载或与 Free 的性能比较。 |
| 成品与依赖 | 351 项安装清单；96 份源码、10 个锁定依赖包/177 个文件逐项匹配。项目外独立 Temp/cwd/profile、清理环境后运行 6 项通过，包含新增 Worker 实际加载候选包内 Acorn、识别重命名模块、正常启动、代理 HTTP/CONNECT/远端 DNS、错误认证拒绝及正常退出。 |
| 安装边界 | 安装器隔离自检通过；NSIS/helper/构建器/更新器/Windows worker 与 0.1.36 哈希一致，复用已验收的安装、升级、回滚、卸载及数据保留证据。新 EXE 未重新执行全套实装生命周期。 |

证据：[包外验收](../output/package/run-FgQvfK/package-results.json)、[识别与实机明细](telegram-module-discovery-20261112.md)、[安装自检](../output/tg-discovery-20261112/installer-self-full.log)、[既有生命周期复用](installer-0.1.36-status.md)。初次版本/安装自检受沙箱 Temp 重命名 EPERM 阻塞，原失败日志保留；正常开发权限下重跑通过，未因此更改业务实现。

## 未验与限制

本轮未重新收到真人新来信、发送真实媒体或调用真实语音 API；这些动作经新识别器后的调用链由隔离窗口覆盖，前轮真实媒体证据不记成本轮重跑。真实 K 登录、群/频道逐项实机、系统弹窗送达及 50–60 个真实账号长期负载未在本轮证明。

识别仍依赖官方 InputText 模块族及已确认的接口语义；能适应构建 hash/导出别名变化，不承诺未来所有结构变化都能自动兼容。结构缺失或歧义会明确报告，不猜测执行未知函数。

# Flyme 0.1.32 本地安装包

本版纳入六项源码修复：Telegram K 语音前沿、智能回复冒号截断、WhatsApp 本地取消置顶、固定诊断事件、Telegram K/Z 原生来信提醒，以及 TG K 图片/视频相册与 GIF 混选规则。Windows 任务栏聚合角标按用户要求取消。业务源码没有因打包再修改。

2026-11-10，已按用户后续授权发布到[正式下载站](https://104.194.153.247/flyme/)，页面及公开版本 JSON 不写更新记录。服务器原文件哈希、本机独立公网检查和真实浏览器版本／链接验证通过；未重新打包或执行原件。[发布回执](../output/download-publish-0.1.32/results.json)。

- [Windows x64 安装包](../release/Flyme-0.1.32-installer/Flyme-0.1.32-windows-x64-setup.exe)
- [SHA-256 文件](../release/Flyme-0.1.32-installer/Flyme-0.1.32-windows-x64-setup.exe.sha256)
- 大小：115560165 字节；SHA-256：`50e7aee4fb0012d72a89009417bcb5d476b77ed398e6c07bccfc05eacf4889ba`。

使用同一 Windows 用户，先正常退出旧版及托盘，再运行安装包并沿用已登记目录。既有安装机制保留 `data/` 中的账号配置与登录会话；不需要手动搬动数据。

## 本次实际检查

90 份源码逐项匹配[六项修复冻结身份](../output/parity-fixes-20261111/source-freeze.json)，复用该源码的 1939 项单元及桌面 28、聊天 24、TG 提醒 15、pin 4、GIF 2 组隔离检查；原媒体十二组行为证据的身份例外和受影响补测按[原回执](../output/parity-fixes-20261111/verification.json)保留。本次仅把 package/lock 根版本及本地 release 元数据同步为 0.1.32，日期采用客户端 2026-11-10。

新版本/运行依赖定向 23/23 通过。载荷 335 项清单、实际 336 个文件、90 份业务源码和 9 个锁定依赖包/167 个依赖文件通过独立精确集合及 SHA 核对；没有真实 data、登录态、密钥、原包分析或开发测试材料。PE 文件版本为 0.1.32.0，产品版本为 0.1.32；NSIS include、编译记录和校验文件一致。

新载荷复制到项目外独立 Temp，清空开发环境变量后，从副本自身 `node_modules` 加载代理依赖，实际 Electron 运行、HTTP/CONNECT、远端 DNS、错误认证拒绝和正常退出共 5/5 通过；版本确认为 0.1.32。退出码 0，临时副本已核边界后清理。

安装器/安装辅助实现、编译器及 Electron 运行时未变，按源码身份复用既有 helper 11 项、实际升级/回滚/卸载重装 11 项证据；**本次没有执行新 EXE 安装器或改动真实安装登记**。独立审核证明复用条件成立，不将旧安装检查冒称本版重新安装通过。

## 证据与限制

[交付回执](../output/installer-032-20261110/delivery.json)、[独立安装包审查](../output/installer-032-20261110/independent-artifact-audit.json)、[安装输入身份](../output/installer-032-20261110/audit-inputs.md)、[树外运行](../output/package/run-VETpy8/package-results.json)、[测试副本清理](../output/installer-032-20261110/external-test-cleanup.json)。

未操作真实账号或原 Free，未发送外部消息。初次本地交付未更新 GitHub 或下载站；后续下载站发布见本页上方记录。真实平台、其他电脑和长期联网负载仍需实际使用验收，不以隔离夹具通过宣称完整等价。

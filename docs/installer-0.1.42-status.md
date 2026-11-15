# Flyme 0.1.42 本地安装包

日期：2026-11-15（America/New_York）。本次仅制作本地 Windows x64 安装包，未覆盖日常安装、发布下载站或推送 GitHub；线上仍保留此前发布的 0.1.41。

- [Windows x64 安装器](../release/Flyme-0.1.42-installer-r2/Flyme-0.1.42-windows-x64-setup.exe)
- [SHA-256 文件](../release/Flyme-0.1.42-installer-r2/Flyme-0.1.42-windows-x64-setup.exe.sha256)、[构建记录](../release/Flyme-0.1.42-installer-r2/installer-build.json)
- [交付与验证回执](../output/delivery-0.1.42/delivery.json)、[打包前冻结](../output/delivery-0.1.42/freeze.json)、[最终源码身份](../output/delivery-0.1.42/final-identity.json)

安装器长度为 115,600,110 字节，SHA-256 为 `b8acf715a3f7698b41454675d64d9641115f28022b727aed514fcf2a3f565ba3`。安装前正常退出 Flyme，包括托盘程序，再运行新安装器。

## 包含的修改

相对 0.1.41，101 份业务文件中 6 份发生变化，95 份保持一致，无删除。本次打包阶段仅更新版本元数据和交付记录，没有额外修改业务源码。

- 密集群来信场景的未读统计、消息扫描和后台界面维护优化，保留账号隔离、页面切换及消息翻译流程。[专项证据与性能边界](dense-groups-optimization-20261115.md)。
- 清翻译缓存不再误用草稿／会话校验；所有账号网页独立清理，部分失败明确显示，原消息与草稿保留。[缓存修复](translation-cache-clear-20261115.md)。
- 显隐译文、诊断、工具点击与无关中文组字不再无故使发送确认失效；设置导航和新弹窗不等待旧取消回执；显隐状态只在成功后更新。发送、回填、禁止中文及账号／会话校验继续保留。[完整检查表](draft-validation-audit-20261115.md)。

## 检查与复用范围

| 检查 | 结果 |
| --- | --- |
| 源码功能检查 | 复用刚完成且业务源码完全一致的 2750 项单元、32 项 Electron 桌面及 28 项聊天检查；通过哈希核对，而非本次重新运行全部功能套件 |
| 本版版本／依赖／运行时检查 | 新跑 30 项通过；项目、锁文件、本地站点元数据与 PE 版本一致 |
| 新便携载荷 | 新跑 6 项项目外运行检查通过；公开 fixture、独立临时目录与数据目录 |
| 新安装器载荷 | 新跑 6 项项目外运行检查通过；包括 Telegram Worker/Acorn、HTTP/CONNECT 代理、错误认证拒绝与正常退出 |
| 安装文件安全 | 新跑 11 项隔离检查通过；包含失败回滚、冲突拒绝、用户数据和未知文件保留 |
| 成品完整性 | 356 项安装清单、101 份业务源码、10 个锁定依赖包／177 个文件逐项核对；未包含真实 data、登录态、Key 或原包分析材料 |

本次载荷结果：[便携](../output/package/run-PiUrn5/package-results.json)、[安装器载荷](../output/package/run-2K1jpA/package-results.json)、[文件安全](../output/installer/self-test-kL1EGO/results.json)。首次编译因沙箱未能启动 NSIS 而失败，保留 `build-installer.log`；获准构建权限后在新的 r2 目录成功生成，未分发初次残缺目录。

安装器和程序内更新实现与 0.1.41 相同。本次没有运行新 EXE 覆盖日常版本，也没有完成新 EXE 的全套安装、升级、卸载生命周期；已运行的是安装文件事务和真实载荷的隔离检查。不新增真实平台发送、硬件麦克风或真实多账号长期验收。此前 44/60 页面 CPU 对照属于性能阶段冻结源码，其后另有缓存／草稿修复，不能把旧测量当作本安装包的新测量。

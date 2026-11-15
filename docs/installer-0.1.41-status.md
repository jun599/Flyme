# Flyme 0.1.41 本地安装包

日期：2026-11-15（America/New_York）。本次按用户要求制作本地 Windows x64 安装器，未部署下载站、推送 GitHub 或覆盖日常安装。

- [Windows x64 安装器](../release/Flyme-0.1.41-installer/Flyme-0.1.41-windows-x64-setup.exe)。
- [SHA-256 校验文件](../release/Flyme-0.1.41-installer/Flyme-0.1.41-windows-x64-setup.exe.sha256)、[构建信息](../release/Flyme-0.1.41-installer/installer-build.json)。
- [交付回执](../output/delivery-0.1.41/delivery.json)、[打包前冻结](../output/delivery-0.1.41/freeze.json)、[最终身份](../output/delivery-0.1.41/final-identity.json)、[PE 版本](../output/delivery-0.1.41/pe-version.json)。

## 包含的修改

相对 0.1.40，当前 101 份业务文件中 20 份发生变化（含 4 份新增），81 份保持一致，没有删除原业务文件。本次打包阶段只升级版本和补充交付记录，没有再修改业务源码。

- WhatsApp 普通/纯净版及 Telegram K/Z 的官网账号默认允许麦克风，重开和重启无需逐账号授权；不自动录音，系统与设备限制仍按实际状态显示。[权限实现与验收](microphone-defaults-20261115.md)。
- 翻译、AI 助手和语音接入 Gemini 原生 API；官方地址自动填写、模型可选择、测试当前草稿后保存。Google 网页翻译与独立语音流程保留，已有自定义服务不强制迁移。[原生服务验收](native-services-20261114.md)。
- 密集群来信下合并未读与账号标签刷新，减少无关扫描；修复侧栏节点替换引起的焦点丢失。顶部标签随名称变宽，保留关闭按钮与未读提示。[密集群实现](microphone-dense-groups-20261114.md)、[焦点实机证据](focus-investigation-20261114.md)。
- 纳入九项审查修复，包括代理就绪前导航、活动媒体保护、模板恢复、Google 分段验证、格式缓存身份、Telegram 页面代次、异步弹窗保存、更新取消和 Electron 来源锁定。[逐项说明与限制](code-review-fixes-20261114.md)。

## 本次检查与复用范围

| 检查 | 结果及范围 |
| --- | --- |
| 最终源码功能验证 | 复用完全相同业务源码的 2706 项单元和 63 项隔离 Electron 检查；本次逐文件核对身份，未重复运行这些功能套件 |
| 原生服务专项 | 保留此前 107 项隔离 Electron 记录；其后仅有四份麦克风改动，并重跑完整单元、桌面、语音及权限相关检查，不冒称 107 项全在本轮重跑 |
| 版本、运行时和依赖 | 本次 30 项通过，版本/锁文件/本地站点元数据为 0.1.41，Electron 官方运行时固定验证 |
| 新便携载荷 | 本次 6 项项目外运行检查通过，使用独立临时目录、工作目录和账号数据 |
| 新安装器载荷 | 本次 6 项项目外运行检查通过，含 Telegram Worker/Acorn、代理 HTTP/CONNECT、错误认证拒绝及正常退出 |
| 安装文件安全 | 本次 11 项隔离检查通过，覆盖失败回滚、冲突拒绝及用户数据保留 |
| 内容与成品 | 101 份源码、10 个锁定依赖包/177 个依赖文件、完整安装清单逐项核对；不含真实 data、登录态、Key 或原包材料；EXE 长度、SHA-256 及 PE 版本核对见交付回执 |

本次证据：[便携载荷](../output/package/run-fiTRoU/package-results.json)、[安装器载荷](../output/package/run-taEXHk/package-results.json)、[安装文件安全](../output/installer/self-test-00TOYj/results.json)、[30 项版本依赖检查](../output/delivery-0.1.41/metadata-tests-approved.log)。首次沙箱运行阻止 Electron 启动、临时文件替换和 junction 夹具；原失败日志保留在交付目录，获准环境下原测试重跑通过，未改断言或业务代码。

## 验证边界与升级影响

本次未新增真实平台发送、官方 API 连通、真实麦克风/通话或多账号长期负载验收。麦克风使用虚拟设备验证，服务使用隔离 mock；不能据此保证另一台电脑的网络、系统隐私设置或音频硬件已通过。

安装器 NSIS 与安装文件事务实现保持 0.1.40 原样；本版程序内更新取消逻辑有修改，已有隔离回归，不能因此声称新 EXE 的完整实装、升级、卸载生命周期已验证。本次未运行安装 EXE 覆盖日常版本。此前微型假安装器失败场景被 Windows 拒绝执行并超过 fixture 等待，仍保留为未通过项，未计入本版通过数，详见[更新辅助程序验证](../output/update-runtime-fix-20261114/README.md)。

0.1.40 旧译文缓存没有“去末尾句号”的格式身份；升级后首次查看部分旧消息可能重新翻译。旧缓存文件保留，同一配置下新格式缓存冷重启复用已有测试证据；本版未做真实数据迁移或额外缓存修复。

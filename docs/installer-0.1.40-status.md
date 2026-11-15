# Flyme 0.1.40 本地安装包

日期：2026-11-14（America/New_York）。已按用户要求将群列表与目标群准确性修复打入新安装器。本次只生成本地安装包，未部署下载站、推送 GitHub 或覆盖日常安装。

- [Windows x64 安装器](../release/Flyme-0.1.40-installer/Flyme-0.1.40-windows-x64-setup.exe)：115,650,761 字节，约 110.3 MiB。
- SHA-256：`ee29d05018b07cea61abf81d8bd3935c52360df478b5912a7e8f6ca7c15e7597`。
- PE 文件版本 `0.1.40.0`，产品版本 `0.1.40`；项目、锁文件和本地站点元数据版本一致。
- [交付回执](../output/delivery-0.1.40/delivery.json)、[构建冻结](../output/delivery-0.1.40/freeze.json)、[最终身份](../output/delivery-0.1.40/final-identity.json)、[构建信息](../release/Flyme-0.1.40-installer/installer-build.json)。

## 包含的修复

相对 0.1.39，97 份业务文件中仅 `src/message-platform.cjs`、`src/main.cjs`、`src/renderer/message-jobs.js` 改变，其余 94 份一致。本次打包阶段没有再修改业务源码。

- 群分类按有效群 ID，资料延迟、加载失败与没有对象分别显示；提供刷新并按 ID 保留勾选。
- 已确认但暂不可发送的群仍展示，明确原因；单条资料异常不再阻断其他正常群。
- 保存及执行按账号、会话和固定群 ID 核对，不按名称或列表位置替换目标。保留权限和禁止汉字校验。

列表范围仍是原站当前已加载会话，未宣称能完整拉取远端所有群。完整行为、Free 静态证据和回归范围见[本轮源码验收](group-targets-verification-20261114.md)。

## 检查结果

| 检查 | 结果与范围 |
| --- | --- |
| 修复功能验收 | 复用打包前完全相同业务源码的 2546 项单元及 95 项隔离 Electron 检查；97 份源码哈希逐项绑定，非本次重新运行 |
| 新便携载荷 | 6 项项目外运行检查通过，使用独立 Temp/cwd/profile，不依赖开发目录的 node_modules |
| 新安装器载荷 | 6 项项目外运行检查通过，含 Telegram Worker/Acorn、本地代理 HTTP/CONNECT、错误认证拒绝及正常退出 |
| 内容与身份 | 352 项安装清单、97 份源码、10 个锁定依赖包/177 文件逐项匹配；目录及文件白名单检查通过，不含真实 data、登录态或原包材料 |
| 安装文件安全 | 本次 11 项隔离检查通过，含失败回滚、冲突拒绝及用户数据保留 |
| 版本及成品 | EXE 长度、SHA-256、PE 版本和冻结输入一致 |

证据：[便携载荷](../output/package/run-W9xHZM/package-results.json)、[安装器载荷](../output/package/run-vhppbW/package-results.json)、[文件安全](../output/installer/self-test-ahDW2y/results.json)。初次沙箱检查阻止 Electron 和 NSIS 启动；保留失败日志，获准环境下以相同源码和编译脚本重跑通过，没有修改测试断言。

## 验证边界

本次未新增真实群发送、对端收件或 50–60 个账号负载验收。安装器、辅助程序和更新实现与 0.1.39 相同，实际升级、回滚、卸载及重装按[既有安装生命周期范围](installer-0.1.39-status.md)复用；没有使用新 EXE 重跑整套实装生命周期，也未更改日常安装或真实账号数据。

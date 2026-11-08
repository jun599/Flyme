# Flyme 0.1.10：工具入口、群组确认和名称更新

2026-10-29。[Flyme 0.1.10 Windows x64 安装包](../release/Flyme-0.1.10-installer-r4/Flyme-0.1.10-windows-x64-setup.exe)已完成本地交付验收：954 项 Node、11 项安装文件安全回归、项目外运行 5 组及实际安装生命周期 12 项通过。只交付 r4；早期候选保留为历史证据。随后按用户上传授权，已将同一 r4 原件发布到[服务器下载站](https://104.194.153.247/free/)，主下载由 0.1.9 切换到 0.1.10；未重新打包或运行安装器。原始本地交付 JSON 的未发布状态保留当时事实；公开发布不等于真实平台完整验收。未接入代码签名或新增付费服务。[最终冻结与交付核对](../output/acceptance/flyme-0110/delivery.json)、[后续发布回执](../output/download-publish-0.1.10/results.json)。

已确定上一轮根因：Windows PowerShell 5 将 Node 写入的无 BOM UTF-8 `system.json` 按 ANSI 936 读取，中文名称破坏 JSON 解析，恢复在注册表阶段退出，尚未进入快捷方式恢复。生产修复仅增加一处 `-Encoding UTF8`。真实 PowerShell 回归复现旧方式退出 1、新方式退出 0 且完整快照深相等；原失败现场三条快捷方式逐字节恢复、登记和程序核对通过，随后已正常卸载并清理该自有夹具。[根因诊断](../output/acceptance/flyme-0110/registry-restore-diagnostic.json)、[编码回归](../output/tests/branding-utf8-Yp0DzC/results.json)、[现场恢复](../output/acceptance/flyme-0110/retained-fixture-recovery.json)、[清理回执](../output/acceptance/flyme-0110/retained-fixture-cleanup.json)。

## 本次行为

- 普通 WhatsApp 扳手菜单首项新增“群发工具”，之后依次为导出联系人、快速对话、全部已读。它通过有限意图打开原有群发编辑器，账号右键入口继续保留；打开或关闭编辑器不创建任务、不发送消息。纯净版依原范围不增加群发入口。
- 原版新增/编辑账号开启群组翻译确实使用确认弹窗；已有静态 `index.0d761ca2.js` warning 调用与正/负按钮回调可确认。现在使用第二个 HTML dialog，保留原账号表单及名称、语言、代理等草稿；确认只勾选开关，仍需单独保存，取消保持关闭。每次关闭再开启均重新确认；已有开启账号初始化不弹。父表单关闭/替换后，旧确认不能回写新表单。
- 顶部名称改为“对方语言／我方语言”，两个勾选仍分别控制发送/接收翻译；账号表单保留独立收发开关与语言字段。只调整名称和可访问性标签，不改来信默认自动识别、语言方向、缓存或发送保护。
- 窗口、托盘、关于页、安装器和快捷方式显示 Flyme。为旧版升级兼容，`Free-Rebuild.exe`、原安装目录、安装登记、manifest product、账号分区和通知身份继续保留。旧快捷方式仅在目标属于本安装时迁移；其他目标的旧链接保留。

## 检查记录

| 检查 | 本次结果 | 证据 |
| --- | --- | --- |
| 全量 Node | 修复后完整 954 项通过，0 失败/跳过；含品牌、隔离快捷方式和真实 PowerShell UTF-8 回归 6 项 | [完整日志](../output/acceptance/flyme-0110/unit-r4.log)、[专项日志](../output/installer/branding-utf8-tests.log) |
| 安装文件安全 | 11 项通过：路径、冲突、文件变更、部分写入/卸载、清单和未知文件保留等 | [结果](../output/installer/self-test-cuG55E/results.json) |
| 最终界面回归 | 49 组通过：群组弹窗 13、群发入口 4、桌面 26、布局 6 | [汇总](../output/acceptance/flyme-0110/ui.json) |
| 末轮说明文案 | demo 标题、关于页过期“尚未实现”说明、下载页旧标识已修正；桌面 26 组重新通过 | [结果](../output/playwright/desktop-run-h7W2iC/desktop-results.json) |
| 群组弹窗实际操作 | 确认/取消、Esc、父表单草稿保留、过期按钮、编辑重开及快捷条原流程通过 | [结果和截图](../output/group-translation-dialog/run-SXnG1U/results.json) |
| 群发入口实际操作 | 扳手鼠标和键盘、账号右键均打开相同生产表单；任务始终为空、原生发送计数 0；纯净版无入口 | [结果和截图](../output/tools-broadcast-entry/run-1BbKzB/results.json) |
| 项目外安装载荷 | r4 的 83 份 src、9 个运行依赖包/167 份依赖文件与运行时逐项匹配，5 组运行检查通过 | [结果](../output/package/run-TxjVmt/package-results.json) |
| 本地下载页 | r4 新品牌安装器名、版本、哈希、实际文件与载荷白名单通过；未上传或部署 | [结果](../output/acceptance/flyme-0110/download-test-r4.log) |
| 实际安装与升级 | r4 共 12 项通过：新装、同目录升级、0.1.9 跨名称升级、迁移失败回滚、真实锁文件卸载回滚、卸载重装、冲突链接保护、数据/DPAPI/未知文件保留 | [实际报告](../output/installer/installer-results-Free-Rebuild-installer-test-eyanAz.json) |
| 系统条目清理 | 测试安装登记、UUID 专属测试登记和两品牌六条链接均已清理；真实 Run 键前后哈希一致 | [后验记录](../output/acceptance/flyme-0110/system-cleanup-r4.json) |
| 隔离快捷方式回滚 | output 私有 Desktop/Programs 中，真实 ShellLink 经生产快照/删除/恢复后三条字节哈希一致；注册表恢复被明确 stub，不算真实安装通过 | [结果](../output/installer/brand-rollback-debug/isolated-hJfiA9/results.json)、[可重复回归](../output/installer/branding-isolated-tests.log) |

群发 UI 测试使用生产 main、有限桥接、renderer 和原有 MessageJobs 界面；仅 exact-origin 的公开模型夹具，没有把网页任意参数透传为桌面调用。群组 UI 仅使用隔离 demo 和公开草稿，禁止外网，不启用真实代理或翻译接口。[独立复核](../output/acceptance/flyme-0110/independent-review.json)。

r4 相比 r3 仅改变安装 helper 的快照解码，83 份业务 src 逐项哈希不变，复用相同源码的界面结果。实际迁移注入前，旧三条自有链接已真实移除且新版 `_installer/manage.cjs` 已写入；失败后程序全树、完整登记及旧三条链接的目标/字节哈希全部恢复。锁文件卸载另外观察到 EXE/helper 确曾删除后恢复；元数据写入失败专项未注入，不将此项冒充通过。[独立产物复核](../output/acceptance/flyme-0110/independent-review-r4.json)。

名称最终确定前，同一功能实现另通过聊天 16 组、本地流程 13 组；保留在 `output/acceptance/lingodock-0110/ui.json`，属于改名前阶段，不冒称这些带旧显示名的记录就是最终 Flyme 截图。最终名称下已重新验证受影响的 49 组 UI。初轮全量测试中，新增菜单造成旧 46 词断言、第二 dialog 全局变量缺失的 VM 夹具两项失败，更新夹具后保持原断言通过；环境模板出现一次未复现的保存失败，保留原失败记录，增加错误详情，单独 14 项与后续两次完整 952 项均通过，未据此改写生产模板逻辑或声称已定位其根因。

## 安装包

最终交付：`release/Flyme-0.1.10-installer-r4/Flyme-0.1.10-windows-x64-setup.exe`，115,329,085 字节；SHA-256：

`781d38abf27cc7f553ad0e0f4ebc52b639e544e6e0e69ad945376fa4c91e9841`

328 项载荷清单 SHA-256 `cd45768778809e665f9a328becdec03d298c09a8d6c2c23918cdf198c3ee5a6e`；94 项构建输入冻结并与交付文件核对，旧 0.1.9 安装器原件哈希不变。NSIS 3.13，未签名。升级前正常退出旧程序和托盘，运行安装器沿用原登记目录；安装器保留 data，避免两份程序同时操作同一份数据。

以下为历史候选，均不作为本次交付：

第一候选（未通过回滚验收，保留作失败证据，不作为交付版本）：`release/Flyme-0.1.10-installer/Flyme-0.1.10-windows-x64-setup.exe`，115,389,828 字节。SHA-256：

`488de003c6e679a31dcb48356cd1b6f96109a898dc09f70b62da709c99b8dc89`

第一候选安装清单 328 项，SHA-256 `14f3a3785213ba1ef5fc3c319fae1476ed7acb962b44bb238a757a54db7b0311`。

末轮文案补齐后重新编译 r3：`release/Flyme-0.1.10-installer-r3/Flyme-0.1.10-windows-x64-setup.exe`，115,359,129 字节，SHA-256 `2bc45661b8811e1b5a82ba5a45083e0eb0178dc52017bbd8c77c415d0ea37407`；328 项载荷清单 SHA-256 `edebc4cec1af6d44c0f0008ae4968abc961aaefb056d0cfc37f62847daa705e4`。NSIS 3.13，未签名。94 项冻结输入、全部载荷及源码逐项匹配，0.1.9 安装器原件哈希不变。[当前核对与交付暂停记录](../output/acceptance/flyme-0110/current-status-r3.json)。r2 在默认沙箱下无法启动编译器，未生成完整安装器，日志保留；r3 只授权项目内打包，没有执行安装。

第一阶段的私有目录回滚测试将注册表恢复明确 stub，未覆盖中文快照读取，因此当时未能复现。实际测试原来的 `assert.throws(/injected/)` 又会掩盖附带的回滚失败，现已保存完整异常并要求明确恢复成功。后续真实诊断定位编码错误并完成上述最小修复，未增加推测性回退。

自动审批曾拒绝恢复三条临时测试快捷方式的操作，理由是缺少真实 Desktop/开始菜单写入授权；被拒绝的操作未执行，也未绕过。用户随后明确授权限定的隔离测试范围，现已恢复、正常卸载并清理旧失败夹具及本轮测试条目；公开测试数据保留作证据，真实账号 data、未知链接及真实系统启动项未改。默认沙箱下的 Temp 原子重命名曾报 EPERM，保留失败日志；在获准测试上下文中原断言完整通过，没有削弱测试。

## 边界

本次不改变已有翻译行为，不新增真实群发或付费调用验收；没有读取真实账号 data、联系人、登录态或密钥。原版只复用已有静态材料，没有新提取、安装或运行。界面/夹具通过不等于真实平台送达或完整原版等价；原有真实平台、长期运行及系统通知限制继续保留。旧便携 ZIP 默认命名和程序内部身份仍为兼容保留，本次正式交付文件名为 Flyme。

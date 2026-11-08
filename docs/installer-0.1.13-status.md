# Flyme 0.1.13 本地交付核对

本轮只修复普通 WhatsApp 转发选择页的本地备注识别，保留 WebContentsView、沙箱、账号隔离和原生消息流程。真实窗口、相关回归、项目外载荷运行及 11 项实际安装检查均通过，可以交付内部试用。[最终回执](../output/forward-component-fix/run-LOKUoz/delivery.json)绑定源码与安装器身份。随后按用户本次明确授权，2026-10-30 已将同一原件发布到[下载站](https://104.194.153.247/free/)，仅更新版本及安装包，没有公开更新记录；文件哈希一致、下载检查通过。[发布回执](../output/download-publish-0.1.13/results.json)。下方与原始 JSON 的“仅本地交付”保留当时状态，不算本次重新执行客户端或安装验收。

## 根因与原版对照

既有 Free 2.4.48 静态材料 `evidence/analysis/main-s3loYR.decoded.js:3042` 通过 `WAWebName.react` 的 chat/contact 参数绑定备注。当前真实 WhatsApp 仍存在名称组件；但转发行本身只有列表参数，联系人身份位于内部 Name 的第 8／9 层，群身份位于第 6／8 层 chatId。旧适配只读外层行；18 个实际转发行原先识别 0 个，修复后的只读诊断识别 16 个（含 2 群），均与主列表原生身份一致。旧人工 fixture 直接给行放置 chat，未覆盖这个实际形状，是之前验收的缺口。

唯一业务文件变更为 `src/whatsapp-contacts-preload.cjs`，最终 SHA-256 `ee09a11a2224a57efba9e97e815c142dd848a598e633e898ba1ba320848cd362`。从名称 DOM 读取最多 12 层 Fiber，并限制在当前转发行内；只读数据描述符、不执行 getter 或原生模型方法。不明确的 Name 身份不回退到其他行；三个不同身份直接拒绝，两个身份仅合并已证实的 LID／PN 关系。沿用原有侧挂备注控件及 Store／Bridge，转发行优先使用既有 300 项总预算，不搬动 React 节点、不增加权限。

## 实际验证

记录根目录为 `output/forward-component-fix/run-LOKUoz/`。所有已通过逻辑和性能记录绑定同一份最终业务源码；版本元数据及随包说明随后更新为 0.1.13。

- Node：`unit-final-host.log`，1004／1004、失败 0、跳过 0；83 份业务源码测试前后 SHA 一致。`unit-name-three-identities-red.log` 保留三身份歧义的先失败再修复证据；`unit-final.log` 保留默认沙箱中硬链接／文件替换／本机服务权限失败，不计通过。
- 备注生产全链：`output/playwright/whatsapp-forward-notes/run-zkrGSp/results.json`，13 项；使用实际观察到的内部 Name 结构及生产 main／Bridge／Store，覆盖持久化、编辑、别名、账号隔离、原生选择、写入失败和保稿重试。
- 桌面：`output/playwright/desktop-run-DPTvQf/desktop-results.json`，26 项；聊天：`chat-final-results.json`，16 项。早前 DOM 17 项位于 `output/playwright/whatsapp-contact-dom/run-A8SFse/results.json`，之后只收紧身份冲突判定，最终身份逻辑及完整备注调用链已重新检查。
- 真实窗口：`live-ui-results.json`，正常生产入口和实际登录网页 7 项通过；原生窗口直接观察群备注与名称／成员预览没有遮挡，搜索、滚动重用、关闭重开后身份正确，点击备注不勾选收件人。只编辑一条获授权的临时本地备注，随后在正常界面还原；没有发送、转发或选择最终收件人，翻译调用尝试 0。`real-state-restoration.json` 确认 6 份配置／备注文件逐字节恢复，临时私有备份已删除，未复制或重置登录目录。
- 首次实机自动化在 3 项后因 Playwright 测试 locator 构造错误中止，记录保留在 `live-ui-attempt1-results.json`、`live-harness-deviation.json`，未算生产成功。自定义真实 profile 引导此前被自动审批拒绝，未执行；之后取得上述具体授权并使用正常入口完成验收。

## 切换与消息速度边界

`performance-comparison.json` 比较本轮冻结 0.1.12 与最终源码：同 driver、fixture、Electron、8 个实际活跃客体、8,990,137 字节合成历史、40ms 本机 mock、40 秒、40 次受信任切换、200 条消息。双方漏译、重复、串号、后台未读缺失均为 0。挂载 P95 11.17→10.00ms，两次客体 rAF 86.89→63.61ms，来信到译文 DOM 149.40→146.40ms，角标 193.39→193.59ms；没有明显退化，不能据此宣称普遍提速。两次 rAF 是呈现机会，不是像素到屏时间；这个负载没有打开备注布局，不能替代备注性能检查。

`enhancements/browser-summary.json` 为备注 ABBA 对照：每轮 100 个主列表备注、2 个当前 Name 结构转发行、200 条初始消息及 8.2 秒内 80 条追加消息。旧版转发 0 处为已知缺陷，当前 2 处正确且重开保持，覆盖不相等明确保留。四轮扫描均 8 次、LayoutCount 均 40、新长任务均 0，ScriptDuration 旧 64.04／52.35ms、当前 54.49／56.67ms，范围重叠，不称更快。所有实际 main 正常退出、已观察自有 PID 清退，输入哈希稳定。

原版没有运行，不能证明与 Free 同速或完整等价。实机验收没有对外发送消息、调用真实翻译服务或验证服务器送达；电话号码关联加载、长期联网／休眠恢复仍未验收。现有已取消功能及越南语专项跳过边界不变。

## 安装交付

[Flyme 0.1.13 Windows x64 安装器](../release/Flyme-0.1.13-installer/Flyme-0.1.13-windows-x64-setup.exe)，115350220 字节，SHA-256 `8690860ef8cd40b859f4098c9269aa96c7f5a54da860578dce4913871dac7f5d`；328 项载荷清单 SHA-256 `2b4f513f50d1e0196218e28bc7dc443273168cf289041fd7539bb28c2d9ca552`。`source-final-release.json` 冻结 106 项业务、构建、版本及验证输入，并记录运行时与依赖逐文件哈希。独立核对 83 份业务文件、9 个运行依赖／167 文件、运行时白名单和专用随包 README 均匹配，无额外文件、目录、链接、真实 data、登录态或原包材料。[载荷独立回执](../output/forward-component-fix/run-LOKUoz/final-payload-independent.json)。

[项目目录外运行 5 项](../output/package/run-VkVARZ/package-results.json)通过：确切安装载荷复制到系统临时目录，在独立工作目录及隔离数据中运行，不借用祖先 node_modules；实际本机 HTTP／CONNECT、SOCKS 远端 DNS 及错误认证拒绝均通过。退出与精确路径进程残留另由独立查询复核，不把 shell 启动器退出码单独当作 packaged main 的退出证据。

[实际安装 11 项](../output/installer/installer-results-Free-Rebuild-installer-test-tDyaTI.json)通过，使用本版原件及保留的 0.1.12 r2 原件，没有 `--fixture` 跳过：全新安装、同路径升级、0.1.12→0.1.13、运行中拒绝覆盖、真实锁文件卸载失败后完整恢复、正常卸载／重装、快捷方式冲突归属保护。隔离数据树、导航文件、测试登录标记、DPAPI 凭据和未知用户文件全程保留。这些登录标记不等于真实平台登录恢复；失败回滚是卸载事务恢复，没有把它称为降级验收。

[安装后独立只读复查](../output/forward-component-fix/run-LOKUoz/installer-cleanup-independent.json)确认两种品牌的 6 个测试快捷方式、固定安装登记、本次 UUID 测试登记均不存在；精确安装目标、项目外载荷及安装器进程均为 0，旧调试端口 50973 无监听。真实 Windows Run 只读前后及独立复算哈希均为 `2b9df6987e12c71884266c5e1f1d175ba85d7c4109d9994da2a21f7280c9eaa5`。106 冻结输入编译及全部测试后无漂移，EXE 在实际安装前后身份相同。验收实例正常退出，便于用户升级；没有改动真实安装或系统启动项。

`restored-state-final-check.json` 在交付前再次按恢复回执只读核对真实配置／备注 6 份文件，仍与验收前逐字节一致，未记录私有值。本轮只交付本地安装包；现有远程下载站版本没有更新。

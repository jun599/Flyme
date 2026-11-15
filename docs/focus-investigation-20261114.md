# 2026-11-14：窗口与键盘焦点检查

本轮修复了两处可复现的侧栏按钮焦点丢失，并完成 Windows 实际点击、逐键输入和整窗前台检查。没有新增强制聚焦、定时抢焦点或窗口恢复逻辑。版本仍为 0.1.40，未制作安装包、推送或发布。

## 确认的问题与修改

`src/renderer/app.js` 的 `renderSidebarApps()` 原先把未读数和选中样式放在整栏 HTML 字符串中。任一变化都会替换按钮；正在使用的按钮被移除后，键盘焦点丢失。

- 未读角标的创建、更新、移除现在只修改原按钮内部的小角标。
- 从“全部账号”首次选择平台、切换平台或页面时，选中样式现在原位更新，不再重建按钮。实机修复前记录显示：首次点击 WA 后 `document.activeElement` 变成 `BODY`，宿主和整个窗口仍有焦点；修复后首次点击即保持 `BUTTON.sidebar-app.active`。
- 平台排序、增删、图标、账号数量标题等结构变化仍按原逻辑更新；没有修改账号/会话校验、原生视图切换、消息发送、翻译服务或队列。

这两处侧栏行为在九项审查修复之前的 `output/code-review-20261114/snapshot/src/renderer/app.js` 已存在，相应函数与本次焦点调查前冻结副本相同；不能把它们说成九项修复新引入的问题。它们也不能解释聊天输入框所在的整个窗口丢失 Windows 前台。

本次相对九项修复冻结清单，仅变更一份业务源码 `src/renderer/app.js` 和两个测试 `tests/sidebar-rail.test.cjs`、`tests/account-tabs.cjs`。[最终源码清单](../output/focus-investigation-20261114/final-source-manifest.json)。

## Windows 实机验收

使用项目当前源码与 Electron 44.4.3，36 个真实 Electron 隔离会话（WA 普通版/纯净版，各有本地群模型），数据均为公开 fixture。Computer Use 负责实际鼠标与按键；测试脚本只生成模拟来信和读取状态。Windows 前台探针只记录时间、进程身份和窗口句柄，不读取外部聊天或窗口正文。

最终轮次：`output/focus-investigation-20261114/physical-selection-fixed/`。

| 操作/检查 | 实际结果 |
| --- | --- |
| 从全部账号首次点击 WA 平台 | 原按钮保持焦点，无需第二次点击；回车仍能激活 |
| 侧栏在持续来信下保持 7 秒 | 64 次采样，节点、宿主焦点及整窗焦点均保持；180 条来信完成翻译 |
| 实际点击账号 0 → 2 → 0 | 第二个账号逐键输入 `1`，回到第一个账号输入 `w`；两个草稿分属对应账号 |
| 聊天输入框在持续来信下保持 30 秒 | 273 次采样，编辑器身份、草稿、原生 guest、网页和整窗焦点均保持；新增 684 条来信完成翻译 |
| 保持结束后不重新点击输入框 | 继续按 `e` 得到 `we`，退格回到 `w`；可信事件为 `insertText`/`deleteContentBackward`，不是粘贴 |
| 约 186 秒实际操作期间的系统前台 | 从首次平台焦点快照到最后输入快照，没有 Windows 前台归属变化，也没有 BrowserWindow blur |
| 程序是否自动抢回焦点 | 同一观察期间没有窗口/网页 `focus` 或窗口显示、隐藏等探针记录的主动调用 |
| 消息与清理 | 共 864 条模拟来信完成翻译，零发送；源码测前测后相同，所有自有测试进程正常退出 |

完整结果见[最终验收汇总](../output/focus-investigation-20261114/final-acceptance.json)、[实机结果](../output/focus-investigation-20261114/physical-selection-fixed/load/results.json)。原始 Windows 前台和 Electron 焦点事件分别为该轮 `foreground.ndjson`、`load/performance/focus-events.json`。

这证明当前源码在本轮 Windows 实际操作和隔离负载中通过，不等于 36 个真实平台账号、60 账号规模、真实网络或长期运行均已验收。最终焦点诊断模式不运行完整 90 秒吞吐流程，不能把启动参数中的 90 秒、72 次切换写成该轮实测数据。

## 自动回归与保留记录

- 侧栏角标红例保存在 `sidebar-before-fix.log`；选中样式新增的两条红例保存在 `active-before-fix.log`，8 项中 2 项失败。修复后相关四个文件 **37/37** 通过，见 `active-after-fix.log`。
- 最终完整单元 **2624/2624**、桌面流程 **28 项**、账号标签与真实 Chromium DOM 焦点流程 **6 项**通过。日志位于 `output/focus-investigation-20261114/`：`npm-test-final-authorized.log`、`test-desktop-final.log`、`test-tabs-final.log`。
- 最终完整单元首轮在受限环境下 2608 通过、16 失败，涉及本地链接、网络和子进程权限；原日志 `npm-test-final.log` 保留。通过允许的权限申请后以相同源码、断言完整重跑，没有跳过、放宽测试或把权限失败记作通过。
- 早期 `physical-resume` 的输入保持通过，但 Computer Use 的 `type_text` 产生可信 `insertFromPaste`，未满足原有 `insertText` 断言，因此整体失败保留。最终轮改用实际按键，并保留原断言。
- `physical-keys-resumed` 的逐键输入保持通过，但首次平台切换后按钮焦点前置条件失败；由上述选中样式重建确认根因。`physical-keyboard-final` 是修复前对已选按钮再次点击后的通过轮次，不替代最终修复后首次点击验收。
- 用户 Esc 停止的轮次保留为停止，未计通过。没有将重跑结果覆盖旧记录。

## 整窗失焦与 Free 对照的结论边界

最初 `output/code-review-fixes-20261114/dense-36/results.json` 失败时，编辑器及草稿仍在，整窗与网页都失焦，输入后没有新挂载或导航；当时没有记录 Windows 前台进程。因此仍不能追溯证明是外部程序、Electron 行为还是其他回归，不能用此次通过抹掉这个缺口。

本轮增加了系统前台归属记录。较早的 `physical-before` 观察到外部程序获得前台与 Flyme 的窗口 blur 对应；这是该轮的证据，不代替最早一次失败的证据。也发现旧自动化中 Electron `isFocused()` 并不足以证明真实键盘前台归属，故最终验收同时检查 Windows 前台、原生窗口/guest、DOM 焦点与可信逐键事件。

Free 2.4.48 的普通聊天页采用持续挂载 `<webview>` 并以 CSS 隐藏非当前页；Flyme 使用 `WebContentsView` 切换挂载，结构确有区别。已核 Free 普通未读更新和切换链没有主动聚焦，用户点击系统通知才聚焦。静态结构差异不是此次整窗失焦的已证根因；没有据此改写 Flyme 视图架构或加入无条件聚焦。

具体原件身份、行号/字符位置和 REA 覆盖限制见 [Free 焦点机制对照](../output/focus-investigation-20261114/free-comparison.md)。原版只做静态分析，未运行 Free、操作真实账号、调用真实翻译 API、读取真实聊天或发送消息。

# 关闭窗口与工具栏交互核对

日期：2026-10-26（America/New_York；运行的UTC时间见JSON）。本轮按用户要求修复标签“×”与工具栏，并检查直接相关的目标绑定、关闭会话、导航、缩放和确认重入。上轮证据保留在 [验收结果](acceptance-results.md) 中，本轮结果独立记录。

用户随后明确批准“按原版恢复批量关闭，并保留登录目录”。此前批量删除配置的审批阻塞已解除，当前实现和验收包含批量关闭；首轮`blockedApproval`记录仅作为历史保留。

## 证据与范围

- 原规格：[UI-03/04/05、ACC-05/06](spec-ui-workflows.md)，来自原包静态材料和已提供界面；本轮没有安装、运行或加载原版。
- 本轮核心：[interaction-unit-results.txt](../output/acceptance/interaction-unit-results.txt)，主 Agent 实际运行57项核心/协议检查通过，包括批量元数据原子提交和分区保留检查。
- 本轮新增：[interaction-parity.cjs](../tests/interaction-parity.cjs)，隔离Electron真实UI、native WebContents清单、回环网页和自有Storage标记；保留首轮12项，新增4组已授权批量关闭检查。
- 批量恢复前的独立复核：[interaction-audit-post-fix.json](../output/acceptance/interaction-audit-post-fix.json)只读检查当时11份源码及P12证据；I-01至I-04与完成期确认重叠问题已修复，当次未发现新的未决交互问题。该报告不冒充后续批量实现的源码复核。
- 原桌面/本地工作流的断言保留，入口按当前账号菜单/设置工具卡调整；原suspend用例继续走“关闭会话”菜单。
- 所有profile、截图和日志在output新目录；没有触碰真实data、真实平台联系人、付费API或打包产物。

## 逐项核对

| 交互 | 原证据/用户要求 | 当前修复 | 真实UI结果 | 剩余缺口 |
| --- | --- | --- | --- | --- |
| 标签× | ACC-06：确认后removeApp | 统一“温馨提示 / 确定关闭当前聊天窗口？”；确认只删除捕获ID的账号元数据，保留网页登录分区 | 448×140确认框；取消、ESC、灰×均保持state、选中及所有native ID；确认关闭目标guest并回退同平台账号 | 登录态只用自有Storage标记和分区目录验证，真实平台恢复未验收 |
| 关闭会话 | ACC-05：isOff，不确认、不removeApp | 独立菜单入口，持久化isOff，释放guest，清本地观察计数 | 后台C有一条观察消息后，在A当前时关闭C；C元数据留下、计数清0、A不改变 | 观察计数不冒充平台真实未读；原生通知实测仍未覆盖 |
| 已关闭账号 | ACC-05：打开会话/关闭该窗口 | hover保留两个独立动作，关闭占位同时提供重开和关闭窗口 | 已关闭标签可弹删除确认；占位关闭取消不重开；最后平台账号删除后回退其他平台 | 不执行网页登录退出/磁盘会话清除 |
| 确认目标 | ACC-06以appId稳定定位 | 不用当前选中ID替代原目标；已删目标温和结束 | 确认期间换账号仍只删原目标；目标先被删除不伤其他账号 | 竞态由本profile可信IPC注入，正常操作仍走实际UI确认 |
| 确认重入 | 同一确认动作不能串回调 | showModal序列和确认token校验，完成期仅当前token可关闭/刷新UI | 通过：同一轮A/B按钮重入只删B；真实A删除回执被测试包装延迟，B确认显示后放行A，B仍显示且未被删除 | 测试仅延迟本profile真实IPC回执，不替代实际删除；未覆盖所有模态动作的两两组合 |
| 水平工具栏 | UI-03展开/收起与页签数；UI-05一个翻译设置图标 | 右端仅展开/收起（当前平台数量）与原静态翻译设置图标，唯一+放标签末尾 | 展开/收起状态、数量、右侧按钮集合、尾部唯一+及实际截图 | 当前按用户截图/静态交互核对，不声称全平台像素等价 |
| 纵向布局 | UI-03平台分组/压缩 | 保持分组及合理列布局，操作仍绑定当前平台 | 实际切纵向，检查根布局无横溢，工具可达 | 复杂DPI/触屏/拖动规模沿用上轮部分验收限制 |
| 手翻/诊断/网页工具 | 原UI-04菜单与UI-05快捷条职责有别 | 移到当前账号菜单和设置“当前账号与工作区工具”卡 | 手翻可打开/关闭、诊断可见、网页控件可用；快捷条不再堆常驻工具 | 真实网站和系统外链/下载没有本轮实测 |
| 非当前菜单 | 原UI-04仅部分动作允许非当前 | 修改/刷新/显隐仅当前；主页/后退/前进绑定捕获账号ID | 非当前C菜单不显示当前专属项，回主页只导航C，A选中和native ID不变 | 后退/前进完整站点历史矩阵未本轮执行 |
| 缩放 | UI-04：10%–200%，写账号设置 | zoomLevel默认100，整数校验、持久化；加载/重开恢复 | 实际点击110%，native zoomFactor=1.1；刷新、关闭会话及重开仍110% | 高缩放下真实第三方页面布局未验收 |
| 最后账号 | ACC-04/06：平台回退、全部空回应用中心 | 移除排序/记忆中的已删项，最后账号回应用中心 | 同平台、最后平台、最后全局账号三层回退；最终只剩主renderer，无孤儿guest | 原生Signal/LINE未实现范围不变 |
| 批量关闭窗口 | 原UI-04与ACC-06按现存webview集合removeApp；用户后续明确授权并要求保留登录目录 | 打开确认时捕获本平台live IDs；提交时只删除其中仍同平台且打开的元数据，原子提交后释放native，不删除分区 | P16四组通过：取消不变；本平台E/G关闭；跨平台W、已关H、未挂载I和后来打开J保留；已关K/已删L跳过；批量最后账号回应用中心 | 登录态只用自有Storage分区验证，真实平台登录恢复仍未验收 |
| 原生网页右键旧回调 | 已删WebContents不应回退到新账号或抛未捕获异常 | 主进程对旧record统一live检查并catch，绑定原目标 | 主 Agent源码修复；未模拟实际OS右键菜单点击 | 本轮标源修复未验收，不以DOM菜单用例代替 |
| 账号菜单外观 | 原UI-04为按点击坐标定位的下拉菜单 | 当前仍使用本地工具弹窗承载账号操作 | 功能入口和目标语义已测，不把弹窗称为原下拉菜单复原 | 菜单外观与定位未对齐 |
| 分组表单 | 原ACC-07新增/改名对话框400px、最多10字符 | 当前groupManager仍为组合管理页，核心与UI上限60字符 | 既有建组/迁移行为有D/L证据，不等同原表单等价 | 对话框结构、宽度和字符上限仍有已知差异 |
| IP/日志与独立排序 | 原静态交互还有IP跳转、guest日志和各布局独立排序 | 未在本轮恢复或声称等价 | 独立源码复核确认属于已知差异，不列通过 | IP跳转、日志采集/日志目录语义，横纵独立顺序及默认组排序仍有兼容差异 |

## 批量授权后的最终结果

先按P16→D24→L13串行执行，随后因native截图抓到菜单前一帧，补上绘制帧同步和modal元素截图，再运行同一P16；产品源码未变。以下最终报告均为`passed:true`、自然退出码0；原有P12、D24、L13断言保留。当前没有批量审批阻塞，P报告`blocked=[]`、`overall=complete`仅表示本套16项范围完成，不是72项原规格全部通过。

| 证据 | 最终不可变报告 | 实际结果 |
| --- | --- | --- |
| P16 | [run-R7IvHR/results.json](../output/interaction-parity/run-R7IvHR/results.json) | 原12项及新增4组批量关闭均通过，`failed=[]`、`errors=[]`、退出0；记录用户明确授权，补齐实际确认框截图 |
| D24 | [desktop-run-lvOdL1/desktop-results.json](../output/playwright/desktop-run-lvOdL1/desktop-results.json) | 既有24项通过，退出0 |
| L13 | [run-gbYYba/results.json](../output/local-workflows/run-gbYYba/results.json) | 既有13项通过，`failed=[]`、`pageErrors=[]`、退出0；两次自然关闭292ms、275ms |

最终P记录时间为`2026-10-27T00:36:52.560Z`，L记录时间为`2026-10-27T00:35:01.260Z`。三份报告都保存全部11份`src`下`.cjs/.js/.html/.css`源码的起止SHA-256，`sourceChangedDuringRun=[]`；三报告结束哈希及收尾时当前源码一致。与首轮单窗口版本相比，仅core、main和renderer app源码哈希变化，其余8份相同。前一次通过的P16 [run-nuMcnk](../output/interaction-parity/run-nuMcnk/results.json)保留；其`bulk-close-confirmation.png`为前一帧菜单，不作为确认框视觉证据。

批量验收中，新建账号、菜单、取消和确认采用实际UI。为制造确认期间的并发变化，未挂载I通过设置页下普通`saveAccount` IPC创建；新窗口J通过普通保存/展示IPC在确认后建立live WCV；K关闭/L删除通过可信IPC注入。测试没有直接改Store或native映射。断言同时核对public实时ID清单、native WebContents身份、实际closed/skipped返回值、账号元数据和磁盘Storage目录。最终账号清空后只剩主renderer，无孤儿guest。

![批量关闭确认：仅列本平台捕获窗口并说明保留登录目录](D:/free2号/output/interaction-parity/run-R7IvHR/bulk-confirm-dialog.png)

[完整原生窗口截图](../output/interaction-parity/run-R7IvHR/bulk-close-confirmation.png)、[确认后的实际账号列表](../output/interaction-parity/run-R7IvHR/bulk-captured-result.png)、[本版单窗口确认框](../output/interaction-parity/run-R7IvHR/close-confirm-dialog.png)及[本版工具栏](../output/interaction-parity/run-R7IvHR/toolbar.png)均来自同次P16运行，确认框两种截图已实际看图核对。

## 首轮单窗口结果和截图（历史）

用户补充批量授权前曾按以下顺序串行运行。三个独立报告均为`passed:true`、自然退出码0，源码起止未变；这些身份保留为历史，不代表后续批量源码。

| 证据 | 最终不可变报告 | 实际结果 |
| --- | --- | --- |
| P | [run-0F7E9x/results.json](../output/interaction-parity/run-0F7E9x/results.json) | 12项通过，`failed=[]`、`errors=[]`、退出0；`overall=partial-blockedApproval`保留批量关闭阻塞 |
| D本轮 | [desktop-run-kOigqR/desktop-results.json](../output/playwright/desktop-run-kOigqR/desktop-results.json) | 既有24项通过，退出0；菜单和工具入口随产品调整，断言保留 |
| L本轮 | [run-kOmyxM/results.json](../output/local-workflows/run-kOmyxM/results.json) | 既有13项通过，`failed=[]`、`pageErrors=[]`、退出0；两次正常关闭分别294ms、283ms |

P记录时间为`2026-10-27T00:22:12.071Z`，L记录时间为`2026-10-27T00:25:14.408Z`。三个报告均保存`startingSourceHashes/sourceHashes`，覆盖`src`下全部11份`.cjs/.js/.html/.css`文件（包括样式、宿主preload、权限模块和demo）；`sourceChangedDuringRun=[]`，三个报告的结束哈希及该次收尾时磁盘源码完全相同。具体SHA-256以报告为准。D使用上述独立目录，旧`output/playwright/desktop-results.json`保留为更早历史证据。

测试中取消/ESC/灰×保持完整账号状态和native WebContents身份；删除确认只移除目标元数据，保留自有Storage分区。最终删除最后账号后native清单只剩主renderer，没有残留guest。`run-VuuboV`、`run-Kuz5St`、`run-SnbTE6`保留了脚本启动变量、源码变动及计数fixture定位过程；修正的是测试准备，不删除产品断言。原生网页右键旧回调仍只获源码修复，未做实际OS菜单点击验收。

下图是首轮P12运行中的实际UI截图；同一单窗口交互在后续P16保留回归。

![确认关闭窗口，448×140](D:/free2号/output/interaction-parity/run-0F7E9x/close-confirm-dialog.png)

![水平账号栏：标签末尾加号和右侧两个控件](D:/free2号/output/interaction-parity/run-0F7E9x/toolbar.png)

另有[关闭会话后的双动作](../output/interaction-parity/run-0F7E9x/closed-session-actions.png)、[旧删除回执完成后新确认仍显示](../output/interaction-parity/run-0F7E9x/completion-overlap-preserved.png)和[纵向布局及工作区工具](../output/interaction-parity/run-0F7E9x/vertical-workspace-tools.png)。

首轮批量关闭曾为审批阻塞：自动审批拒绝新增批量删除持久化配置，理由是该数据范围授权不明确；当时实现未应用，也未以旧delete-all、循环删除或全部暂停绕过。用户后续明确授权后已恢复并验收，不再列为当前阻塞。真实平台登录恢复、原生菜单点击和上轮尚未实现/未验收能力继续保留缺口，产品不能称为全功能完成。

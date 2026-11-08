# 菜单、分组、独立排序与日志/IP核对

> 本页保留四处修复前阶段的P22失败身份及该阶段功能记录。后续闭态菜单、代理凭据、角标和声音已修复，最终P23及全部本地回归通过，当前结论与未完成清单见[four-fixes-review.md](four-fixes-review.md)。不将下方历史失败当作当前结果。

日期：2026-10-26（America/New_York；实际运行UTC时间见报告）。结论：**本轮补齐功能已有隔离操作证据，但交互回归未全部通过，不能标为上线通过。** 关闭态账号标签的“⋯”按钮被操作层遮挡，真实鼠标点击不可达；右键备用只用于继续诊断，不抵消这个失败。全面核对结论另见 [prelaunch-review.md](prelaunch-review.md)。

范围为菜单外观、分组表单、横竖独立排序、日志/IP与刷新。只运行本地重写版与隔离fixture，没有安装、运行、加载或打包原版，没有迁移真实data。

## 已实施的模型与兼容政策

`accounts/groups`保留实体数组。`horizontalOrder`、`verticalOrder`和`groupOrder`分别保存各平台横版账号、竖版账号和可见组的ID顺序；跨组与多选移动只更改竖版与groupId，平台顺序仍独立。默认组可排序，仍禁止改名、删除。旧version1缺字段按原数组顺序只在内存初始化，读取不改写、不重排、不丢账号；下一次正常保存才写入扩展模型。

新操作遵循原静态顺序：新组置前，新账号横序末尾/目标组竖序开头，删组成员保持相对竖序并追加到已有默认组成员后。实体数组仍保持原顺序，不为这些新规则重写旧盘排序。

新建与真正改名分组最多10字符，已有合法11–60字符旧名读取保留且不截断；完全相同原名可继续保存，改成其他名字须符合10字符。原始空格保留，trim只检查空白/保留名称，重名按原值比较。

日志采用本地有限诊断快照与分类事件，不猜测原日志对象结构：明确排除正文、昵称/JID、原始HTML、浏览器存储、URL、凭据及原始错误文本。查看窗口IP沿用目标WebContents现有session和代理打开固定站点，不用宿主Node请求替代该账号。

Telegram Z原特殊刷新会先注销当前origin全部ServiceWorker。首次自动审批拒绝后未绕过；用户随后明确答复“允许按原版重置 Telegram Z 网页组件后刷新”，该分支已获授权并实现。当前为同一WebContents注销该账号当前origin的Service Worker后刷新；不主动删除Cookies或登录目录。普通平台刷新重建WebContentsView并保留账号session和缩放。测试使用localhost专用Service Worker，未运行真实Telegram。

## 验证证据

- [prelaunch-unit-results.txt](../output/acceptance/prelaunch-unit-results.txt)：主Agent本次完整运行67项单元检查通过；首次沙箱回环端口限制失败另存，获准后原测试通过。
- [P诊断报告](../output/interaction-parity/run-lEALiQ/results.json)：22组行为检查完成，整体`passed=false`、测试进程退出1；唯一失败`closed-tab-menu-pointer`。报告包含命中测试、截图和明确的右键备用说明。应用两次自然退出0、无pageerror、源码12份起止一致，最终没有孤儿guest。不能写成P22全部通过。
- [首次P失败](../output/interaction-parity/run-zvqEzz/results.json)：原“⋯”点击被`.closed-tab-actions`拦截，保留失败证据。后续没有删除断言或修改产品源码消除此失败。
- [D桌面报告](../output/playwright/desktop-run-nan1cn/desktop-results.json)：24项通过，自然退出0、源码12份起止一致。
- [L本地流程报告](../output/local-workflows/run-DxSu1l/results.json)：13项通过，`failed/pageErrors=[]`，两次自然退出0、源码12份起止一致。
- [G隔离guest报告](../output/acceptance/prelaunch-chat-results.json)：本次9组通过，测试进程退出0、源码12份起止一致；不将runner退出等同未记录的fixture应用生命周期检查。

四份报告的文件哈希、实际命令退出码及与当前源码逐文件比较见 [prelaunch-integration-manifest.json](../output/acceptance/prelaunch-integration-manifest.json)。应用退出0与测试进程失败是不同字段：P仍因真实入口缺陷退出1。

P的实际操作包括坐标菜单的ESC/外点取消及目标过滤、400px新增/改名与空白/保留名/原空格校验、横竖及组排序独立与重启持久化、删组成员顺序、真实诊断文件写入及目录打开失败、导航期间日志partial、非当前账号IP的原session/代理和失败显示，以及普通/TGZ刷新。IP站点完全由route本机替身响应，目录打开使用OS调用spy而文件写入真实；它们不证明真实IP服务或Windows资源管理器兼容性。

日志内容有明确差异：原静态代码会导出完整HTML、浏览器配置与正文相关信息，本地版不复制这些原始敏感载荷，仅导出白名单诊断和分类事件。没有真实平台登录/收发、真实OpenAI账号、长时间运行、系统DPI矩阵或原版运行像素基准，均不在本轮通过范围。

## 既有证据

前轮×、工具栏与已授权批量关闭的P16/D24/L13身份保留在[交互核对报告](interaction-parity-review.md)，不覆盖其截图、源码哈希或历史审批过程。全72项原规格状态仍见[验收结果](acceptance-results.md)，不将本轮测试总数当作全功能完成。

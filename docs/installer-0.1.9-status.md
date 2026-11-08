# 0.1.9：WhatsApp 归档会话识别修复

2026-10-28。本轮修复 WhatsApp 普通版和纯净版归档列表位于主列表容器之外时，会话被误判为未识别的问题。随后按用户明确授权，已将同一 SHA-256 的安装包发布到 [下载站](https://104.194.153.247/free/)，主入口从 0.1.8 更新为 0.1.9，旧版文件保留。发布校验见 `output/download-publish-0.1.9/results.json`；原开发验收 JSON 的未发布标记是当时状态，本次上传不代表新增真实平台验收。

## 问题与修改

原代码只查询 `#pane-side [aria-selected="true"]`，并要求它与 `#main > header` 的原生聊天标识同时匹配。归档选中行移到外侧 grid 后，即使标题和输入框存在，也会返回 incomplete，阻断翻译发送。独立回归在旧代码中复现了这一限制。

现在同时读取主列表与外侧聊天 grid 的可见选中行，排除 `#main` 内消息选择；仍要求唯一选中行与标题的原生 JID/type 一致。重复、冲突、无效标识、getter 和无可靠选中行继续拦截，不根据联系人名称或单独标题猜测目标。旧 DOM 回退也汇总全部可见目标，不只采用第一个。

会话类型保留并自动识别，服务于私聊、群聊和频道的翻译规则。归档是列表位置，不改变会话类型；“群/频道翻译”关闭时，相应翻译仍暂停。会话标识用于对象设置、译文归属及发送确认，切换目标后旧请求继续失效。

## 本次验证

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 全量 Node | 942 项通过，0 失败/跳过；包含 9 项新增身份回归 | [日志](../output/acceptance/archived-019/unit-unrestricted.log)、[结果](../output/acceptance/archived-019/unit-unrestricted.json) |
| Electron 聊天回归 | 16 组通过，含 WA/TG 收发、草稿及目标变化保护 | [结果](../output/acceptance/archived-019/chat.log) |
| Electron 桌面回归 | 26 组通过 | [结果](../output/acceptance/archived-019/desktop.log) |
| 新增归档完整流程 | 两 WA 变体共 22 组、24 次唯一 HTTP 翻译请求、6 次精确对应的夹具原生提交 | [结果及截图](../output/whatsapp-archived/run-xjedO8/results.json) |
| 项目外完整载荷 | 5 组通过；83 份 src、9 个锁定依赖包/167 份依赖文件及运行时精确匹配 | [结果](../output/package/run-aYk6YV/package-results.json) |
| 安装器生命周期 | 10 项通过，含实际 0.1.8 → 0.1.9 升级、卸载与重装 | [结果](../output/installer/installer-results-Free-Rebuild-installer-test-gJXn3F.json) |

归档测试使用生产 main、ChatBridge、renderer 和 chat-preload，localhost OpenAI 格式 HTTP 服务等待 25ms；成功路径为中文 Enter → HTTP 翻译 → 宿主确认界面 → 实际确认按钮 → 夹具原生提交。入站结果核对对应消息的实际译文 DOM。取消、编辑草稿、同名不同 JID、迟到收发结果和旧确认均有“不新增提交”断言；私聊、群聊和频道规则分别验证。没有通过手动构造成功命令替代链路。[独立复核](../output/acceptance/archived-019/independent-review.json)。

两个账号各 12 次主列表/归档交替并换目标，共 24 次，从本机发起夹具导航到宿主识别回执及 guest 两次 rAF：P95 333.2ms，最大 339.5ms。计时含 Playwright 与状态观察开销，不是纯 DOM 识别耗时；没有网页下载、远端模型或原版 Free 的速度对比，不能与历史热标签切换指标直接比较。

首轮全量测试受沙箱网络、链接和文件替换权限限制，原始失败保留在 `output/acceptance/archived-019/unit.log`；在允许的隔离环境原样重跑后全通过。归档夹具前两次在已捕获同 JID 基线后重置消息集合，制造顺序锚丢失；失败 run-0myF5Z、run-jxD8HD 保留，修正为 DOMContentLoaded 前初始化空归档，并仅在真正换目标时重建集合，生产代码未因此放宽。载荷检查首次误用便携模式而拒绝 `_installer`，改用既有 `--installer-payload` 模式通过，未削弱白名单。

## 本地交付

[Windows x64 安装包](../release/Free-Rebuild-0.1.9-installer/Free-Rebuild-0.1.9-windows-x64-setup.exe)，115,417,439 字节，版本 0.1.9 / PE 0.1.9.0，SHA-256：

`440404456d0336394164f2bcb26ab8eb2995b356ed5762aa0ab22394deef68fa`

安装清单 328 项，SHA-256 `22a277a6cd9f5075f4fddaa3428a8d22187c200b3d00b7a1d5ee06125e9d57ee`。NSIS 3.13，当前用户范围，未签名。85 项核心输入中仅 `src/chat-preload.cjs`、package 和 lock 变化，其他 82 份 src 与本轮起点相同；另冻结打包脚本和说明等，共 92 项。0.1.8 安装器原件哈希未变。[冻结和交付身份](../output/acceptance/archived-019/delivery.json)。

实际 EXE 完成隔离新装、运行时拒绝覆盖、文件锁卸载回滚、原目录升级、卸载/重装和 0.1.8 → 0.1.9 升级。公开 data、登录标记、DPAPI 凭据及未知文件保留，快捷方式按归属处理，自建登记/测试启动项清理完成；真实 Windows Run 键只读且前后哈希一致，未关闭或修改真实账号环境。测试 EXE 前后哈希匹配构建记录。

安装前退出旧软件及托盘，使用原安装目录升级；首次安装不自动搜集其他目录的账号。不要让两份软件同时使用同一 data。

## 验证边界

本次覆盖的是外侧 `role=grid` 且保留 `aria-selected` 的公开归档结构，尚未取证用户截图中的实机 DOM；缺少可靠标识的未知布局仍会拦截。未访问真实 data、登录态、联系人或密钥，未发送真实 WhatsApp/TG 消息或调用用户真实 API；夹具提交不代表服务端送达。原版 Free 未新增提取、安装或运行，不宣称完整等价、同速或已满足公开上线条件。既有真实平台、通知、语音及长期运行限制继续保留。

# 纯净版译文右键复制：源码修复，未打包

2026-11-05，用户确认发生在 Flyme 0.1.22。当前源码已修复，交付的 0.1.22 安装包保持原件，没有重建或发布。

## 原因及修改

`src/main.cjs` 的聊天网页右键菜单原来使用默认 `role:'copy'`。实际点击 Windows 菜单时没有可靠地保持发起菜单的 WebContentsView 为复制目标。译文选区仍在、菜单可用，但剪贴板序号没有变化。纯净版与普通版共用此入口；不是纯净版被复制权限排除，也不是翻译文本禁止选择。

只把菜单第一项改为明确调用发起菜单的 `contents.copy()`，沿用现有 `forLiveView` 失效检查；已关闭、替换或移除的账号不能接收旧菜单命令。仍走 Chromium 原生选区与 copy 事件，没有新增剪贴板 IPC、放宽权限或改变收发、翻译、账号切换逻辑。

`tests/translation-copy.test.cjs` 新增菜单目标绑定与失效检查。原有 `tests/translation-copy.cjs` 增加 `--pure` 参数，菜单调用不再显式传入 guest 冒充默认 role 的真实目标；测试固定关闭去句号，以便检查原样中文、多行和部分选区。

## 实际证据

- 修复前程序触发菜单 5 项通过：`output/translation-copy-pure-20261105/fixed-sLTJBJ/results.json`。这条路径仍不是系统菜单物理点击，不能据此否定用户问题。
- 修复前实际系统菜单失败：`output/translation-copy-pure-20261105/fixed-6tT08w/results.json`。Computer Use 从真实菜单树点击 Copy，菜单关闭，但公开文本的剪贴板序号未更新。未读取原剪贴板。
- 修复后纯净版 5 项通过：`output/translation-copy-pure-20261105/fixed-vDeoBp/results.json`。两次真实系统菜单鼠标点击均取得完整中文和换行，原站竞争事件存在时也成功；真实鼠标拖选、Ctrl+C 部分选区、输入框原有快捷键处理通过。
- 修复后普通版真实系统菜单 1 项通过：`output/translation-copy-pure-20261105/fixed-radzLD/results.json`。公开多行译文完整复制。
- 全量 Node：1439/1439，`output/translation-copy-pure-20261105/node-results-unsandboxed.json`。首次默认沙箱 15 项因文件 EPERM/本机监听 EACCES 失败，原记录保留；允许隔离测试所需访问后同套检查全部通过。
- 桌面回归：28 组，`output/playwright/desktop-run-d7S34s/desktop-results.json`。

系统菜单诊断使用唯一标题的隔离窗口，公开本机 WhatsApp fixture 和 mock 翻译；只在剪贴板序号变更且归属测试进程后读取本次公开文本。没有读取原剪贴板、真实聊天或密钥，没有向真实账号发消息，窗口均正常关闭。

失败原件保留：`fixed-0UzuFa` 在复制前因默认去句号导致旧夹具期望不匹配而停止；`fixed-5KcYj7` 的 Windows 自动化返回坐标几何不可用，未完成实际点击，不作为修复失败或成功证据。重新完整观察菜单截图后，`fixed-vDeoBp` 完成实际动作及剪贴板核验。

## 范围与未验项

本轮仅修改共享右键复制入口及相关测试，未制作安装包。用户另一台电脑尚未安装本次源码，不能把本地隔离通过写成远端已恢复。未单独实机验证 Telegram 的复制路径或长期运行；白屏等待链与文字群发误判仍是此前确认、尚未实施的独立事项。

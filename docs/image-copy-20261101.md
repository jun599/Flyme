# Flyme 0.1.17：网页图片复制与标题版本

后续发布状态：2026-11-01 已按用户部署最新版的明确授权，将本文同一 0.1.17 原安装器发布到[正式下载站](https://104.194.153.247/flyme/)，主入口从 0.1.16 更新为 0.1.17；文件哈希及公开下载检查通过，不添加更新记录，旧 `/free/` 地址继续跳转。[部署回执](../output/download-publish-0.1.17/results.json)。下文与原始交付 JSON 的“未部署”保留本地验收完成时的状态，本次未重新执行客户端或安装生命周期验收。

用户后续截图确认：出问题的是 WhatsApp 网页自己的消息菜单“复制”。此前按 Electron 宿主右键菜单缺项调查的方向不适用；新增的宿主“复制图片”入口及四项配套测试已撤回，原宿主菜单保持原行为。最终修复沿用用户原来的网页按钮。

## 根因和修复范围

旧权限策略只接受媒体和通知，实际拒绝网页的 `clipboard-sanitized-write`。隔离 Electron 中真实点击调用图片复制时，Chromium 报 `NotAllowedError: Write permission denied.`，权限请求明确被生产处理器拒绝，剪贴板序号前后未变。原始红测为 [web-clipboard-HoYBNK/results.json](../output/image-copy-20261101/web-clipboard-HoYBNK/results.json)。

`src/permissions.cjs` 和 `src/main.cjs` 现在仅为受支持平台的官方 HTTPS 同源主框架提供一次写入：必须是当前账号的当前可见客体、窗口和网页均聚焦，并有五秒内的原生点击或明确复制按键。令牌绑定导航代际及账号激活票据，成功准许后即消耗；失焦、导航或账号切换使旧令牌失效。没有授予剪贴板读取或持久授权，没有新增网页 IPC、图片下载、后台扫描或依赖，容器与沙箱保持。权限及原生事件接口依据 [Electron 44.4.3 源码](https://github.com/electron/electron/tree/v44.4.3)。

左上角显示 `Flyme <实际运行版本>`，复用运行时版本信息，与“关于”一致；本版为 `Flyme 0.1.17`。没有写死版本号或增加额外配置。

## 实际复制和粘贴证据

经用户授权，使用公开白色 1×1 PNG，执行且仅执行一次真实系统剪贴板写入，未读取原内容。官方 WhatsApp HTTPS 地址由独立 session 的本地协议夹具提供，不访问真实站点或账号。

1. [web-clipboard-gE29qd/results.json](../output/image-copy-20261101/web-clipboard-gE29qd/results.json)：真实点击、真实 Clipboard API 和生产权限处理器；写入 promise 已成功，序号由 1087 变为 1094。随后测试工具因未记录到剪贴板 owner PID 而停止在粘贴前，此轮的整体失败原件保留，PID 40048 的具体归属未知，不改成通过。
2. 独立复核确认新序号 1094 未变化后，只恢复粘贴步骤，没有再写一次。[web-clipboard-1aFyAp/results.json](../output/image-copy-20261101/web-clipboard-1aFyAp/results.json)：在新的空白隔离输入区实际按 Ctrl+V，得到可信 paste 事件，PNG 为 1×1，RGBA `[255,255,255,255]`，检查通过，正常退出。仅检查本次已知公开图的粘贴像素，不读取原剪贴板、文字或 HTML。
3. [clipboard-behavior-identity.json](../output/image-copy-20261101/clipboard-behavior-identity.json) 核对最终生产权限与原生事件代码和实测分支逐字节一致。版本元数据更新和撤回旧宿主入口没有改变这两段行为。

早期两次宿主菜单探针的超时／用户输入保护中止，以及上面的 owner PID 守卫失败均保留在 output，不计为实际 WhatsApp 消息菜单成功。**本轮验证了生产权限处理、真实系统写入和实际粘贴链路，没有操作已登录 WhatsApp 的那一个消息菜单。**

## 回归与交付

最终冻结 260 份源码、测试和构建输入，版本 0.1.17；Node 1249/1249、桌面 27、聊天 16 通过。覆盖权限来源、后台／旧客体／导航失效、一次授权、复制按键和标题运行时版本，以及原有草稿、翻译与收发路径。全量回归前后及打包冻结输入一致，见 [source-final-release.json](../output/image-copy-20261101/source-final-release.json)；冻结 SHA-256 为 `9304aaf32f776ec2946e4efda67a621b72e8d83173c5286419c4955bee3f187e`。

本地安装包：[Flyme 0.1.17](../release/Flyme-0.1.17-installer/Flyme-0.1.17-windows-x64-setup.exe)，115473956 字节，SHA-256 `93a6005901c3893596a16720862c2915ea4e51e62267235aa0570bd0bea35fa6`。两份项目外载荷各 5 项、安装器事务自测 11 项、实际安装生命周期 11 项通过，包含原 0.1.16 升级、锁文件卸载失败回滚、卸载重装及数据／DPAPI 保留。正常打包应用的[标题与关于截图](../output/image-copy-20261101/title-017-7UbqWu/about.png)已经目视核对。

独立核对 330 项清单和 331 个实际文件、85 份源码及 9 个依赖／167 文件，全部对应冻结输入，未夹带真实数据或分析材料。独立清退确认已知程序路径、唯一测试目录、四个端口、六个快捷方式、安装登记及测试 UUID 无残留，Run 摘要不变；不声称捕获全部历史卸载辅助进程。详见[最终交付回执](../output/image-copy-20261101/delivery-017.json)、[代码与证据复核](../output/image-copy-20261101/independent-review-017.json)、[载荷复核](../output/image-copy-20261101/audit/payload-review.json)、[当前清退](../output/image-copy-20261101/cleanup-017/results.json)。

本轮没有新的速度基准，不宣称与 Free 等速，也不将本机夹具代替真实平台网络和长期稳定性。未访问真实 data、原版 Free、真实联系人或消息，未对外发送、付费调用或部署。

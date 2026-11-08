# WhatsApp 图片发送后附言漏译修复

2026-11-08，源码已修复，本机真实账号已检查；未制作安装包、推送或发布。与[发送前媒体附言修复](wa-media-caption-20261108.md)分开：本次修复的是已发送／收到消息中的附言译文显示。

## 原因与改动

真实窗口中的图片附言使用 `data-testid="image-caption selectable-text"`，没有旧式 `.message-in`／`.message-out` 祖先。原选择器只匹配完整等于 `selectable-text` 的属性，导致附言没有进入扫描，连翻译区域都未建立。`HI`、`good` 现场均符合这一条件；不是开关未开或图片格式限制。[修复前元数据](../output/caption-display-fix-20261108/live-before.json)。

`src/chat-preload.cjs` 仅四处属性选择器改为 `[data-testid~="selectable-text"]`，覆盖正文扫描、完整消息聚合和星标路径。仍以已确认的消息来源、账号设置和消息身份为准，没有新增原生文本回退、扫描轮次、轮询、计时器或请求并发；发送、队列、窗口和持久化逻辑未改。

Free 的静态材料显示，它从原生消息对象对媒体读取 `caption`、对普通消息读取 `body`，再挂译文，不依赖上述属性的完全相等。本次修复现有 DOM 合同即可，无需搬入另一套消息正文来源或改变容器。[Free 对照](../output/caption-good-display-20261108/free-received-comparison.md)、[独立复核](../output/caption-display-fix-20261108/independent-review-free-caption.json)。未运行原版。

此前隔离检查恒用单一 `selectable-text`，单测也简化了 CSS 匹配，未覆盖真实组合属性；那些通过不能证明此结构正确。新回归使用实际 Electron CSS 匹配，先复现失败再修复，不修改旧断言来获得通过。

## 实际检查

- 完整 Node：1653/1653；[日志](../output/caption-display-fix-20261108/npm-test-accepted.log)。首次沙箱因禁止隔离硬链接失败，原日志保留，获准在正常环境重跑后通过。
- 新媒体显示窗口：60/60，双 WA、群／私聊、收／己方、图片／视频／相册、组合 token、普通旧结构及重扫、拆挂、异步改文；每条一份译文区，无重复服务调用、原生发送、外网或页面错误，Electron 退出码 0。[红测](../output/caption-display-fix-20261108/window-2vGbLg/results.json)、[最终绿测](../output/caption-display-fix-20261108/window-627gNs/results.json)。
- 原聊天回归：24 组通过。[日志](../output/caption-display-fix-20261108/chat-regression.log)。
- 两个活跃隔离会话：20 次切换、20 条来信和 20 次翻译请求，无漏、重、串号或原生发送。切换中位 49.35ms、P95 75.07ms、最大 90.47ms；来信译文中位 201.96ms、P95 205.10ms。包含驱动轮询和即时本机 mock，不是外部服务延迟、原版速度比较或大规模账号保证。[结果](../output/broadcast-fixes-20261105/windows/run-n5nFpt/results.json)。

## 真实账号结果与边界

用户授权后，检查本机当前 WhatsApp 的已知公开棋盘图附言，刷新账号加载新源码，并恢复打开原“给自己发消息”会话。`HI` 自动显示“你好”；`good` 从完全无翻译区恢复为“点击翻译”，首次结果为同文，不能从界面确定来自服务还是缓存；一次显式重译后显示“好”。最终两条各一份译文区且可见。[最终元数据](../output/caption-display-fix-20261108/live-after-retry.json)。

没有发送新消息、改服务／账号设置、清理缓存、读剪贴板或记录密钥。使用原有已配置翻译服务，正常翻译／重译可能更新这两条公开文本的本地翻译缓存。临时本机 Inspector 每次检查后关闭，最终 9229 监听数为 0。

真实图片附言显示已验证；真实视频／相册、另一台电脑现场及长期大规模使用未由此次检查替代。已有安装器仍为原件，不能认为其他电脑已自动获得修复。全部证据与当前源码身份见[验收回执](../output/caption-display-fix-20261108/completion.json)。

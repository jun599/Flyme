# WhatsApp 原生媒体转发误拦修复

2026-11-05，当前源码已修改；本轮没有构建、替换或发布安装包，已发布 0.1.23 不含本轮改动。

后续用户授权更新安装包，修复已纳入本地 [Flyme 0.1.24](installer-0.1.24-status.md)，安装与升级检查通过；下文“未打包”为源码修复阶段的当时记录，未更新下载站。

## 已定位的调用链

用户确认 0.1.22 的图片／视频由 WhatsApp 手动发送，出错操作为 WhatsApp 自带转发。新增的独立匿名官方网页静态资源证明：`WAWebMediaForwardMediaMsg` 创建 `MediaPrep` 并传 `options.forwardedFromWeb=true` 调用 `sendToChat`；普通媒体的异常不区分类别即计入 `undelivered`，最后被格式化成“文件缺失”。因此我方此前的目标／手势／附言拒绝确实能够进入同一种提示，不能仅凭这个弹窗判定文件真的丢了。[原生模块、偏移和哈希](../output/wa-native-forward-file-missing-20261105/anonymous-5I5cBp/native-forward-contract.json)。

静态资源采集使用全新匿名 profile，仅官方公开网页／脚本 GET，拒绝 POST、WebSocket、权限及登录；没有运行原版 Free。部分 lazy factory 未加载成功，报告只采用确实取得的模块定义，不将整次采集称为完整运行验收。

## 源码修复

- 原生转发标记在所有 owner、目标、附言、手势和 pending 判断前原样委托；不改 caption，不进入附言翻译，不重试。原 this、参数、File／Blob、返回 Promise 保持不变。
- 无附言、null、空串及空白附言提前委托，不再先要求识别账号／目标。
- 手动附言只接入当前原生 `AttachMediaCollection` 中关联的 Prep。真实交互仅在确有附件集合时捕获 model、caption、mediaPrep、原附件及聊天对象，不再让普通页面点击单凭时间戳授予其它媒体操作。
- 无关 input 只检查已绑定对象是否真的变化。搜索对象不会取消附言；实际附言／附件编辑、账号／Socket／配置变化或新非空附件批次会取消旧结果。原生正常清空活动集合允许继续，不能误当用户换批次。
- 等价配置重发按 pageToken／configRevision 判断，不因对象引用不同丢弃响应。具体服务错误保留至原生拒绝及现有桌面提示，新的尝试清除旧提示。

宿主当前账号、来源、目标、群策略及独立禁止中文校验保留。原生转发已有消息不进入“手动编辑附言”这条翻译／禁汉字路径；任务发送保留自己的目标和中文校验。

## 实际验证

| 范围 | 结果与记录 |
| --- | --- |
| 完整 Node | 1600/1600，零失败、取消或跳过；[原始日志](../output/wa-native-forward-file-missing-20261105/npm-test-final.log) |
| 双 WA 原生转发与手动范围 | 16 组生产 Electron 窗口检查；公开 PNG／WebM、有无附言、单／双目标，文件哈希／参数／Promise 身份、零转发翻译请求；在途附言与搜索互不干扰，失败具体 HTTP 503 提示及恢复；[结果](../output/wa-native-forward-file-missing-20261105/windows/run-HvHpVL/results.json) |
| 收发／附言／开关／缓存 | 双 WA、TG K/Z 共 18 组；[结果](../output/chat-parity-017/run-OsYJrS/results.json) |
| 桌面与聊天适配 | 桌面 28 组及 `npm run test:chat` 通过；[桌面结果](../output/playwright/desktop-run-H8Ur12/desktop-results.json)、[聊天日志](../output/wa-native-forward-file-missing-20261105/chat.log) |
| 切换与消息稳定性 | 5 组通过；两个活跃隔离会话 20 次切换与 20 条新消息翻译，无漏重串或原生发送；[结果](../output/broadcast-fixes-20261105/windows/run-2WwYJP/results.json) |
| 群发媒体回归 | 9 组通过，覆盖图片／视频、附言、部分回执、取消及禁止自动整批重放；[结果](../output/task-media-native/run-9KcIp8/results.json) |

本地切换中位 45.20ms、P95 51.51ms，来信翻译中位 202.33ms、P95 205.20ms；包含驱动等待及即时本机 mock，不能当真实 WhatsApp 加载、外部服务耗时、50 个活跃账号或与 Free 的速度对比。业务源码在各项窗口检查前后保持一致；[最终身份与验收汇总](../output/wa-native-forward-file-missing-20261105/completion.json)。

## 验证边界

真实浏览器事件运行在生产 Electron／主进程／preload／ChatBridge 中，原生模块边界仍是依据官方合同自写的夹具；没有登录、上传或实际转发消息，不能声称另一台电脑的现场已验收，也不能排除真正的服务端媒体缺失。

本轮没有把 WA 手动附言改成 `onSendMedia` 前置的完整相册事务。原生父组件可能在低层翻译结算前关闭预览；桥内未提交时保留附件引用和原附言，不等于失败后原生预览仍保持打开。没有基于未确证的组件导出形状打补丁，没有自动下载／补发或整批重试。

初期红测、追加发现的新批次失效及一次测试把经客户端净化的 HTTP 503 错误错误断言为响应正文的失败均保留；修正断言依据实际 HTTP 客户端合同，没有放宽发送条件。[测试过程和边界](../output/wa-native-forward-file-missing-20261105/caption-tests-review.md)。

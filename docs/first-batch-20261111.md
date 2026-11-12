# 第一批对照续修：Google恢复与消息媒体关键链

2026-11-11，在已交付0.1.34 r6的基础上更新工作区源码。**没有制作安装包、更新版本、部署或同步GitHub**；旧安装包不会自动包含本页改动。[当前对照续表](free-flyme-comparison-current.md)分开登记原版事实、已交付实现、工作区增量、隔离检查与真实验收。

## 已修改

| 项目 | 行为与边界 |
| --- | --- |
| Google有限重试 | 沿用独立Chromium会话及固定GET端点。每1200码元分段最多两次尝试，共用原20秒预算；正常成功不增加等待，已成功分段不重翻。只对HTTP408/429/500/502/503/504及固定瞬时传输码补试一次。默认等250ms；Retry-After要求超过1秒或剩余预算不足时保留错误，不提前抢跑。格式、空译文、参数、证书及无法确认原因不重试。 |
| 取消与配置变化 | 聊天沿用现有页面/配置取消信号。独立Google工具和服务测试新增控制器，翻译服务/去末句号设置实际变化及退出中止请求/退避；成功失败均清理。切账号、同值保存、声音/AI设置不误取消独立工具。 |
| 关闭原账号的任务生命周期 | 原生准备Promise未结束时，原流程仅销毁guest，没有通知任务active scope，可能等原60秒超时。现在通知捕获的scope，未提交准备及时耐久暂停，成员waiting/submitted:false，释放旧执行；已交原生的结果未明时保留uncertain/blocked和已知/迟到ACK，不自动重发。关闭工具、切到其他账号仍可后台执行。 |
| 关闭与排队提交的交叉 | 已在等待耐久写入的beginSubmit可能先于关闭续体恢复。现在在进入原生提交前也核已标记的准备取消意图，防止明确应取消的准备误变成未明提交。没有删除晚ACK合同或缩短全局执行超时。 |

共修改4份业务/UI文件：`src/core.cjs`、`src/main.cjs`、`src/message-jobs.cjs`、`src/renderer/message-jobs.js`。`package.json`仅登记新Google重试单测，版本仍0.1.34；lock、站点版本、已交付安装器及更新实现未变。没有改容器、沙箱、原生媒体发送接口、文字队列上限或增加并发/媒体字节限制。

Google退避仍占已有翻译槽位，最多1秒；没有新增调度器。Google文字步骤的补试不等于原生发送、媒体提交、语音上传/转写或OpenAI付费POST补试。

## 本次实际检查

| 检查 | 结果与证据 |
| --- | --- |
| 完整单元 | **2082/2082**，[最终日志](../output/first-batch-20261111/full-unit-final-queued-guard.log)。新28项Google重试已纳入默认`npm test`。 |
| Google核心与本机HTTP | **86项**相关检查通过，含28项有界重试与12组真实本机HTTP恢复；响应头/body挂起仍共用20秒并释放队列。覆盖长Retry-After、取消、解析错误、分段及不协作transport。[实现与原始失败](../output/first-batch-20261111/google/implementation.md)。 |
| Google生产整链 | **8组**通过：正常单请求、503/429恢复、最终失败/手动恢复/重挂去重、账号总闸及通道变更退避取消、独立工具/服务测试配置取消。[结果](../output/first-batch-20261111/google/desktop-run-4nDp4o/results.json)。实际宿主/桥/guest/控件，专用Google fetch运输为公开mock。 |
| 真实Google单次连通 | `Hello world→你好世界`，HTTP200，941ms，账号Cookie数量0，正常退出。[记录](../output/first-batch-20261111/google/public-google-3NZOi1/results.json)。仅一次公开短语，不代表长期稳定性。 |
| 消息识别 | **16项**定向通过：四平台失败状态/重试、TG K/Z空基线首条、普通WA引用/附言、双WA在途DOM拆挂成功/失败保持请求去重。[范围](../output/first-batch-20261111/chains/verification.md)。没有扩称每个平台每种结构都已实网验证。 |
| 任务/媒体定向 | **220项**通过，含12项新增账号失效、存储等待/失败、旧新scope、legacy/明确handoff、已知/迟到ACK及排队交接。修前失败和独立红探针均保留。[回执](../output/first-batch-20261111/chains/verification.md)。 |
| 最终媒体交叉窗口 | **3组**通过：WA/TGK发送Promise待ACK时关闭工具并激活B，回执仍落原A且目标/附言/相册正确；准备时关闭原账号则及时paused/waiting、submitted:false、inactive，不重开账号。[最终结果](../output/first-batch-20261111/chains/background-media/run-hF4Pzi/results.json)。 |
| 通用桌面/聊天 | 桌面**28组**、聊天**24组**通过并正常退出；聊天额外记录92份源码前后身份。[桌面](../output/playwright/desktop-run-GmVo4u/desktop-results.json)、[聊天](../output/first-batch-20261111/chat-final/results.json)、[身份](../output/first-batch-20261111/chat-source-identity.json)。 |

Google8组、真实短语及性能运行之后仅补了一处任务交接取消守卫；其余源码相同。该差异由独立相同红探针、220项定向、最终媒体3组和2082完整单元覆盖，不冒称前面窗口在这之后全部重跑。最终源身份和机械差异证明见[整批验收回执](../output/first-batch-20261111/verification.json)。

## 响应速度

同一运行时、20个实际活跃本地demo视图，比较已交付0.1.34与工作区修复。正反两轮顺序，每版每轮20次暖切换、3条带固定500ms mock的消息。

| 顺序与版本 | 点击中位/P95 | 直接宿主确认帧中位 | 消息总耗时三个样本 |
| --- | --- | --- | --- |
| 先旧后新：旧版 | 34.52/50.57ms | 22.10ms | 616/632/618ms |
| 先旧后新：修复版 | 34.50/70.51ms | 21.60ms | 628/637/629ms |
| 先新后旧：修复版 | 38.04/75.78ms | 21.20ms | 626/626/624ms |
| 先新后旧：旧版 | 35.75/125.93ms | 19.90ms | 612/621/616ms |

正常消息仍每条一次翻译IPC/服务请求，原有队列/显示断言通过。尾部方向随轮次翻转，无法据这些小样本认定确定退化或提速；不比较原版Free运行速度，不推及真实网页加载、网络服务、多账号长期资源占用或整机卡顿。[原始记录及边界](../output/first-batch-20261111/google/speed-order-comparison.md)。

## 尚未证明的事项

未使用真实聊天账号、向外部对象发送/发布媒体或调用用户付费API。生产Electron配合自编原生对象/ACK的检查不等于当前官方网页全部构建、新联系人实网收信、真实媒体上传/收件或长时间负载验收。现有未变证据按源码和具体合同复用，不把旧联系人列表空白、漏译等截图直接认定为当前故障或保证永不再现。原版后台服务池与未知归档/监听转发合同也未因本次有限重试而恢复。

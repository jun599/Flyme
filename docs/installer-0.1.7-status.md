# 0.1.7 本地安装包与检查状态

此为0.1.7历史冻结记录。后续用户已授权独立窗口访问，0.1.8完成正常显示/负载检查并修复未读尾延迟，最新状态见[0.1.8说明](installer-0.1.8-status.md)；以下失败与当时限制保留原样。

本版目标为 WhatsApp 普通版/纯净版、Telegram K/Z 和公共本地功能，补齐已经确认的缺口并增加翻译提示词。其他平台不作为当前待办，既有账号和登录目录保留。原厂后台等取消项不恢复；原版 Free 本轮未新增提取、安装或运行。

## 已实现及验证

- 翻译服务模型名下新增提示词，支持保存、正常重启回读、恢复默认及实际OpenAI请求；Google明确不用该字段。提示词变更更新缓存命名空间，晚到旧结果不能写入新缓存。
- 普通WA/TGK媒体任务贯通文件上传、原生提交关联、逐项持久回执与恢复，已提交项不因后续失败丢失；本地列表显示同步单独记录，失败不自动重发。手动附件附言先翻译，失败阻止提交。
- 补齐普通WA未加载号码、TGK发送跳过规则和汉字禁止优先级、跨会话星标翻译配置。TGZ手动语音使用已验证官网ESM/worker有限绑定，取消、切换、晚到旧回调及pagehide清理有检查。
- 代理检测使用独立临时session，核对HTTP认证、出口IP/国家、取消/超时及晚结果；异步清理不再阻塞UI返回。
- 双WA页面级IndexedDB存储摘要身份、1024项内存热缓存及累计消息计数，解除固定五万条暂停点。真实Chromium夹具各60,002初始身份、5,001混合类型突发及重放、超过256个待解析事件、pagehide和存储故障检查通过。不是无限磁盘或长期负载证明。
- 922项Node检查、15个Electron脚本144组隔离流程通过。[冻结汇总](../output/acceptance/watg-017-final-dRHZba/results.json)核对83份src及package/lock共85项生产文件未变，历史失败保留。桌面代理保存前检测与新可选桥接的测试夹具已适配，未降低业务断言。
- [100 MiB实际Electron传输](../output/task-media-native/large-6fa4el/results.json)：公开填充PNG、单文件约2.04秒；宿主/guest均visible，分别121/120个动画帧，最大间隔50/66.7ms。主进程200ms采样RSS约237→362MiB；这不是全进程峰值，也不是图片解码或公网上传性能。观察到的自有进程全部正常退出。

## 安装产物与运行载荷

已生成本地[Windows x64安装器](../release/Free-Rebuild-0.1.7-installer/Free-Rebuild-0.1.7-windows-x64-setup.exe)，115,402,994字节；SHA-256为 `2cf2d7190b489071be3b7b1736e4c972595e9e3fd64fe436c949fc1c4b9bc741`。NSIS 3.13，当前用户范围，未签名。安装清单328项（不含清单本身），SHA-256为 `e49f8218911d6e25f728ee8efe0cd8f65fadb95283eb69de27a7895a50fa686d`。

[项目目录外实际运行5组](../output/package/run-ow9nTW/package-results.json)通过：83份src、9包/167份运行依赖、运行时及随包说明逐项哈希匹配；安装维护helper与清单按额外明确白名单核对，拒绝其他文件/空缓存目录。新Temp中的程序、入口、cwd、profile和环境独立，实际认证SOCKS5 HTTP/CONNECT、远端DNS、错误认证不直连及正常退出通过，未依赖项目祖先node_modules。源码与载荷匹配同一85项冻结输入。

安装维护helper的[11项文件事务自测](../output/installer/self-test-MU3fIF/results.json)通过。[本版实际NSIS流程10项](../output/installer/installer-results-Free-Rebuild-installer-test-Xs3n5l.json)通过：新安装、冲突快捷方式拒绝、实际锁定文件卸载失败后恢复全部程序、运行中拒绝升级、同路径升级、卸载/重装、三条快捷方式、真实0.1.6→0.1.7覆盖及完整载荷更新。公开data、登录标记、可解密DPAPI及未知文件保留；不等于真实账号迁移已验收。

测试仅使用新Temp与自有HKCU安装登记、快捷方式及UUID启动项夹具，正常结束均已清理；真实Run键只读前后SHA-256相同。受保护旧PID8624在本次开始/结束均不存在，没有把它写成存活实例保护证明；实际程序只关闭测试自行启动的对象，未重启或终止真实窗口。0.1.6安装器保留，SHA-256仍为 `df6ff891d28523fc86543f6721af32b8467f3213ec25f9fb2d192a118564f375`。

[最终交付核对](../output/acceptance/watg-017-delivery.json)重新比较当前85项输入、83份载荷源码、安装清单、EXE/sidecar与旧版哈希。PE版本0.1.7.0，证书表为空，未签名；本版未远程上传或公开发布。

## 页面性能验收未通过

[独立测量复核](../output/acceptance/watg-017-speed-BTz1Za/methodology-review.json)明确：4/8个活跃guest各60秒、50次热切换的最终负载没有完成，有效热切换样本为0，不能提供P50/P95或同速结论。`fullLoadRequested`只表示请求了负载，不能当成完成。

初始主窗隐藏有一项已确认的测试启动器干扰（windowsHide:true）。改为正常可见启动后，原生主窗visible，但已挂载且正尺寸的guest仍报告hidden、12秒无rAF/paint。先挂载后加载、后台节流true/false、切离/切回、显式view可见性切换均未恢复；这些对照不支持盲改预热顺序、添加定时show、刷新或GPU补丁。现有证据尚不足以归因生产代码或显示环境。

[公开窗口hold记录](../output/acceptance/watg-017-speed-v3PtWC/display-hold-review.json)保留566次采样；computer-use已定位唯一隔离窗口，但应用访问授权超时，未取得窗口截图或trusted点击。hold按五分钟上限正常退出，自建进程均退出，未操作真实窗口。实际画面对照仍需补完；不能用带调试器的夹具通过替代这条正常启动验收。

因此当前可交付本地测试候选，**不能给出可上线、页面速度稳定或与Free一致的结论**。后续需在工具允许访问唯一公开测试窗口后，补实际画面/输入诊断及有效的4/8活跃会话压力测量；不操作用户真实会话。

## 通知的实际机器阻塞

[0.1.7隔离副本实际探针](../output/acceptance/watg-017-notification-QD9GV1/results.json)先收到show，随后failed `HRESULT_803E0114`，正常退出；没有把show当投递成功。探针复制完整载荷，只追加自有启动观察入口，未修改交付物，也未使用真实账号消息。

[只读环境核对](../output/acceptance/watg-017-notification-environment.json)取得自有AppID的WinRT `NotificationSetting=DisabledForUser(2)`，以及当前用户`ToastEnabled=0`。微软将该状态定义为当前用户的所有通知被禁用；该HRESULT表示设置阻止此类通知投递。[官方枚举说明](https://learn.microsoft.com/en-us/uwp/api/windows.ui.notifications.notificationsetting?view=winrt-26100)、[错误码](https://learn.microsoft.com/en-us/windows/win32/com/com-error-codes-9)。系统设置保持原样；因此实际弹窗验收受机器条件阻塞，启用后的投递及用户看到弹窗仍未验证，不能将缺口算通过。

## 适用限制

消息、媒体和语音使用公开自编平台夹具及本机服务，未对真实账号发送消息、上传附件或调用付费服务。原生提交ACK不等于接收方送达/已读；取消不能撤回已提交内容，未明结果不自动重发。单附件100 MiB、任务50项、本地保存与原生发送格式白名单不同；未知平台原生形态会拒绝。

TGZ绑定依赖已验证官网构建；平台更新可能失效。真实平台/API、长期断网或休眠恢复、声音听感和各档DPI没有因此全部验收。越南语专项按用户要求跳过，现有实现保留。归档提示的原版最终动作等语义未决，不以现有实现反推原版。

没有运行原版性能基准，不能断言同速或优于Free。当前交付是本地测试候选，未授权本版公开部署；安装器未签名。升级或卸载须先正常退出旧程序和托盘并备份data，不自动操作真实常驻实例。

# 0.1.4 检查与交付状态

更新日期：2026-10-28。[Windows x64安装包0.1.4](../release/Free-Rebuild-0.1.4-installer/Free-Rebuild-0.1.4-windows-x64-setup.exe)已生成并完成安装流程检查。本项目不是原厂源码，尚未完整等价Free；原版没有安装或运行。安装流程通过不等于全部Free功能或所有真实平台验收通过。

## 本版改动

- 保留已交付的字体、对比度、紧凑标签、固定角标及后台状态颜色；不据此宣称已同机运行原版进行像素对照。
- 接入TG K版全局汉化单选项、保存、官方原生中文语言包、按浏览器分区的基线记录、关闭恢复及有限状态。实际写入完成与固定缓存回读后才确认持久状态；不把回包当作应用成功，不把事务提交当作断电刷盘。
- 保存On/Off不会撤销平台自身尚未结束的人工语言选择；新人工选择、页面/原生对象变化或marker损坏继续使旧操作失效。排队上限8、明确busy、保留真实在途守卫；初始化失败保持明确不可用，不因反复保存变成永久等待或重新猜基线。
- 修复依赖打包的Windows staging目录瞬时占用：20/40/80毫秒有限重试，每次重试前重新检查目标。持续失败原样抛出，无复制或删除未知目标的回退；不宣称系统提供原子禁止覆盖。

## 本次已执行

- [当前安装版清晰度专项](../output/acceptance/ui-clarity-014-current.json)：重新启动同一冻结源码，18项通过，覆盖16种横/竖、侧栏收缩/展开、AI面板及1420/1080宽度组合。实际中文字体为Microsoft YaHei UI，65处文字抽查对比度最低5.62；未读1和99+不移动名称、关闭按钮及下一标签。50份UI执行相关源码与当前文件及75份冻结清单一致，安装包哈希未变。已人工查看宽屏及最窄组合截图；这是隔离演示壳界面，未覆盖真实WhatsApp网页、深色主题、Windows各档DPI或多显示器，不冒称全部视觉实机验收。
- [冻结源码回归](../output/acceptance/serial-20261027-6wQBjs/results.json)：705项单元、5个Electron脚本69组通过，75份生产文件起止哈希一致。汉化11组、desktop26组、chat16组、TGK文字任务11组、guest启动三语5组。全部为隔离fixture或本机服务，不操作真实账号。
- [安装安全纯文件检查](../output/installer/self-test-xfZW5M/results.json)：11项通过，含路径/junction、未知文件保留及失败回滚。
- [仓库外载荷运行](../output/package/run-GssYNg/package-results.json)：5组通过，75份源码、9包167份依赖文件逐项匹配；实际HTTP/CONNECT、远端DNS、错误认证拒绝直连及正常退出均验证。[载荷绑定](../output/acceptance/installer-014-candidate-link.json)确认安装载荷仅在这份候选上加入维护helper与清单，共321份文件。
- [实际安装生命周期](../output/installer/installer-results-Free-Rebuild-installer-test-y9Iy3t.json)：9组通过。快捷方式冲突拒绝、实际安装/同目录覆盖/卸载/重装、运行中拒绝覆盖、锁定样式后卸载失败并恢复已删除exe/helper及完整载荷、三条快捷方式与公开data/DPAPI夹具保留均有记录。真实Run只读前后哈希一致，UUID启动夹具已清理，真实PID8624身份及创建时间未变。
- [匿名官网生产链](../output/telegram-localization-live/run-b8xr2Q/results.json)：真实设置保存On、可见中文、原生状态与缓存回读，以及一次正常退出后的在线中文重启通过。整体报告明确失败/部分：屏蔽原生API后的启动和后续在线恢复启动均停在主文档提交前，没有附着可读网页，也没有发生目标RPC；不能判作缓存或Off恢复通过。该轮显式使用canonical `/k/`，不能回填默认`/k`路径通过。[后续限定诊断](../output/telegram-localization-live/run-b8xr2Q/diagnostic-mpp3px/results.json)再次冷15秒未提交；同一窗口一次普通`webContents.reload()`后正常提交，宿主实际状态为ready、appliedLanguage=zh-hans、baselineLanguage=en、persisted=true，未禁缓存或清数据。该报告的passed仅表示诊断及清理完成，不是冷启动或API屏蔽验收通过。主窗口可见、未最小化，目标网页已挂载；根因仍未明。
- [无网络测试钩子对照](../output/telegram-localization-live/run-b8xr2Q/no-network-hooks-knTnnI/review.json)：同一匿名分区正常生产main、不安装任何test webRequest hooks，冷20秒仍未主文档提交；窗口/WCV可见且尺寸正常、renderer存活，未刷新或干预缓存，正常退出且仅剩真实PID8624，九份关键源码哈希未变。故测试网络钩子不是现象的必要条件；证据仍不足以在Chromium/页面启动与外部加载条件之间定根因，不能归咎语言API或猜成已经修复。

后续限定对照没有改变生产源码：[不带Playwright/Inspector/CDP的独立进程](../output/telegram-localization-live/run-b8xr2Q/direct-process-xryxqd/results.json)在同一匿名分区冷启动提交成功；[全新匿名分区](../output/telegram-localization-live/direct-live-Pgq9xb/review.json)也提交成功，但原生I18n词条仍为0，未达到基线、未点击On/Off。故不能把前面的调试启动失败推广成所有普通启动都会失败，也不能合并成完整汉化验收通过。当前Playwright显式运行时仍添加Inspector/CDP，但不自动注入其限速loader；具体因果未证实，未加入猜测性的自动刷新、延迟或挂载补丁。

前面的失败没有覆盖：第一轮完整单元在依赖staging目录`rename EPERM`处失败，[原批](../output/acceptance/serial-20261027-UWtWzS/results.json)保留；[真实Windows探针与修复回归](../output/runtime-deps-rename-20261028/validation.json)区分默认sandbox的junction拒绝与实际native rename短暂占用。随后[703项批](../output/acceptance/serial-20261027-EXWJRl/results.json)中，第一次夹具未先选择目标账号被正确拒绝；第二次真实暴露marker初始化失败被新intent盖成等待，修复后才新建上述705项完整冻结批，未复用旧通过数。详情见[独立生产审查](../output/local-preferences-20261028/s02-production-review.json)。

## 边界与剩余项

- TGK采用当前官网官方语言包，缺Free原两份同版字典，不能宣称逐字、覆盖率、Map/Intl代理或原关闭不回填语义等价；同分区Telegram内部多账号共享语言。未产生native调用的已选同码radio点击不可观察。
- 真实登录Telegram、全部词条/复数/日期、断电持久、整站离线和官网连续启动稳定性尚未验收。官网冷加载间歇阻塞仍未解决；诊断中的普通网页刷新可恢复，但不能把它写成自动恢复，也不能用它替代真实设置Off恢复验收。未改变生产导航逻辑，未据猜测清缓存。
- WA归档提示消费者、媒体/附言任务、未适配平台和5万消息身份之后的自动无损长期恢复仍未实现或证据未闭合。后续已从匿名官网采到媒体原生链的30个模块定义，确认worker重启会拒绝旧portal请求、接管路径会终止worker；caller拒绝仍不等于native发送已取消，认证namespace、worker接收方及所有账号switch顺序未闭合。[最终静态边界报告](../output/local-preferences-20261028/media-native-source-browser-20261028-c3c5f7/run-Rpqrst/sources/scope-boundary-final.json)不构成启用媒体任务或宣称真实错误发送的依据。
- Windows正常系统通知此前被系统拒绝（0x803E0114），未修改系统策略或宣称修复；声音按用户要求降低优先级。真实系统登录自启、多平台/多账号长期运行仍未通过完整验收。
- 原厂后台、配置导入及整套聊天联系人分组是用户取消范围；Google和用户自购API保留。

## 文件及安装

安装文件115,413,659字节，版本资源0.1.4/0.1.4.0，未签名，仅当前用户安装、不申请管理员权限。SHA-256：`483a827ec28296b814ef95f7d5290590b84bd6b314c9dbcce9023e58f8738d4d`；安装清单SHA-256：`4947fbf9a1cabf1d82989787601e7e454abb3574e7f6b2116d8fbbeffd616934`。

载荷不含真实data、会话、密钥、测试或原包分析材料。新目录不会自动读取开发目录账号；沿用数据前须退出旧程序及托盘、备份整个旧data，在同一Windows用户下复制整个data并保留原件，不同时操作同一数据目录。公开夹具不证明真实Cookies/密钥迁移已验收。实际覆盖检查使用同一0.1.4安装器；旧二进制到0.1.4的跨版本现场及其他Windows用户未另验。0.1.2和0.1.3安装包原件哈希未变，远程下载站未更新。

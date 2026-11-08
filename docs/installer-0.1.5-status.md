# 0.1.5 候选安装包与检查状态

更新日期：2026-10-28。已生成[Windows x64候选安装包](../release/Free-Rebuild-0.1.5-installer/Free-Rebuild-0.1.5-windows-x64-setup.exe)，**安装流程及全部真实前台验收尚未通过，不能当作已全部验收的最终版**。[本轮汇总](../output/acceptance/continued-015-current.json)区分代码、隔离检查、文件一致性和实机缺口。0.1.2—0.1.4原件保留；原版未安装、运行或新增提取。

## 本版实际更改

- 普通WhatsApp的备注、资料、跟进、工具菜单及导出已有控件补入20个已确认原版词条的中/英/越语映射；与既有5个气泡按钮合计25个唯一词条。不是整份282词条字典已经贯通。
- 只翻译固定标签；联系人名称、备注、跟进正文、CSV、剪贴板和日期不经过字典。原包重复键采用最后定义。8项未匹配文案保持原字面，没有猜译或自造入口。
- 首次有效普通版配置锁定程序启动语言。保存新语言后，已有及新建guest均保留启动语言，正常整程序重启后才切换。原生导出标题也取可信启动快照，不接受网页自定标题；纯净版与只读边界不变。
- 已确认原版普通网页平台的`backgroundThrottling:false`在共用创建路径补齐；custom、demo及不支持平台不强设。保留session隔离、沙箱、`nodeIntegration:false/contextIsolation:true`。这项配置对齐不代表速度、CPU、内存或Telegram初始化问题已解决。
- 字体、颜色、紧凑标签和固定角标沿用0.1.4，renderer文件哈希未变；未重跑全部旧界面/安装引擎检查，也不把旧结果记成本次新测。

## 已执行且通过

- [715项完整单元](../output/acceptance/unit-015-9HMtmZ/results.json)：75份源码和两份package文件起止一致。包含19个标准平台偏好、安全参数、自定义/演示/不支持平台边界。前一批两份VM测试缺平台依赖而失败，已补真实依赖，原代理失败/清理断言保留。
- [26组桌面流程](../output/playwright/desktop-run-zl1keA/desktop-results.json)：当前主进程、设置、窗口隔离、发送确认、失败保稿及本机协议流程；是隔离mock，不是新的真实聊天或付费API验收。
- [三语控件流程9组（含准备）](../output/guest-contact-locales/run-7XH5yT/results.json)：生产main、Store、桥与preload驱动公开WA夹具，覆盖备注change保存/重载放弃、跟进增改取消保存、回读、导出全选/空选JS提示/取消/ESC及旧新窗口启动语言/正常重启。22组几何、76节点命中通过；EN/VI截图已检查。5个普通WA WebContents实际后台偏好均为false。不存在的“备注取消按钮”没有被虚构。
- [项目目录外载荷运行5组](../output/package/run-JClKdK/package-results.json)：75份源码、9包167份依赖逐项匹配；实际本机代理HTTP/CONNECT、远端DNS、错误认证不直连、正常退出及无真实data打包通过。基础319份文件只增加维护helper与清单，安装载荷共321份。

## 当前明确未通过的检查

1. **新安装器启动被拒绝。** [实际安装检查](../output/installer/installer-results-Free-Rebuild-installer-test-UxTieT.json)只完成真实Run只读不变，启动新EXE时`spawnSync EPERM`，未安装成功。[工具显式申请的限定启动](../output/installer/explicit-exec-probe-015/result.json)仍返回拒绝访问，保护文件及安装登记保持原状。文件与哈希完整，manifest为`asInvoker/uiAccess=false`；[只读核对](../output/installer/installer-eperm-readonly-20261028.json)未找到明确拒绝原因。没有证据称杀毒、AppLocker或自动审批拒绝，也没有修改ACL、Zone或安全设置绕过。
2. **真实系统导出保存流程未完成。** [本轮原生运行](../output/guest-contact-locales/run-a6nLRF/results.json)实际打开中文标题“导出”的系统保存框，电脑工具无法激活；点击及一次前台恢复均失败，随后通过自有abort正常退出。中/英/越三语的真实取消、保存及CSV落盘，EN/VI系统标题仍未通过。`nativeMissing:[]`不改变该报告的`passed:false`。前一次测试包装`require`未定义的失败和限定强制清理另行保留。
3. **Telegram正常独立启动汉化链未完成。** [无Playwright/Inspector/CDP检查](../output/telegram-localization-live/direct015-live-54n32K/review.json)主文档提交及挂载完成，但初始I18n仍为0词条/语言null；未到baseline、未点On/Off，后两冷启动相位未开始。初次内置语言不保证已有IDB记录的测试前提已按官方源码修正，但本轮尚未达到该检查点。
4. **普通Electron窗口也复现隐藏文档/零动画帧。** [纯本地对照](../output/wcv-local-repro-20261028/run-cc247t/review.json)在创建WCV前已出现该现象；native可见/聚焦与`getVisible()`不等于文档实际可见。未加载官网或生产preload，不能单独归咎Telegram、我们的WCV集成或某个flag；运行时、当前显示会话及遮挡状态尚未分清。已询问用户解锁/远程桌面状态，未代用户作答。

## 尚未实现和仍待查清

- 媒体/附言任务执行及图像内容翻译未贯通；手动音频路径不代表原全部音频功能或真实音频模型已验收。[媒体最小合同](../output/local-preferences-20261028/media-minimum-contract-015.json)已复核实际callee，旧“缺sendToChat函数体”不再适用；字段、普通分支阶段和返回key关联已明确，认证代次及实际取消/提交边界仍未闭合。未启用executor，也没有证明发生错号。
- WA归档提示开关仍只闭合保存到guest字段，提示消费者未找到，不能拿固定归档未读过滤代替。5万消息身份上限后的自动无损长期恢复尚未实现。
- 未适配的Messenger/Instagram/Facebook/Facebook Business、Max、Zalo、Twitter/X、Snapchat、TikTok、Teams；Signal原生和LINE扩展不可用。旧Signal/LINE账号的直接打开前置拒绝仍有遗漏，平台目录可见不代表支持。Google三平台、LINE Business和Zoom仅有有限静态合同，当前官网未实测。
- 普通WA快速对话只确认数字号码，@用户名未确认；独立标星翻译例外、原快捷回复媒体/排序/群发完整caller、其余guest词条消费者未全部贯通。
- Windows系统通知已有`0x803E0114`明确失败，应用身份/投递前提尚未闭合，不一概归咎系统设置；声音按用户要求降低优先级。真实系统登录自启、多平台长期负载、休眠/断网恢复、各档DPI/多显示器及真实数据迁移尚未完整验收。
- 原厂后台、激活/计费/云同步/云更新、配置导入、整套聊天联系人分组属于用户取消范围；Google与自购OpenAI API保留。自购API助手是已确认的替代范围，不冒称原ChatGPT网页模式。

## 安装文件与使用边界

文件115,318,992字节，版本0.1.5/0.1.5.0，未签名。SHA-256：`59fa08aa27656607b07ea67e824e63a2986b3a344210251b0582d8e825006886`。清单SHA-256：`b834c394c4547493b2a32e35dc828794350f470c745febe560bf60578540ca70`。本包不含真实data、会话、密钥、测试或原包材料；未远程发布下载站。

候选安装器当前未通过实际安装流程。不要据隔离检查通过就迁移唯一一份数据；沿用数据前须正常退出旧程序及托盘、备份整个旧data并保留原件，在同一Windows用户下处理。跨机器或Windows用户的系统加密凭据不保证可解密。0.1.4的安装流程通过记录仅属于其冻结版本，未套用到本包。

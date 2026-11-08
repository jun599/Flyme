# Flyme 0.1.11：WhatsApp 备注与列表更新修复

本轮针对旧版截图中的三项反馈。已完成 [Flyme 0.1.11 r3 安装包](../release/Flyme-0.1.11-installer-r3/Flyme-0.1.11-windows-x64-setup.exe)的本地隔离验收，交付两项确定修复，电话号码关联仍未定位。最终检查与安装器身份见[交付回执](../output/acceptance/wa-notes-loading/delivery.json)；不代表三项全部修好、原版速度等价或可以公开上线。

| 用户反馈 | 定位与处理 | 验收边界 |
| --- | --- | --- |
| 转发选择页没有群备注 | 原来的联系人扫描只接入主列表和聊天头部，未接入原生转发选择行。补充有可靠原生 JID 的可见条目，复用本地备注保存，合并已证实的 LID/PN 别名。 | 覆盖当前隔离 fixture 中的原生结构；不按标题或号码猜身份，不代表所有真实 WhatsApp picker 已覆盖。 |
| 电话号码关联卡住或很慢 | 尚未确认用户截图中表单卡住的根因；没有修改登录、UA、运行时或自动刷新逻辑。 | Electron 匿名探测未完成同一表单阶段；Chrome 参照的运行时和页面状态不同，不能据此认定与原版同速或问题已解决。 |
| 主列表出现白色空洞，刷新恢复 | 旧版在挂载后把 React 管理的标题节点搬入自有包装，真实 Chromium DOM 复现证明原父节点后续替换会抛 `NotFoundError`。新实现旁挂自有控件，保留原生父子关系、顺序和 `hidden`。 | 证明并修复一条确定故障路径；用户截图现场没有直接采样，不能保证每种空洞都同因。 |

安装器长 115473602 字节，SHA-256 为 `d6db82ecec4466cb992c509d798b5da5015ed2f3ec6ebde4231c035b50e80511`；328 项载荷清单 SHA-256 为 `5246347f0a8bedb7a7bf7ddf823ca12326e6ea03b100493e11b6e9f2ad72429b`。仅 r3 是最终交付；此前 r1/r2 已保留 hold 记录，不能替代该文件。未签名，本轮未上传或部署。

967 项 Node、17 项 DOM、13 项生产备注全链、26 项桌面、16 项聊天和 6 项现有中英文联系人检查通过。越南语专项仍按用户要求跳过，实际 Windows 文件对话框未计为本次通过。

[项目目录外运行 5 项](../output/package/run-DkPagD/package-results.json)验证完整的 83 份 src、9 个锁定依赖包/167 份文件、真实 HTTP/CONNECT 与退出，不借用祖先 node_modules。[实际安装生命周期 11 项](../output/installer/installer-results-Free-Rebuild-installer-test-VNwzW3.json)验证全新安装、同路径升级、0.1.10 → 0.1.11、真实锁文件卸载失败后的完整恢复、卸载重装、DPAPI 测试凭据和未知文件保留。安装 helper 与打包器沿用 0.1.10 的相同文件身份，已交付的 0.1.10 EXE 哈希不变。

[独立宿主只读清理复核](../output/acceptance/wa-notes-loading/system-cleanup.json)确认两种品牌的 6 条快捷方式、测试安装登记和 UUID 启动项夹具均已移除；实际安装检查中真实 Run 键哈希前后一致。默认沙箱的注册表 Test-Path 曾把不可访问键显示为存在，已保留该无效视图记录并通过宿主只读对照确认，不靠删除未知键取得通过。首次载荷检查误用了便携模式，正确拒绝安装辅助目录；随后使用既有 `--installer-payload` 模式通过，没有更改白名单，失败报告继续保留。

## 原版核对与过程说明

本次最初从重写源码和截图定位，没有先对三项问题逐一补查原版链路；之后按用户追问，只读复核既有静态材料。没有新增提取、解包、安装或运行原版，也不把事后补查写成实施前已完成。

- `evidence/analysis/main-s3loYR.decoded.js:2865`：原生 chat/contact 身份及 LID/PN 备注选择；`:3042`：`WAWebName.react` 返回 React 管理的包装、输入框与原生名称。
- `evidence/analysis/main-iTrema.decoded.js:1033`：放行主列表、`role=listitem` 和聊天头部的备注；`:2026`：有效的全局 change 处理、200 字限制与保存。转发候选的只读备注因此不是完整对齐，已撤下该候选；最终源码已补齐编辑保存交互，按回车不提交原生转发表单。
- 原版组件在 React 渲染时组成子树；旧重写却搬动已挂载节点，结构机制不同。新实现保留浏览器网页隔离，使用自有旁挂控件，不照搬原版对模块与 DOM 全局方法的改写。
- 原版备注云端保存按既定范围取消，由当前本地 `ContactStore` 替代；不恢复原厂接口。静态链路能确认 Name/listitem 类条目的编辑保存能力，不能证明所有历史或当前转发页面都使用该组件。
- 原版存在部分启动门控及通用 credentials/WebAuthn 拒绝处理，当前实现没有同样覆盖。尚无证据把它们与电话号码表单故障关联，不据此加入生产补丁。

原版文件身份、有效/无效分支与偏移见 `output/acceptance/wa-notes-loading/original-parity-review.json`、`output/phone-link-probe/original-static-review.json`。功能入口、身份、保存、同步与失败结果分别核对，不仅看控件是否出现。

最终 contacts 源码 SHA-256 为 `f8868bd30221fc7b7ac0c74f2bd463345edb9366a1bc81a1765464d7fed87b8f`。967 项 Node 通过；[独立 DOM 17 项](../output/playwright/whatsapp-contact-dom/run-CgpOFB/results.json)验证节点归属、几何、替换回收、可信输入和失败保留；[生产 Bridge/Store 全链 13 项](../output/playwright/whatsapp-forward-notes/run-H5LHPu/results.json)验证真实本地落盘、跨处同步、双账号隔离、别名、重开及真实 EISDIR 后草稿保留与重试。DOM-only 检查明确拒绝 IPC，不把它算作落盘通过。两者均运行生产 contacts 源码，未登录真实平台。

最后一次[原版 WebAuthn 差异假设检查](../output/phone-link-probe/run-credentials-0SNtrp/results.json)使用公开匿名页面和生产 guest preloads：入口约 25.2 秒出现并正常点击，但 90 秒内未观察到限定选择器下的号码输入；get/create 各 0 次，按约定未运行拒绝组。主框架发生多次导航及 ERR_ABORTED，不能据此归因网络、原版行为或产品逻辑。该结果不支持加入禁用 WebAuthn 补丁，也不证明电话号码表单已通过；不作为速度等价结论。

## 测试偏差与未完成项

`output/playwright/list-blank-repro/launch-deviation.json` 记录两次早期测试启动遗漏标准隔离参数：进程已退出，未取得真实账号内容，但无法回溯证明零访问或零副作用。这两次不计入验收；后续有效检查均显式指定并核对独立测试目录。不通过读取真实 data 来补证“未访问”。

没有真实对外消息收发验收、付费 API 调用或原版速度基准。独立 Chrome/Electron 探测仅访问匿名公开登录页面；未输入号码、读取二维码或完成登录。本轮不公开发布，不把生成安装包等同于三项问题全部解决。

另保留 `output/playwright/list-blank-repro/pin-unpin-observation.json` 中的既有取消置顶状态观察；未证明其与此次白屏同因，本轮未修改该路径，不能记为通过。

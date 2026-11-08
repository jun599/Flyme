# Free 2.4.48 系统边界与数据规格

最新重写范围：配置导入取消；不部署或依赖本软件配套服务器，原厂账号/计费/云同步/云配置/服务器分配/下载更新及API中转后台全部移除。翻译直接使用Google或用户购买的API，助手使用用户购买的AI API；平台自身及所选第三方服务的正常联网保留。以下原接口与权限链是静态分析记录，不是待建设的服务器需求；本次只更新文档，代码保持不动。

> 结论：原包包含 Electron 多账号网页容器、独立聊天程序嵌入、原生窗口操作、远程原生模块替换、原厂应用/版本下载，以及可请求 Windows 提权的清理链。后两类后台/更新/清理流程按本次目标移除；Signal、LINE 等本地聊天能力并未因移除原厂后台而自动取消。本文是原包静态规格与重写边界，不是已运行、已安全或恶意的判定。

分析日期：2026-10-26。仅读取既有安装器、已解出的文件及既有解码材料；未安装或运行原版，未 require/LoadLibrary 原包 JS、.node、worker、bin，未动态 trace、未提权或更改 Windows、未联网、未新增解包。Ghidra 仅把目标作为不可变字节分析；两个原生分析目标均已关闭。工具自身临时数据库与目标运行有不同含义。

## 1. 状态与证据坐标

- **静态确证**：指定字节、manifest、PE 表或代码分支存在，并可沿静态调用关系解释；不代表分支已执行或调用成功。
- **部分**：部分输入/状态转换已恢复，但 OS、远端网页、外部服务、嵌入载荷或其他架构实现未验证。
- **未知**：现有读取范围与当前禁止执行/解包条件无法建立该结论；不得以名称、导入 API、字符串或没有找到结果替代证明。
- 本文原偏移均为原文件 **0 起始 UTF-8 字节偏移**，PE 原偏移为文件字节偏移；Ghidra 地址为虚拟地址。转换行号属于辅助阅读，不能当原源码行号。renderer 的 JS 字符偏移与 UTF-8 字节偏移不同，本文已换算明确列出的锚点。
- index.js 身份：`evidence/app/dist-electron/main/index.js`，997224 bytes，SHA-256 `b854497e4325fcf88b9f8c0eefbc7f14ce9bb73979d6868a768eb9d6375f100d`。辅助材料 `evidence/analysis/main-index.clean.js`（下称 M）、`main-locations.json`、`main-findings.txt`。既有白名单 AST 常量折叠没有执行原包顶层；clean 产物用于阅读。
- worker 身份：`evidence/app/dist-electron/main/security-worker.js`，666153 bytes，SHA-256 `cb4af5aed83ce38173a9fdf7678af45fd0b5cf7f48bfa9d1eee07e51348d5aba`。辅助材料 `evidence/analysis/main-security-worker.decoded.js`（下称 W）。W 包含内嵌 PowerShell/C# 文本；这些文本的语义与 native broker 内嵌 worker 的语义不能无证据等同。

### 1.1 新增可复核证据

本轮只新增本文和 `evidence/analysis/sys-*` 分析输出，没有修改原材料或业务代码。

| 证据代号 | 新文件 / REA Evidence ID | 能证明与限制 |
|---|---|---|
| P | `sys-static-pe-20261026.json` | 自写 Python 标准库按 PE 头、节、普通 import/export、给定资源范围读取字节；含 SHA-256、精确 name/thunk/descriptor offset、manifest 原文、NSIS first header。未加载目标；普通 import 不包括 delay import。 |
| PD | `sys-native-delay-imports-20261026.json` | 补齐 hello.node 的 node.exe delay imports，security 两文件该目录为零；不是动态解析结果。 |
| PR | `sys-pe-resource-evidence-20261026.json` | 保留以下五份 portable REA PE 资源 Evidence 原记录；RT_MANIFEST 内容另由 P 的原范围只读解码。资源树完整不等于程序行为完整。 |
| PR-I | `ev_cca9574f0a7b51478f169a0d768596d8629a71fbe743b306362173ccdfbb60b4` | 安装器资源。 |
| PR-S32 | `ev_61318759888d28174894436a6c7b9860476a8f9d90a130ac3b358fa29f7e0aa6` | security x86 资源。 |
| PR-S64 | `ev_49a5cf295e96caca939b4c2d48ceec51764ee32ce492a134355453e6c6b854e7` | security x64 资源。 |
| PR-H32 | `ev_4f16f7c55125724046f50551792127fbc3ac3bdec388a7e406439173b5ee4129` | hello ia32 资源。 |
| PR-H64 | `ev_f356866da34bc1882dc548bbb91bbdaf735ae4d3729ac02b3914dc43c92c1162` | hello x64 资源。 |
| S | `sys-security-x64-20261026.rea` | REA/Ghidra 12.1.3 静态快照，9 Evidence records；分析已完成，2433 个 procedure。主要是 Go broker；未解包其内嵌 .NET worker。 |
| S-RUN | `ev_e202be938e21336ba1d72be867c234ba7e8eaffbf1b438d1111424f96c0fbc91` | main.run @0x4f49e0。 |
| S-PARSE | `ev_bc3a685a97f7ca9e78422aaf97d1088cb71e4387d018ed4eea5dec9a0a7f4df2` | main.parseInvocation @0x4f4f20。 |
| S-ELEV | `ev_55dabb277f5673353a69ca625072c50cadd6bdb0a396a324c375a0c1248e4754` | main.elevateBroker @0x4fc7c0；映射原 offset1031616：`ev_503c271b551bb3288d4e8ec9140548dc3834ef3e5f656879a9a15baaebf35ddd`。 |
| S-WORK | `ev_55e95a608cc0fd204659e0623db3351ece32a6a3e98c4d89ee0989af2487a2ef` | main.runWorker @0x4f8920。 |
| S-LOCK | `ev_d5302a5fb49ffd265c57816c32e1b0c30c7a97e1cca6e0baf004ee5dedce8952` | main.createLockedWorker @0x4f90c0。 |
| H | `sys-hello-x64-20261026.rea`、`sys-hello-x64-evidence-20261026.json` | x64 addon 静态快照及 7 records 的独立 Evidence bundle；不含运行观察。 |
| H-INIT | `ev_7dd2ace84417b8e0583a21c4d550158cf157782e455419afc77f3e53154a6841` | N-API 初始化 @0x180006e40；注册入口证据 `ev_981808a340e9cad38b14dfee9473829418db1b1932f411dd9837654ec2e6b621`。 |
| H-ENUM | `ev_9922edf776a1a8e5cc2da7cd0c949622954c160de8f15099a760b1b5bc6215a1` | PID 参数检查与 EnumWindows @0x180005500。 |
| H-PARENT | `ev_85bc9172e55a1b16a443a119ca2f6d7d843725c0aba0a147a060aee9dea97eed` | 两个数值窗口句柄参数与 SetParent @0x1800056e0。 |
| H-SHOW | `ev_3907a4f1eb19f1dfa87593cf602c9fcbfee999627973159700896250f153cd21` | ShowWindow @0x180005980。 |
| H-VER | `ev_5fe1c05dce41b39e122973cfd10ea09dba2f80b6bb85ed0504afe7917f513d17` | 回调 @0x180006d20 建立字符串 2.0.0。 |
| H-ENC | `ev_a7fe44061bc1243f0bf97bb874d03eaa6926c4859af89fa85c0e95a0bd8d1431` | EncryptParam 对应回调 @0x180004c30；恢复了输入和环境分支、内部变换调用，尚未证明完整算法/服务端兼容性。 |

完整可复核记录在上表 PR/S/H 中。所有伪代码均为 Ghidra 恢复结果，局部存在编译器临时变量、不可达块删除与终止调用模型限制，不是原始 Go/C++ 源码。

## 2. SYS：安装、原生与 Windows 边界

### SYS-01 安装器身份、manifest 与 NSIS 边界（部分）

目标是原始 `D:/Free_2.4.48_x64.exe`，159682325 bytes，SHA-256 `def2bbccab48782c8ea6765220aded8360445ec58d87cc72e8067b71812cc42f`。PE 机器值 0x14c、PE32：安装器 stub 自身为 x86，文件名中的 x64 不能替代 PE 身份。manifest @52424+1059，声明 Nullsoft Install System v3.04、`requestedExecutionLevel=asInvoker`、`uiAccess=false`。原 first header @53760：flags=0、signature=0xdeadbeef、文本 NullsoftInst、length_of_header=201848、length_of_all_following_data=159628565。末者与文件长度、stub 边界相合。（P、PR-I）

普通 import 包含 CreateProcessW、ShellExecuteExW、AdjustTokenPrivileges/OpenProcessToken、注册表增删、文件增删/移动、SHFileOperationW 等，**只证明通用 NSIS stub 可引用这些 API**，不能据此声称安装过程确实提权、写了某键、删除了某目录。PE security directory offset/size 为零，表示本文件表中没有嵌入 WIN_CERTIFICATE；没有进行发布者信任链或离线签名有效性验证。

既有 `evidence/installer/$PLUGINSDIR` 只有 `app-64.7z`。本轮没有解压 NSIS 压缩控制头/脚本，也没有执行安装器或卸载器。因此安装目录选择、per-user/per-machine 分支、快捷方式、卸载键、卸载命令、保留用户数据选项、重启删除列表、脚本自定义动作均为 **未知**。asInvoker 也不能证明脚本没有在后续请求提升。最小证据缺口是尚未恢复压缩控制指令；后续可取得对应原始 NSIS 脚本，或用专用静态解析器解码控制头、读取指令，保持不执行目标的边界。若解析需要输出更多载荷，应先明确材料范围；静态阅读本身不增加审批要求，也无需安装原版或改变 Windows。

重写验收：使用自有安装/卸载规则明确列出目录与注册表写入；卸载是否保留账号数据须独立可测。不能把本条未知动作当作兼容要求。

### SYS-02 security bin 与 addon 的 PE 身份（静态确证，跨架构语义部分）

| 文件 | 字节数 / SHA-256 | PE身份 / manifest 原范围 |
|---|---|---|
| `evidence/app/dist-electron/security/free-security-win-x86.bin` | 34482688 / `4e2bff5384903432c5c68039de5927851f042b488fa12f1ebe61e0f11bc1b580` | PE32、0x14c；@34481984+535 |
| `evidence/app/dist-electron/security/free-security-win-x64.bin` | 37471744 / `387a21d1dc0d48ccf899064300fcbaeed52b7afe4b06b1c54ce416d5c0b130cd` | PE32+、0x8664；@37471040+535 |
| `evidence/original/resources/app.asar.unpacked/dist/hello/ia32/hello.node` | 124928 / `7aa7704c6b9da98cca337267ca302bcc8b345a3edd98c105e31653b750300163` | PE32、0x14c、DLL；@118880+381 |
| `evidence/original/resources/app.asar.unpacked/dist/hello/x64/hello.node` | 166400 / `eff4a70ae654d4acae781d559be810bac72e440a34cbb6c9421263b13bdbd77d` | PE32+、0x8664、DLL；@163936+381 |

security 两文件 manifest 同哈希 `bb5e29ceb6374fbff6a6fe8503232f280f5688fe967f2e93f9d5e54cba951cd8`，identity 为 Free.SecurityMaintenance，asInvoker。普通导入只有 kernel32.dll（x86 39项、x64 40项），含 LoadLibrary/GetProcAddress，不能用普通 import 少就断言没有其他系统 API；两个文件无 PE exports、无 CLI 目录、无 delay-import 目录。x64 已恢复 Go `free/windows-cleaner-broker/main.go` 的函数身份，包中还可见内嵌 `free-security-worker.dll`、runtimeconfig/deps 与 .NET runtime 字符串；这些不是把整个文件归类为 CLI 程序或 NativeAOT 的充分证据。（P、PD、PR、S）

hello 两架构 manifest 同哈希 `4bb79dcea0a901f7d9eac5aa05728ae92acb42e0cb22e5dd14134f4421a3d8df`，也声明 asInvoker。普通 imports 为 KERNEL32/USER32/pdh；USER32 涵盖 EnumWindows、GetWindowThreadProcessId、SetParent、ShowWindow、SetWindowPos、SetFocus、AttachThreadInput 等；PD 另证 node.exe 的 41 个 N-API delay imports。PE exports **只有** `napi_register_module_v1` 和 `node_api_module_get_api_version_v1`，不能把 JS 属性名误报为 PE exports。x64 两入口原 offset26048/26032，ia32 为21552/21536。P/PD 留存全部导入名称和 offset。

x86 security 与 ia32 addon 本轮只做 PE/资源/导入导出及字符串，不声称与 x64 控制流完全等价。四文件 PE security directory 为零；不据此推断安全、恶意或发布来源。

### SYS-03 security 启动、唤醒、停止链（静态确证）

主进程 Au 原 offset949067，M10130–10283：启用条件为 `process.platform==="win32" && (app.isPackaged || FREE_MALWARE_CLEANUP==="force")`。创建 `security-worker.js` Worker，传 isPackaged/appPath/userDataPath；app ready 后 setImmediate(start)，powerMonitor.resume 转发 resume，before-quit 发 stop 并在2秒后 terminate。Worker 异常退出最多重启2次，延迟为次数×2000ms；正常退出0不按此错误分支重启。（M10178、10213–10217、10236、10245–10258、10379–10397）

W59 声明清理版本3.2.7；W11298以后组织 hosts/service guard monitor，W11325 启动时 await ve()，resume/stop 消息有独立处理。监视器可 watch/poll 并重新触发 hosts-integrity/service-integrity；不是用户按一次按钮才可能进入的链。仅确证代码与入口连接，未观测启动、常驻时长或实际 OS 变化。

重写边界：此 Worker、resume 回调、自动重启与系统监视器均移除；正常聊天账号启动不应间接加载它们。

### SYS-04 security 落盘与提权（静态确证，实际提升未知）

W 原 bt offset418709、Pr419615、Sr420266、wt427213；W8153按进程架构选择 win-x86/win-arm64/win-x64，packaged 时把包内 `dist-electron/security/free-security-<arch>.bin` 复制为 `<userData>/security-tools/3.2.7/<arch>/free-security.exe`。目标文件与包内 buffer 相同则复用；否则写唯一 tmp、unlink 旧文件、rename，finally 清理 staging。未见 arm64 bin 不等于代码已支持该包中的 arm64运行。（W8153、8173、8190、8214–8246）

Er 原 offset455233（W8734–8749）构造 `--cleanup` 或 `--respond-hosts`、`--log-file`；旧 Windows 路径用 `--legacy-cleanup/--legacy-respond-hosts`。cleanup 强制条件可加 --force。Rt 原416760（W8136–8144）以 OS 主版本<10/无法解析走 legacy 判定。普通清理超时常量240000ms、PowerShell常量90000ms见W8058，不能据此保证超时后所有提升子进程均已终止。

x64 native S-RUN/S-PARSE 确证：固定 allowlist 解析参数；worker 返回740且 stdout 有精确行 `FREE_ELEVATION_REQUIRED`、并处于 cleanup/respond-hosts（含legacy）允许模式时才进入提升函数。S-ELEV 静态确证：取自身 exe 绝对路径，加入 `--free-security-broker-elevated`，逐参数 EscapeArg，构造 runas verb，调用 ShellExecuteExW，请求用户授权；成功取 process handle 后等待并转发 exit code；取消分支返回3，其他错误多返回2。内部 elevated broker 模式又检查当前管理员 token。**所以 asInvoker 不代表永不请求 UAC，代码请求也不代表用户已批准。**

S-WORK/S-LOCK 显示 broker 运行路径会创建随机目录、写出自身内嵌 worker、读回并比 SHA-256、持有文件句柄后用 os/exec 启动，设置 HideWindow/CREATE_NO_WINDOW、清理过的环境与受限输出 buffer。以上是被分析的 broker 代码，不是本轮执行操作；该内嵌 worker 未新增解包或反编译，不能将 JS 中 PowerShell 文本逐行等同于其实现。

### SYS-05 清理范围、权限与回退（部分）

W 是可读的 fallback 规格，不是已完成清理报告。W1350–1408、7370–7550、7850–8038 可确证以下**意图与调用范围**：

| 子系统 | 代码范围与目标 | 限制 |
|---|---|---|
| hosts / DNS | 精确系统 hosts 路径、合并代码中域名的IPv4/IPv6阻断、`.free.bak`备份、临时替换/锁，变更后 ipconfig flushdns（W4670–4725）。 | 有普通文件、reparse、hardlink、尺寸、父链等检查；检查存在不证明所有竞态被覆盖，也未执行这些检查。 |
| Firewall/WFP | 清理匹配规则，创建域名配置对应 C2端口/远端IP/程序路径阻断，包含持久WFP sublayer/filter；Windows cmdlet或netsh回退（W4443、6105–6454）。 | 实际API支持、管理员权限、现有策略冲突未知。 |
| 进程/端口 | W5164、6648 按路径/命令行/端口IOC分类后 taskkill或停止；遍历 Win32_Process。 | 代码变量中的 malicious 是规则命名，不能把命中前/后的对象直接称为已确证恶意。 |
| 任务/注册表 | Task Scheduler/TaskCache、orphan GUID、autorun/IFEO/Winlogon/environment、卸载项、HKU用户分支；精确确认键可修 ownership/DACL（W5421–5836）。 | 不属于应用自身 profile 范围；实际匹配和修改结果未知。 |
| 服务/驱动/WMI | 删除匹配 services/drivers、root/subscription 持久化（W5836–5942）。 | 服务类型、系统版本、权限导致的失败仅静态可见。 |
| Defender/Startup | 从注册表和 Get-MpPreference 读取排除，Remove-MpPreference处理匹配项；清理各用户Startup目录（W5943–6104）。 | Tamper Protection/服务未运行等有失败或降级路径，不能写成“已恢复Defender”。 |
| 文件/队列 | 已知IOC路径与动态路径分类、删除/ADS、临时残留，写 HKLM:\SOFTWARE\Free\SecurityCleanup 的版本/状态/待重试队列；全局mutex `Global\Free.WindowsCleaner`（W1374–1394、5032–5163、6519以后）。 | 跨应用/跨用户/系统持久数据边界，必须整个移除，不能仅改模块名。 |
| service guard | 监视 LocalAppData 下 translate-services/service.exe 与 FreeSecurity state；精确路径进程可停止，创建带nonce的非PE placeholder、保护ACL并持有句柄（W7891–8031）。 | 占用该路径与“启动聊天本地功能”是不同职责；本轮未创建placeholder、未改ACL。 |

Dr 原535412（W9695–9736）先获取 advisory lock、native路径、guard；legacy环境可先做 PowerShell preflight。native 已启动但超时/非零则返回failed；取消返回cancelled，**不是所有 native 失败都无条件换 PowerShell**。只有未取得 native 成功且未被前面的已尝试失败条件短路，才进 Lr。Lr 原531628（W9608–9623）可选 free-native-broker 的 legacy参数；否则 Lt 原529491（W9554–9566）从 stdin 向可信 PowerShell宿主传内嵌脚本文本。guard 有native到PowerShell单独回退链（W9324–9339），不能混成同一种清理回退。

重写验收：新程序普通启动/重载/系统恢复/退出路径均不创建这些 worker/bin/进程、锁、状态键、任务、hosts、WFP、防火墙或Defender变更。这里只排除原厂清理模块，不要求执行原包来验证。

### SYS-06 自启与普通应用生命周期（静态确证，OS结果未知）

M60 config默认 autoLaunch=true、isStartupMinimize=false；Ei 原offset36104，M249 把配置交 `app.setLoginItemSettings({openAtLogin:autoLaunch,openAsHidden:isStartupMinimize})`，并设置tray/taskbar/minimize与全局代理开关。已有持久化配置会覆盖 defaults，不能说所有机器当前都自启。该调用是聊天客户端自启，与 SYS-03 的清理后台不同。

主进程 requestSingleInstanceLock；第二实例聚焦已有窗；普通主窗关闭动作还受clientCloseType影响；window-all-closed在非darwin退出。重写如保留“开机启动”应使用独立、用户可见的选项与自有程序身份，不能复用原厂安全任务/注册表状态。其默认是否保持原版true属于产品决策；在尚未确认前建议新用户默认不自启，既有配置迁移需明确处理。

### SYS-07 原厂版本更新与本地聊天程序下载（静态确证，远端内容未知）

ga 原offset269711，M2845起：枚举/检查版本，使用 `filecenter.freefanyi.app/softwareResource` 或 `softwareResource_win7`，写 `locales/sv-<version>.pak`；change-version把选定pak复制为 `resources/app.asar`（M3152、3201以后）。它会替换应用代码，不能作为“仅检查版本”实现保留。config autoUpdate=false只是默认值，不能抵消存在手动或其他调用入口。

pu 原758134，M8224–8349：读取 `filecenter.freefanyi.app/apps/<type>/version.txt`，下载 `/<type>/<type>.zip` 到free-embed，解压后将resources/app.x改名app.asar。hu 原774560，M8542–8564 再启动下载/已有的独立程序，传 --proxy、--user-data-dir、--appId、--wsPort、--title、--windowMode；free-embed的打包根为exe上两级（原je751777、M8169）。

重写边界：删除原厂自动/手动版本替换与应用下载器；Signal/LINE等独立聊天能力仍保留为需求候选，但程序来源、版本管理、离线安装位置和更新方式必须用独立明确方案。不能因不再访问原厂zip就声称这些本地特性被取消，也不能假装包中所有独立应用已经齐全或可启动。

### SYS-08 hello.node 加载、窗口嵌入与加密边界（部分）

M原an19918、pa224641、Yt232152、En233056：把locales/<arch>_mod.node移动至resources/app.asar.unpacked/dist/hello/<arch>/hello.node，require后检查getVersion()==2.0.0；失败有从 `https://filecenter.freefanyi.app/nodeMod/[win7/]<arch>/hello-2.0.0.node?t=<now>` 下载替换/重试链。版本字符串匹配不是签名校验或来源可信性证明；本轮没有触发加载/下载。

H-INIT注册 getCPUUsage/getDiskSpace/EncryptParam、PID查窗、setParent/showWindow/getWindowText/isWindowValid/setWindowPos/setFocus/getForegroundWindow/setWindowTopMost/forceRestoreFocus/getVersion等JS属性；PE层只有两项N-API exports。H-ENUM/PARENT/SHOW/VER已把部分属性连到真实Win32调用与2.0.0常量，超出只看字符串。H-ENC显示两个字符串输入的类型/数量分支、windows_ver/node_env环境读取和内部变换链；没有展开所有内部函数或验证与服务器的签名等价。

M8150初始 Bt 是返回无效句柄/false的stub；成功加载addon才Object.assign覆盖。M8871起按PID找窗口，取主窗native handle（readUInt32LE）后SetParent，并处理位置/可见性/焦点；嵌入成功取决于OS、目标窗口与addon返回值。M8901的embedAppInvoke还分发start/stop/resize/visability/executeJavaScript/delete等操作。Signal/LINE的本地实现需要单独验证完整路径，不能以“模块存在”宣称嵌入已经成功。

重写边界：禁止静默下载/替换/加载这份原厂addon；原厂EncryptParam与服务签名接口移除。若继续保留窗口嵌入，用自有、最小职责native模块及可见失败状态；先保留独立窗口也须按明确产品方案验收，不能无声删除嵌入需求。

### SYS-09 renderer/guest权限边界（部分）

M10312与10496，主窗/辅助窗配置nodeIntegration=true、contextIsolation=false、webSecurity=false、webviewTag=true、allowRunningInsecureContent=true；M178还有ignore-certificate-errors开关。原renderer `dist/index.d303b428.js` UTF-8 offset53308：guest webpreferences写contextIsolation=no，google-messages sandbox=true，其余false，nativeWindowOpen=yes、spellcheck=no、backgroundThrottling=false；custom-app分支返回空设置串，不能据此推断其最终继承值。

在M及本次复用的software/webview/embed preloads内未检出显式 setPermissionRequestHandler/setPermissionCheckHandler；这是限定范围的负向结果，不是“所有请求自动批准/拒绝”的结论。摄像头、麦克风、通知、剪贴板等实际权限结果未运行验证。de55fl preload直接赋window.$electron而非contextBridge最小接口（`main-de55fl.decoded.js`:259起）。

重写验收建议：按需建立guest权限、来源和IPC sender边界，保留证书校验与路径校验；这些是新设计约束，不是声称原版已实现。不得将旧宽松开关作为聊天功能等价的必要条件。

### SYS-10 DPI 与进程缩放的有界检查（限定范围未命中）

新证据 `evidence/analysis/sys-dpi-boundary-20261026.json` 对原 main/index.js、M、hello.node ia32/x64 做大小写不敏感 ASCII 与 UTF-16LE 字节检索：SetProcessDPIAware、SetProcessDpiAwareness、SetProcessDpiAwarenessContext、SetThreadDpiAwarenessContext、GetDpiForWindow、GetDpiForMonitor、GetScaleFactorForMonitor、SetThreadDpiHostingBehavior、force-device-scale-factor、high-dpi-support、deviceScaleFactor、dpiAware、dpiAwareness 均未命中。P/PD 的两 addon 普通与 delay imports 中也无这些 DPI API；PR-H32/H64 对应 manifest 无 DPI 声明。

这只说明上述四份材料未给出显式 DPI 设置证据；没有覆盖 Electron/Chromium 可执行核心、Windows 兼容性设置、显示器配置或独立聊天程序。不能推断应用没有 DPI awareness、不能把原 CSS 与截图尺寸的冲突归因 DPI；DATA-07 的网页 zoom 与 Windows 进程 DPI 不是同一层。后续若需确证，应先静态检查对应 runtime manifest/启动参数，再在获准的新实现隔离环境记录 display scale、devicePixelRatio、窗口逻辑/物理尺寸和 zoom。

## 3. DATA：会话、持久化与文件桥接

### DATA-01 账号分区（静态确证，持久化结果未运行验证）

前缀 Ht 原12667、M21 为 `persist:webview-page-`；renderer `dist/index.d303b428.js` UTF-8 offset53189 按 `prePartition+appId` 计算partition。代理、扩展与header rewrite都取同partition的fromPartition；因此账号数据隔离的代码单位是partition，而不是仅tab标题。具体cookie/IndexedDB/LocalStorage/缓存由Electron session与guest网页管理，本轮未生成或读取真实profile。

重写验收：两个虚构账号写同名cookie/LocalStorage仍隔离；重启使用同ID恢复；切换、复制模板、删除账号均只作用于明确目标。不得把登出用户中心等同于删除所有网页账号数据。

### DATA-02 配置与用户存储（静态确证）

M23/35/60/91附近：electron-store分别name=user/app/config/line；原offset13423/14036/15885/19811。调用未配置encryptionKey，不能把这些内容称为已加密。getConfigData（M61–66）同步返回G.store；setConfigData解析JSON后G.set（M78–79）是按对象设置，并非明确替换全部旧键；setConfigDataByKey另按键设置。app支持set/get和对象浅合并；名为setCurrentAppId的handler实际只get返回，不能按通道名当setter。

config关键默认包括openProxy=false、autoUpdate=false、autoLaunch=true、isStartupMinimize=false、locale=zh-CN、messageSound=true、messageNotice=数值1、transConfirm=true、wsArchive=true、autoTransVoice=true、tgChinese=false、theme=light、embedStyle=embed、removeEndpoint=false。完整默认见M60；defaults不代表现有用户实际值。user内容由renderer传入，可含id/token/vipType；本轮未读取真实用户数据。

M7570–7580 logout只清user、translateServe并调窗尺寸，未证明删除app/config/line/Partitions/free-storage；重写应明确“退出用户中心”“退出某平台账号”“删除账号数据”的不同效果。

### DATA-03 翻译数据/快捷消息文件（静态确证）

class me 原306885、M3320起：`app.getPath("userData")/../free-storage/<user.id>/transData.txt` 和 `quickMessage.txt`，内容为JSON，读入内存后按key浅合并，约1秒延迟writeFile（M3429）。fileStorageGet/Set仅允许已声明类型且要求当前user.id；fileStorageClear递归删除该用户目录（M3459–3467），不是清所有Electron session。异步延迟写与立即退出的时序、失败恢复/原子性未运行验证。

重写验收：明确自有profile根、格式/版本、写入错误反馈和退出落盘策略；使用虚构数据验证重启与用户切换，不把旧明文用户token顺带迁入新系统。

### DATA-04 环境保存/恢复/删除（静态确证，复制一致性部分）

M8054–8083：
- saveWebviewEnv(appId)：源 `<userData>/Partitions/(webview-page-+encodeURIComponent(appId)).toLocaleLowerCase()`；目标 `<userData>/WebCache/<appId>`。
- useEnvApp(originId,targetId)：WebCache/originId复制到目标Partitions目录。
- removeEnvApp(id)：remove WebCache/id，不等同于删除活跃账号partition。

ys 原742344、M8084–8142 用spawn `cmd /c xcopy /E /I <src>\* <dest>`；stderr拒绝，exit0 resolve1，其他exit拒绝。源分区使用时是否先flush/close、覆盖冲突、复制完整性、目标含旧文件、文件锁、路径穿越、路径含特殊字符等均未有完整控制证据。renderer保存入口还延迟约3秒再请求（d303 byte66046附近后续分支），延迟不是快照一致性证明。

重写验收：复制前关闭/刷新目标会话，限制源目标在自有profile根，定义“模板复制包含哪些登录态”、冲突与失败回滚；只允许明确选定虚构账号之间复制。不要直接复用cmd+xcopy与原始ID路径拼接。

### DATA-05 缓存与删除粒度（静态确证）

getCacheSize/clearCache取当前focused BrowserWindow的webContents.session（M7526–7538），未证明取到选中的guest session，也不是clearStorageData或登出。removePartitions/unProxy虽在IPC enum声明，本次直接ipcMain注册清单没有确认其handler，不能把名称当完整实现。内存Oe另有expires/cacheTime，默认216000000ms（60小时），与磁盘持久化不是同一缓存层。

LINE lct token由response set-cookie捕获并按partition存line store，后续补Cookie和x-line-access；deleteLineApp只删除该line store键（M7737以后、7849–7854），不证明删除LINE扩展、独立程序或全部登录态。

重写验收：每个清理操作列出目标session、存储类别与预期保留项；用户选择清目标账号时不按focused host session误操作，删除失败可见。

### DATA-06 文件/剪贴板/外部URL桥接（静态确证，最终效果未知）

M7493–7518 readJsFile按 `resolve(__dirname,"../main/",name+".js")` 同步读UTF-8；readPublicFile按PUBLIC+输入路径resolve读UTF-8。handler内未见sender验证或目录containment校验；读失败返回空串并打印错误。saveFile（M7865–7892）先showOpenDialogSync选择目录，拼接调用方文件名，再writeFile(Buffer.from(payload))；使用openDirectory而非showSaveDialog，未见文件名basename/containment控制或结构化成功回执。copyImage将DataURL转nativeImage写clipboard；openExternal直接shell.openExternal传入URL（M7854–7865）。

重写验收：文件读写白名单、schema与sender校验、目标目录 containment、覆盖提示/错误回执、外部URL scheme/来源规则均独立明确。不得把原包“任意脚本文件名读取/executeJavaScript桥接”作为必须照搬的API。

### DATA-07 UA、缩放与通知（部分）

UA初始化：原d303 byte59655，`app.userAgent || getAppByJson(type)?.userAgent || ""`；传给guest useragent在byte69753。setUserAgent宿主消息分支byte66026/66046把guest UA切为gvUserAgent；webview/embed preload分别提供sendToHost该channel（`main-s3loYR.decoded.js`:39、`main-xw6Fs1.decoded.js`:234）。自定义表单“默认”空值仍可能回退平台默认UA，不能等同“完全不设置UA”。

网页缩放：d303 byte167868附近按当前zoomLevel||100，加减10、范围10–200，重置100；调用useWebview.setZoomFactor(zoom/100)。原 `dist/index.440f51c4.js` byte11163对应decoded byte7961的真实webview.setZoomFactor；同工具中独立embed分支的setZoomFactor为空函数（原byte7496），因此**不能宣称独立应用与网页缩放同样生效**。store `dist/index.ff5b4a48.js` byte402640将zoomLevel同步CURRENT_APP与APP_LIST；重启恢复到guest的实际效果仍需测。

通知：`main-s3loYR.decoded.js`:251–254 用Proxy替换window.Notification构造，直接返回{}；并拦截setAppBadge更新未读计数。此行为抑制该构造路径，不代表系统通知权限被撤销或其他通知路径不存在。renderer另有自己的通知策略；config默认messageNotice为数值1，与renderer检查字符串/对象字段的分支存在类型疑点，不能由默认值推断“后台收到消息一定弹系统通知”。扩展chrome.notifications还有兼容stub（s3loYR:958附近），也不等于完整Chrome通知实现。

重写验收：分别测试网页/独立客户端的UA与缩放，明确不能支持的按钮行为；以虚构消息验证聚焦/后台、声音开关、不同通知模式、点击定位账号，配置枚举/结构统一，guest自身通知与宿主通知避免重复。

## 4. NET：代理、网络与独立应用桥

### NET-01 每账号代理与全局代理（静态确证，连接结果未知）

hs 原642971、M7258–7341 输入partition/host/port/huser/hpwd/**protocal**（原拼写，默认http）/openProxy。每账号用fromPartition；openProxy=false先setProxy(mode=system)，首次resolveProxy("https://www.google.com")，异常才fallback direct；**关闭应用自定义代理并不等于强制直连**。Vr是全局首次检查标记，不是每个partition独立探测状态。

HTTP按 `protocol://host:port`，凭据缓存在 `xe[host:port]`；refresh-proxy枚举全部webContents并给每个id添加login回调（M7268–7277），该回调按authInfo.host:port取凭据，未在该代码块单独校验isProxy或partition。同host:port不同账号凭据可能共享覆盖；不是已实测泄露结论。

全局config.openProxy还在app.commandLine设置proxy-server（M249），与账号session代理分离。重写需明确优先级、切换/重连、凭据作用域、认证失败状态；保持系统代理/直连区分。

### NET-02 SOCKS5桥接（静态确证，桥接有效性部分）

M7326–7337对socks5构造含用户名密码的URL，交已安装依赖electron-session-proxy.sockProxyRules转换，并按原规则串缓存返回规则；不直接假定Electron支持SOCKS用户名密码认证。转换器内部本地代理生命周期、端口绑定与清理未在本轮展开；凭据缓存为进程内数据，错误通过throw传播。

重写验收：使用自有本地测试代理分别验证无认证/认证HTTP与SOCKS5、切换账号隔离、失败重试与退出释放端口。不得仅通过保存配置或setProxy promise resolve宣称真实流量已按代理出去。

### NET-03 代理检测（静态确证，远端依赖移除/替换）

checkProxyAvailable 创建 `temp-session-<Date.now()>`，cache=false，套用相同代理规则；向 `https://ip.hellogpt.cloud` 发net.request，约10秒timeout，解析JSON并要求country字段，按规则缓存响应（M7277–7285、7341–7491）。因此检测含外部IP服务依赖，缓存命中也不是实时连接检查。关闭自定义代理分支提前return，不保证返回同一IP信息对象。

重写使用明确可替换的检测地址/自有fixture，返回时间与“来自缓存”信息；不调用原厂检测域名，不把单一站点失败等同全部代理失效。

### NET-04 session Header、扩展与证书（部分）

M7622按partition session.loadExtension；显式固定LINE扩展 `ophjlpahpchlmihnnnihgmmeilfjmjjc/3.5.1`、Tinder `cfohepagpmnodfdmjliccbbigdkfcgia/2.5.0_0`，路径去掉app.asar。overwriteRequestHeader原iu665603附近后续M7692起：Zalo语言cookie、LINE lct/x-line-access、从Referer补Origin、TelegramZ protocol.handle重写InputText模块、Max脚本正则插入hook；TikTok放宽CSP并删report-only。默认/未来session还可被Du的IOC onBeforeRequest拦截（原948486、M10123–10128）。

多个webRequest hook、protocol handler、扩展固定版本与网页压缩产物存在组合关系；当前网站匹配、扩展加载、header先后/覆盖效果均未运行验证。重写按各平台adapter显式列出需求；原安全IOC拦截器与全局证书忽略移除，不能误删LINE登录/本地功能必要的数据路径。

### NET-05 本地WebSocket与嵌入数据桥（静态确证，部署监听结果未知）

yu 原825221、M9011 只传port创建WebSocketServer，默认23510；未显式host。端口探测使用127.0.0.1不能证明WebSocketServer实际只监听loopback。M9114–9135仅用query appId识别/替换同ID连接，缺appId拒绝；此处理处未见token/origin验证。心跳30秒、超时60秒（M9387）。

vu 原867921、M9559以后处理script.preload，读xw6Fs1.js字符串返回子应用；ipc.sendToHost转主窗、ipc.any经gu处理；script.execute把JS字符串发给子程序。gu 原862490、M9321 包含getAppRawData/getTransData/setTransData/stopApp/focusApp，用reply-channel-UUID请求renderer，超时10秒。

重写保留本地应用桥时，显式loopback、会话令牌、appId与进程/连接绑定、消息schema、脚本权限和关闭时释放均为验收条件；不得导入整份无认证原桥。存在消息类型不证明子程序端已经实现或连通。

### NET-06 原厂服务发现与签名（静态确证，服务端未知）

defenseApi只是对调用方候选URL并发GET，首个JSON数组项含webAddress/serverAddress即resolve，60秒全部失败reject（M7892–7981）；名字不能证明任何实际“防护”。原厂翻译/API、native下载、聊天zip与软件更新域名的当前可用性、内容、所有权、本轮均未联网验证。

encryptParam IPC（cu原749521、M8149）进入hello EncryptParam；software preload还校准外部时间并5秒缓存签名。完整客户端加密算法、原厂服务端验证/计费/权限均不作为新客户端兼容目标；需要自有provider协议。移除原厂后台后应同时切断服务发现、原token、签名与远端代码下载的隐含依赖，不能仅删登录界面。

## 5. 不得带入重写版的模块与待保留能力

| 处置 | 模块/行为 | 原因与不扩大范围 |
|---|---|---|
| 移除 | security-worker、两security bin及其复制/执行、UAC broker、PowerShell/C#清理脚本、hosts/service guard、IOC后台监控/系统网络规则与恢复队列 | 用户已移除清理/后台范围；这些涉及应用profile之外的系统资源。不能用空壳IPC继续触发。 |
| 移除 | ga的软件版本替换、原厂app zip/version.txt下载与执行、hello远程下载/替换 | 原厂更新/远端代码分发不属于本次自有客户端。 |
| 移除/自有协议替换 | 原用户token/vip/翻译服务发现/EncryptParam依赖 | 不能假称恢复原厂服务端；本地聊天功能与provider可独立演进。 |
| 必须重建边界 | 宽松BrowserWindow权限、全局忽略证书、任意路径文件读取、任意JS消息、无认证WebSocket、cmd+xcopy模板复制 | 静态原行为可作需求线索，不能直接当作新授权模型。 |
| 保留需求，单独决策实现 | Signal、LINE等本地应用启动/窗口模式，LINE扩展/登录态，账号分区、代理、环境模板、UA、网页缩放、声音通知/未读数、文件导出 | 用户尚未取消；native/远端依赖移除后仍需给出可用来源、替代实现与可见限制。 |
| 待明确的产品选择 | 新客户端自启默认、独立应用缩放、模板是否复制登录凭据、退出与删除范围、卸载数据保留 | 不能以本次静态分析自行扩大删除或系统授权范围。 |

## 6. 未决清单与建议验收

| 未决ID | 状态 / 最小缺口 | 可行下一步 |
|---|---|---|
| SYS-U01 | NSIS安装/卸载脚本未知；有PE/first header，尚未恢复压缩控制指令。 | 取得对应脚本或用专用静态解析器解码控制头；保持不执行安装器。需要输出载荷时另定材料范围。 |
| SYS-U02 | security x64 Go broker已恢复，内嵌.NET worker未材料化；x86未作控制流等价分析。 | 后续归档原清理实现可用专用静态容器/CLI解析器恢复内嵌元数据与代码；输出载荷另定材料范围。当前重写排除该模块，不阻塞聊天规格。 |
| SYS-U03 | hello EncryptParam完整算法与原厂服务端兼容未证明；部分窗口函数已恢复。 | 重写不用原签名；窗口需求用自有实现及虚构目标窗口测试，不加载原addon。 |
| SYS-U04 | asInvoker/提权分支不等于实际UAC、权限或清理结果；安装来源/发布者归属未由本轮证明。 | 不给安全/恶意结论；如另有来源/签名基线可独立核验，不执行清理验证。 |
| DATA-U01 | 活跃session的模板复制一致性、错误/退出落盘、focused session cache目标均未实测。 | 新实现用隔离profile/虚构账号，验证flush/close、恢复、失败回滚与删除粒度。 |
| DATA-U02 | UA fallback与平台默认、host通知messageNotice类型、embed缩放空函数导致平台差异。 | 新规格统一枚举/数据结构；逐模式验收并明确不支持项，不以按钮存在为通过。 |
| NET-U01 | 本地WS真实bind地址、消息真实性、SOCKS本地桥生命周期未知。 | 新实现显式绑定/令牌；用本地fixture与自有进程验证，不连接或启动原版。 |
| NET-U02 | 原域名/第三方站点/扩展/网页hook与原厂API当前效果未知。 | 新adapter在获准的隔离页面/账号范围验证；原厂API和代码下载器维持排除。 |

建议按以下有限验收集关闭本范围，均针对**新实现**，不是要求运行原版：

1. 常规启动、恢复、退出与所有设置入口不再引用或运行原厂security/更新/原生下载链；静态依赖检查与进程/文件/系统写入观察均应有证据。
2. 两个虚构网页账号的session、代理认证、UA、cookie、缓存、模板和删除互不串用；重启能恢复预期数据；系统代理与直连开关语义清楚。
3. Signal/LINE等保留需求分别验收程序来源、启动/停止、独立/嵌入、可见性/尺寸/焦点、连接断开与重启；不支持的原生能力有明确状态，不能假成功。
4. 自有文件导出、剪贴板、外部URL、guest权限与本地消息桥验证输入/来源/路径/错误反馈；页面加载不自动取得原厂的主机级能力。
5. 新安装/卸载清单明确且只触及自己的程序与用户确认的数据；“清缓存”“退出账号”“删除账号”“卸载”各自有独立预期，不沿用未知NSIS脚本动作。

本文完成的是限定材料范围内的静态行为规格与未知项归档。没有任何“原版真实操作通过”或“已安全清理”的验收结论。


# Flyme 0.1.36 本地安装包

日期：2026-11-12。Telegram 本轮修复已进入新安装器。最初开发交付为本地包，随后按用户授权发布同一原件，下载站现为 0.1.36；[独立发布回执](../output/download-publish-0.1.36/results.json)记录服务器哈希、公网和浏览器验证。原始开发回执保留当时未部署状态；没有推送 GitHub 或覆盖用户真实安装。

- [Windows x64 安装器](../release/Flyme-0.1.36-installer/Flyme-0.1.36-windows-x64-setup.exe)：115516729 字节。
- SHA-256：`c55c581c6625fd163425a5609595b2ba87fb19bd6d058e901a0daa9f7f993eb2`。
- PE 文件版本 `0.1.36.0`，产品版本 `0.1.36`。
- [交付回执](../output/tg-live-20261112/delivery.json)、[冻结源码](../output/tg-live-20261112/delivery-freeze.json)、[构建信息](../release/Flyme-0.1.36-installer/installer-build.json)。

## 纳入的修改

相对 0.1.35 只变更 Telegram 对象/消息/未读/新来信、附言及语音接入的三个 preload。Z 适配当前官方网页部署，K 校正新消息时间基准；Z 空或非汉字图片附言保留原生 Enter 发送，中文、在途翻译及二次确认保留完整校验。没有修改 WhatsApp 业务、主进程/窗口、Google/OpenAI 文字翻译服务、群发调度或安装生命周期实现。

安装载荷逐项对比 0.1.35，仅上述三个源码文件及应用版本元数据不同；文件集合相同。版本同步 package.json、锁文件和 site/release.json，未生成公开更新记录。

## 实际验证

| 检查 | 结果与边界 |
| --- | --- |
| Telegram Z 对象/新消息/翻译 | 正常登录私聊识别，公开 hello world 新来信译为“你好，世界”；来信序号增加，原生未读/账号/平台角标一致。Windows 系统弹窗被本机 0x803E0114 拒绝，未改系统配置。 |
| 真实媒体发送 | Saved Messages 中原生 Enter 发出单图、图片附言、两图和短 WebM，共 5 条媒体；中文附言被禁止中文正确拦截并保留预览。没有额外纯文字消息，多图附言只出现一次。 |
| 刷新与媒体内容 | 刷新后五条记录、两处附言保留；四张图片下载并解码为 320×180、非空白；29765 字节 WebM 哈希与原样本完全一致。原站将 WebM 作为文件发送，不宣称内联视频或动画 GIF 已验。 |
| 真实设置与数据 | 本次临时关闭 TG 自动翻译，结束恢复 incoming/outgoing 原值 true，其他账号配置不变；禁止中文未变。未启动旧群发任务，不读写系统剪贴板、不删除聊天消息；每次关闭临时 Inspector。 |
| 已验收业务源码复用 | 92 份源码与本轮最终冻结完全一致。2282 单元、新旧 Z 附言各 9 组通过；桌面28、聊天24及 context/来信/语音等按同一未变调用链复用，阶段差异详见原回执。 |
| 新版本定向检查 | 品牌、运行依赖和更新器 33 项通过。 |
| 新包静态及项目外运行 | 337 项安装清单；92 份源码、9 个依赖包/167 文件逐项匹配。独立 Temp/cwd/profile、清理环境后，实际启动、本机代理 HTTP/CONNECT、远端 DNS、错误认证拒绝和正常退出共 5 项通过。未依赖祖先 node_modules；隔离副本已清理。 |

证据：[真实媒体明细](../output/tg-live-20261112/real-media-acceptance.md)、[本轮业务检查](../output/tg-live-20261112/verification.json)、[新载荷验收](../output/package/run-6temUl/package-results.json)。

## 安装机制与未验范围

NSIS、安装 helper、更新器及 Windows worker 与已验收 0.1.35/r6 的实现哈希一致，复用既有安装/升级/回滚/卸载和数据/未知文件保留证据；本次没有把新 EXE 安装到真实环境，也不声称新 EXE 重新跑过整套生命周期。参见 [0.1.35 复用边界](installer-0.1.35-status.md)和[r6实际记录](../output/app-update-034-20261111/installed-update-final.json)。

真实媒体仅 Z 自发；另一接收账号/设备、K 登录、群/频道逐项实机、真实群发、动画 GIF、所有格式/大小与 50–60 个真实账号长期负载未在本轮验收。自动翻译关闭期间的媒体实测，不替代开启自动翻译后的真实 API 附言翻译。Windows 系统弹窗送达仍受上述系统设置阻塞。

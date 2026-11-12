# Flyme 0.1.35 本地安装包

日期：2026-11-11（America/New_York）。最初开发交付为本地安装包，真实普通 WhatsApp 公开自发检查及成品项目外运行已通过。随后按用户授权发布同一原件，下载站现为 0.1.35；[独立发布回执](../output/download-publish-0.1.35/results.json)记录服务器哈希、公网及浏览器验证。原始本地回执保留当时未部署状态；没有推送 GitHub 或覆盖真实安装环境。

## 交付文件

- [Windows x64安装器](../release/Flyme-0.1.35-installer/Flyme-0.1.35-windows-x64-setup.exe)：115,553,558字节。
- SHA-256：`6dac7c6c20fa40da6f6994c427e8b4d6f008a5ad059b30a65688f21673e69811`。
- PE文件版本 `0.1.35.0`；产品版本 `0.1.35`；既有安装产品身份与目录/数据边界保持不变。
- [构建信息](../release/Flyme-0.1.35-installer/installer-build.json)、[SHA侧车](../release/Flyme-0.1.35-installer/Flyme-0.1.35-windows-x64-setup.exe.sha256)。

## 本轮包含的改动与源码身份

纳入此前第一批Google有限补试、取消/账号关闭任务收口，以及第二批自动翻译与群/频道总闸、关闭时纯原文、正文/附言/语音门和媒体任务结果提示修复。禁止中文保持独立生效。

本轮真实检查没有再改业务代码。92份源码精确等于[第二批冻结](../output/second-batch-20261111/source-freeze.json)，实机前后和安装载荷相同。仅将`package.json`、锁文件根包和`site/release.json`版本更新为0.1.35，日期为11月11日。[构建冻结](../output/media-live-final-20261111/build-freeze.json)记录92份源码和15项关键输入。

## 实际检查

| 检查 | 结果与边界 |
| --- | --- |
| 普通WA真实自发 | 当前账号“给自己发消息”，4次操作、最多5条原生媒体：单图1、两图带公开附言2、GIF输入1、短视频1。5个唯一消息标识摘要刷新前后不变，均为本人/自己目标、原生ACK3、媒体及服务器媒体路径元数据存在。附言只在一个图片模型出现一次，没有新增纯文字消息。 |
| 刷新后媒体内容 | 4张大图分别打开，320×180、像素非空白；短视频为320×180、约1.112秒，刷新后readyState4，播放时间推进超过0.3秒，无播放错误。WebM输入由原站转为MP4。 |
| GIF限制 | 原站“照片和视频”入口在预览阶段已按照片处理，结果为静态JPEG、`gifPlayback:false`。本条仅接受静态媒体存在，不算动画GIF通过；未发现Flyme手动包装层重写媒体。不能推及群发GIF。 |
| 设置及清理 | 真实检查临时关闭账号收发自动翻译和语音，结束后原三项true已核实恢复；禁止中文未改、仍开启。没有启动/重试旧群发任务，没有创建测试任务或删除聊天消息。正常退出0，实际测试主进程已消失。 |
| 业务回归复用 | 当前92份业务源码与2264项单元、群策略24/桌面28/聊天24及最终60视图策略回归身份一致。没有把这些夹具结果写成真实平台大规模验收。 |
| 新版本定向检查 | 33项品牌、依赖、更新器检查通过。受限运行的符号链接EPERM记录保留；相同检查使用开发测试权限重跑通过，未改测试。 |
| 新成品检查 | 337项安装清单、338个实际载荷文件；92份源码和9个锁定运行包/167文件逐项匹配，无真实data、登录态、密钥或原包分析材料。 |
| 项目外运行 | 新载荷复制到项目外Temp，独立cwd/profile、清理环境后，5项实际启动/本机SOCKS5 HTTP及CONNECT/远端DNS/错误认证拒绝/正常退出检查通过。实际加载候选自身入口和运行依赖，不依赖项目祖先node_modules。隔离Temp副本已在确认退出后清理。 |

原始证据：[实机回执](../output/media-live-final-20261111/live-receipt.json)、[独立实机审阅](../output/media-live-final-20261111/live-independent-review.md)、[版本回归](../output/media-live-final-20261111/version-regression-accepted.log)、[新载荷报告](../output/package/run-QZl8Oq/package-results.json)、[项目外运行](../output/package/run-QZl8Oq/runtime-results.json)、[独立成品审查](../output/media-live-final-20261111/independent-artifact-audit.md)。

## 安装机制复用与未验范围

NSIS安装脚本、安装helper、更新器及Windows安装worker与0.1.34 r6身份相同，因此按源码匹配复用已有升级、回滚、卸载及数据/未知文件保留机制证据。较新的[r6实际升级及卸载记录](../output/app-update-034-20261111/installed-update-final.json)和[本轮预检边界](../output/media-live-final-20261111/package-preflight.md)保留原始范围；**没有把旧记录称作0.1.35新EXE实际安装记录**。

本轮不证明其他收件账号或设备收到、群发/定时、纯净版、Telegram、动画GIF、任意格式/大小或50–60真实账号长期性能。自动及语音临时关闭后的原生媒体实测，不替代开启自动翻译时的真实API附言流程；该部分沿用对应源码的隔离回归。真实HTTP/网络错误仍会明确报错。

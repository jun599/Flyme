# Telegram 未读提示、消息翻译与 Google 链路检查

下方记录为基于 0.1.30 的初轮源码检查；这些修复已纳入 [0.1.31 本地安装包](installer-0.1.31-status.md)，同版随后补齐 Google 请求通道、新消息优先与译文显示／缓存保存解耦。GitHub未在这轮同步。原版 Free 只复用已有静态材料，没有新增提取、安装或运行。

## 确定缺陷与修复

| 现象 | 确定的代码问题 | 本轮处理 |
| --- | --- | --- |
| Telegram 列表有未读，账号标签无提示 | 平台原生未读 IPC 和宿主计数只接受 WhatsApp；Telegram 仅用当前聊天来信观察，前台会清该观察数 | K/Z 原生 All 文件夹徽标接入现有未读链路，不要求打开聊天或开启翻译；聚合变化不触发新来信声音或弹窗 |
| Telegram 部分消息不出现翻译区域 | WebK 普通整数消息 ID 使用共享 `0_history`，原读取器固定查单个聊天的历史缓存，取不到元数据 | 改用平台纯缓存 `getMessageByPeer(peerId, mid)`，保留消息 ID 和聊天归属核对，不扫描全部共享历史、不调用服务器 RPC |
| Google 翻译只显示固定红色失败 | 网页失败回调丢弃异常；响应头之前的内部超时被误改成普通连接失败 | 保留真正超时／取消原因；失败显示固定安全分类，包括 HTTP、超时、网络、配置、队列、无效响应及本地读写问题；不展示原响应正文、密钥或路径 |

当前 Telegram Z/A 的匿名官方网页资源声明仍与既有固定绑定一致，`Xp/Po` 确为正确 getter／selector。本轮没有以未经证实的“线上哈希变化”为理由重写模块接入。用户具体页面的全部漏译原因仍不能仅由本机夹具证明。

## 与 Free 的实际差异

- Free 的 K 未读汇总读取 IndexedDB，Z 读取原生 chats/thread 计数。当前 Flyme 同步 Telegram **All 文件夹的原生徽标**，遵循平台自己的静音、归档和计数口径；部分徽标是未读对话数，因此显示说明为“Telegram 未读计数”，不伪称消息条数。未知或未加载返回不可用，不能补零。
- Free 的 K 正文与时间有 DOM 读取路径，Z 则动态捕获 InputText 模块的 `getGlobal` 对象。Flyme 保留原生消息身份和时间核验，本轮修正确定的 K 缓存读取缺口，没有把未知消息一律当作新消息。
- Free 的“Google”请求仍发送到原厂 `/translator/api/commonTranslate`。Flyme 直连 Google 公共 `gtx` 端点，不能拿原厂后台的成功率、服务发现或服务器切换当作本机直连链路已验证。
- Free 同样存在红色失败与显式手动重试。此次没有增加隐式重试、自动发送原文或恢复原厂后台。

原版定位：`evidence/analysis/main-se8_le12.decoded.js` 的 K 未读与正文路径；`main-sidk4T.decoded.js` 的 Z 元数据／未读路径；`main-se8le.decoded.js` 的 Google 后台请求与失败重试。当前 WebK 缓存契约的公开资源哈希、偏移见[契约记录](../output/telegram-native-source-20261110/anonymous-5LiJAX/k-message-cache-contract.json)。

## Google 链路与网络边界

有效账号／对象配置 → 主进程服务选择 → 接收翻译队列及同消息去重 → Google 分段请求 → 有界 JSON 解析 → 译文缓存耐久写入 → 网页显示／手动重试。

Google 不需要 OpenAI 的地址、模型或 Key，也不需要先保存这些字段。现有请求每段约 1200 UTF-16 码元，避免拆开代理对，中文语言码映射为 `zh-CN`。20 秒超时属于每段 HTTP 请求，长文总耗时可超过 20 秒。

账号独立代理只配置聊天网页的 Electron Session，**不会自动继承到 Node 的 Google 请求**。系统 VPN、环境代理与另一台电脑的网络效果本轮未测试。没有擅自改变翻译出口或账号代理行为。

Google HTTP 错误、超时、无效 JSON、空译文、导航取消与本地缓存写入失败都不是成功；失败不进入成功缓存，不隐式重试。同消息并发复用一次请求，显式重试成功才更新缓存。另一个电脑截图的真实错误状态尚未取得，不能认定为限流、封锁或某个 HTTP 状态。

## 验证范围

[最终检查记录](../output/telegram-notice-20261110/final-verification.json)记录源码身份、完整单元检查、桌面／聊天回归、K/Z 未读标签与翻译恢复，以及 Google 7 组隔离链路检查。Google 检查使用生产 Store、翻译回调、队列、请求／响应解析和缓存 worker，外部响应由本机 loopback 服务提供；没有请求真实 Google 或上传用户聊天。

本轮没有操作真实 Telegram／WhatsApp 账号或系统剪贴板，没有新速度基准或长期运行验收。官方 DOM／缓存契约的本地夹具通过不等于用户另一台电脑已经实机复验。

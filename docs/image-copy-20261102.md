# 图片复制与粘贴复核

2026-11-02；用户要求先不做安装包，优先检查图片复制、粘贴。0.1.19 安装器尚未构建，未发布。

## 本次实际结果

当前源码通过一次公开 64×48 四色棋盘 PNG 的网页复制与一次真实系统 Ctrl+V。测试使用生产 main/permissions/preload、独立 Electron 运行目录与隔离配置；官网 WhatsApp HTTPS 来源由本地协议提供，没有访问真实站点、登录账号或发送消息。

网页通过一次可信点击执行 `ClipboardItem({'image/png': Promise.resolve(blob)})` 和 `navigator.clipboard.write`，生产 `clipboard-sanitized-write` 请求返回允许；没有直接调用宿主 `clipboard.writeImage` 代替网页。写入前只读取 Windows 剪贴板序号和归属元数据，不读取或保存原内容。本次写入后确认新序号属于自有 Electron 进程；粘贴前、事件后及像素核对后均重新确认归属与序号未变。

粘贴事件可信、图片预览可见，尺寸仍为 64×48，全部 12288 个 RGBA 字节与源图一致，像素 SHA-256 同为 `068674d24d30842c3f075f64285ad585b8f9ff7ceba34532a97703959c1a2259`。不是使用历史 1×1 白图或旧序号补验。未读取原剪贴板、文字或 HTML，测试进程已正常退出，未恢复未知原剪贴板内容。

证据：[当前回执](../output/image-copy-20261102/run-x0AdE5/results.json)、[复制与粘贴预览](../output/image-copy-20261102/run-x0AdE5/public-copy-paste-preview.png)。可复用入口为 `node tests/image-copy-paste.cjs`（仅准备），明确指定 `--run-one-public-image` 才会启动隔离窗口、写一张公开图并粘贴一次。

## 边界与仍未验证项

这不是已登录 WhatsApp 消息菜单的实机验收，不包含该菜单的媒体缓存、实际 JPEG 等格式转换或远程网页当前版本。不能把上述结果写成“用户原菜单已确认修好”。本次没有为让测试通过而更改生产复制权限或粘贴逻辑。

已有原生函数静态材料显示：菜单按消息 filehash 取媒体缓存，再调用图片 Clipboard API；缓存缺失可能不执行写入，底层失败结果也未被上层等待或传播。因此“已点击复制”本身不足以证明剪贴板更新。图片函数没有固定白图或 1×1 回退；历史公开白图测试留在剪贴板、随后复制没有更新而再次粘贴旧白图，仅是尚未验证的可能性，不能当已定位原因。

双输入模式的辅助框是文字 textarea，没有图片预览处理。图片应粘贴到 WhatsApp 原生输入框，不能以辅助框不显示图片判剪贴板失败。

## 同时完成的界面复核

最新辅助框不再包含“正常”和表情控件，原文框全宽、最小 80px、最高可拉至 180px，并有边框和占位文字。1318 项全量单元、四平台双框 36 项及聊天 24 组通过；业务源码 SHA-256 `c3d5df07cd32a21bfce42ebd43094fc345dd6e1ae2062b5160fb29c4befe3b75` 在这些检查中一致。[双框回执](../output/auxiliary-final-019-20261102/auxiliary/run-GTaOB4/results.json)、[聊天回执](../output/auxiliary-final-019-20261102/chat/results.json)。

# 备注显示布局修复（2026-11-09）

联系人／群备注仍限制为 200 个 UTF-16 代码单元，存储和 IPC 契约不变。

- 左侧列表的备注从名称文字起点延伸到该行右侧内边距，保持单行并以省略号显示超出内容；固定列表行高和原生消息预览不变。
- 聊天顶部使用可编辑的自动高度文本框，完整换行显示备注；保留头像、原生标题、状态和右侧操作按钮。
- 自有显示层挂在行／顶部容器，绕过原生标题内部的窄宽度与 overflow 裁剪。原生标题不重挂，不改变 hidden。
- ResizeObserver 处理容器宽度变化；文字编辑同步同一对象的顶部与列表显示。关闭、重建和换对象时恢复自有样式、解除观察。
- 备注纵向位置以原生标题行盒底边为准，避免只用字形高度导致与日期／按钮重叠。

本轮验证：

| 检查 | 结果 |
| --- | --- |
| 完整 Node 回归 | 1713／1713；见 ../output/contact-note-layout-20261109/unit-privileged.log |
| 桌面回归 | 28／28；见 ../output/playwright/desktop-run-Apv5kQ/desktop-results.json |
| 聊天回归 | 24／24；见 ../output/chat-guest/results.json |
| 最后行盒定位调整后的定向 Node | 36／36 |
| 最终隔离窗口布局、编辑、缩放与清理 | 22／22；见 ../output/playwright/whatsapp-contact-dom/run-UJAAOA/results.json |
| 最终生产备注保存／转发／账号隔离 | 13／13；见 ../output/playwright/whatsapp-forward-notes/run-HVtRcf/results.json |

完整 Node／桌面／聊天回归后仅调整了标题行盒的纵向定位，随后补跑上述受影响定向检查。初次沙箱检查的链接／HTTP 权限失败和布局重叠失败保留在 output，不计为通过。布局截图见 ../output/playwright/whatsapp-contact-dom/run-UJAAOA/full-width-list-and-wrapped-header.png。

验证使用公开内容、隔离目录及本机 mock；没有操作真实登录账号、发送消息或调用外部 API。本次未重建安装包、未同步 GitHub、未部署下载站。没有据此宣称真实平台长期性能或与 Free 等速。

随后按用户要求纳入 0.1.28 本地安装包（本地交付记录不随源码上传），上述未打包状态保留为修复阶段当时事实。

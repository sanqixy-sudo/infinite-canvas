# Reveric 代码适配记录

Based on Reveric by looplj.

Copyright (c) 2026 looplj and contributors.

来源：https://github.com/looplj/reveric

固定版本：`1e61599599d244501acc575d96146b612c3b0b02`（unstable）。

遵循原项目 AGPLv3 与附加声明；完整文本保存在 `web/public/licenses/reveric/LICENSE.txt` 和 `NOTICES.txt`，用户界面入口为 `/legal/third-party`。此处引用、改编的逻辑均保留文件头来源；新增网页交互、数据结构、平台模型接入与账号持久化由本项目提供。未复制上游的 BYOK 密钥配置、桌面文件系统执行器或任意命令执行入口。

| 上游实现 | 本项目适配 |
| --- | --- |
| `lib/shared/services/novel_import.dart`、`lib/shared/utils/chapter_text_formatter.dart` | 小说分卷分章识别、标题去重、段落排版；浏览器 TextDecoder 解码 |
| `lib/shared/models/screenplay_editing.dart`、`screenplay_element.dart` | 剧本元素、回车拆分、角色后的对白、类型转换和插入 |
| `lib/shared/entity_graph/layout.dart` | 关系图径向初值、力布局、边去重与碰撞处理；限制可见规模并适配 SVG |
| `lib/shared/services/editing/commands.dart` | 主轨连续重排、片段裁切/分割、波纹删除、非主轨放置；使用账号素材引用 |
| `assets/prompts/fragments/chapter_reading_boundary.md` 与 Agent 资源协议 | 按需分页读取、先读后改、精确修改与修改预览；不引入桌面权限或直接计费媒体动作 |

Dart 实现移植为 TypeScript/Go 时按本项目字段与错误反馈调整，不保证上游文件或工程格式直接兼容。界面中保留法律声明所必需的原项目链接，不添加日常创作流程中的仓库跳转按钮。

# 正在开发与验证的特性

本目录存放尚未正式冻结发布的飞牛/发现页特性材料，按用途分三类。特性完成验收并合入稳定版本后，再按仓库约定回迁至 `docs/design/` 并标记 `Status: Implemented in <tag>`。

| 目录 | 放什么 | 谁读 |
| --- | --- | --- |
| `research/` | 能力取证与研究结论：上游接口、数据模型、协议契约、探测结果 | 需要判断「能不能做、依据是什么」的人 |
| `dev/` | 设计与开发文档：接入架构、字段规划、改造计划与实现取舍 | 改代码的人 |
| `process/` | 过程文档：验证方案、联合验收手册、手工验证步骤与结果记录表 | 执行验收并留证据的人 |

## research

| 文档 | 状态 | 说明 |
| --- | --- | --- |
| [飞牛相册索引读取与图片直连](./research/fnos-album-index.md) | 已实现并实机验证 | `og.photos.v1` 契约、只读索引方案、网关 0.3.0 的相册/全库索引与签名直链；相册阻塞解除 |

## dev

| 文档 | 状态 | 说明 |
| --- | --- | --- |
| [发现页与评论收藏](./dev/explore-feed.md) | 验收通过 | 发现页动态流、点赞、带附件评论与收藏快照 |
| [飞牛文件目录与相册接入设计](./dev/fnos-photo-picker.md) | In development | 网关与 Memos 的接入架构、字段与代码边界（相册部分见 research 的索引方案） |
| [飞牛联调结果与后续改造计划](./dev/fnos-validation-followup.md) | M1/M3 已落地，M2 由索引模式替代 | 实机联调暴露的 4 项问题与逐项改造进度 |

## process

| 文档 | 状态 | 说明 |
| --- | --- | --- |
| [飞牛相册网关与 Memos 调试及验证方案](./process/fnos-photo-validation.md) | 基础链条已验，相册读链已通 | 隔离机安装、HTTP/mTLS 模式与各项回归核对清单 |
| [发现页与飞牛 NAS 联合验证手册](./process/acceptance-explore-fnos.md) | 执行手册 | 本机 SQLite + 隔离飞牛联调的实操步骤与用例记录表 |
| [飞牛相册联动 · Memos 侧手工验证手册](./process/fnos-memos-manual-verification.md) | 待执行 | 存储设置回归、上传直传、相册选图与外链引用的逐条操作与结果记录表 |

## 本轮结论摘要（2026-12-17）

- 相册读取不再依赖飞牛的用户级照片授权：网关只读 `trim.photos` 的索引库，按 `nas_uid` 复现可见集合，原图与缩略图直接输出（网关 0.3.0，`run-as: root`）。
- Memos 侧把飞牛网关恢复为并列存储选项，配对收进「设置 → 存储」（上传目录由网关决定），编辑器弹窗只保留选图与「上传后插入直链」，并新增「以外链引用」：正文写入 `![name](https://nas.example.test:18543/d/TOKEN)`，图片留在 NAS 由网关直出；直链永久有效；上传文件固定走文件路径，相册选图走索引记录。
- 待执行项：[Memos 侧手工验证手册](./process/fnos-memos-manual-verification.md)；`docs/design/` 回迁需等验收通过并打上首个稳定 tag。

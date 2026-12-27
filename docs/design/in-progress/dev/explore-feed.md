# 发现页与飞牛附件联合验收

Status: In development

对应当前 Memos 工作区、数据库版本 `26.12.3` 和独立网关 0.2.1。先执行发现页本地用例，再按[网关调试与验证方案](../process/fnos-photo-validation.md)执行获准的阶段。全程排除正式 NAS、正式数据库及备份。

## 使用方式

- 在「发现 → 全部」和个人主页按单列浏览动态。点作者打开其主页，点正文或时间打开详情，原文下方有评论列表。正文里的链接和媒体保持原有操作。
- 点「新建备忘录」打开正文编辑器。要与其他登录用户分享，保存前将「谁可以看」选为「本站登录用户」。选「所有人」会面向更广泛读者，仍受站点设置限制。「仅自己」的内容继续按原权限控制。
- 点「评论」在原文下方留言，也可以在具体一条评论下继续回复。回复平铺显示，并用 @ 标出回复对象。两种操作都沿用正文编辑器的附件和草稿功能。
- 点「点赞」或「取消赞」，点旁边的数字查看点赞者。👍 回应和点赞共用状态，其他表情独立。
- 点「收藏」后从「发现 → 我的收藏」或自己的主页进入收藏。收藏支持按正文搜索和分页，按原文时间排序。点收藏正文打开只读详情，先展示收藏时的版本，若原文已有更新且仍有权查看，另列「原文最新版」。收藏详情没有评论、点赞和收藏按钮。本人可在收藏列表使用「删除」移除自己的快照，其他账号的收藏和原文不受影响。

## 实现与数据边界

互动列表沿用 `ListMemos` 的可见性范围，只取顶层记录。收藏页使用 `ListMemoBookmarkSnapshots`，账号取自服务端已认证身份。旧版 API 的 `bookmarked_only=true` 仍按原文权限过滤。

`Memo.bookmarked` 仅表示当前读者的状态。通过 `UpdateMemo` 单独提交 `bookmarked` 掩码，读者不能混入正文编辑。SQLite、MySQL、PostgreSQL 使用相同的 `memo_bookmark(user_id, memo_id)` 复合主键。收藏保存当时已授权的正文及作者、时间、标签。再次提交收藏不会覆盖已有快照。取消收藏或删除收藏者账号会清除快照。

原文转私密或被删除后，快照继续保留在收藏者自己的列表。附件正文留在原存储，收藏不会复制飞牛文件或改变附件权限。升级前的收藏保留关联，仍可读取的旧收藏可以取消后重新收藏以保存当时正文。升级前没有保存过的历史正文无法补回。

## 开发侧复跑

在项目根目录的独立 PowerShell 终端执行。使用没有生产连接参数的新环境。Go、pnpm 和 Chrome 需已安装，web 依赖已按项目说明准备。浏览器用例自行启动本机服务，使用 3095、3096 端口和全新的项目内 SQLite 目录，不连接 FPK。每轮保留测试数据库及截图供核查。

```powershell
$lab = Join-Path (Get-Location).Path 'tmp\explore'
New-Item -ItemType Directory -Force $lab | Out-Null
$env:TEMP = $env:TMP = $env:GOTMPDIR = $lab
$env:DRIVER = 'sqlite'
go test -race ./server/api/test -run '^TestPrivateMemoBookmarks$' -count=1
if ($LASTEXITCODE) { throw 'bookmark API' }
go test ./store/test -count=1 -run 'TestMemoBookmarks|TestMigration|TestFreshInstall'
if ($LASTEXITCODE) { throw 'bookmark store' }
$env:PLAYWRIGHT_CHANNEL = 'chrome'
Push-Location web
try {
  pnpm exec tsc --noEmit --skipLibCheck
  if ($LASTEXITCODE) { throw 'TypeScript' }
  pnpm build
  if ($LASTEXITCODE) { throw 'build' }
  pnpm exec playwright test --config tests/explore/playwright.config.ts --reporter=list
  if ($LASTEXITCODE) { throw 'browser' }
} finally { Pop-Location }
```

## 联合验收清单

| 编号 | 操作 | 通过条件 |
| --- | --- | --- |
| E1 | A 发布一篇仅自己可见和一篇公开动态，B 打开发现 | B 只看到公开样本。另测本站登录用户、空间成员和访客，验证查看范围与原权限一致 |
| E2 | B 点赞、取消、重新点赞，再到详情核对 | 点赞人数与名单更新，详情只出现一个 👍，不影响其他表情 |
| E3 | B 在动态下回复文字、PNG 和 TXT，A 刷新 | 评论在原文下显示，图片可预览，文档可打开，没有重复的顶层动态。另测纯附件、四条以上评论翻页、草稿和失败重试 |
| E4 | B 收藏后，A 更新公开正文，B 在另一浏览器打开收藏 | 收藏时的内容保持原样，公开更新另区显示。两个版本均只读。A 的收藏列表没有 B 的条目 |
| E5 | A 将原文设为「仅自己」后编辑，或删除原文。B 重新打开收藏 | B 仍能打开历史快照，详情不会展示无权读取的新版。B 可独立移除收藏 |
| E6 | 桌面与 390 像素窄屏打开收藏页 | 操作可见，列表无横向溢出，返回详情来源时保留筛选。补测中文、暗色和键盘操作 |
| G1 | 隔离机通过网关 I、F 后，用飞牛目录图片和新上传附件各发一条评论 | 核对评论附件类型、空正文和引用，原文件保留。正常发布的评论允许有查看权限的登录账号查看附件，无需关联飞牛 |
| G2 | 隔离机通过 P 后，用相册独有图片发评论并收藏原文，再撤销照片访问权 | 能从真实命名相册选择，未复制源图。撤权后收藏入口也不能读取受限内容 |
| G3 | 仅在允许写入且 P、F 均通过时，从可添加相册上传评论图片 | 分别核对文件落盘、照片库收录及目标成员确认。写入结果未知时按网关 W3 处理 |

E1 至 E6 的本地自动化已覆盖两账号公开与私密动态、图片加文档评论、点赞与取消、收藏与取消、刷新、窄屏、服务端分页和改为私密后的收藏过滤。表内补测项仍需逐项记录，G1 至 G3 尚无真机结论。每项按网关方案第 9 节记录证据和阻塞，不能将本地通过视作飞牛授权通过。

## 本地基线与交付限制

- 本地通过定向 Go 测试、SQLite 迁移、前端类型检查、受影响文件 Biome、构建和 Chrome 双账号流程。协议生成使用本地 Buf 插件，未手改生成文件。
- 全量回归记录于项目内 `tmp/explore`。Windows 下 `pnpm lint` 有既有 CRLF 差异，`pnpm test` 有四项路径相关失败。`go test -race ./server/... ./core/...` 有 SQLite 文件锁及 Unix 绝对路径用例失败。`go test -v ./store/...` 首轮发现的迁移夹具已修复并定向复跑，其他 SQLite 清理和缓存淘汰测试仍需复核。Docker 不可用，MySQL、MariaDB、PostgreSQL 容器测试未实跑。
- 联调使用新建数据库。不要把调试版指向旧实例。数据库升级后旧版本可能拒绝启动，回退需使用升级前一致的数据库、附件和网关映射备份。未执行生产发布。

# 发现页与飞牛附件联合验收

Status: In development

2026-12-13 · 对应当前 Memos 工作区、数据库版本 `26.12.2` 和独立网关 0.2.0。先执行发现页本地用例，再按[网关调试与验证方案](./fnos-photo-validation.md)执行获准的阶段。全程排除正式 NAS、正式数据库及备份。

## 使用方式

- 进入「发现 → 全部」，按单列浏览有权访问的动态。评论在原文下展示，点作者进入其主页，点时间打开详情。主页及空间保留原布局。
- 点「新建备忘录」打开正文编辑器。要与其他登录用户分享，保存前将「谁可以看」选为「本站登录用户」。选「所有人」会面向更广泛读者，仍受站点设置限制。「仅自己」的内容继续按原权限控制。
- 点「评论」在原文下方写回复。沿用正文编辑器的图片、文件、附件选择和草稿功能。初始可见范围及空间跟随原文，发送前可核对。评论直接显示媒体与文档，每次加载三条。
- 点「点赞」或「取消赞」。同一人的 👍 回应和点赞共用状态，其他表情独立。作者、评论者及点赞者的展示受已有权限控制。
- 点「收藏」后从「发现 → 我的收藏」查看。窄屏右侧的书签图标表示收藏，实心表示已收藏。收藏页可直接访问 `/explore?bookmarks=1`，支持搜索和分页。收藏按原文时间排序，只保存关联，原文删除或失去阅读权限后无法通过收藏查看。暂时断网时点赞和收藏按钮禁用。

## 实现与数据边界

前端入口为 `web/src/pages/Explore.tsx` 和 `web/src/components/MemoView/ExploreThread.tsx`。列表沿用 `ListMemos` 的可见性范围，固定只取顶层记录。登录用户的收藏列表额外传 `bookmarked_only=true`，语义搜索同样支持。账号取自服务端已认证身份，过滤发生在分页之前。

`Memo.bookmarked` 仅表示当前读者的状态。通过 `UpdateMemo` 单独提交 `bookmarked` 掩码，读者不能混入正文编辑。收藏不修改原文、置顶、更新时间及表情，不向作者发送通知。SQLite、MySQL、PostgreSQL 使用相同的 `memo_bookmark(user_id, memo_id)` 复合主键，删除用户和备忘录时清理关联。重复提交同一状态是幂等操作。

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
| E4 | B 收藏后刷新或在另一浏览器登录，A 查看自己的收藏 | B 可查看原文，A 收藏为空，原文时间与置顶不变。测试取消、重复提交、筛选和跨页 |
| E5 | A 收紧原文权限或删除原文，B 刷新并重新请求 | 收藏不提供额外阅读权。删除不留下可打开的副本。再核对账号切换及未登录状态 |
| E6 | 桌面与 390 像素窄屏打开收藏页 | 操作可见，列表无横向溢出，返回详情来源时保留筛选。补测中文、暗色和键盘操作 |
| G1 | 隔离机通过网关 I、F 后，用飞牛目录图片和新上传附件各发一条评论 | 核对评论附件类型、空正文和引用，原文件保留。另一账号须同时具备笔记和飞牛文件权限 |
| G2 | 隔离机通过 P 后，用相册独有图片发评论并收藏原文，再撤销照片访问权 | 能从真实命名相册选择，未复制源图。撤权后收藏入口也不能读取受限内容 |
| G3 | 仅在允许写入且 P、F 均通过时，从可添加相册上传评论图片 | 分别核对文件落盘、照片库收录及目标成员确认。写入结果未知时按网关 W3 处理 |

E1 至 E6 的本地自动化已覆盖两账号公开与私密动态、图片加文档评论、点赞与取消、收藏与取消、刷新、窄屏、服务端分页和改为私密后的收藏过滤。表内补测项仍需逐项记录，G1 至 G3 尚无真机结论。每项按网关方案第 9 节记录证据和阻塞，不能将本地通过视作飞牛授权通过。

## 本地基线与交付限制

- 本地通过定向 Go 测试、SQLite 迁移、前端类型检查、受影响文件 Biome、构建和 Chrome 双账号流程。协议生成使用本地 Buf 插件，未手改生成文件。
- 全量回归记录于项目内 `tmp/explore`。Windows 下 `pnpm lint` 有既有 CRLF 差异，`pnpm test` 有四项路径相关失败。`go test -race ./server/... ./core/...` 有 SQLite 文件锁及 Unix 绝对路径用例失败。`go test -v ./store/...` 首轮发现的迁移夹具已修复并定向复跑，其他 SQLite 清理和缓存淘汰测试仍需复核。Docker 不可用，MySQL、MariaDB、PostgreSQL 容器测试未实跑。
- 联调使用新建数据库。不要把调试版指向旧实例。数据库升级后旧版本可能拒绝启动，回退需使用升级前一致的数据库、附件和网关映射备份。未执行生产发布。

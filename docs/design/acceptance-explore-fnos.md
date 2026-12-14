# Memos 发现页与飞牛 NAS 联合验证手册

2026-12-13 · Memos 工作区构建，数据库版本 26.12.2，FnosPhotoGateway 0.2.0

**现在可以从本机 SQLite 开始验证发现页。** 两账号浏览、带附件评论、点赞和收藏已有本地定向测试记录。飞牛目录和上传流程已有模拟联调记录，真机文件权限仍待验收。真实命名相册还缺少已确认的用户级照片授权，按 P0 记录阻塞即可继续目录测试。

| 顺序 | 在哪里做 | 本轮验收内容 |
| --- | --- | --- |
| 1 | 本机 Memos 项目目录 | 两账号互看动态、评论及附件、点赞、收藏、隐私 |
| 2 | 本机 Memos 连接隔离飞牛 | 安装 FPK、配置连接、关联账号、目录选图、上传和权限 |
| 3 | 同一隔离飞牛 | 确认授权后选真实相册照片，复核收录、归册及评论附件 |

本轮飞牛测试指向独立的测试设备和数据。正式 NAS `192.168.5.200` 及其数据库、共享目录、相册和备份排除在验收之外。

## 1. 启动本机 SQLite 并验证发现页

在专用 PowerShell 窗口运行。使用 Go 1.27.4、Node 24 和项目的 pnpm 依赖。首次未安装依赖时，先在 `web` 目录执行 `pnpm install --frozen-lockfile`。数据和进程临时文件都在项目的 `tmp\explore` 下。每次启动创建一个新测试目录。

```powershell
Set-Location 'D:\workspace\github\memos'
$memosLab = Join-Path (Get-Location).Path ('tmp\explore\acceptance-' + (Get-Date -Format yyyyMMdd-HHmmss))
$memosScratch = Join-Path $memosLab 'scratch'
$memosData = Join-Path $memosLab 'sqlite'
New-Item -ItemType Directory -Path $memosScratch, $memosData -ErrorAction Stop | Out-Null
$env:TEMP = $env:TMP = $env:GOTMPDIR = $memosScratch
foreach ($memosSetting in Get-ChildItem Env:MEMOS_*) {
    Remove-Item -LiteralPath ('Env:' + $memosSetting.Name)
}

Push-Location web
try {
    pnpm release
    if ($LASTEXITCODE -ne 0) { throw '前端构建失败' }
} finally {
    Pop-Location
}

go run -buildvcs=true ./cmd/memos --driver sqlite --data "$memosData" --addr 127.0.0.1 --port 8081 --config-apply off
```

浏览器打开 <http://127.0.0.1:8081>。若端口被占用，换一个空闲端口并同步修改访问地址。用两个浏览器配置文件注册 A、B。首个账号 A 用于初始化。若注册入口关闭，在本地实例的用户设置中创建 B。准备测试 PNG 和 TXT 各一份。

| 编号 | 操作 | 通过条件 |
| --- | --- | --- |
| E1 | A、B 各在「发现 → 全部」发布一篇「本站登录用户」动态。A 再发一篇「仅自己」动态和一篇「所有人」动态 | 两个账号能互看共享动态。B 看不到 A 的私密样本。访客在允许公开访问的站点只能看到「所有人」样本 |
| E2 | B 在 A 的共享动态点赞、取消、重新点赞，再点时间进入详情 | 列表与详情的状态、人数一致，同一账号只计一次 👍。其他表情仍保留 |
| E3 | B 在 A 的动态下发送「文字 + PNG + TXT」评论，再发一条纯附件评论，凑到至少四条 | A 刷新后能预览图片、开文档。评论留在原文下，首页没有重复的顶层动态。超过三条时能加载余下评论 |
| E4 | B 收藏 A 的共享动态，进入「发现 → 我的收藏」并刷新。A 打开自己的收藏。B 再测试搜索和取消收藏 | 只有 B 的收藏出现该动态。刷新后仍在，取消后消失。原文时间和置顶状态保持原值 |
| E5 | B 再次收藏，A 将原文设为「仅自己」。B 刷新收藏并打开先前的详情地址。另用一条可丢弃的公开动态验证删除 | 收紧权限和删除均使 B 无法从收藏或旧地址读取 |
| E6 | 用约 390 像素宽度打开「我的收藏」，试点赞、评论、收藏和返回列表 | 操作入口可用，页面没有横向溢出 |

用 `Ctrl+C` 停止本机实例。如需复跑自动化或补查分页和离线行为，使用开发侧命令和扩展清单。[发现页与飞牛附件联合验收](./explore-feed.md)

## 2. 连接隔离飞牛，验证目录选图和上传

### 构建与安装

- **Windows 主机**继续使用第 1 节的工作区构建。用新 SQLite 目录启动，在最后一条 `go run` 之前设置 `$env:MEMOS_FNOS_GATEWAY_TLS = '隔离环境客户端证书目录的绝对路径'`。目录内包含 `client.crt`、`client.key`、`server-ca.crt`。
- **Linux x86-64** 可使用项目内 `tmp/explore/memos-explore-fnos-20261213-linux-amd64.tar.gz`。内含 Memos 可执行文件和 FPK，压缩包 SHA-256 为 `F09BB8E14061C9FD7BD36BF436009B9A55A872FD9F78DCE9776093748C0DBCCE`。归档中的 Memos 可在隔离 Linux 主机用 `./memos --driver sqlite --data ./lab-data --addr 127.0.0.1 --port 8081 --config-apply off` 启动，启动前同样配置客户端证书目录。使用工作区或该联合包才能同时覆盖收藏迁移与网关接入。
- **飞牛测试机**使用联合包内的 `FnosPhotoGateway.fpk`，或取同级仓库 `fnos-photo-gateway/dist/FnosPhotoGateway.fpk`。FPK 为 0.2.0，提交 `25f327e`，调试包未签名，SHA-256 为 `4792F866EA2CD98AC405D3BC1DC54D9AC3BC74E0353F39B0AE6C8627771C09FF`。安装后在应用的 `TRIM_PKGETC` 下准备 `server.crt`、`server.key`、`clients.crt`，重启测试网关。证书和安装要求见原方案。[安装与身份验证](./fnos-photo-validation.md#4-i--隔离机安装连接和身份验证)

### 配置和账号关联

1. 在测试飞牛的文件管理器准备 A 的只读样本目录、空的默认上传目录和 B 的独立目录。样本目录放两张可区分的 PNG 或 JPEG，另存一份图片在本机用于上传。记录上传目录的初始文件数。A、B 各自在飞牛桌面的网关应用授权自己的测试目录并设置默认上传目录。
2. 测试 Memos 管理员打开「设置 → 存储 → fnOS NAS」，在 `fnOS HTTPS URL` 保存 FPK 的 HTTPS 根地址，默认端口 18543。使用与证书匹配的测试地址。Memos 重启后刷新该页面，核对地址仍在。
3. A、B 分别在飞牛桌面的网关应用生成一次性码，在各自的 Memos 正文编辑器「＋ → fnOS NAS」输入，三分钟内使用。检查 B 看不到 A 的目录。
4. 浏览器开发者工具筛选 `/file/fnos/`。已登录时 `GET status` 返回 `"gateway"` 表示当前构建启用了网关模式。继续观察 `GET capabilities` 成功且 `bound=true`。A 设置可写默认目录后应有 `writable=true`。若 `albums=unavailable`，可以继续下面的目录测试。

### 文件与评论用例

| 编号 | 操作 | 通过条件 |
| --- | --- | --- |
| F1 | A 打开「＋ → fnOS NAS」中的授权目录，预览并按指定顺序选择两张图，保存后重新打开 | 附件按选择顺序显示，上传目录文件数维持初始值。页面的保存流程使用 `POST /file/fnos/resolve` 结果，无图片正文上传 |
| F2 | A 浏览只读样本目录，点「上传到飞牛」选本机样本，再用普通附件入口上传 TXT | 两个文件都出现在**飞牛文件管理器 → A 在 FPK 设置的默认上传目录**，可正常打开。浏览目录保持原样。选择支持扫描的目录时，可在下一节另验照片库收录 |
| I2、F4 | A 用共享动态发布飞牛照片，B 能读笔记但未获该照片权限。核对附件元数据后，A 删除一条测试附件记录 | B 无法加载或下载该照片，包含缩略图。删除记录后，飞牛文件仍在。A 可用原始大小和散列核对 |
| F6 | A 上传一份多分片测试文件，确认已有分片被接收后中断。重启测试 Memos，在同一标签页刷新并重选相同文件 | 恢复偏移大于 0，最终只出现一份完整文件。使用 localhost 或 HTTPS |
| 存储核对 | 在测试 SQLite 检查本轮新增的附件记录 | `storage_type=FNOS`，`blob_bytes=0`，引用长度为 64 个十六进制字符。对照下面的明细查询核对 |
| G1 | B 在 A 的共享动态中分别用「已有目录图片」和「上传到飞牛」发评论，其中一条只含附件。A、B 各刷新一次 | 评论在原文下。上传仅写 B 的默认目录。B 能读自己有权读取的附件，A 的查看结果取决于该文件对 A 的权限 |

用 SQLite 工具只读打开本轮的 `sqlite/memos_prod.db`，执行下列查询。`hex_only=1` 表示引用只含十六进制字符，查询结果不会打印引用值。

```sql
SELECT memo_id, storage_type, COALESCE(length(blob), 0) AS blob_bytes,
       length(reference) AS ref_length, reference NOT GLOB '*[^0-9a-f]*' AS hex_only
FROM attachment
ORDER BY id DESC
LIMIT 20;
```

权限用例只记录脱敏后的状态码或截图。复测下载、磁盘、重启、取消、重试、撤权和恢复的方法见原方案。[文件写入、引用与恢复](./fnos-photo-validation.md#6-f--文件写入引用与恢复)

## 3. 验证真实飞牛相册

**P0 先确认授权。** 目前 FPK 的照片适配器默认关闭，要求平台提供可撤销的用户级照片委托。之前 CLI 对个人及共享相册返回 403，仍缺少已证实的签发及续期流程。缺少可用授权时，P0 填 `BLOCKED`，P1 至 P6、W、G2、G3 填「未执行」。目录用例照常记录。若隔离机已有获准的测试授权，按原方案配置并继续。[真实相册授权和读取](./fnos-photo-validation.md#5-p--先验证真实相册读取能力)

1. **验证相册来源。** 准备一张已知命名相册的照片，位置在网关已授权的所有文件夹之外。在飞牛原生相册核对相册名和成员。回到 Memos 的「我的相册」或「共享给我」，打开同一相册，选中该照片并保存。重新打开原文，应能读取同一张，上传目录文件数保持原样。若只提供预览，选择器显示「仅缩略图」，保存后按预览验收。
2. **验证评论和撤权。** 用同一真实相册的照片发送评论，收藏原文后从「我的收藏」重新打开。撤销测试委托或共享权限，再发起一次新的原图和缩略图请求，均应被拒绝。已渲染的画面不能作为新请求证据。
3. **验证收录与归册。** 目录写入和相册读取均通过后，先验证文件落盘和照片库收录。对明确允许写入的隔离相册，再测试定向归册。依次在文件管理器确认文件存在、在照片库确认该文件被索引、在目标相册确认唯一成员。若归册状态为 `unknown`，复查成员，保留现有文件与引用。[收录及归册用例](./fnos-photo-validation.md#7-w--收录归册和异常恢复)

## 4. 填写验收记录

每个用例记录环境、构建、角色、实际现象及证据。截图可保留合成样本、状态码和计数，遮盖证书、令牌、关联码及账号信息。

| 用例 | 环境 / 构建 / 角色 | 实际结果及证据编号 | 本轮结论 |
| --- | --- | --- | --- |
| E1–E6 发现页 | 本机 SQLite / 工作区 / A、B | 逐项填写 | 待执行 |
| I2、F1、F2、F4、F6、存储核对、G1 | 隔离飞牛 / 0.2.0 / A、B | 逐项填写 | 待执行 |
| P0 照片授权 | 隔离飞牛 / 0.2.0 / 普通用户 | 待确认授权签发、续期和撤销 | 已知阻塞 |
| P1–P6、W、G2、G3 实际相册 | 隔离飞牛 / 0.2.0 / A、B | 逐项填写 | 待 P0 后执行 |

本轮结果用 `PASS`、`FAIL`、`BLOCKED`、「未执行」标记。分别汇报发现页、飞牛目录和真实相册的结果。相册选图验收必须包含“相册独有样本保存后可重读”和“撤权后无法重新读取”。跑完后用 `Ctrl+C` 关闭本机测试进程，保留本轮 SQLite 目录及脱敏证据，按测试机的恢复步骤复原隔离环境。[证据及恢复步骤](./fnos-photo-validation.md#9-证据恢复与交测决定)

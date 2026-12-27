# Memos 发现页与飞牛 NAS 联合验证手册

Memos 工作区构建，数据库版本 26.12.3，FnosPhotoGateway 0.2.1

**现在可以从本机 SQLite 开始验证发现页。** 两账号浏览、带附件评论、点赞和收藏已有本地定向测试记录。飞牛目录和上传流程已有模拟联调记录，真机文件权限仍待验收。真实命名相册还缺少已确认的用户级照片授权，按 P0 记录阻塞即可继续目录测试。

| 顺序 | 在哪里做 | 本轮验收内容 |
| --- | --- | --- |
| 1 | 本机 Memos 项目目录 | 两账号互看动态、评论及附件、点赞、收藏、隐私 |
| 2 | 本机 Memos 连接隔离飞牛 | 安装 FPK、配置连接、关联账号、目录选图、上传和权限 |
| 3 | 同一隔离飞牛 | 确认授权后选真实相册照片，复核收录、归册及评论附件 |

本轮飞牛测试指向独立的测试设备和数据。正式 NAS `192.168.5.200` 及其数据库、共享目录、相册和备份排除在验收之外。

## 1. 启动本机 SQLite 并验证发现页

在专用 PowerShell 窗口运行整段命令。使用 Go 1.27.4、Node 24 和项目的 pnpm 依赖。首次未安装依赖时，从项目根目录执行 `pnpm --dir ./web install --frozen-lockfile`。前端构建命令通过 `--dir` 指定 `web`，其中的 `release` 脚本将静态文件写到本地 `server/frontend/dist`，供 Go 嵌入。数据和进程临时文件都在项目的 `tmp\explore` 下。每次启动创建一个新测试目录。

```powershell
Set-Location 'D:\workspace\github\memos'
$memosWeb = Join-Path (Get-Location).Path 'web'
$memosLab = Join-Path (Get-Location).Path ('tmp\explore\acceptance-' + (Get-Date -Format yyyyMMdd-HHmmss))
$memosScratch = Join-Path $memosLab 'scratch'
$memosData = Join-Path $memosLab 'sqlite'
New-Item -ItemType Directory -Path $memosScratch, $memosData -ErrorAction Stop | Out-Null
$env:TEMP = $env:TMP = $env:GOTMPDIR = $memosScratch
foreach ($memosSetting in Get-ChildItem Env:MEMOS_*) {
    Remove-Item -LiteralPath ('Env:' + $memosSetting.Name)
}

pnpm --dir "$memosWeb" run release
if ($LASTEXITCODE -ne 0) { throw '前端构建失败，请检查前面的 pnpm 输出' }

go run -buildvcs=true ./cmd/memos --driver sqlite --data "$memosData" --addr 127.0.0.1 --port 8081 --config-apply off
```

浏览器打开 <http://127.0.0.1:8081>。若端口被占用，换一个空闲端口并同步修改访问地址。用两个浏览器配置文件注册 A、B。首个账号 A 用于初始化。若注册入口关闭，在本地实例的用户设置中创建 B。准备测试 PNG 和 TXT 各一份。

| 编号 | 操作 | 通过条件 |
| --- | --- | --- |
| E1 | A、B 各在「发现 → 全部」发布一篇「本站登录用户」动态。A 再发一篇「仅自己」动态和一篇「所有人」动态 | 两个账号能互看共享动态。B 看不到 A 的私密样本。访客在允许公开访问的站点只能看到「所有人」样本 |
| E2 | B 在 A 的共享动态点赞、取消、重新点赞，再点时间进入详情 | 列表与详情的状态、人数一致，同一账号只计一次 👍。其他表情仍保留 |
| E3 | B 在 A 的动态下发送「文字 + PNG + TXT」评论，再发一条纯附件评论，凑到至少四条 | A 刷新后能预览图片、开文档。评论留在原文下，首页没有重复的顶层动态。超过三条时能加载余下评论 |
| E4 | B 收藏 A 的共享动态，进入「发现 → 我的收藏」并刷新。A 打开自己的收藏。B 再测试搜索和删除快照 | 只有 B 的收藏出现该动态。刷新后仍在，B 删除自己的快照后消失。原文时间和置顶状态保持原值 |
| E5 | B 收藏后，A 先公开修改正文，再把原文设为「仅自己」并编辑，最后删除。每一步 B 重新打开收藏 | 公开修改另区展示。转私密和删除后，B 仍能读到旧快照，只读详情不提供互动 |
| E5a | A、B 分别收藏同一篇动态。A 在自己的「我的收藏」列表点「删除」，B 刷新后再删除自己的快照 | A 只能删除自己的快照。B 的快照在本人删除前仍可读，即使原文作者已删除原文。删除收藏快照不会删除原文 |
| E6 | 用约 390 像素宽度打开发现和「我的收藏」，分别试互动、打开只读详情和返回列表 | 发现页的互动和收藏详情的阅读入口可用，页面没有横向溢出 |

用 `Ctrl+C` 停止本机实例。如需复跑自动化或补查分页和离线行为，使用开发侧命令和扩展清单。[发现页与飞牛附件联合验收](../dev/explore-feed.md)

## 2. 连接隔离飞牛，验证目录选图和上传

**本节使用内网 HTTP。** 飞牛测试机运行 FPK 0.2.1，网关使用 `18543`。Windows 本机运行 Memos 和 SQLite，浏览器打开 `http://127.0.0.1:8082`。两边共用一个随机应用密钥。网关仍要求一次性关联码来绑定飞牛用户。应用密钥和附件通过 HTTP 明文传输，请将端口限在可信测试网段。

### 2.1 在飞牛安装 FPK

在隔离飞牛 x86-64 测试机的「应用中心 → 手动安装」选择 Windows 上的 `D:\workspace\github\fnos-photo-gateway\dist\FnosPhotoGateway.fpk`（0.2.1，本地构建 SHA-256 为 `45D9E77BCE27B00F1B3EAD4F27CD4B213CBA44756A30EE8B1AD0E157DE41A050`）。安装并启动「飞牛文件与照片网关」，确认版本为 0.2.1。调试包未签名，若应用中心拒绝安装，记录错误。在桌面能打开网关页面后继续（若桌面打开报 502，先查 `TRIM_PKGVAR/gateway.log` 及 `app.sock` 属主与权限）。

### 2.2 在网关界面生成应用密钥

用飞牛**管理员账号**打开桌面上的「飞牛文件与照片网关」：

1. 在页面顶部确认状态徽标显示当前身份为管理员；首次未添加任何应用时，接口状态显示「API :18543 未启用（待配置应用）」。
2. 在「3. 接入应用管理（HTTP 密钥）」输入应用名称（例如 `Memos`），点击「新增接入应用」。
3. 网关会立即启动 `18543` HTTP 监听，并在黄色提示卡片中展示一次性的 64 位十六进制密钥和配置示例。点击「复制密钥」或「复制 PowerShell 环境变量」保存好（关闭卡片后不再回显完整明文）。
4. 后续需要接入第二个应用时，在同一个位置再输入新应用名称即可生成另一把独立密钥；支持随时停用、重新启用或删除（停用后再启用会保留原应用身份和用户关联）。

### 2.3 在 Windows 启动测试实例

在新的 PowerShell 窗口运行。将上一步从网关界面复制的 64 位密钥粘贴进 `$fnosKey`（或直接先粘贴复制好的 `$env:MEMOS_FNOS_GATEWAY_HTTP_KEY`）。此命令创建一份新的 SQLite，和第 1 节的实例分开。

```powershell
Set-Location 'D:\workspace\github\memos'
$fnosKey = (Read-Host '粘贴网关界面生成的应用密钥（64 位十六进制）').Trim()
if ($fnosKey -notmatch '^[0-9a-fA-F]{64}$') { throw '应用密钥应为 64 位十六进制字符' }
$fnosLab = Join-Path (Get-Location).Path ('tmp\memos-fnos\acceptance-' + (Get-Date -Format yyyyMMdd-HHmmss))
$fnosScratch = Join-Path $fnosLab 'scratch'
$fnosData = Join-Path $fnosLab 'sqlite'
New-Item -ItemType Directory -Path $fnosScratch, $fnosData -ErrorAction Stop | Out-Null
$env:TEMP = $env:TMP = $env:GOTMPDIR = $fnosScratch
foreach ($memosSetting in Get-ChildItem Env:MEMOS_*) {
    Remove-Item -LiteralPath ('Env:' + $memosSetting.Name)
}
$env:MEMOS_FNOS_GATEWAY_HTTP_KEY = $fnosKey
pnpm --dir ./web run release
if ($LASTEXITCODE -ne 0) { throw '前端构建失败' }
go run -buildvcs=true ./cmd/memos --driver sqlite --data "$fnosData" --addr 127.0.0.1 --port 8082 --config-apply off
```

### 2.4 填地址并关联账号

1. 保持 PowerShell 窗口运行，在浏览器打开 <http://127.0.0.1:8082>，注册首个管理员账号。在「设置 → 存储」里的 `fnOS Gateway URL` 先试填一个 `https://` 地址确认被拒绝（400 校验），再改填 `http://隔离NAS的内网IP:18543/` 保存。用实际局域网私有 IP（勿填公网或飞牛系统管理端口；若测试机通过 Tailscale/100.64.0.0/10 组网请改用 mTLS）。
2. 用飞牛普通用户 A 打开「飞牛文件与照片网关」。点「授权目录」选择已有图片目录和空的可写目录，再从下拉框选择空目录，点「设为上传目录」。
3. 飞牛网关点「生成关联码」。在三分钟内回到 Memos 的新备忘录，点「＋ → fnOS NAS」输入关联码。关联后应能浏览已授权的文件夹。B 用自己的飞牛账号和 Memos 账号重复。
4. 浏览器开发者工具中筛选 `/file/fnos/`。`status` 应返回 `"gateway"`，`capabilities` 应在关联后显示 `bound=true`，为当前用户设定可写上传目录后显示 `writable=true`。若 `capabilities` 失败，先检查端口连通性，再核对 FPK 是 0.2.1、两端密钥一致、Windows 进程读取了 `MEMOS_FNOS_GATEWAY_HTTP_KEY`。`albums=unavailable` 时仍可继续目录用例。

### 文件与评论用例

| 编号 | 操作 | 通过条件 |
| --- | --- | --- |
| F1 | A 打开「＋ → fnOS NAS」中的授权目录，预览并按指定顺序选择两张图，保存后重新打开 | 附件按选择顺序显示，上传目录文件数维持初始值。页面的保存流程使用 `POST /file/fnos/resolve` 结果，无图片正文上传 |
| F1a | 在飞牛准备 25 张图片（含手机竖拍带 EXIF 旋转方向的 JPEG）及少量非图片项的目录，并另备刚好 24 张图片的目录；打开选择器浏览两页 | 24 张缩略图并发加载无裂图，竖拍缩略图方向正确，无误报 429；刚好 24 张图片的目录不显示多余的「下一页」 |
| F2 | A 浏览只读样本目录，点「上传到飞牛」选本机样本，再用普通附件入口上传 TXT；另传一份超过 190 字节中文长文件名的文件 | 前两个文件出现在**飞牛文件管理器 → A 在 FPK 设置的默认上传目录**，可正常打开。浏览目录保持原样。超长文件名在上传启动前即被拒绝，不产生残余分片 |
| I2、F4 | A 用共享动态发布飞牛照片，B 能读笔记但未获该照片权限。核对附件元数据后，A 删除一条测试附件记录 | B 无法加载或下载该照片，包含缩略图。删除记录后，飞牛文件仍在。A 可用原始大小和散列核对 |
| F3a | A 上传一个视频或大图片后播放/拖拽进度，或使用 `curl -H "Range: bytes=0-3"` 与 `HEAD` 请求附件 | 视频播放和 Range 拖拽收到 206，HEAD 收到 200，响应含 `Cache-Control: private, no-store` 与 `X-FnOS-Storage: 1` |
| F6 | 准备大于 2 MiB 的图片（建议 5–10 MiB），在 `localhost` 或 HTTPS 下通过「＋ → fnOS NAS → 上传到飞牛」上传，确认至少发出一个分片后刷新/重启本机 Memos，再从同一标签页打开飞牛选择器重选同一文件 | 恢复偏移大于 0，最终在默认上传目录只出现一份完整文件。（普通附件入口不在 `sessionStorage` 记操作 ID，需从飞牛选择器上传验证续传） |
| H1 | 在测试终端临时改错 `MEMOS_FNOS_GATEWAY_HTTP_KEY` 重启 Memos，或用非内网地址 / 错误密钥直连 NAS 18543 端口 | 密钥格式错误时 Memos 启动即拒绝；密钥不匹配或非内网直连时网关返回 403。测完恢复原密钥继续 |
| EX1 | 用管理员 A 访问 `/file/users/B/export`（及 `/file/users/A/export`）导出包含 `FNOS` 附件的笔记 | 导出的 ZIP 可正常解压并通过完整校验；B 独有且 A 无权读取的飞牛附件在清单中标记 `unavailableReason`，不会导致 ZIP 截断损坏 |
| I3 | 在测试机停止、启动或覆盖安装 FPK，并另测断网状态下在 Memos 新建带附件的笔记 | 重启/覆盖升级后 `http.keys` 与 `TRIM_PKGVAR` 中的绑定、目录映射保留；断网时带新附件的笔记不会把文件字节写入本地 IndexedDB outbox |
| 存储核对 | 在测试 SQLite 检查本轮新增的附件记录 | `storage_type=FNOS`，`blob_bytes=0`，引用长度为 64 个十六进制字符。对照下面的明细查询核对 |
| G1 | B 在 A 的共享动态中分别用「已有目录图片」和「上传到飞牛」发正常发布的评论，其中一条只含附件。A、B 各刷新一次 | 评论在原文下。上传仅写 B 的默认目录。A 有评论查看权时也能读取附件，无需对 B 的源文件有飞牛权限。撤销 B 的授权后，新请求无法读取 |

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
| I2、I3、H1、F1–F6、EX1、存储核对、G1 | 隔离飞牛 / 0.2.1 / A、B | 逐项填写 | 待执行 |
| P0 照片授权 | 隔离飞牛 / 0.2.1 / 普通用户 | 待确认授权签发、续期和撤销 | 已知阻塞 |
| P1–P6、W、G2、G3 实际相册 | 隔离飞牛 / 0.2.1 / A、B | 逐项填写 | 待 P0 后执行 |

本轮结果用 `PASS`、`FAIL`、`BLOCKED`、「未执行」标记。分别汇报发现页、飞牛目录和真实相册的结果。相册选图验收必须包含“相册独有样本保存后可重读”和“撤权后无法重新读取”。跑完后用 `Ctrl+C` 关闭本机测试进程，保留本轮 SQLite 目录及脱敏证据，按测试机的恢复步骤复原隔离环境。[证据及恢复步骤](./fnos-photo-validation.md#9-证据恢复与交测决定)

# 飞牛相册联动 · Memos 侧手工验证手册

本手册覆盖本轮 Memos 侧改动，按顺序执行即可：**存储设置与一站式配对 → 上传直传 → 相册选图（附件）→ 外链引用（相册 / 上传）→ 权限与失效**。每一步给出操作、预期和核对方式，第 7 节填结论。

- 适用版本：Memos 当前工作区（`feat/fnos-gateway-pic` 分支未提交改动）；`FnosPhotoGateway` **0.3.1**。
- 隔离环境：`192.168.5.194`（fnOS 1.2.1102 / trim.photos 0.9.14）。正式 NAS 与正式库不参与。
- 本机需要：Go 1.27.4、Node 24 + 项目 pnpm 依赖、Chrome。
- 预计耗时：40–60 分钟（含 4.8 等索引）。

## 0. 准备

### 0.1 先准备网关（顺序不能反，Memos 启动要用密钥）

1. 在隔离飞牛「应用中心 → 手动安装」选择 `D:\workspace\github\fnos-photo-gateway\dist\FnosPhotoGateway.fpk`。未签名包若被拒绝，记录错误并停止；桌面能打开「飞牛文件与照片网关」后继续。
2. 用**飞牛管理员**打开网关界面 → 「3. 接入应用管理（HTTP 密钥）」→ 输入应用名（如 `Memos`）→ 新增。**复制那 64 位十六进制密钥**（只显示一次），并确认顶部状态出现 `HTTP API :18543 运行中`。
3. 用**普通用户 A**（飞牛账号，UID 记为 1000）打开网关界面：
   - 「授权目录」选择 A 的照片目录；
   - 在目录下拉框里**选定上传目录**（后续所有上传都落这里，Memos 侧没有、也不需要任何路径设置）；
   - 记下这两个目录的路径。
4. 飞牛终端自检（应看到 24 个相册、成员行可读）：

   ```bash
   /vol2/@appcenter/FnosPhotoGateway/gateway photos-check -uid 1000 -limit 3
   ```

   期望含 `photos index available`、`albums: 24`、`… -> readable <字节数>`。失败就先解决权限/索引，再往下做。

### 0.2 再准备 Memos

在项目根目录开一个新 PowerShell：

```powershell
# 端口先查占用：8082 常被 QQ.exe 占用，占用时换一个空闲端口（本手册示例用 8083）
$port = 8083
$busy = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  $owner = $busy | Select-Object -First 1 -ExpandProperty OwningProcess
  "端口 $port 已被 PID $owner（$((Get-Process -Id $owner).ProcessName)）占用，请改用其他空闲端口并同步修改下文地址"
} else { "端口 $port 空闲" }
```

下面的命令假定端口空闲；被占用就换 `--port` 与访问地址：

```powershell
Set-Location D:\workspace\github\memos
$lab = Join-Path (Get-Location).Path ('tmp\fnos-memos\verify-' + (Get-Date -Format yyyyMMdd-HHmmss))
New-Item -ItemType Directory -Force $lab | Out-Null
$env:TEMP = $env:TMP = $env:GOTMPDIR = $lab
foreach ($s in Get-ChildItem Env:MEMOS_*) { Remove-Item -LiteralPath ('Env:' + $s.Name) }
$env:MEMOS_FNOS_GATEWAY_HTTP_KEY = '<0.1 第 2 步复制的 64 位密钥>'
if ($env:MEMOS_FNOS_GATEWAY_HTTP_KEY -notmatch '^[0-9a-fA-F]{64}$') { throw '密钥应为 64 位十六进制' }
pnpm --dir ./web run release
go run -buildvcs=true ./cmd/memos --driver sqlite --data "$lab\data" --addr 127.0.0.1 --port 8083 --config-apply off
```

浏览器打开 `http://127.0.0.1:8083`，注册首个账号（记为 **A-Memos**，与飞牛 A 是同一个自然人，但两边账号独立）。本机 `8082` 可能被 QQ 占用（`QQ.exe` 会监听 0.0.0.0:8082），所以这里用 8083；被占用时换任意空闲端口并同步改访问地址。第二个 Memos 账号 **B-Memos** 用另一个浏览器配置文件注册（若注册入口关闭，在用户设置里创建）。准备测试文件：一张 PNG 和一份 TXT。

### 0.3 概念：谁决定什么

| 事项 | 由谁决定 | 位置 |
| --- | --- | --- |
| 新附件是否进飞牛网关 | 实例的**默认存储** | Memos「设置 → 存储」 |
| 上传落到哪个目录 | **网关**（上面 0.1 第 3 步选定的上传目录） | FPK 界面，Memos 不感知 |
| 谁能看某张相册照片 | 网关按绑定的飞牛 UID 复现相册可见集合 | 每次请求实时判定 |
| 外链是否有效 | 网关签名 + 该 UID 是否仍可见该文件 | `/d/<token>` |

三种引用形态，别混：

| 形态 | 正文表现 | 谁提供字节 | 适用 |
| --- | --- | --- | --- |
| 附件 | 画廊 / 附件列表 | Memos 代理 `/file/attachments/{uid}` | 需要按 Memos 权限控人 |
| 相册外链 | `![name](http://<NAS>:18543/d/…)` | 网关直出（索引源文件） | 图片已在飞牛相册 |
| 上传外链 | 同上 | 网关直出（永远按上传的那份文件） | 本机图片，上传后立即引用 |

直链语义：`durable` 链接的签名里 **`e`（过期时间）为 `0`，永久有效**；作废方式是删除文件/移入回收站，或轮换网关的 `direct.key`（见 5.6）。链接本身是能力凭据，谁拿到谁能读。

## 1. 存储设置与一站式配对

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 1.1 | A-Memos 打开「设置 → 存储」 | 依次是 Local file system / Database / S3-compatible storage / **fnOS NAS** 四项；Local、Database、S3 的面板都在（此前启用网关会被整体隐藏） |
| 1.2 | 选中「fnOS NAS」 | 出现 fnOS 面板：网关地址、账号关联、可写状态、相册来源；不显示 Filepath template；页面上没有「上传目录」这类输入框。**整页只有一个 Save 按钮（在页面底部）**；面板里的 Link / Unlink 是账号动作，不算保存按钮 |
| 1.3 | 在「fnOS Gateway URL」填 `http://192.168.5.194:18543/`，然后点页面底部唯一的 **Save** | 点一次同时保存两件事：网关地址写入 `data\fnos-gateway-url`，默认存储保存为 fnOS NAS（`system_setting` 出现 `STORAGE` 行且 `defaultStorageId` 为 `fnos`）。`GET /file/fnos/config` 返回 `"source":"gateway"`、`"mode":"http"` |
| 1.4 | 把地址改成 `https://…` 再点 **Save** | 被 400 拒绝，错误显示在地址字段下面，不会保存存储设置；改回 `http://…` 后再点 Save 成功 |
| 1.5 | 飞牛网关界面为 A 生成关联码（3 分钟内有效）→ 回 Memos 面板输入 → 点「Link」 | 变为「Linked to your fnOS account」；「Upload folder」为 Ready；「Album source」为 `fnOS photos index`（Link 是直接动作，不需要再点 Save） |
| 1.6 | `GET /file/fnos/capabilities`（见 6.3） | `albums=configured`、`albumsSource=index`、`library=true`、`direct=true`、`durableDirect=true` |
| 1.7 | 切回「Local file system」点 Save，再切回 fnOS NAS 点 Save | 两次都成功；切回 Local 时存储页出现提示「fnOS NAS 已配置但不是默认存储，新上传不会进入网关」；来回切换不丢配置 |

> 1.7 之后**务必切回 fnOS NAS 并保存**，否则第 2 节的上传会落到本机。

## 2. 上传直传

前置：1.7 结束时应处于 fnOS NAS 默认存储。

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 2.1 | 新建备忘录 → 「＋ → 附件」→ 选本地 PNG 上传 | 上传完成，附件出现在编辑器；**没有**文件预览器，也**没有**「收录状态」轮询条 |
| 2.2 | 到飞牛「文件管理器 → 0.1 第 3 步选定的上传目录 → 当天的 YYYY-MM-DD 文件夹」查看 | 出现该文件，文件名带操作前缀；Memos 侧没有任何路径输入项，落点完全由网关决定 |
| 2.3 | 检查 Memos 侧没有落盘：看 `tmp\fnos-memos\verify-*\data` | 没有新增图片字节；该目录只应有数据库、`fnos-gateway-url` 等配置与派生缓存目录 |
| 2.4 | 查测试 SQLite（见 6.5 的查询） | 新附件 `storage_type=FNOS`、`blob_bytes=0`、`ref_len=64` |

## 3. 时间线选图（附件模式）

选择器只显示一条**全部照片时间线**（按时间倒序），没有相册标签页、也没有文件夹层级。

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 3.1 | 新建备忘录 →「＋ → fnOS NAS」 | 直接出现缩略图网格，按时间倒序；**没有**「我的相册 / 共享 / 文件夹」切换，也没有配对码输入框、上传按钮、文件预览器 |
| 3.2 | 点「下一页」→「上一页」 | 翻页无重复、无缺项，跨天照片按时间顺序连续排列 |
| 3.3 | 依次勾选两张图 →「Add (2)」 | 两个附件按勾选顺序插入，正文不出现图片链接 |
| 3.4 | DevTools → Network 过滤 `/file/attachments/`，刷新备忘录 | 图片经 Memos 代理加载（200，`Cache-Control: private, no-store`），点击可看原图 |
| 3.5 | 在飞牛该照片目录核对文件数 | 与操作前一致（只建立引用，不复制） |
| 3.6 | 把其中一张在飞牛移入回收站，刷新备忘录并重开选择器 | 已插入的附件读取失败（404/占位）；时间线里不再出现该照片 |

## 4. 外链引用

### 4.1 相册图 → 外链

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 4.1.1 | 新建备忘录 →「＋ → fnOS NAS」→ 选一张相册图 → 切到「As external links」→「Add (1)」 | 正文插入 `![IMG_xxxx.jpg](http://192.168.5.194:18543/d/…)`，编辑器里图片直接显示 |
| 4.1.2 | DevTools → Network 过滤 `18543` | 图片请求直连网关（`/d/…`，200，`content-type: image/jpeg`），**不经过** Memos |
| 4.1.3 | 保存并刷新页面；重启 Memos 后再看 | 图片仍然显示（链接与 Memos 进程无关） |
| 4.1.4 | 复制链接到无痕窗口打开 | 能拿到图片。这就是「外链」语义：持有链接即可读，按人控权请改用附件模式 |
| 4.1.5 | 用 6.2 的脚本解出 token 的 JSON | `e` 为 `0` → **永久有效**（没有 30 天上限）；显式带过期时间的链接 `e` 才是时间戳 |

### 4.2 本机图上传 → 外链

上传产生的链接**始终指向上传的那份文件**，与相册是否收录无关。

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 4.2.1 | 新建备忘录 →「＋ → fnOS NAS」→ 切到「As external links」→ 点「Upload and insert link」→ 选一张本机图片 | 上传到网关上传目录；正文插入直链且图片直接显示。直链按文件路径输出 |
| 4.2.2 | 在飞牛文件管理器确认文件落在上传目录下当天日期的文件夹（`YYYY-MM-DD`），记下路径与大小 | 与 4.2.1 一致；Memos 里没有路径设置 |
| 4.2.3 | 等照片库扫描（或把它放进扫描目录后等），在飞牛相册能搜到该照片 | 上传文件仍存在时，同一条直链**不变**，仍按文件路径输出（claim 里只有 `p`/`n`，没有 `i`）。若该文件随后被相册去重删除，同一条直链改为输出去重后保留的同内容照片 |
| 4.2.4 | 在飞牛文件管理器删除该上传文件，再刷新备忘录 | 该链接 404；不会回退成别的图 |
| 4.2.5 | 用 4.2.1 再传一张，但在上传完成前关掉浏览器标签页 | 上传可能已落盘但正文没插入；重新上传同一文件会得到新文件（同内容不同签名链接），旧文件按需在 NAS 清理 |

## 5. 权限、失效与作废

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 5.1 | 设置页点「Unlink」→ 再打开选择器 | 选择器提示「请先在 设置 → 存储 → fnOS NAS 关联账号」，不发起列表请求 |
| 5.2 | 重新关联；用另一飞牛账号 B（未授权该目录）关联另一个 Memos 账号，打开选择器 | B 看不到 A 的相册与照片（网关按 UID 过滤）；A 不受影响 |
| 5.3 | 用 B-Memos 打开含 A 外链的备忘录 | B 能看到图片（外链不经过 Memos 鉴权）。需要按人控权时用附件模式，这是已知取舍 |
| 5.4 | 撤销飞牛侧 A 对网关目录的授权（或在飞牛删除照片），再请求同一外链 | 404/403，且新请求拿不到字节（不能用已渲染画面当证据） |
| 5.5 | 解绑 Memos 关联后再次打开既有外链 | **仍然可用**。解绑只影响 Memos 侧发起的新请求，不影响既有签名链接；这正是能力链接的性质 |
| 5.6 | 作废全部直链：在飞牛删除 `TRIM_PKGVAR/direct.key` 并重启 FPK | 既有 `/d/` 链接全部 403；之后新生成的链接正常。轮换密钥是唯一「批量作废」手段 |

## 6. 核对命令

### 6.1 生成访问令牌（PAT）

Memos「设置 → 访问令牌 → 创建」，复制 token（只显示一次）。后文用 `$env:PAT`：

```powershell
$env:PAT = '<粘贴 token>'
```

### 6.2 解析直链里的 claim

```powershell
function Read-FnosDirect {
  param([string]$Url)
  $payload = ([uri]$Url).AbsolutePath.Split('/')[-1].Split('.')[0]
  $b64 = $payload.Replace('-', '+').Replace('_', '/')
  while ($b64.Length % 4) { $b64 += '=' }
  [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
}
Read-FnosDirect 'http://192.168.5.194:18543/d/<token>'
# 期望类似 {"u":1000,"i":553,"d":"<uuid>","s":"original","e":0}；e=0 表示不过期
```

### 6.3 能力探测

```powershell
curl.exe -s -H "Authorization: Bearer $env:PAT" http://127.0.0.1:8083/file/fnos/capabilities
# 期望：{"albums":"configured","albumsSource":"index","bound":true,"direct":true,"durableDirect":true,...}
```

### 6.4 直链可用性

```powershell
curl.exe -s -o NUL -w "%{http_code} %{content_type}`n" 'http://192.168.5.194:18543/d/<token>'
# 期望 200 image/jpeg
```

### 6.5 附件元数据

用 SQLite 工具只读打开 `tmp\fnos-memos\verify-*\data\memos_prod.db`：

```sql
SELECT id, storage_type, COALESCE(length(blob),0) AS blob_bytes,
       length(reference) AS ref_len, filename
FROM attachment ORDER BY id DESC LIMIT 10;
```

本轮新增的网关附件应为 `storage_type=FNOS`、`blob_bytes=0`、`ref_len=64`。

## 7. 结果记录

| 编号 | 项目 | 结论（PASS / FAIL / 未执行） | 备注 |
| --- | --- | --- | --- |
| 0.1–0.2 | 网关安装、密钥、上传目录、自检；Memos 启动 |  |  |
| 1.1–1.7 | 存储并存、单一 Save、配对、默认存储切换 |  |  |
| 2.1–2.4 | 上传直传与元数据 |  |  |
| 3.1–3.6 | 时间线选图（附件模式） |  |  |
| 4.1.1–4.1.5 | 相册图外链 |  |  |
| 4.2.1–4.2.4 | 上传外链（未索引 → 索引） |  |  |
| 5.1–5.6 | 权限、撤权、解绑与作废 |  |  |

每条记录写清：环境（本机路径/飞牛 IP）、版本（Memos 提交、FPK 0.3.1、trim.photos 版本）、时间、实际现象、截图编号。

### 失败时先看哪里

| 现象 | 先核对 |
| --- | --- |
| 上传没进网关，落在本机 | 1.7 是否切回 fnOS NAS 并保存；存储页是否有「不是默认存储」提示 |
| 选择器提示未关联 | 1.4 是否成功；关联码是否过期（3 分钟） |
| 时间线为空 / 选图列表报错 | `photos-check` 是否列出照片；`capabilities.albumsSource` 是否为 `index`；网关日志是否 `photos index available` |
| 图片裂开 / 403 | 直链是否被改过（签名不匹配）；`direct.key` 是否被删/轮换；文件是否还在上传目录或索引里 |
| 外链 404 | 照片是否被移入回收站/删除；上传文件是否还在网关上传目录 |
| 上传 413 | 单文件上限 64 MiB（网关），或实例配额更低 |
| `capabilities` 401/404 | PAT 是否有效；Memos 是否以 `MEMOS_FNOS_GATEWAY_HTTP_KEY` 启动 |
| 保存存储设置报 `storage "fnos" type is required` | 旧二进制缺少 FNOS 类型校验；用当前工作区重启 Memos |
| 界面提示「fnOS 网关地址尚未保存」 | 设置 → 存储 → 选 fnOS NAS → 填 URL → 点页面底部唯一的 Save |
| 界面提示「配对码无效或已过期」 | 在飞牛网关界面重新生成 16 位关联码（3 分钟有效）；同时确认 FPK 的应用密钥与 `MEMOS_FNOS_GATEWAY_HTTP_KEY` 一致 |
| 界面提示「无法连接 fnOS 网关」 | 地址、密钥、本机到 `192.168.5.194:18543` 的连通性；网关进程是否在跑 |
| 界面提示「网关拒绝请求」 | 当前账号未关联，或该目录/照片的权限已撤销 |

界面失败提示会区分这几类原因（配对码过期/无效、地址未保存、网关不可达、权限被拒、资源不存在、文件过大、网关繁忙），截图时把提示文字一起截进去。

### 已知基线差异（与本轮改动无关）

- Windows 上 `pnpm test` 在 `tests/type-roles.test.ts`、`tests/icon-sizes.test.ts`、`tests/memo-body-compact.test.tsx`、`tests/memo-comment-section.test.tsx` 共 10 项失败，未改动工作区同样失败。
- `go test ./store/test` 因 SQLite 临时句柄与 Docker 不可用部分失败；`./server/api ./server/fileserver ./store ./provider/fnos` 全绿。
- `pnpm lint` 在 Windows 有既有 CRLF 差异。

## 附录 A · 版本与指纹

- 网关包：`dist/FnosPhotoGateway.fpk`，`manifest` 版本 `0.3.1`，`privilege` 为 `run-as: root`。
- fnpack 每次打包会内嵌时间戳，**FPK 整体哈希逐次不同**，不作为内容指纹；内容指纹看包内 `app/gateway`。
- 本轮二进制（Linux amd64，`-buildvcs=false -trimpath`，可复现）：SHA-256 `C6799FDE48BFB3335E3FEF0B2587FE078E7A42F8F933A821225501149FF9C904`。
- 网关密钥与状态：`TRIM_PKGETC/http.keys`（HTTP 模式密钥）、`TRIM_PKGVAR/direct.key`（直链签名密钥）、`TRIM_PKGVAR/http-apps.json`（界面创建的应用密钥摘要）。

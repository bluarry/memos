# 飞牛相册网关与 Memos 调试及验证方案

**2026-12-16 · FnosPhotoGateway 0.2.1（含 HTTP 模式与并发/路径修复），待隔离机实机验收；真实相册授权仍阻塞。** 需要在隔离机上证明普通用户授权网关后能读取自己的真实相册，撤权后立即失去访问能力。目录选图和模拟相册测试无法证明这一点。

本轮使用 FnosPhotoGateway 0.2.1 和带 `FNOS` 存储支持的 Memos。先核对[联调结果与后续改造计划](../dev/fnos-validation-followup.md)、[联合验证手册](./acceptance-explore-fnos.md)、[接入步骤](../dev/fnos-photo-picker.md#21-隔离环境接入顺序)和[网关模式](../../../../server/fileserver/README.md#fnos-photos)。下列 12 月 12 日联调包和 L2 快照保留为 0.2.0 历史基线，当前 0.2.1 以两个仓库当前源码及新包为准。[发现页与飞牛附件联合验收](../dev/explore-feed.md#联合验收清单)须使用同时包含网关接入和收藏迁移的 Memos 构建。

## 1. 执行顺序和停止条件

| 阶段 | 执行地点 | 通过条件 | 本轮状态 |
| --- | --- | --- | --- |
| L 本地回归 | Memos 项目目录及同级网关仓库 | 两端定向检查、SQLite 联调、重启与重试断言通过 | 已通过，平台权限及照片服务为模拟 |
| I 安装和身份 | 独立的 x86-64 fnOS 测试机 | 桌面入口、应用证书、两名用户绑定与撤权均有效 | 未执行 |
| P 真实相册只读 | 同一隔离机，测试相册预先建好 | 确认正式授权来源，普通用户可列出、查看、引用已有相册图片 | **阻塞，缺少已证实的用户级照片授权** |
| F 文件目录 | 隔离机上的专用空目录和样本目录 | 上传、引用、权限、恢复及仅存元数据通过 | 真机未执行，可独立于 P |
| W 收录及归册 | 同一隔离机的可丢弃相册 | P 和 F 通过，明确允许写入后验证收录、归册及异常恢复 | 未执行 |
| R 交测评审 | 开发与验收负责人 | 逐条复核证据并确认无阻断项 | 暂不交测 |

本方案由开发方先执行。当前只执行 L。I、P、F、W 是未来隔离环境的验证步骤，须先取得该环境及相应操作授权。**禁止将正式机 `192.168.5.200`、其目录挂载、容器、相册、账号或备份用作测试资源。** 不在生产机安装 FPK、写测试文件、重启服务或更换配置。本轮不连接生产机。没有隔离机时保持“未执行”。

出现以下任一情况立即停止相关测试并保存脱敏记录。

- 目标地址、DNS 解析、挂载来源或数据归属无法确认，或出现非测试照片。
- 未授权用户取得图片，撤权后新请求仍收到字节，源文件被覆盖或删除，或附件正文落入 Memos 持久存储。
- 照片写入结果不明确。先查成员关系，禁止反复上传或直接重新提交归册。

## 2. 版本、样本和环境

| 项目 | 本次基线 |
| --- | --- |
| Memos | Git 基线 `c7582ba6d` 加当前未提交的接入及修复改动。仅检出旧提交或使用官方旧镜像无法复现 |
| 独立网关 | 同级仓库 `fnos-photo-gateway`，基线 `25f327e` 加当前 0.2.1 HTTP 模式与修复改动，未签名调试 FPK。清单声明最低 fnOS `1.2.0401`，尚未实机验证 |
| 相册 | 适配假设来自 trim.photos 0.9.18 客户端样本。记录实际 fnOS 与相册版本，升级后重跑 P、W |
| 本地目录 | 从 Memos 根目录执行，测试临时文件放在 `tmp/memos-fnos/verify-<时间>`。使用新终端，避免继承生产数据库、证书和存储配置 |
| 隔离环境 | 新建 Memos 测试实例，仅 SQLite，独立空数据目录。网关在 fnOS 原生运行。联调包中的 Memos 是 Linux amd64 可执行文件，包内没有 Docker 镜像、证书或正式数据 |

本次构建物相对于 Memos 根目录。校验值只用于匹配本次调试包，不证明发行签名。重新构建后另记版本和 SHA-256。

| 文件 | SHA-256 |
| --- | --- |
| `../fnos-photo-gateway/dist/FnosPhotoGateway.fpk`（0.2.1 当前构建） | `45D9E77BCE27B00F1B3EAD4F27CD4B213CBA44756A30EE8B1AD0E157DE41A050` |
| `../fnos-photo-gateway/dist/FnosPhotoGateway.fpk`（0.2.0 历史归档） | `4792F866EA2CD98AC405D3BC1DC54D9AC3BC74E0353F39B0AE6C8627771C09FF` |
| `tmp/memos-fnos/memos-fnos-0.2.0-linux-amd64.tar.gz`（0.2.0 历史归档） | `A9C394D8E22D096B6C8F165B47B2DD1909F17802152B4A6CCB5A406603810CC2` |

隔离机样本均为合成数据，按本轮编号命名。测试前记录文件数、大小、散列、相册成员数和预期权限。

- 两名普通飞牛用户 A、B 对应两个独立 Memos 账号。另准备一个 Memos 管理员用于配置。第二个受信应用使用单独的客户端身份。
- A 有只读来源目录、独立可写上传目录和无权限目录。B 只有自己的目录。上传目录加入隔离照片库的扫描范围，另备未纳入扫描的目录。
- 来源目录放 25 张可区分的 JPEG、PNG、GIF，另放一个子目录、一个非图片和一份损坏样本。准备一份无 EXIF 的小图和一份超过一个分片、低于实际上传限额的文件。
- 在飞牛相册原生界面建立个人相册、空相册、两个同名相册、共享只读及可添加相册。至少一个相册跨两天且超过 24 张。另备时间线、宝宝相册、只提供预览的成员。**至少一张已知相册照片不在 A 授予网关的文件夹中**，用于证明选图来自相册。缺失样本的用例记为未覆盖。

## 3. L · 本地可复现检查

使用 PowerShell 7、Go 1.27.4、支持 Go 竞态检测的 C 编译器和已按仓库要求安装依赖的 web 目录。注意：`$lab` 必须是已展开的普通目录（不能含 Windows `8.3` 短路径如 `ADMINI~1`），且 `TestLifecycle`、`TestPhotosAndCatalog` 与 `TestFnOSNativePhotos` 依赖同目录硬链接权限（若在受限沙箱运行会因 `CreateHardLinkW` 拒绝而失败）。下列命令不会启动常驻服务。建议在专用终端执行，关闭终端后环境变量恢复。

```powershell
$ErrorActionPreference = 'Stop'
$repo = (Get-Location).Path
$gate = (Resolve-Path ..\fnos-photo-gateway).Path
$lab = Join-Path $repo ("tmp\memos-fnos\verify-" + (Get-Date -Format yyyyMMdd-HHmmss))
New-Item -ItemType Directory -Path $lab | Out-Null
$env:TEMP = $env:TMP = $env:GOTMPDIR = $lab
Write-Output $lab
git rev-parse --short HEAD
git -C $gate rev-parse --short HEAD
go version
Push-Location $gate
try {
  go vet ./...
  if ($LASTEXITCODE) { throw 'gateway vet' }
  go test -race -count=1 -v ./...
  if ($LASTEXITCODE) { throw 'gateway test' }
} finally { Pop-Location }
go test -race -count=1 ./provider/fnos ./core/memoexport ./server/api ./server/fileserver
if ($LASTEXITCODE) { throw 'Memos Go' }
Push-Location .\web
try {
  pnpm exec tsc --noEmit --skipLibCheck
  if ($LASTEXITCODE) { throw 'TypeScript' }
  pnpm test tests/fnos-gateway.test.tsx tests/attachment-replace.test.ts tests/locale-resources.test.ts tests/upload-service.test.ts
  if ($LASTEXITCODE) { throw 'Vitest' }
} finally { Pop-Location }
```

| 用例 | 重点观察 |
| --- | --- |
| 网关 `TestPlatformContract`、`TestLifecycle` | 模拟平台授权、应用关联、文件读写生命周期 |
| `TestPhotosAndCatalog` | 拒绝与空列表、预览引用、收录延迟、归册响应丢失后查重 |
| `TestTimelineAcrossDays` | 时间线跨日期取数 |
| `TestTransferRestartConflictExpiry` | 续传、冲突及过期清理 |
| Memos `server/fileserver` 的 `TestFnOSGatewayAttachmentLifecycle` | Memos 与模拟网关之间的调用、附件记录及访问 |
| `web/tests/fnos-gateway.test.tsx` | 个人列表拒绝后切换共享列表、仅缩略图、按选择顺序引用且无二次上传 |

### L2 · 复核本机联调覆盖说明

原 0.2.0 临时目录 `tmp\memos-fnos\linux-build` 仅作历史记录，干净检出不包含该目录，也不反映 0.2.1 HTTP 模式和最新修复。当前 0.2.1 联调改由以下两层替代：
- 本地源码：`TestFnOSGatewayAttachmentLifecycle`（mTLS）、`TestFnOSGatewayHTTPModeLifecycle`（HTTP 密钥模式）、`TestServeMemoExport_RecordsUnavailableFnOSAttachmentWithoutCorruptingArchive`（导出异常保护）及网关 `TestLifecycle`、`TestExactPageBoundaryAndExifThumbnail`、`TestLoadHTTPAppsValidation`。
- 实机联调：按[联合验证手册第 2 节](./acceptance-explore-fnos.md#2-连接隔离飞牛验证目录选图和上传)在 Windows 本机临时启动源码并直连隔离 fnOS 0.2.1 FPK。

### L3 · 本轮记录

2026-12-12 复跑网关 vet 和 5 项竞态测试通过。Memos 的两个服务包竞态测试通过，`provider/fnos` 编译通过但没有独立测试文件。按 web 的 lint 脚本使用 `--skipLibCheck` 后类型检查通过，以上 3 个前端文件共 111 项通过，L2 通过。直接移除该参数会遇到既有声明文件报错。

此前 Chrome 离线 26 项在本地慢速配置通过。全量前端曾有 4 项 Windows 路径相关失败，涉及 `icon-sizes.test.ts` 和 `type-roles.test.ts`。正式交测前在 CI 等价环境复核全量结果，单列基线差异。本记录仅覆盖上述定向检查。

## 4. I · 隔离机安装、连接和身份验证

### I1 · 安装并检查两条连接

1. 核对测试机标识、架构、版本、空间、测试卷和快照。仅在隔离机应用中心允许安装该调试包时手动安装。遇到签名限制记录安装错误，停止安装。测试环境的浏览器、Memos 和网关均使用可信证书，禁止关闭校验。
2. 从飞牛桌面打开“飞牛文件与照片网关”。通过系统选择器授权 A 的测试目录，刷新列表，设置默认上传目录。重新打开应仍显示该目录。此入口依赖桌面 Unix Socket。确认切到 B 后不会显示 A 的目录。
3. **配置通信方式（二选一，隔离联调优先使用内网 HTTP）**：
   - **内网 HTTP（0.2.1）**：飞牛管理员打开网关桌面界面「3. 接入应用管理」直接新增应用密钥（无需 SSH 和重启，密钥摘要保存于 `TRIM_PKGVAR/http-apps.json`，也兼容 `TRIM_PKGETC/http.keys`），确认顶部状态显示 `HTTP API :18543 运行中`；Memos 进程设置 `MEMOS_FNOS_GATEWAY_HTTP_KEY` 并在「设置 → 存储」保存 `http://<隔离NAS内网IP>:18543/`（若误填 `https://` 须在保存时被 400 拒绝）。
   - **双向 TLS**：在网关 `TRIM_PKGETC` 放置 `server.crt`、`server.key`、`clients.crt`（专用客户端 CA），向 Memos 进程只读提供 `client.crt`、`client.key`、`server-ca.crt` 并设置 `MEMOS_FNOS_GATEWAY_TLS` 为三者所在目录；Memos「设置 → 存储」保存 `https://gateway.lab.example.test:18543/`。
4. **本地测试启动参数**：在项目工作目录指定全新 SQLite 数据目录，限定测试网络：`go run -buildvcs=true ./cmd/memos --driver sqlite --data ./lab-data --addr 127.0.0.1 --port 8082 --config-apply off`，仅供本机访问。启动前清理其他 `MEMOS_*` 环境变量。
5. 重新加载「设置 → 存储」页面核对保存值，确认无旧 WebDAV/CLI 配置干扰。
6. 在 Memos 编辑器打开「＋ → fnOS NAS」。在浏览器开发者工具“网络”中筛选 `/file/fnos/`，仅观察页面发起的请求。启用网关后，普通附件上传也走该网关，请勿连接旧实例。

| 观察点 | 预期及能证明的范围 |
| --- | --- |
| `GET /file/fnos/status` | 返回 JSON 字符串 `"gateway"`。仅说明 Memos 选中了网关模式，此请求不访问 FPK。旧版菜单也叫「fnOS NAS」，若返回其他模式，停止本轮联调并按第 8 节排查 |
| `GET /file/fnos/capabilities` | HTTP 200 表明该请求到达了网关。首次 `bound=false` 合理。只有双向 TLS 及业务请求成功才算连通 |
| `POST /file/fnos/bindings` | A 通过桌面生成新码，3 分钟内填入 Memos。成功后重查 `bound=true`。配置可写目录后 `writable=true` |
| `albums=unavailable` | 未绑定或未加载可用的照片配置。完成绑定并授权目录后，可独立执行 F，真实相册仍需通过 P0 |
| `albums=configured` | 只表示网关接受了当前 UID 的配置。继续执行 P，不能据此宣布授权成功 |

### I2 · 账号隔离

| 编号 | 操作 | 必须观察到 |
| --- | --- | --- |
| I2a | 连续生成两个关联码，分别验证旧码、已消费码及过期码 | 均被拒绝。用新码正常关联成功，重启隔离网关后关联仍在 |
| I2b | A 在公开或登录可见笔记中发布附件，B 登录 Memos 但不关联飞牛 | B 可查看附件原图及缩略图，但不能浏览 A 的飞牛图库。将笔记改成私密后 B 不可读取附件；未登录用户即使有分享链接也拿不到图片 |
| I2c | 第二个应用使用独立客户端证书及相同名称的业务账号 | 首次未关联，独立关联后才取得该账号权限。解除一个应用关联不影响另一个应用 |
| I2d | 分别撤销 A 的目录授权、解除 Memos 关联，重新打开笔记并触发新请求 | 撤销目录权限后相关目录文件不可读，解绑后网关内容不可读。分别恢复权限再复测。不能只看已渲染的图片 |
| I2e | 在隔离的另一测试进程中省略客户端证书或使用未受信任的测试证书 | 不能取得业务数据。恢复正确证书后再次验证 `capabilities` |

## 5. P · 先验证真实相册读取能力

### P0 · 判定授权方案是否成立

历史只读记录里，现有 CLI 身份访问 `/p/api/v1/album/list` 和 `/p/api/v1/album_grant/list_to_me` 均返回 403。该结果只说明当时的请求被拒绝，无法推断用户相册为空，也无法说明所有第三方应用都不受支持。

1. 由平台或授权提供方确认该版本支持的第三方用户委托方式及可用范围，记录签发主体、对应用户、有效期、续期和撤销方式。确认授权网关应用后能沿用用户权限，无需为每本相册重复授权。
2. 当前适配器假设逐 UID 的 HTTPS Bearer 委托。若没有正式签发路径，或协议与此假设不同，P0 记为 **BLOCKED**。保留 F 的独立结果，暂停 P1 至 P6 和 W，先调整授权适配方案。不得使用浏览器会话、管理员通用账号、其他应用凭证或直接读取相册数据库。
3. 只有确认适配协议与授权归属后，才由受信配置流程在隔离机提供 `TRIM_PKGETC/photos/<uid>.json`。文件须为普通文件、最多 16 KiB、仅应用用户可读，如权限 0600。数值 `UID` 与文件名和真实授权主体一致，`Origin` 为可信 HTTPS 根地址，`AccessToken` 仅供该用户。初始 `AllowAdd=false`、`Background=false`。配置格式见独立仓库 README。当前应用没有自动签发和续期功能。
4. 确认 `albums=configured` 后分别用 A 和 B 验证下表。若仅通过人工预置委托验证了 API，标记“接口可用，用户授权流程未通过”。交测前仍须验证普通用户授权、续期、撤销完整流程。

### P1 至 P6 · 与飞牛相册原生界面对照

此阶段不向照片库上传、归册或修改照片。建立引用会在测试网关及测试 Memos 中产生元数据。只读窗口不要打开带历史待归册任务的测试会话。

| 编号 | 操作 | 通过条件 |
| --- | --- | --- |
| P1 | 以 A 在飞牛相册核对已知个人相册和共享相册，再在 Memos 依次打开「我的相册」「共享给我」 | `GET albums?scope=mine&offset=0` 和 `scope=shared` 返回与各自权限一致的已知样本。空相册、权限拒绝和接口错误分别记录 |
| P2 | 打开两个同名相册，翻到第二页，再查看跨日期的时间线与宝宝相册 | `GET album-photos` 返回正确成员。逐项核对样本标记，无串册、漏项、重复。采用服务端 `next`，直到为 0 |
| P3 | 选中只存在于命名相册、未通过目录提供的样本，再选第二张并保存笔记 | 可观察到 `album-photos`、`preview`、`POST resolve`。顺序正确，未发送上传图片正文的请求，上传目录文件数不变，重新打开仍能看图 |
| P4 | 分别选择可获取原图与只允许预览的成员 | `variant=original` 可核对原图。仅预览项显示「仅缩略图」且 `variant=preview`，保存后核对实际版本，不能把预览计为原图 |
| P5 | 在预置的无权账户与有效账户间切换，分别验证个人和共享入口 | 被拒绝的入口不得伪装为空列表。一个入口失败时另一个获准的入口仍能使用。B 不得看到 A 的私有内容 |
| P6 | 由隔离环境管理员在独立的权限变更窗口撤销测试委托或共享，再用原笔记发起新请求，之后按正式流程恢复 | 失权后无法读取原图及缩略图。授权恢复后可按现有权限读取。另验证授权过期后不会借用其他用户的权限 |

若 P3 仅能通过「飞牛已授权的文件夹」看到图片，**相册选图未通过**。不以目录截图、搜索命中或缩略图加载成功替代保存后重新读取的证据。

## 6. F · 文件写入、引用与恢复

先在未配置照片适配器的独立测试账号上执行 F，避免上传时触发归册。验证时分别记录 Memos、网关和飞牛文件管理器的结果。

| 编号 | 操作 | 通过条件 |
| --- | --- | --- |
| F1 | 浏览授权目录，连续翻页，多选图片并保存 | 仅列直接子文件，JPEG、PNG、GIF 可用。每页最多 24 项，单次最多扫描 256 个目录项。损坏内容不得作为有效图片引用。没有复制源文件 |
| F2 | 在选择器中点「上传到飞牛」，再从普通附件入口上传一份无敏感信息的文本文件 | 两份文件均在 A 的默认上传目录。文件管理器能打开，命名带操作前缀，权限继承正确。浏览的目录不是上传目标配置 |
| F3 | 下载无 EXIF 样本并核对落盘文件散列，重新打开笔记，读取缩略图和部分字节 | 正文与落盘文件一致。响应含 `X-FnOS-Storage: 1`、`Cache-Control: private, no-store`。合法范围请求收到 206。若启用媒体处理，用处理后正文作对照 |
| F4 | 给样本改名或更换内容，另对一个独立样本仅删除 Memos 附件记录 | 失效引用不得读到替换文件。改名后需重新选取。删除记录后源文件仍在，大小和散列不变 |
| F5 | 取消默认目录写权限、停用隔离网关、使用超过实际限额的样本，分别尝试上传并恢复条件 | 明确失败或禁用上传。不得静默转存本地、数据库或 S3。网关上限 64 MiB，实例配额和单文件限额可能更低 |
| F6 | 在 HTTPS 或 localhost 的同一标签页，从飞牛选择器上传多分片文件，确认有已提交前缀后中断，重启隔离 Memos，刷新并重选同一文件 | 恢复偏移大于 0，最终只有一份完整文件。再单独重启网关验证。关闭标签页、普通 HTTP、替换附件不作为续传保证 |
| F7 | 用本地测试覆盖同一操作重复完成、不同内容重叠、分片过期 | 相同操作不重复写。冲突拒绝，不能覆盖原件。分片保留 24 小时，网关启动及每小时执行清理。不要调整系统时钟 |
| F8 | 在第二套隔离实例恢复配套的测试备份，再重新打开笔记 | 源文件、网关对象映射与绑定、客户端身份和 Memos 元数据一致时可以读取。单独恢复 SQLite 不算恢复成功 |

### 核对 Memos 只保存元数据

在测试 SQLite 数据库的只读连接中执行下列查询。先记下本轮前的最大 ID，将 `id > 0` 中的 0 换成基线值，按测试笔记核对数量。每轮超过 20 条时调整查询范围。查询不输出完整对象引用或图片内容。

```sql
SELECT id, memo_id, storage_type, size,
       COALESCE(length(blob), 0) AS blob_bytes,
       length(reference) AS ref_length,
       reference NOT GLOB '*[^0-9a-f]*' AS hex_only
FROM attachment
WHERE id > 0
ORDER BY id DESC LIMIT 20;
```

本轮新增的已保存网关附件应满足 `storage_type=FNOS`、`blob_bytes=0`、`ref_length=64`、`hex_only=1`，并关联正确笔记。再比较 Memos 测试数据目录前后的文件清单，确认没有新增附件正文，网关上传目录的数量变化与 F1、F2 一致。SQLite 文件、日志和地址配置可能变化。媒体处理可以在 Memos 内存中进行，本项核对持久存储。

## 7. W · 收录、归册和异常恢复

P、F 均通过后，先保持 `AllowAdd=false` 验证 W1。仅对获准写入的隔离样本开启 `AllowAdd=true` 执行 W2。单独开启 `Background=true` 验证 W4。通过选择器上传时，**文件始终进入默认上传目录**，选定的可添加相册决定后续归册目标。

| 状态 | 可以确认 | 仍需核对 |
| --- | --- | --- |
| `storage=stored`、`catalog=unverified` | 网关已保存文件 | 文件管理器的目标目录、大小、权限及内容 |
| `catalog=pending` | 尚未核实索引 | 等待扫描，核对完整路径和照片详情 |
| `catalog=indexed`、`album=none` | 已匹配照片索引，没有指定目标相册 | 在飞牛相册照片库核对样本，不能计作归册成功 |
| `album=pending` | 已指定相册，尚无确认结果 | 对照目标相册，等待成员核验 |
| `album=confirmed` | 网关复查时已找到对应成员 | 用原生界面确认目标中恰有一份，同名相册不变 |
| `album=unknown` | 上游结果不确定 | 查成员及本地任务状态，保留原件和引用，禁止直接重发 |

- **W1 收录**。分别上传至已纳入扫描和未纳入扫描的默认目录。前者按完整路径唯一命中并通过照片详情复核，后者不应被同名照片误匹配。记录落盘到首次收录的时间。等待超时只记未确认。
- **W2 指定相册**。分别验证个人可添加、共享可添加、共享只读。共享写入还需上游明确返回 `grantPermission=add`。只读相册不得成为写入目标。普通目录上传成功不能算入册成功。
- **W3 响应丢失**。在本地 `TestPhotosAndCatalog` 中模拟上游已添加但返回失败。要求写入调用只有一次，重启后复查成员并确认。真实场景如结果未知，仅使用原生只读界面或 `GET /file/fnos/catalog` 对应的只读查询核对。选择器轮询使用 `POST`，可能发起首次添加，不能当作纯只读查询。
- **W4 后台恢复**。在目标明确且任务已被网关受理后关闭选择器，重启隔离网关。后台约每 20 秒检查一次，最长 10 分钟。另测撤权、解绑和超时后不得继续写入。前端仅跟踪最近一项，打开时约每 15 秒查询，最多 40 次。以网关及原生相册结果为准。

## 8. 故障定位顺序

浏览器查看 Memos 的 `/file/fnos/*` 和 `/file/attachments/{uid}`。Memos 后端通过双向 TLS 调用网关 `/v1/*`，网关再访问平台授权服务或照片服务。浏览器看不到全部上游请求。以下状态码须按产生层区分。

| 症状 | 首先核对 | 排查位置 |
| --- | --- | --- |
| 没有飞牛入口或状态不是 `gateway` | 前后端是否为配套版本、进程内证书目录变量、登录状态 | `server/fileserver/fnos_config.go`、`provider/fnos/client.go` |
| 桌面可打开但 `capabilities` 返回 503 | 地址解析、18543、证书有效期、SAN、两端信任链。日志出现 `client CA unavailable, application API disabled` 表示业务 API 未启动 | `TRIM_PKGVAR/gateway.log`、Memos 服务日志 |
| 关联 403，或已绑定但不能上传 | 码是否失效、用户及应用身份是否变化、目标是否仍获授权、有无写权限 | 网关 `gateway.go`、`platform.go` |
| 文件夹可用但相册入口不可用 | `bound`、`albums`、配置文件权限、UID、HTTPS 根地址，回到 P0 | 网关 `photos.go`、前端 `useFnOSGateway.ts` |
| 相册 403 或 503 | 上游 HTTP 401/403 可被网关转换成 403。响应结构或传输异常可变为 502，再由 Memos 映射成 503。分开记录个人与共享结果 | 网关 `photos.go`、`timeline.go`，Memos `server/fileserver/fnos_gateway.go` |
| 引用后无法查看、404 | 笔记查看权、请求使用的飞牛身份是否仍绑定（已发布附件检查附件创建者，其他情况检查查看者）、源文件或相册权限及对象映射 | 网关 `files.go`、`photos.go` |
| 上传失败、409、413 或 429 | 先区别操作冲突、大小限制、并发或配额，再查卷空间和同目录硬链接支持。网关分片上限 2 MiB | 网关 `transfer.go`、`files.go`，Memos `server/api/attachment_service_fnos_transfer.go` |
| 文件已出现但相册没有 | 分别查扫描范围、准确路径、目标相册权限及任务结果，不要重复上传 | 网关 `catalog.go`、`jobs.go` |

如果日志无法区分上游拒绝、协议不兼容或连接失败，结果记为“原因待定位”。在隔离构建中补充仅含阶段、状态码、耗时的诊断后复测。不要从单个 503 推断照片服务不支持。

## 9. 证据、恢复与交测决定

每条用例记录一次。保留脱敏后的状态、计数、时间和截图编号。不要保存原始 HAR、Cookie、认证头、关联码、证书私钥、委托配置、完整 URL 参数或个人照片。

| 轮次 / 环境 / 版本 | 用例及角色 | 前置权限 | 操作与预期 | 实际结果及耗时 | 证据编号 | 结论 / 负责人 / 复测 |
| --- | --- | --- | --- | --- | --- | --- |
| 本轮 / 本地 / 0.2.0 | L2 / 测试用户 | 模拟目录可写 | 恢复偏移 3，原件保留 | 断言通过 | 本机 interop 测试 | PASS / 开发 |
| 待安排 / 隔离机 | P0 / 普通用户 A | 仅授权网关应用 | 获得可撤销的本人照片访问权 | 尚无已确认签发流程 | 历史 CLI 403 只作背景 | BLOCKED / 平台适配 |
| 待填写 | 用例编号 | 权限 | 预期 | 实际 | 证据 | PASS、FAIL、BLOCKED 或未执行 |

**收尾顺序**。停止新上传，先核实所有未知归册结果。关闭测试后台任务，撤销测试委托与应用关联，恢复隔离环境原配置，停止测试进程。留存脱敏报告后，由隔离环境负责人按本轮清单恢复测试快照。不要按目录通配删除数据。删除 Memos 附件不会清理飞牛源文件。

**交测要求**。I、P、F、W 均有实际证据，P3 和撤权用例必须通过。确认普通用户仅需授权网关应用，不需要逐相册授权或自行管理令牌。确认无跨用户读取、误删、重复归册及附件正文持久化。完成测试备份恢复，核清全量回归差异。任何核心项为 FAIL、BLOCKED 或未执行时保留开发状态。交测通过后仍需另行制定生产部署及回退计划，本方案不授权生产变更。

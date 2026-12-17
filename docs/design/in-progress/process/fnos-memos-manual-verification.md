# 飞牛相册联动 · Memos 侧手工验证手册

本手册由你（验收人）逐条执行并记录结果，覆盖本轮 Memos 侧的三项改动：存储设置恢复与一站式配对、编辑器弹窗瘦身、相册图片以外链形式直接引用。每项给出操作、预期与核对方法；表 7 用于填写结论。

- 适用版本：Memos 当前工作区（`feat/fnos-gateway-pic` 分支未提交改动）+ `FnosPhotoGateway` 0.3.0。
- 隔离环境：测试机 `192.168.5.194`（fnOS 1.2.1102 / trim.photos 0.9.14）。正式 NAS 与正式库不参与。
- 前提：`MEMOS_FNOS_GATEWAY_HTTP_KEY`（内网 HTTP）或 `MEMOS_FNOS_GATEWAY_TLS`（双向 TLS）已按[接入步骤](../dev/fnos-photo-picker.md#21-隔离环境接入顺序)配置；本机已安装 Go 1.27.4 与 web 依赖。

## 0. 准备

### 0.1 构建并启动本机实例

```powershell
Set-Location D:\workspace\github\memos
$lab = Join-Path (Get-Location).Path ('tmp\fnos-memos\verify-' + (Get-Date -Format yyyyMMdd-HHmmss))
New-Item -ItemType Directory -Force $lab | Out-Null
$env:TEMP = $env:TMP = $env:GOTMPDIR = $lab
foreach ($s in Get-ChildItem Env:MEMOS_*) { Remove-Item -LiteralPath ('Env:' + $s.Name) }
$env:MEMOS_FNOS_GATEWAY_HTTP_KEY = '<网关界面生成的 64 位十六进制密钥>'
pnpm --dir ./web run release
go run -buildvcs=true ./cmd/memos --driver sqlite --data "$lab\data" --addr 127.0.0.1 --port 8082 --config-apply off
```

浏览器打开 `http://127.0.0.1:8082`，注册首个管理员账号（记为 A）。

### 0.2 升级网关并自检

1. 在隔离飞牛「应用中心 → 手动安装」安装 `fnos-photo-gateway/dist/FnosPhotoGateway.fpk`（0.3.0，见[网关 README](../../../../../fnos-photo-gateway/README.md)）。
2. 在飞牛终端执行自检，应打印 24 个相册与可读的原图路径：

   ```bash
   /vol2/@appcenter/FnosPhotoGateway/gateway photos-check -uid 1000 -limit 3
   ```

   期望包含 `photos index available`、`albums: 24`、成员行 `-> readable <字节数>` 字样。

## 1. 存储设置回归（M1）

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 1.1 | 打开「设置 → 存储」 | 依次出现 Local file system / Database / S3-compatible storage / **fnOS NAS** 四个选项；启用网关后 Local、Database、S3 的面板**仍然存在**（此前会被隐藏） |
| 1.2 | 选择「fnOS NAS」 | 下方出现 fnOS 面板：网关地址输入框、账号关联区、「关联」按钮；「Filepath template」隐藏（该存储不使用模板） |
| 1.3 | 管理员填 `http://192.168.5.194:18543/` 并保存 | 保存成功；`GET /file/fnos/config` 返回 `"source":"gateway"`，`"mode":"http"`。填 `https://` 地址应被 400 拒绝 |
| 1.4 | 在飞牛桌面打开网关，为 A 的飞牛账号生成关联码；回到 Memos 面板输入并点「Link」 | 状态变为「Linked to your fnOS account」；「Upload folder」显示 Ready（已在网关选过上传目录）；「Album source」显示 `fnOS photos index` |
| 1.5 | 在「Upload directory」填 `memos/2026`（可选，留空则用网关默认上传目录）并保存 | 保存成功；`GET /file/fnos/config` 返回 `"uploadPath":"memos/2026"`。填 `../x` 或 `/etc` 应被 400 拒绝 |
| 1.6 | 点「Save」保存存储设置 | 默认存储变为 fnOS NAS；`GET /v1/capabilities` 返回 `albums=configured`、`albumsSource=index`、`library/direct/durableDirect=true` |
| 1.7 | 切回「Local file system」并保存 | 保存成功，服务端默认存储回落 Local；再切回 fnOS NAS 仍可保存（来回切换不丢配置） |

核对命令（页面已登录时浏览器 DevTools → Network 过滤 `/file/fnos/`，或服务端日志）。

## 2. 上传直传（M3）

默认存储为 fnOS NAS 时执行。

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 2.1 | 新建备忘录，点「＋ → 附件」，选一个本地 PNG/TXT 上传 | 上传完成，附件出现在编辑器；**没有**额外的文件预览器或「收录状态」轮询条 |
| 2.2 | 在飞牛「文件管理器 → 网关默认上传目录 / 其下的 `memos/2026`」查看 | 出现该文件，命名带操作前缀；若 1.5 设了子目录，文件在子目录里。服务端数据目录 `tmp\fnos-memos\verify-*\data` 内**没有**新增文件字节 |
| 2.3 | 在测试 SQLite 中查该附件 | `storage_type=FNOS`、`length(blob)=0`、`length(reference)=64` |

```sql
SELECT a.id, a.storage_type, COALESCE(length(a.blob),0) AS blob_bytes,
       length(a.reference) AS ref_len, a.filename
FROM attachment a ORDER BY a.id DESC LIMIT 5;
```

## 3. 相册选图（附件模式）

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 3.1 | 新建备忘录，点「＋ → fnOS NAS」 | 直接出现相册网格；**没有**配对码输入框、上传按钮、文件预览器 |
| 3.2 | 切到「我的相册」→ 打开「Camera」→「下一页」 | 缩略图按时间倒序加载；翻页无重复；空相册标记为不可用 |
| 3.3 | 依次勾选两张图 → 「Add (2)」 | 两个附件按勾选顺序插入；正文不出现额外图片链接 |
| 3.4 | 保存后重新打开该备忘录 | 两张图正常显示（走 `/file/attachments/{uid}` 代理）；点击可预览原图 |
| 3.5 | 在飞牛照片目录核对文件数量 | 与操作前一致（只引用，不复制） |

## 4. 外链引用（本轮新功能）

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 4.1 | 新建备忘录，点「＋ → fnOS NAS」→ 选一张相册图片 → 切到「As external links」→「Add (1)」 | 正文插入一行 `![IMG_xxxx.jpg](http://192.168.5.194:18543/d/...)`；图片在编辑器里直接显示 |
| 4.2 | 浏览器 DevTools → Network 过滤 `18543` | 图片请求直接发往网关（`/d/...`，响应 200、`content-type: image/jpeg`），**不经过** Memos |
| 4.3 | 保存备忘录并刷新页面 | 图片仍然显示；链接没有 `exp`，即**永久有效**（签名写明的是无过期，不是 30 天） |
| 4.4 | 复制该链接到无痕窗口直接打开 | 能拿到图片。这正是「外链」的语义：链接可被任何持有者读取；不要把含外链的备忘录设为公开，除非愿意让图片一并公开 |
| 4.5 | 重启 Memos 后再次打开该备忘录 | 图片仍显示（链接与 Memos 进程无关，只与网关密钥文件 `direct.key` 有关） |
| 4.6 | 在终端验证响应头 | `curl -I http://192.168.5.194:18543/d/<token>` 返回 200，`Content-Type: image/jpeg`，图片大小与原图一致 |
| 4.7 | 切到「As external links」→ 点「Upload and insert link」→ 选一张**不在相册里**的本机图片 | 上传到 1.5 设置的目录；正文插入直链且图片直接显示。此时文件未被相册索引，直链按文件路径输出 |
| 4.8 | 把 4.7 的文件放进飞牛照片库扫描范围内的目录，等相册索引出现该照片（或在飞牛相册能搜到） | 同一条直链仍然有效，且开始按索引记录输出（`user_photo.id` + `uuid`）。删除照片后该链接 404 |

## 5. 权限与失效

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 5.1 | 在设置页点「Unlink」解除关联，再打开选择器 | 选择器提示「请先在 设置 → 存储 → fnOS NAS 关联账号」，不再发起列表请求 |
| 5.2 | 重新关联后，选一张已在相册中的图片生成外链；在飞牛把它移入回收站 | 刷新备忘录：该图 404；相册列表里也不再出现（回收站剔除） |
| 5.3 | 删除飞牛原图后重试同一外链 | 返回 404（网关按 `user_photo.id` + `uuid` 复核，找不到即失败） |
| 5.4 | 用另一个 Memos 账号（B）打开含外链的备忘录 | B 能看到图片（外链不经过 Memos 鉴权）。若需按人控权，用「附件模式」而非外链 |

## 6. 一键核对

```powershell
# 网关自检（飞牛终端）
/vol2/@appcenter/FnosPhotoGateway/gateway photos-check -uid 1000 -limit 3

# 能力探测（本机，需已登录会话的 Bearer）
curl -s -H "Authorization: Bearer <PAT>" http://127.0.0.1:8082/file/fnos/capabilities
# 期望：{"albums":"configured","albumsSource":"index","bound":true,"direct":true,"durableDirect":true,...}

# 外链可用性
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' 'http://192.168.5.194:18543/d/<token>'
```

## 7. 结果记录

| 编号 | 项目 | 结论（PASS / FAIL / 未执行） | 备注 |
| --- | --- | --- | --- |
| 1.1–1.7 | 存储设置、上传目录与一站式配对 |  |  |
| 2.1–2.3 | 上传直传与元数据 |  |  |
| 3.1–3.5 | 相册选图（附件模式） |  |  |
| 4.1–4.8 | 外链引用（相册索引 / 上传未索引 / 上传后索引） |  |  |
| 5.1–5.4 | 权限与失效 |  |  |

### 已知基线差异（与本轮改动无关）

- Windows 上 `pnpm test` 在 `tests/type-roles.test.ts`、`tests/icon-sizes.test.ts`、`tests/memo-body-compact.test.tsx`、`tests/memo-comment-section.test.tsx` 共 10 项失败，已在未改动的工作区复现，属路径与测试环境问题。
- `go test ./store/test` 在本机因 SQLite 临时文件句柄与 Docker 不可用而部分失败；定向包 `./server/api ./server/fileserver ./store ./provider/fnos` 全部通过。
- `pnpm lint` 在 Windows 有既有 CRLF 差异。

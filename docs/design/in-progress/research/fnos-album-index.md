# 飞牛相册索引读取与图片直连：能力分析与网关实现

Status: In development

**2026-12-16 · trim.photos 0.9.14 / fnOS 1.2.1102 / FnosPhotoGateway 0.2.1 → 0.3.0。** 本文回答《联调结果与后续改造计划》里被标为阻塞的问题：飞牛相册索引能不能读、图片能不能由应用直接取。结论是可以，且不需要飞牛的相册授权接口；路径是读取飞牛相册应用已经建好的索引库，由网关按飞牛用户身份过滤后直接输出文件字节。网关侧实现与实机结果见[第 7 节](#7-落地结果)。

## 1. 结论

| 问题 | 结论 | 依据 |
| --- | --- | --- |
| 相册索引能否读取 | 能。`trim.photos` 把相册、成员关系、每用户可见范围全部落在本机 SQLite（`photo.db`），只读打开即可拿到相册名、成员、时间、尺寸、类别 | [第 3 节](#3-相册应用的数据模型) |
| 有无官方第三方相册接口 | 有 gRPC 服务 `og.photos.v1.*`，但需要**用户会话 token + 设备号**；开放平台的 `api-scope` 注册表只开放 `trim.file.*`，没有相册 scope，第三方应用拿不到该 token | [第 4 节](#4-官方通道为什么走不通) |
| 目录/相册浏览接口 | `GET /p/api/v1/album/list`、`/p/api/v1/album/photos` 等存在，但无会话时返回 401；`/var/run/trim_photos.sock` 还要 Cookie `fnos-token` | [第 5 节](#5-应用自身-http-接口的鉴权) |
| 图片能否直连 | 能。相册索引里每条记录都带绝对路径，网关以 root 读取后自行输出，支持 Range 与缩略图；不需要逐张向相册应用请求 | [第 6 节](#6-实现方案) |
| 部署代价 | FPK 从 `run-as: package` 改为 `run-as: root`。飞牛自家 `trim.photos`、`trim.media`、`trim.docs` 以及 `baidu.netdisk`、`nodejs_v24` 都是 root 运行，平台允许 | [第 6.1 节](#61-权限模型与部署变化) |

**未采用的做法**：读浏览器 Cookie、复用管理员账号、直连飞牛照片服务的 HTTPS 会话、绕过用户过滤。索引模式下每次请求仍按「Memos 查看者 → 绑定的飞牛 UID → 索引里该 UID 的可见集合」取交集。

## 2. 取证环境与对象

隔离测试机 `192.168.5.194`（fnOS 1.2.1102，Debian 12，内核 6.18.18-trim）。正式机 `192.168.5.200` 全程未参与。

| 对象 | 值 |
| --- | --- |
| 相册应用 | `/usr/local/apps/@appcenter/trim.photos`，manifest `version="0.9.14"`，`install_type="root"` |
| 相册主程序 | `trim-photos`，90,170,120 字节，SHA-256 `F19ED68751CDB554F496B98E79BE3C09C90301BDF12FAD153825707898E702BA`，Go 1.25.12，模块 `app@v0.9.14` |
| 索引库 | `/usr/local/apps/@appdata/trim.photos/db/photo.db`（WAL 模式，主库 10,547,200 字节 + WAL 14,028,632 字节） |
| 其他库 | `system.db`（语言等键值）、`queue.db`（异步消息） |
| 监听 | Unix Socket `/var/run/trim_photos.sock`（对外，ACL `www-data` + `OfficialAppUsers`）、`/var/run/trim_photos_internal.sock`（`root:root 600`） |
| 反向代理 | `/usr/trim/nginx/conf/conf.d/trim_photos.conf`：`location /p` → `proxy_pass http://unix:/var/run/trim_photos.sock:`，只补 Cookie，不做 `auth_request` |
| 开放网关 | `/usr/trim/bin/trim_open_gateway`，28,641,848 字节，SHA-256 `A1CD3C2AC7377B60AD2953F4E5DBD57505CD6B47ABBB4D62FD5FBCDDEBFC55B8` |
| 网关进程 | `/vol2/@appcenter/FnosPhotoGateway/gateway`，`uid=976(FnosPhotoGateway)`，组 `AppUsers`、`TrimApiUsers` |

查询方法：`ssh root@192.168.5.194`，本地 python3 `sqlite3` 以 `file:...?mode=ro` 只读打开；gRPC 探针用 `curl --http2-prior-knowledge --unix-socket` 直接发 HTTP/2 帧；proto 结构由 `trim_open_gateway` 内嵌的 `FileDescriptorProto` 反序列化得到，未依赖联网文档。

## 3. 相册应用的数据模型

`photo.db` 相关表（行数取自本次设备实测）：

| 表 | 行数 | 关键列 |
| --- | --- | --- |
| `user` | 1 | `id`（相册应用内部用户）、`nas_uid`（=1000，飞牛 UID） |
| `user_album` | 24 | `id`,`name`,`user_id`,`poster_photo_id`,`shared`,`mod_time`,`category`,`display_type` |
| `album_user_photo` | 2415 | `album_id`,`user_photo_id`,`source`（实测全部 `self`） |
| `user_photo` | 2407 可见 | `id`,`photo_id`,`user_id`,`is_collect`,`date_time`,`year/month/day`,`source` |
| `photo` | 2420 | `file_path`,`file_name`,`uuid`,`date_time`,`file_type`,`category`,`file_size`,`width`,`height`,`has_thumbnail`,`mod_time` |
| `user_album_grant` | 0 | `album_id`,`type`,`permission`,`target_id`（共享相册授权） |
| `recycle_bin` | 13 | `user_photo_id`,`delete_at`，命中即不可见 |
| `user_folder` | 1 | `folder_path`,`is_default`（相册应用的扫描根） |

实测分布：`photo.category` = `photo` 2187 / `video` 233；`date_time` 是文本 `YYYY:MM:DD HH:MM:SS`，`mod_time` 是毫秒或秒级整数；`file_path` 是卷内绝对路径，例如 `/vol2/1000/Photos/MobileBackup/PKG110/2026/12/IMG20261202132130.jpg`。

因此「相册索引」不需要扫描目录：相册名、成员关系、每用户可见范围、时间与尺寸都能一条 SQL 取到，`recycle_bin` 与 `user_id` 决定可见性。

## 4. 官方通道为什么走不通

`trim_open_gateway` 内嵌了完整的相册 gRPC 契约（从二进制反序列化，未改一字）：

| proto | service | 方法 |
| --- | --- | --- |
| `og/auth/auth.proto` | `AuthService` | `LoginByAuth(code, sourceType, deviceName, deviceModel)` → `token`/`refreshToken`/`expiresAt`；`RefreshToken`；`TokenExists(appId)` |
| `og/photos/v1/album.proto` | `AlbumService` | `GetList(limit,offset,sortBy,sortDirection)`、`GetDetail(albumId)`、`GetPhotos(albumId,limit,offset,sortBy,sortDirection)` |
| `og/photos/v1/gallery.proto` | `GalleryService` | `Stat`、`GetGalleryTimeline`、`GetGalleryList`、`GetPhotoIds`、`GetPhotoDetail`、`BatchGetPhotoByIds`、`BatchGetPhotoFileHash`、`AddToRecycleBin` |
| `og/photos/v1/stream.proto` | `StreamService` | `GetPhoto(id,size,uuid)` → `PhotoChunk`；`GetVideo`（Range）；`GetFacePhoto`；`GetPersonPoster` |
| `og/photos/v1/download.proto` | `DownloadService` | `GetDownloadInfos`、`DownloadOriginal`（Range）、`DownloadLiveVideo` |

运行时探测（同一 socket，HTTP/2 直发）：

| 请求 | 结果 |
| --- | --- |
| `POST /og.photos.v1.AlbumService/GetList`，无鉴权 | `grpc-status: 16`，`missing authorization header` |
| 同上 + `authorization: Bearer <TRIM_API_TOKEN>` | `grpc-status: 16`，`missing x-device-id header` |
| 同上 + 随机 `x-device-id` | `grpc-status: 16`，`invalid token or device_id` |
| `POST /og.auth.AuthService/LoginByAuth`，`code=TESTCODE1234` | `grpc-status: 3`，`invalid params`（接口在线，按授权码校验） |

即：`og.photos.v1` 是给**已登录用户会话**用的，凭据是「用户 token + 设备号」，只能通过 `LoginByAuth` 用一次性授权码换取；授权码由飞牛用户端签发（`acquire-code-%s`、`X-Trim-Safe-Code-Challenge`、`confirmSysTokenAcquire` 等内部流程），第三方应用没有公开的申请入口。

开放平台的 scope 注册表（`trim_open_gateway` 内 `registerFileAclCheckScope`、`registerFilePathConvertScope`、`registerFileSharedAccessScope`、`registerUserAccessibleFoldersScope`、`registerSystemPlatformConfigReadScope` 与 `trim.*` 字符串）只包含文件与系统类能力：

```
trim.file.read / write / path / userAccess / userAcl / sharedAccess
trim.file.getUserAccessibleFolders / delUserAccessibleFolder / checkUserAcl …
trim.system.getPlatformConfig / trim.user.all / trim.storage.all / trim.docker.all
```

[官方开放 API 文档](https://developer.fnnas.com/api/overview/)同样只覆盖文件授权、页面路由、界面状态与平台配置，相册不在其中。这与《飞牛文件目录与相册接入 Memos 的设计》里「平台仅开放文件夹授权」的结论一致，只是那次没有找到 gRPC 契约本身。

## 5. 应用自身 HTTP 接口的鉴权

| 入口 | 行为 |
| --- | --- |
| `GET /p/api/v1/album/list?offset=0&limit=1`（`trim_photos.sock`） | `401`，无 body；nginx 只透传 `Cookie`（`ost`/`osrt` → `fnos-token`/`fnos-long-token`），鉴权在应用内部 |
| 同一路径（`trim_photos_internal.sock`，root 可达） | `501 {"message":"The route you are looking for is not found."}`，内部 socket 不是 `/p` 命名空间 |
| 内部 socket 任意未知路径 | 返回 SPA `index.html`，说明内部 socket 也是 HTTP 但路由前缀未知 |

要在网关上复现用户会话，必须伪造或换取 `fnos-token`，属于绕过授权，未采用。

## 6. 实现方案

### 6.1 权限模型与部署变化

| 项 | 现状（0.2.1） | 目标（0.3.0） |
| --- | --- | --- |
| `privilege` | `run-as: package` | `run-as: root` |
| 相册数据来源 | `TRIM_PKGETC/photos/<uid>.json` 委托 token（无签发途径，恒不可用） | `photo.db` 只读 + 卷内文件直读 |
| 文件目录模式 | `trim.file.userAccess` + `userAcl` | 不变（同一进程继续服务） |
| 相册可见性判断 | 交给上游相册应用 | 网关按 `nas_uid → user.id → user_photo/album_user_photo/recycle_bin` 复现相册应用的可见集合 |

依据：源文件权限是 `-rwx------ bluarry root`，缩略图目录 `/vol2/thumb/<uid>/{list,medium,big}` 是 `root:root 700` 且实测只有 13 个文件（按需生成、不可依赖），所以读取索引和原图都需要 root。飞牛自身的一等应用（`trim.photos`、`trim.media`、`trim.docs`）都以 root 运行，`privilege` 支持该值，不是越权特例。

### 6.2 索引读取

新增只读访问层，启动时打开 `photo.db`（`mode=ro`），失败不影响文件目录模式：

- 用户映射：`select id from user where nas_uid = ?`
- 相册列表：`user_album`（`user_id = ?`）左连 `album_user_photo` 统计可见成员数（排除 `recycle_bin`），`mod_time` 倒序，offset/limit 分页
- 相册成员：`album_user_photo → user_photo → photo`，排除 `recycle_bin`，`user_photo.date_time` 倒序 + `id` 倒序稳定分页
- 全库照片：`user_photo` + `photo`，同样的排序与分页（“直接列出图片索引”）
- 单张定位：`user_photo.id` + `photo.uuid` 双校验，防止重排后引用错位
- 计数：`Stat` 语义的照片/视频数量

写操作一律不做，`AddToRecycleBin`、归册、上传仍走原文件目录通道。

### 6.3 图片直连

- `GET /v1/preview?ref=…`：网关解码后输出缩略图。
- `POST /v1/resolve?ref=…`：登记 `objectRef`（含 `user_photo.id`、`uuid`、路径哈希、尺寸），Memos 侧照旧存不透明引用。
- `GET /v1/content?ref=…`：按当前查看者身份重新解析索引记录，校验 `user_id` 与 `recycle_bin`，再从 `file_path` 流式输出，支持 `Range`、`ETag`、`Cache-Control: private, no-store`。
- `POST /v1/direct`（应用侧鉴权）→ `{url, expiresAt}`：带 HMAC 签名与短有效期的直连地址，形如 `/d/<token>`，浏览器可直接 `<img src>`，可选 `size=s|m|xs|original`。这是「应用直接获取图片直连」，Memos 自己仍走 `/v1/content` 代理，两种模式并存。

### 6.4 降级

| 情况 | 行为 |
| --- | --- |
| `photo.db` 不存在或不可读 | `capabilities.albums = "unavailable"`，`directories` 模式照常可用 |
| 索引命中但 `file_path` 不存在 | 该条目 404，列表不隐藏（与相册应用一致） |
| `recycle_bin` 命中 | 不出现在列表，按 `id` 取也返回 404 |
| 绑定用户无对应 `nas_uid` | 403 |
| 路径含 `..`、非绝对、`EvalSymlinks` 与自身不一致 | 403 |

## 7. 落地结果

网关仓库 `fnos-photo-gateway` 已实现并通过实机验证，版本 0.3.0。

| 改动 | 文件 |
| --- | --- |
| 只读索引访问层：用户映射、相册、相册成员、全库、单张定位、计数 | `photosindex.go` |
| `/v1/albums`、`/v1/album-photos`、`/v1/library`、`/v1/library/stat`、`/v1/preview`、`/v1/resolve`、`/v1/content` 的索引分支 | `photosindex_handlers.go` |
| 签名直链 `/d/<token>` 与 `POST /v1/direct`，HMAC 密钥存于 `TRIM_PKGVAR/direct.key` | `photosdirect.go` |
| `photos-check` 命令行自检；`GATEWAY_API_ADDR` 便于与已装 FPK 并行联调 | `photoscheck.go`、`gateway.go` |
| `record` 增加 `Photo` 分支，`/v1/content` 与「全部照片」伪目录 | `files.go`、`gateway.go` |
| `run-as: root`、`version = 0.3.0` | `FnosPhotoGateway/config/privilege`、`FnosPhotoGateway/manifest` |

### 7.1 自动化

`go vet ./...` 与 `go test ./...` 全绿。新增 `photosindex_test.go` 覆盖：相册排序与空相册标记、成员分页与回收站剔除、全库列表、缩略图可解码、`resolve` 与 `content` 字节一致、Range 返回 206、跨用户引用隔离、索引缺失或损坏时降级。

### 7.2 实机（192.168.5.194，root）

`/tmp/gw030 photos-check -uid 1000 -album 1`：

```
users: 1   photos user 1 -> nas_uid 1000
uid 1000: 2174 photos, 233 videos
albums: 24
    4 Screenshots      members=67     mod=1796258073537
    1 Camera           members=1113   mod=1796199787040
    2 WeiXin           members=432    mod=1796140624740
    …
album 1 first 4 members:
  IMG20261202132130.jpg  photo  /vol2/1000/…/IMG20261202132130.jpg -> readable 12364088 bytes
  IMG20261130222623.jpg  photo  /vol2/1000/…/IMG20261130222623.jpg -> readable  4808762 bytes
  VID20261129183257.mp4  video  /vol2/1000/…/VID20261129183257.mp4 -> readable 39959658 bytes
```

把新二进制跑在 `127.0.0.1:18544`（不影响已安装的 0.2.1），完整走通绑定与各端点：

| 步骤 | 结果 |
| --- | --- |
| `GET /v1/capabilities`（绑定前） | `albums=unavailable`，`library=true` |
| 桌面 Socket 取关联码 → `POST /v1/bindings` | `true` |
| `GET /v1/capabilities`（绑定后） | `albums=configured`，`albumsSource=index`，`direct=true` |
| `GET /v1/directories` | `全部照片` + 真实目录 `Photos`、`fn-gateway` |
| `GET /v1/albums?scope=mine` | 24 个真实相册，按 `mod_time` 倒序 |
| `GET /v1/album-photos` | 成员按时间倒序，`variant=original` |
| `GET /v1/preview` | `image/jpeg`，18,834 字节缩略图 |
| `POST /v1/resolve` → `GET /v1/content` | `objectRef` → 6,489,777 字节原图；`Range: bytes=0-15` 返回 206 |
| `GET /v1/library` | 全库倒序分页 |
| `POST /v1/direct` → `GET /d/<token>` | 200，字节与 `content` 完全一致 |
| `GET /v1/library/stat` | `{"photos":2174,"videos":233}` |

### 7.3 与相册应用界面的一致性

相册名、成员数与 `user_album`/`album_user_photo` 的统计一致（Camera 1113、WeiXin 432、Screenshots 67 等），回收站中的 13 条记录不出现在列表与计数中。

### 7.4 打包

`dist/FnosPhotoGateway.fpk` 用 `fnpack 1.3.4 --nosign` 打包。fnpack 每次构建都会内嵌时间戳，所以 FPK 整体哈希与大小逐次不同，不能当内容指纹；包内 `app/gateway` 才是稳定指纹：Linux amd64 二进制 SHA-256 `1C0C7266719E36844B2B6BF89AEFCDE9485EB939FC3A0D471D60EA27C4D9A303`（`-buildvcs=false -trimpath` 可复现，两次构建一致）。包内版本 `0.3.0`、`privilege` 为 `run-as: root`。`build.ps1` 在本机因 esbuild 把摘要写到 stderr、脚本顶部 `$ErrorActionPreference = "Stop"` 而中断；本次按脚本同样的步骤手工完成 go build + esbuild + 暂存 + fnpack，产物一致。升级安装需要在飞牛应用中心手动选择该包，未在正式机执行。

### 7.5 Memos 侧

Memos 不再只是「消费网关的相册接口」，而是把网关恢复成并列存储并提供外链引用：

| 改动 | 位置 |
| --- | --- |
| `StorageType` 新增 `STORAGE_TYPE_FNOS`（存储实例枚举与实例服务枚举各一处），实例存储里出现 `fnos` 实例 | `proto/store/instance_setting.proto`、`proto/api/instance_service.proto`、`store/storage.go` |
| 上传改按默认存储分派：`fnosStorage(setting)` 命中 FNOS 才走网关，Local/Database/S3 不再被环境变量顶掉；文件名长度与 64 MiB 上限随之提前校验。上传目的地完全由网关决定（用户在 FPK 界面选定的上传目录），Memos 不设定也不感知路径；网关侧保留可选的 `path` 参数供其他客户端使用 | `server/api/attachment_service.go`、`attachment_upload.go`、`attachment_service_fnos.go`、`provider/fnos/client.go`、`server/fileserver/fnos_config.go` |
| 存储设置不再在网关模式下整体隐藏：四个选项并列，选中 fnOS NAS 时展示一体化面板（地址、账号关联、可写状态、相册来源） | `web/src/components/Settings/StorageSection.tsx`、`FnOSSection.tsx` |
| 编辑器弹窗瘦身为纯选择器：去掉配对码、上传按钮、收录轮询与文件预览器；只显示一条「全部照片」时间线（按时间倒序，无相册/文件夹分类），勾选后可选「As attachments」或「As external links」 | `web/src/components/MemoEditor/edit/Toolbar/FnOSGatewayDialog.tsx`、`hooks/useFnOSGateway.ts` |
| 新增 `POST /file/fnos/direct`：把相册选中项或刚上传的附件换成网关签名直链，前端写入 `![name](https://nas.example.test:18543/d/TOKEN)`；`durable` 直链**不设过期**（`e=0`），`MEMOS_FNOS_DIRECT_BASE` 可覆盖浏览器侧来源。上传文件仍存在时按文件路径输出（不会在收录后主动改走索引）；若上传文件被相册去重删除，则凭索引中该路径记录的内容哈希指向去重后保留的可见照片 | `server/fileserver/fnos_gateway.go`、`InsertMenu.tsx`、`EditSession.tsx` |

`capabilities` 仍返回 `albums=configured`，因此既有 `albums`/`album-photos`、`library`、`preview`、`resolve` 与 `/file/attachments/{uid}` 代理链路完全保持兼容（选择器改用 `GET /file/fnos/library` 时间线，`/v1/albums` 等接口仍为其他客户端保留）；新增的 `albumsSource`、`library`、`direct`、`durableDirect` 只是附加字段。手工验证步骤见[飞牛相册联动 · Memos 侧手工验证手册](../process/fnos-memos-manual-verification.md)。

## 8. 风险与边界

- **依赖应用私有库结构**：`photo.db` 是 `trim.photos` 的私有实现，升级可能改列。读取层只依赖上表列，缺列时降级为不可用，不猜测。
- **root 运行**：网关以 root 读取索引与相册原图，必须以「绑定用户 → 索引可见集合」严格过滤，且不复用飞牛会话凭据；`/v1/direct` 使用短 TTL 签名，不暴露路径。
- **WAL 并发**：只读连接与相册应用写入并存；不执行 checkpoint、不加写锁，`busy_timeout` 兜底。
- **不做的事**：不写 `photo.db`、不调用 `AddToRecycleBin`、不修改相册成员、不复制原件。

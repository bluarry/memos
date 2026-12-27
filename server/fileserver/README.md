# Fileserver Package

The `fileserver` package serves attachments and avatars over HTTP with support for range requests
([RFC 9110 §14](https://www.rfc-editor.org/rfc/rfc9110#section-14)). It also exposes the fnOS picker and gateway configuration under `/file/fnos`.

## Endpoints

```text
GET /file/attachments/:uid[/:filename]   # attachment binary
    ?thumbnail=true                      # JPEG thumbnail for supported image types
    ?motion=true                         # embedded motion-photo video clip
    ?share_token={uid}                   # access via a memo share link
GET /file/users/:identifier/avatar       # user avatar (by username)
GET /file/users/:identifier/export       # Memos export file of that user (administrators only; HEAD = preflight)
```

## Authentication

Handled by `server/auth` (see [authenticator.go](../auth/authenticator.go) and [token.go](../auth/token.go) for the constants and token formats). Priority: `Authorization: Bearer` header (access token or personal access token) first, then the refresh token cookie. See `getCurrentUser` in [fileserver.go](fileserver.go).

## Authorization

Attachment access follows memo visibility, evaluated by `core/access.CheckMemoReadContext`:

- Public memo: no auth required (when the instance allows anonymous access)
- Protected memo: any authenticated user
- Private memo: creator only
- Valid `share_token`: grants access to that memo's attachments
- Unlinked attachment (no memo): creator or admin only

An `FNOS` attachment also requires an active, signed-in Memos viewer. For a normal public, protected, or Space-audience
memo, an authorized viewer can read the attached object without a gateway binding. The attachment creator must still
have a valid binding and access to the source. Private or archived memos and unlinked attachments still use the
viewer's own binding and source access. A share link alone cannot grant access to the file. This applies to thumbnails too.

Avatars are public on instances that allow anonymous access; private instances require authentication.

The export route requires an instance administrator and may name any user. It streams the ZIP as `core/memoexport`
writes it, admits one export at a time (a second request gets `429`), and charges the caller's `archive_user` budget.
`HEAD` runs the same checks and answers with the headers alone. The archive itself is assembled by `server/api`, which
the server injects as `MemoExporter`; without it the route answers `404`.

## fnOS Photos

### FPK gateway 0.3.0 · validated on an isolated device

Use the Memos build containing [the gateway routes](fnos_gateway.go) with the separate native
`FnosPhotoGateway` FPK. The gateway reads the fnOS photos index and serves album, library and image requests;
Memos keeps attachment metadata, references and, for external links, the gateway URL in the memo body.
Integration tests cover both transports; the index path was validated against fnOS 1.2.1102 with trim.photos 0.9.14.
Real file permissions, album membership and uploads still belong on an isolated device. Keep production out of these tests.

#### Connect over LAN HTTP

On the isolated fnOS host, set up `TRIM_PKGETC/http.keys` with a random 32-byte key per application
in hexadecimal. Restart the FPK to enable HTTP on port 18543. Set `MEMOS_FNOS_GATEWAY_HTTP_KEY` to
the matching key in the Memos process. As a Memos administrator, save `http://<private-IP>:18543/` in **fnOS Gateway URL**.
Each user can then enter their one-time code in the editor's fnOS picker.
Keys and attachments travel in plaintext.
See the [acceptance instructions](../../docs/design/in-progress/process/acceptance-explore-fnos.md#2-连接隔离飞牛验证目录选图和上传).

#### Connect over mutual TLS

1. On the isolated fnOS host, provision `server.crt`, `server.key` and `clients.crt` in the FPK's `TRIM_PKGETC`.
   The last file contains the CA for trusted application clients. Use a separate client identity for each application.
2. Mount the Memos client certificate directory read-only into the test container. Set `MEMOS_FNOS_GATEWAY_TLS` to its
   **in-container directory** containing `client.crt`, `client.key` and `server-ca.crt`. Restart Memos. This selects the
   gateway for **all new managed attachments**, including ordinary files and comment attachments. The gateway uses
   TLS 1.3. Memos needs no NAS photo mount, CLI profile or WebDAV account in this mode.
3. As a Memos administrator, open **Settings → Storage → fnOS NAS** and save the gateway's HTTPS root in
   **fnOS Gateway URL**, for example `https://gateway.lab.example.test:18543/`. The host must match the server
   certificate. Memos saves the URL in `{data_dir}/fnos-gateway-url` and appends `/v1/` itself.
4. As the fnOS user, open the FPK on the desktop, authorize personal directories and choose the default upload
   directory. Generate a single-use code and enter it within three minutes in the editor's fnOS picker.
   Each application account pairs independently. The Memos backend derives `X-App-Subject` from the authenticated user.

#### Check the connection and the source

| Memos endpoint under `/file/fnos` | What to verify |
| --- | --- |
| `GET status` | `"gateway"` identifies the selected Memos mode. This call makes no network request to the FPK. |
| `GET capabilities` | A successful response checks the connection. Look for `bound` and `writable` separately. |
| `POST bindings`, `DELETE bindings/current` | Pair with a single-use code or remove the current application's account binding. |
| `GET directories`, `GET photos` | Browse the authorized folders, the whole library and their direct image files. Directory access can work independently of Photos. |
| `GET albums`, `GET album-photos` | Verify a known personal or shared album against the native Photos UI, including a member outside the authorized folders. |
| `GET preview`, `POST resolve` | Preview a selection, then recheck access and register the available original or preview as an attachment reference. |
| `POST direct` | Sign a gateway URL for one selection, so the memo can embed the picture as an external link instead of an attachment. `MEMOS_FNOS_DIRECT_BASE` overrides the origin used in that URL. |
| `GET catalog`, `POST catalog` | GET checks status. POST can initiate an authorized album addition. File storage, indexing and confirmed membership are separate results. |

`albums=configured` with `albumsSource=index` means the gateway reads the fnOS photos index for this user;
`albumsSource=delegated` means a per-user Photos delegation file is in use. `albums=unavailable` leaves folder
browsing available to bound users. fnOS exposes no third-party album scope: its gRPC photo services need a user
session token and device id, so the index is the supported source. Treat a refusal as a permission failure and do not
substitute browser sessions or a shared administrator.

#### Storage and delivery

Memos stores the `FNOS` storage type, an opaque reference and attachment metadata. The `fnos` storage instance is one
entry in the storage registry; uploads follow the default storage like any other backend. Uploads can pass through memory for
media processing. The gateway publishes the file in the user's default directory. The file limit is 64 MiB, subject
to the instance's lower limits and quotas. A failed gateway operation does not fall back to database, local or S3
storage. Existing attachments keep their recorded storage type.

After the memo permission check, [the gateway handler](fnos_gateway.go) reads only the stored object, using the
attachment creator's binding for published attachments as described above. Browsing, previewing picker selections,
and uploading still use the current user's binding.
It forwards range requests, uses gateway thumbnails and sets `Cache-Control: private, no-store` and
`X-FnOS-Storage: 1`. The normal thumbnail cache and motion clip extraction below do not apply. Revocation or file
changes can invalidate an existing reference. Deleting a Memos attachment leaves the source file in place.
Keep the gateway mappings, application identity and source directories with the Memos backup.

See the [integration design](../../docs/design/in-progress/dev/fnos-photo-picker.md),
[validation follow-up](../../docs/design/in-progress/dev/fnos-validation-followup.md) and
[validation plan](../../docs/design/in-progress/process/fnos-photo-validation.md) for the local checks and outstanding device tests.

### Legacy integrations

The [route selector](fnos_config.go) checks these integrations only when `MEMOS_FNOS_GATEWAY_TLS` is unset or empty.
They copy files into drafts and cannot validate the FPK's named album support. Disabling the gateway also interrupts
access to existing `FNOS` references.

<details>
<summary>Mounted folder and CLI configuration</summary>

For a Memos container on fnOS, bind-mount a folder included in the Photos scan list into the container. Use a read-only
mount such as `/nas-photos`. FnOS Photos search supplies the photo IDs and file paths. Memos reads the original bytes from
the mount and uses the normal attachment workflow when the memo is saved.

The container's runtime UID and GID need read access to the photo files and traversal access to their directories. Verify
both using the runtime account. If you configure a different container user, make its Memos data volume writable by that
account before starting the container.

| Variable | Value |
| --- | --- |
| `MEMOS_FNOS_PHOTO_ROOT` | Exact fnOS path of the mounted scan folder, for example `/vol1/1000/Photos` |
| `MEMOS_FNOS_PHOTO_MOUNT` | Absolute path of that directory in the Memos container, for example `/nas-photos` |
| `MEMOS_FNOS_UPLOAD_DIR` | Optional existing subdirectory relative to the photo mount, for example `Memos`. Leave unset for read-only access |
| `MEMOS_FNOS_CLI_PATH` | Absolute path to the native `fnos-cli` executable in the Memos container |
| `MEMOS_FNOS_CLI_PROFILE` | Profile authorized for Photos on this NAS, default `memos` |
| `MEMOS_FNOS_MEMOS_USER_ID` | Optional Memos user ID. Instance administrators have access by default |
| `MEMOS_FNOS_TLS_INSECURE` | Set to `true` to allow the CLI to connect to a trusted NAS with a self-signed certificate |

Use a runtime compatible with the official CLI executable. Authorize the CLI profile in the Memos runtime under the Memos
process user so it can use its own session storage. For an isolated test container, the CLI documents file-backed session
storage as an option. In **Settings → Storage → fnOS NAS**, save the management URL, for example
`https://nas.example.test:5667/`. **＋ → fnOS NAS** opens the mounted scan folder. Search uses the native Photos catalogue
and shows up to 200 matching images from the configured folder. The picker supports JPEG, PNG, GIF, WebP, HEIC, HEIF and
AVIF originals up to 32 MiB. Preview of HEIC and HEIF depends on browser support.

To enable **Upload file**, additionally bind-mount the dedicated NAS subdirectory read-write at its matching path inside
the photo mount, for example `/nas-photos/Memos`, and set `MEMOS_FNOS_UPLOAD_DIR=Memos`. Give the container user write
access to that subdirectory. Every upload goes to this destination, regardless of the folder open in the picker. Memos
saves the original with a content hash in its filename and attaches a copy to the draft. The photo appears in the picker
by folder immediately and in the fnOS Photos catalogue after the NAS indexes it.

</details>

<details>
<summary>WebDAV directory configuration</summary>

In fnOS, enable WebDAV under **Settings → File Sharing Protocols**. Give a dedicated NAS user read and write access to a
folder included in fnOS Photos' scan folders. Set the following environment variables and restart Memos.

| Variable | Value |
| --- | --- |
| `MEMOS_FNOS_WEBDAV_USERNAME` | The dedicated fnOS user |
| `MEMOS_FNOS_WEBDAV_PASSWORD` | The dedicated fnOS user's password |
| `MEMOS_FNOS_MEMOS_USER_ID` | Optional numeric `id` from the Memos `user` table. When set, this account alone can browse and upload. By default, instance administrators can browse and upload. |

In Memos, an administrator opens **Settings → Storage → fnOS NAS** and saves the **WebDAV URL** of the scan folder, such
as `https://nas.example.test:5006/Photos/Memos/`. Use the port and path shown by the NAS WebDAV service. Memos stores the
address in `fnos-webdav-url` in its data directory and applies changes when saved. Clear the field to disable the editor
entry. Keep the NAS password in the deployment environment and give the account access only to the needed folders.

The WebDAV server must support listing folders with `PROPFIND`, writing files with `PUT`, and moving temporary uploads
into place with `MOVE`. Memos uses the host's certificate trust for HTTPS.

The configured Memos account sees **＋ → fnOS NAS** in the editor. It can browse the scan folder and subfolders, preview a
photo, and add a copy to the draft. **Upload file** first stores the image in the current NAS folder and then adds a copy to
the draft. NAS filenames include a content hash suffix so the same upload can be retried. Save the memo to keep its Memos
attachment, and manage the NAS copy from fnOS. New files appear in fnOS Photos after the folder is
scanned. The picker uses the directory layout and supports JPEG, PNG, GIF and WebP files up to 32 MiB.

</details>

## Serving behavior

- **Video/audio** are streamed with range-request support (`http.ServeContent` for local and database storage); S3-backed media is proxied with ranged `GetObject` requests.
- **Thumbnails** are generated at max 600px, cached in `{data_dir}/.thumbnail_cache/`, with a semaphore capping concurrent generation. Images with HDR/wide-gamut metadata are served as originals, since re-encoding would strip it.
- **Motion photos** have their embedded video extracted and cached in `{data_dir}/.motion_cache/`.
- **XSS prevention**: script-capable MIME types are rewritten to `application/octet-stream`, non-media files get `Content-Disposition: attachment`, and all responses carry `X-Content-Type-Options: nosniff` plus a restrictive `Content-Security-Policy`.
- **Caching**: public attachments get `public, no-cache`; private ones `private, no-store`; avatars and thumbnails `public, max-age=3600`.

## Testing

The [fnOS attachment lifecycle test](fnos_gateway_test.go) uses a simulated gateway. Cross-repository tests and
the criteria for real album access are listed in the [validation plan](../../docs/design/in-progress/process/fnos-photo-validation.md).

Unit tests live in [fileserver_test.go](fileserver_test.go), covering permission checks, streaming, thumbnails, and metadata detection. Manual checks:

```bash
curl "http://localhost:8081/file/attachments/{uid}/file.jpg"
curl -H "Range: bytes=0-999" "http://localhost:8081/file/attachments/{uid}/video.mp4"
```

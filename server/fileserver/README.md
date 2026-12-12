# Fileserver Package

The `fileserver` package serves binary content (attachments, avatars) over plain HTTP instead of gRPC, so that HTTP range requests work — required for Safari video/audio playback ([RFC 9110 §14](https://www.rfc-editor.org/rfc/rfc9110#section-14)). Metadata stays on the gRPC API; only bytes are served here.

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

Avatars are public on instances that allow anonymous access; private instances require authentication.

The export route requires an instance administrator and may name any user. It streams the ZIP as `core/memoexport`
writes it, admits one export at a time (a second request gets `429`), and charges the caller's `archive_user` budget.
`HEAD` runs the same checks and answers with the headers alone. The archive itself is assembled by `server/api`, which
the server injects as `MemoExporter`; without it the route answers `404`.

## fnOS Photos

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

### WebDAV directory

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

## Serving behavior

- **Video/audio** are streamed with range-request support (`http.ServeContent` for local and database storage); S3-backed media is proxied with ranged `GetObject` requests.
- **Thumbnails** are generated at max 600px, cached in `{data_dir}/.thumbnail_cache/`, with a semaphore capping concurrent generation. Images with HDR/wide-gamut metadata are served as originals, since re-encoding would strip it.
- **Motion photos** have their embedded video extracted and cached in `{data_dir}/.motion_cache/`.
- **XSS prevention**: script-capable MIME types are rewritten to `application/octet-stream`, non-media files get `Content-Disposition: attachment`, and all responses carry `X-Content-Type-Options: nosniff` plus a restrictive `Content-Security-Policy`.
- **Caching**: public attachments get `public, no-cache`; private ones `private, no-store`; avatars and thumbnails `public, max-age=3600`.

## Testing

Unit tests live in [fileserver_test.go](fileserver_test.go), covering permission checks, streaming, thumbnails, and metadata detection. Manual checks:

```bash
curl "http://localhost:8081/file/attachments/{uid}/file.jpg"
curl -H "Range: bytes=0-999" "http://localhost:8081/file/attachments/{uid}/video.mp4"
```

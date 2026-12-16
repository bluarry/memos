# provider

Backends that Memos contacts on behalf of an instance. Most use instance settings.
The fnOS gateway uses an administrator-configured address and either a LAN HTTP application key or a client certificate directory.

| Package | Backend |
| --- | --- |
| `ai/` | AI provider configuration, connection testing, tag suggestions and audio transcription (OpenAI, Gemini) |
| [`fnos/`](fnos/client.go) | Mutual TLS client for the native fnOS FPK gateway. Directory access and Photos authorization are verified separately. |
| `idp/` | identity providers for SSO (OAuth2) |
| `storage/` | attachment object storage (local disk, S3) |

Set `MEMOS_FNOS_GATEWAY_HTTP_KEY` for LAN HTTP or `MEMOS_FNOS_GATEWAY_TLS` to the Memos client certificate directory
to select the gateway for all new managed
attachments. The [fileserver guide](../server/fileserver/README.md#fnos-photos) covers pairing, storage and
the pending device checks. Real named album access still needs a supported user delegation from fnOS.

Layering: `provider` may import `proto/gen` and `internal`. It must not import
`store`, `core`, or `server`; `store` resolves the configured provider and hands
it to callers.

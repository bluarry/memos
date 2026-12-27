English · [简体中文](README.md)

> Featured upstream sponsor · [CodeRabbit](https://coderabbit.link/usememos).

<h1 id="memos">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/brand/lockup-on-dark.svg" />
    <img src="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/brand/lockup.svg" alt="Memos" width="220" />
  </picture>
</h1>

### Simple note-taking for your everyday thoughts.

Memos is an open-source, self-hosted note-taking app that brings your everyday thoughts together in a personal timeline. Your data stays yours, and you choose what to keep private or share.

This repository is a fork of [Memos](https://github.com/usememos/memos). It adds fnOS NAS integration, an Explore feed with bookmarks, and a Moments theme.

[Fork changes](#changes-in-this-fork) · [Install this fork](#quick-start) · [Official demo](https://demo.usememos.com) · [Official docs](https://usememos.com/docs)

[![Upstream Docker pulls](https://img.shields.io/docker/pulls/neosmemo/memos?style=flat-square&logo=docker&label=Upstream%20pulls)](https://hub.docker.com/r/neosmemo/memos)
[![Upstream release](https://img.shields.io/github/v/release/usememos/memos?style=flat-square&label=Upstream%20release)](https://github.com/usememos/memos/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/previews/timeline-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/previews/timeline-light.png" />
  <img src="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/previews/timeline-light.png" alt="The upstream Memos timeline with a memo composer and recent memos" />
</picture>

## Changes in this fork

- **fnOS NAS integration.** Link your fnOS account and browse your photo library in the editor, with more photos loading as you scroll. Insert photos as attachments or external links. You can also use fnOS as the default storage for uploads. [Gateway setup](#fnos-nas-integration)
- **Explore feed.** Browse public or site-visible memos according to your access, comment and reply with attachments, and see who liked a memo. [Explore guide](docs/design/in-progress/dev/explore-feed.md)
- **Private bookmarks.** Search your bookmarks and revisit the text saved at the time of bookmarking, even if the original is later made private or deleted. Attachments stay in their original storage and retain their existing permissions. [Bookmark behavior](docs/design/in-progress/dev/explore-feed.md#实现与数据边界)
- **Moments theme and editor controls.** Moments is the default theme and uses a palette inspired by WeChat Moments. Light, dark, paper, and system options are also available. The editor toolbar has a dedicated focus-mode button. [Themes](web/src/themes/README.md)
- **Docker builds and local tests.** GitHub Actions builds Linux amd64 and arm64 images, publishes them to GHCR, and provides offline archives. The default Go store suite uses SQLite and runs without Docker. [Build workflow](.github/workflows/build-docker-image.yml) · [Store tests](store/test/README.md)

## About Memos

Memos is an open-source, self-hosted note-taking app for your everyday thoughts.

- **Everyday writing.** A single sentence can be a whole memo, or you can take your time with a longer entry, using Markdown to give your words more structure.
- **A personal timeline.** Each memo stays with the day you wrote it, bringing your thoughts together in a timeline you can look back through. Tags connect related thoughts across those days, making it easy to pick up a topic again or find something you remember writing.
- **Your own data.** Your record lives on your own server, and your data stays yours.
- **Sharing you control.** You choose what stays private, what to share with family and friends, and what to publish on the web. In shared spaces, you can write alongside others while each person keeps their own memos.

## Quick start

With Docker installed, run the fork image. [GitHub Container Registry](https://github.com/users/bluarry/packages/container/package/memos)

```bash
docker run -d \
  --name memos \
  -p 5230:5230 \
  -v ~/.memos:/var/opt/memos \
  ghcr.io/bluarry/memos:latest
```

Open http://localhost:5230 and create the first account. With this default configuration, back up `~/.memos`.

Each published fork build also has a tag based on its full commit SHA. Offline image archives are attached to the workflow runs. [Docker build workflow runs](https://github.com/bluarry/memos/actions/workflows/build-docker-image.yml)

The official stable image is `neosmemo/memos:stable`. Upstream deployment options also include Docker Compose, Kubernetes, and a standalone binary. [Official deployment guide](https://usememos.com/docs/deploy)

## fnOS NAS integration

1. Install the separate native `FnosPhotoGateway` FPK on your fnOS device and configure HTTP key authentication or mutual TLS. [Gateway configuration](server/fileserver/README.md#fnos-photos)
2. In Memos, an administrator sets the gateway address in **Settings → Storage → fnOS NAS**. Each user links their own fnOS account with a one-time code in storage settings or the photo picker.
3. In a memo or comment editor, open **+ → fnOS NAS** to select photos. Attachments follow Memos' viewing permissions. External links load directly from the gateway, and anyone with a valid link can use it.

New uploads follow the configured default storage, which can be Local, Database, S3, or fnOS.

Memos keeps attachment metadata and references. Back up the source files, gateway mappings, and the gateway's `direct.key`. [Photo index notes](docs/design/in-progress/research/fnos-album-index.md) · [Verification steps](docs/design/in-progress/process/fnos-memos-manual-verification.md)

## Upgrading

Upstream releases are tagged `YY.MM.N`, with release candidates as `YY.MM.N-rc.K` and no `v` prefix. The upstream Docker tag `stable` follows stable releases, a month tag such as `26.10` follows the newest stable release of that month, and `canary` follows development builds. If you are upgrading from a release before v0.31.0, run v0.31.0 once first. [v0.31.0 release](https://github.com/usememos/memos/releases/tag/v0.31.0) · [Upgrade requirements](store/migration/README.md)

## Around Memos

- [Web Clipper](https://usememos.com/web-clipper) for [Chrome](https://chromewebstore.google.com/detail/memos-web-clipper/nebaoebnljalfegiidibihhkebeiklbl) and [Firefox](https://addons.mozilla.org/en-US/firefox/addon/memos-web-clipper/) saves pages, selections, and images to your memos as Markdown with a link to the source.
- [Memogram](https://github.com/usememos/telegram-integration) is a Telegram bot that saves your messages and images to Memos.
- The [API](https://usememos.com/docs/api/latest) and [MCP server](https://usememos.com/docs/integrations/mcp) connect Memos to your own scripts and AI tools.

## Sponsors

<p>
  <a href="https://coderabbit.link/usememos" target="_blank" rel="noopener"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/sponsors/coderabbit/white-typemark.svg" /><img src="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/sponsors/coderabbit/orange-typemark.svg" alt="CodeRabbit" height="40" align="middle" /></picture></a>
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://www.testmuai.com/?utm_medium=sponsor&utm_source=memos" target="_blank" rel="noopener"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/sponsors/testmuai/white.png" /><img src="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/sponsors/testmuai/black.png" alt="TestMu AI" height="30" align="middle" /></picture></a>
</p>

Sponsor Memos through [GitHub Sponsors](https://github.com/sponsors/usememos).

## Help and contributing

Report problems with this fork in its issue tracker. [Fork issues](https://github.com/bluarry/memos/issues)

For upstream Memos questions or contributions, use the upstream community and documentation. [Docs](https://usememos.com/docs) · [Discord](https://discord.gg/tfPJa4UmAv) · [Discussions](https://github.com/usememos/memos/discussions) · [Issues](https://github.com/usememos/memos/issues/new/choose) · [Contributing guide](https://usememos.com/docs/development/contributing)

## Star History

<p>
  <a href="https://www.star-history.com/usememos/memos"><picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=usememos/memos&type=rank&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=usememos/memos&type=rank" /><img alt="Star History Rank" src="https://api.star-history.com/badge?repo=usememos/memos&type=rank" /></picture></a>
  <a href="https://www.star-history.com/usememos/memos"><picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=usememos/memos&type=trending&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=usememos/memos&type=trending" /><img alt="GitHub Trending Repository of the Day" src="https://api.star-history.com/badge?repo=usememos/memos&type=trending" /></picture></a>
</p>

## License

Memos is open source under the [MIT License](LICENSE).

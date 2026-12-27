简体中文 · [English](README.en.md)

> 上游项目赞助商 · [CodeRabbit](https://coderabbit.link/usememos)

<h1 id="memos">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/brand/lockup-on-dark.svg" />
    <img src="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/brand/lockup.svg" alt="Memos" width="220" />
  </picture>
</h1>

### 随手记下日常想法。

Memos 是一款开源、自托管的笔记应用，用个人时间线汇集日常想法。数据由你掌握，哪些内容保持私密、哪些内容可以分享，也由你决定。

本仓库基于 [官方 Memos](https://github.com/usememos/memos)，增加了飞牛 NAS 接入、发现页互动和收藏，以及 Moments 主题。

[与官方版的区别](#与官方版的区别) · [安装本分支](#快速开始) · [官方演示](https://demo.usememos.com) · [官方文档](https://usememos.com/docs)

[![官方 Docker 镜像拉取量](https://img.shields.io/docker/pulls/neosmemo/memos?style=flat-square&logo=docker&label=Upstream%20pulls)](https://hub.docker.com/r/neosmemo/memos)
[![官方最新版本](https://img.shields.io/github/v/release/usememos/memos?style=flat-square&label=Upstream%20release)](https://github.com/usememos/memos/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/previews/timeline-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/previews/timeline-light.png" />
  <img src="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/previews/timeline-light.png" alt="官方 Memos 时间线，展示备忘录编辑器和最近记录" />
</picture>

## 与官方版的区别

- **飞牛 NAS 接入。** 关联飞牛账号后，可在编辑器里浏览照片库，向下滚动时继续加载。照片可以插入为附件或外链，也可以将飞牛设为新上传文件的默认存储。[网关接入](#飞牛-nas-接入)
- **发现页互动。** 按访问权限浏览公开或本站登录用户可见的备忘录，发表评论和带附件的回复，也可以查看谁点了赞。[发现页使用说明](docs/design/in-progress/dev/explore-feed.md)
- **私人收藏。** 支持搜索自己的收藏，并回看收藏当时的正文。原文后来转为私密或被删除时，已保存的正文仍可查看。附件保留在原存储，并沿用原有权限。[收藏行为](docs/design/in-progress/dev/explore-feed.md#实现与数据边界)
- **Moments 主题与编辑器。** 默认启用受微信朋友圈启发的 Moments 主题，同时提供浅色、深色、纸张和跟随系统选项。编辑器工具栏增加了专注模式按钮。[主题说明](web/src/themes/README.md)
- **镜像构建与本地测试。** GitHub Actions 构建 Linux amd64 和 arm64 镜像，发布到 GHCR，并提供离线镜像包。Go 存储测试默认使用 SQLite，无需 Docker。[构建工作流](.github/workflows/build-docker-image.yml) · [存储测试说明](store/test/README.md)

## 关于 Memos

- **日常记录。** 一句话就能写成一条备忘录。写长文时，可以用 Markdown 整理内容。
- **个人时间线。** 每条备忘录保留写下的日期，方便回看。标签可以把不同日期的同一话题串起来。
- **数据由你掌握。** 笔记保存在自己的服务器上。
- **按需分享。** 可以保留私密记录，也可以与家人朋友分享或公开发布。在共享空间里，成员可以一起记录，各自保有自己的备忘录。

## 快速开始

安装 Docker 后，使用本分支的镜像启动 Memos。[GitHub 容器镜像](https://github.com/users/bluarry/packages/container/package/memos)

```bash
docker run -d \
  --name memos \
  -p 5230:5230 \
  -v ~/.memos:/var/opt/memos \
  ghcr.io/bluarry/memos:latest
```

启动后访问 <http://localhost:5230>，创建第一个账号。按上面的默认配置部署时，请备份 `~/.memos`。

本分支发布的镜像也可以按完整 Git 提交 SHA 拉取。离线镜像包附在对应的工作流运行中。[镜像构建记录](https://github.com/bluarry/memos/actions/workflows/build-docker-image.yml)

官方稳定版镜像为 `neosmemo/memos:stable`。官方还提供 Docker Compose、Kubernetes 和独立二进制等部署方式。[官方部署指南](https://usememos.com/docs/deploy)

## 飞牛 NAS 接入

1. 在飞牛设备上单独安装原生应用 `FnosPhotoGateway` 的 FPK 包，并配置 HTTP 密钥认证或双向 TLS。[网关配置](server/fileserver/README.md#fnos-photos)
2. 由 Memos 管理员在「设置 → 存储 → fnOS NAS」保存网关地址。每位用户可在存储设置或选图窗口输入一次性关联码，绑定自己的飞牛账号。
3. 在备忘录或评论编辑器里打开「＋ → fnOS NAS」选图。插入为附件时，查看权限由 Memos 控制。插入为外链时，浏览器直接从网关加载图片，持有有效链接即可访问。

新上传文件使用已配置的默认存储，可选本地、数据库、S3 或飞牛。

Memos 保存附件元数据和引用。备份时也请保留飞牛上的源文件、网关映射和网关的 `direct.key`。[相册索引说明](docs/design/in-progress/research/fnos-album-index.md) · [手工验证步骤](docs/design/in-progress/process/fnos-memos-manual-verification.md)

## 升级

官方稳定版使用 `YY.MM.N` 标签，候选版使用 `YY.MM.N-rc.K`，均无 `v` 前缀。官方镜像的 `stable` 标签跟随稳定版，`26.10` 这类月份标签跟随该月最新稳定版，`canary` 跟随开发构建。如果从早于 v0.31.0 的版本升级，须先运行一次 v0.31.0。[v0.31.0 发行版](https://github.com/usememos/memos/releases/tag/v0.31.0) · [数据库升级要求](store/migration/README.md)

## 周边工具

- **网页剪藏。** 可把网页、选区和图片以 Markdown 存入 Memos，同时保留来源链接。[Web Clipper](https://usememos.com/web-clipper) · [Chrome](https://chromewebstore.google.com/detail/memos-web-clipper/nebaoebnljalfegiidibihhkebeiklbl) · [Firefox](https://addons.mozilla.org/en-US/firefox/addon/memos-web-clipper/)
- **Memogram。** 通过 Telegram 机器人把消息和图片保存到 Memos。[Memogram](https://github.com/usememos/telegram-integration)
- **API 与 MCP。** 可把 Memos 接入自己的脚本和 AI 工具。[API 文档](https://usememos.com/docs/api/latest) · [MCP 服务](https://usememos.com/docs/integrations/mcp)

## 上游项目赞助商

<p>
  <a href="https://coderabbit.link/usememos" target="_blank" rel="noopener"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/sponsors/coderabbit/white-typemark.svg" /><img src="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/sponsors/coderabbit/orange-typemark.svg" alt="CodeRabbit" height="40" align="middle" /></picture></a>
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://www.testmuai.com/?utm_medium=sponsor&utm_source=memos" target="_blank" rel="noopener"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/sponsors/testmuai/white.png" /><img src="https://raw.githubusercontent.com/usememos/.github/refs/heads/main/assets/sponsors/testmuai/black.png" alt="TestMu AI" height="30" align="middle" /></picture></a>
</p>

可通过 GitHub Sponsors 支持官方 Memos。[官方赞助页面](https://github.com/sponsors/usememos)

## 反馈与贡献

本分支的问题和建议可提交到分支仓库。[本分支 Issues](https://github.com/bluarry/memos/issues)

如需了解官方 Memos 或参与上游贡献，可查阅官方文档和社区。[文档](https://usememos.com/docs) · [Discord](https://discord.gg/tfPJa4UmAv) · [讨论区](https://github.com/usememos/memos/discussions) · [问题反馈](https://github.com/usememos/memos/issues/new/choose) · [贡献指南](https://usememos.com/docs/development/contributing)

## 上游项目标星历史

<p>
  <a href="https://www.star-history.com/usememos/memos"><picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=usememos/memos&type=rank&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=usememos/memos&type=rank" /><img alt="官方 Memos 标星排名" src="https://api.star-history.com/badge?repo=usememos/memos&type=rank" /></picture></a>
  <a href="https://www.star-history.com/usememos/memos"><picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=usememos/memos&type=trending&theme=dark" /><source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=usememos/memos&type=trending" /><img alt="官方 Memos 热门仓库徽章" src="https://api.star-history.com/badge?repo=usememos/memos&type=trending" /></picture></a>
</p>

## 许可证

Memos 基于 MIT 许可证开源。[MIT 许可证](LICENSE)

---
title: Releases and upgrades
---

Open Factory has one version number, `0.0.N`, shared by the server, the web app, the CLI and the two images (`base` and `browser`). It lives only in the root `package.json`.

## What a release is

A release is a git tag `v0.0.N` on `main`, with a GitHub Release whose notes list the merged pull requests. Each release publishes `ghcr.io/orlevii/open-factory/base:0.0.N` and `ghcr.io/orlevii/open-factory/browser:0.0.N`. An image whose inputs didn't change since the previous release is the previous release's image under the new tag, not a rebuild. Base's inputs are `images/base/`, the CLI and its dependencies; browser's are `images/browser/`.

Between releases, `main` publishes `:main` for each image, rebuilt whenever its inputs change and once a week. There is no `:latest` tag.

## Deploying a release

Run the factory from a release tag, not from `main`:

```
git fetch --tags
git checkout v0.0.N
pnpm install && pnpm build
```

Then restart the server. A build made at a release tag uses `base:0.0.N` and `browser:0.0.N` by default; any other build (a branch, `main`, or `pnpm dev`) uses `:main`, and at startup pulls the newest `:main` images in the background. Set `FACTORY_IMAGE_TAG=main` to track `:main` on a release build. `FACTORY_DEFAULT_IMAGE` and `FACTORY_BROWSER_IMAGE` still override either image (see [Configuration](../configuration/)).

To roll back, deploy the previous tag the same way.

## What happens to agents

After the server restarts on a new version, each Docker agent on the factory's default image gets the new image on its next start: its container is recreated, and the agent is told "Your image was updated to v0.0.N; your workspace and tools are kept." A hibernated agent moves over when it next wakes. The first start after an upgrade pulls the new image, so the agent shows as queued ("Pulling the image…") for a moment.

An agent's workspace, its projects and its tools folder are kept. Agents that set their own `image:` are never changed by an upgrade.

## Custom images

Build custom images `FROM ghcr.io/orlevii/open-factory/base:0.0.N`, matching the factory version you run, and rebuild them after each upgrade: the factory never rebuilds or updates a custom image. Install system-wide in your Dockerfile and leave the tools folder empty; the [base image README](https://github.com/orlevii/open-factory/blob/main/images/base/README.md#extending) shows how.

## Making a release

Maintainers run the **Release** workflow from the Actions tab, on `main`. It bumps the version, commits "release v0.0.N" as `github-actions[bot]`, tags and pushes it, builds or retags both images, and creates the GitHub Release last, once both images are published. Its `force_rebuild` input rebuilds both images even if nothing changed (for OS security updates). If a run fails part-way, resume it with **Re-run failed jobs**.

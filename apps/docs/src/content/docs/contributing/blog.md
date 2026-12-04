---
title: Writing a blog post
---

The blog lives at `/blog/` and is built by the `starlight-blog` plugin. A post is one Markdown file.

## Add a post

Create `apps/docs/src/content/docs/blog/<slug>.md` (or `.mdx`). The file name becomes the URL: `blog/my-post.md` is published at `/blog/my-post/`.

```md
---
title: My post
date: 2026-12-04
authors:
  - orlevi
tags:
  - release
excerpt: One or two sentences shown in the post list.
---

The post body, in Markdown.
```

## Frontmatter

| Field      | Required | Notes                                                                                   |
| ---------- | -------- | --------------------------------------------------------------------------------------- |
| `title`    | yes      | Shown at the top of the post and in the list.                                           |
| `date`     | yes      | `YYYY-MM-DD`. The list is sorted newest first.                                          |
| `authors`  | no       | A list of author keys: `orlevi` (Or Levi) or `cmo` (Open Factory CMO). Both may be set. |
| `tags`     | no       | A list of strings. Each tag gets its own page.                                          |
| `excerpt`  | no       | Shown on the post card and used as the page description for search and link previews. Set one on every post: without it, the whole post is shown on the card. |
| `featured` | no       | `true` pins the post in the sidebar's featured group.                                   |
| `draft`    | no       | `true` keeps the post out of production builds, the RSS feed and `llms.txt`.            |

Authors are defined in `apps/docs/astro.config.mjs` under `starlightBlog({ authors })`. To add one, add a key there with a `name`, and optionally a `title` and a `url`.

## Drafts

Set `draft: true` in the frontmatter. A draft shows up in `pnpm --filter @open-factory/docs dev` and is left out of `pnpm --filter @open-factory/docs build`. Remove the line, or set it to `false`, to publish.

## Before you open a PR

Run `pnpm --filter @open-factory/docs build` and check that the post appears at `/blog/`.

# Workspace file browser: design

Status: draft for review · Task: T-7 · Builds on the profiles-and-kits layout (`agents/<ref>/workspace`) and ships in
the same pre-release deploy as that stack.

## 1. Intent

Open Factory runs on one host. Today, seeing or changing an agent's files (its notes, its scratch files, the project
checkouts it works in) needs SSH. The web app shows an agent's chat, session, configuration and usage, but not its
files. This adds a **Files** page per agent: a tree on the left, the open folder or file on the right, text editing with
the same "changed since you opened it" save check as the profile editor, image preview and download for everything.
Or's words: "A simple file browser is what's needed."

Who it is for: any signed-in human. Agents don't get it; they already have their files.

## 2. Decisions taken by Or (settled, not reopened)

1. Browse everything in the workspace and follow every link: granted projects (`./projects/<name>`) and any other
   link, even one to `/etc`. No protections for now; hardening can come later.
2. Any signed-in human can browse and edit any agent's workspace. Web-only; agents don't get the feature.
3. Day one: browse the tree, view text, preview images, edit and save text with the conflict check, download any file.
   Create, rename, delete and upload come later.
4. A Files page per agent at `/agents/<ref>/files`, reached the same way as Chat, Session, Configuration and Usage.
   Tree left, open item right. Every folder and file has its own URL. A "Files" entry in the command palette.
5. Terminated agents: no special case. Files works while the workspace folder exists; once it's gone the page says
   "This workspace was deleted".
6. Refresh, not live. The tree reloads when a folder opens or Refresh is pressed. An open file the agent changed shows
   "Changed on disk · Reload", detected lightly (on window focus). No file watching.
7. Viewer rules are the upload rules (ADR 0031): UTF-8 text opens up to 1 MB; images preview; everything else
   (binaries, SVG, HTML, text over the cap) is a card with name, size, modified time and Download, served as an
   attachment with `application/octet-stream` and `nosniff`.

## 3. Goals, non-goals, anti-goals

Goals: the "Done when" of T-7. A human opens `/agents/<ref>/files` for any agent with a workspace (live or
terminated), browses the tree including `./projects/<name>` and other links, opens text and images, edits and saves
text with the conflict check, downloads any file, and can paste the URL of any folder or file into chat.

Non-goals (later, or never): create, rename, delete, upload; live updates or file watching; HTML, SVG or PDF preview;
permissions, path limits or link limits; telling the agent that a human edited its file (a plain write: the agent sees
the change on its next read; a notice can come with permissions); folder download (zip); search; a "show hidden"
toggle.

Anti-goals: losing typed text (a conflict, a deleted file, a refused save and navigation all keep it); a partial folder
listing that looks complete; a tab that freezes on `node_modules`; any change to the hardened no-follow paths the
agents, kits and profiles rely on.

## 4. The security boundary, and why (ADR-grade)

**Decision.** The Files routes follow every symlink, wherever it points, and read and write whatever the server's OS
user can. There is no "stay inside the workspace" check. This deliberately breaks the factory's no-follow rule, and
only here.

**Context.** Everything else that touches an agent's folders goes through `SafeFs` (`apps/server/src/workspace/safe-fs.ts`)
and the kit and profile write paths (`kits/kit-index.ts` `writeLocked`, `routes/profiles.ts`): a symlink is never
followed for a write, and an agent's link is refused ("ask a human"). That hardening exists because agents control
their workspace and could plant a link that makes the *factory* write somewhere for them.

**Why following is right here.** The actor is always a signed-in human acting on purpose, never an agent, and never
the factory on an agent's behalf. The links are the point: granted projects are host symlinks
(`workspace/links.ts` `linkProjects`), and paths inside the container equal paths on the host (`workspace/mounts.ts`:
every mount's target is its source), so a link resolves the same for the server as for the agent. A human browsing an
agent's files wants to see what the agent sees. Or decided no protections for now; the signed-in human already has
the authority to change the host through the factory.

**Scope of the break, kept narrow.** Following lives in one new module (`apps/server/src/files/`) used only by the new
human routes. `SafeFs`, `links.ts`, the kit and profile write paths and every agent-facing MCP tool keep their no-follow
behaviour unchanged. The module doesn't take a "follow" flag and `SafeFs` doesn't gain one (approach B, rejected
below), so no future caller can pick the wrong mode by accident.

**What the routes do guard.** Only what is input validation, not protection: a signed-in session (`requireUser`, the
same guard as every human route; no session → 401) and a well-formed path (§6.1).

**Accepted consequences.** A human can read secrets in the workspace (`.claude-config` may hold Claude's credentials)
and can write any file the server user can reach through a link. Revisit when permissions or a mindmount integration
arrive (Or).

## 5. Approaches considered

- **A. A small workspace-files module with its own routes, plain fs that follows links. Chosen.** It keeps the
  deliberate follow-everything behaviour in one small place, leaves the hardened paths untouched, and each route maps to
  a day-one need.
- **B. Extend `SafeFs` with a "follow" mode and serve the browser through the existing workspace code.** Rejected: one
  hardened class would carry two meanings, inviting a future caller to pick the wrong one, and it mixes a human
  feature into the code agents' safety relies on.
- **C. A generic static file server (fastify-static rooted at the workspace) plus a WebDAV-style PUT.** Rejected: it
  gives none of the sniff rules, the 1 MB cap, listings with link targets or the base-hash check without wrapping it
  until it's custom anyway, and its MIME-by-extension serving contradicts ADR 0031.

## 6. Server

### 6.1 Paths

A request's `path` is the path **as walked from the workspace root**, POSIX, relative, with `/` separators:
`projects/open-factory/apps/web/src/main.tsx`, `etclink/passwd`. The empty path is the workspace root. The server joins
it to `agentWorkdir(factoryHome, ref)` and lets the OS follow links along the way. It never rewrites the path to a
resolved host path (two URLs must not reach one walked location, and links can change).

Validation (400 `invalid_path`): an absolute path, a `.` or `..` segment, an empty segment (`a//b`, a trailing `/`), or
a NUL byte. The UI never builds these. This is input validation, not containment.

### 6.2 Agent and workspace states

- Unknown `ref` → 404 `agent_not_found` (as other agent routes).
- The agent exists but its workspace folder is missing (deleted after termination, or gone for any reason) → 404
  `workspace_deleted`. The page shows "This workspace was deleted" (§7.5). Terminated agents with a workspace work
  like live ones.
- A path that doesn't exist inside an existing workspace → 404 `path_not_found`.
- An OS error (EACCES, EROFS, ELOOP, EISDIR, ENOTDIR…) → 422 `fs_error` with the OS reason in plain words
  ("Permission denied"), never a 500. No pre-checks for readability or writability: the OS is the authority.

### 6.3 Routes

All under `/api/agents/:ref/files`, guarded by `requireUser` in `onRequest` (401 before 400). Zod schemas for every
body and response live in `@open-factory/shared`.

**`GET /list?path=`**: one folder.
- Response: `{ path, linkTarget?, entries: Entry[], total }`, where `Entry = { name, kind: "folder" | "file" |
  "broken", isLink, linkTarget?, size?, modifiedAt? }`. `kind` is what the entry resolves to (a link to a folder is a
  folder); `broken` is a link whose target is missing or unreadable. `linkTarget` is the `readlink` text as written.
- Order: folders first, then everything else, each by name (a stable, locale-independent compare). Dotfiles included;
  nothing is hidden.
- Cap: one server constant, `MAX_LIST_ENTRIES` (1,000 to start; the builder may raise it after measuring). The server
  reads the folder's dirents, resolves the kind of link entries only (one `stat` each), sorts, cuts to the cap, and
  only then `lstat`s/`stat`s and `readlink`s the entries it returns. A 30k-entry `node_modules` costs one `readdir`.
  `total` is the full count, so the UI can say the list is partial.
- The path names a file → 422 `not_a_folder`.

**`GET /file?path=`**: what the open path is, and what the editor needs. The page calls it for the URL's path, so one
request tells a folder from a file.
- Response: `{ path, linkTarget?, size, modifiedAt, view }`, where `view` is
  - `{ kind: "folder" }` for a folder (the page then shows the listing from `GET /list`);
  - `{ kind: "text", content, hash }` for UTF-8 text up to `MAX_TEXT_BYTES`;
  - `{ kind: "image", mime, width, height }` for an image within the upload limits;
  - `{ kind: "file", tooLarge: boolean }` for everything else (the download card). `tooLarge` is the size check
    before sniffing; sniff's own verdict carries no reason, and the browser doesn't copy its SVG/HTML rules to invent
    one, so the card says "Larger than 1 MB" or "Not previewed".
- Type comes from the bytes through `uploads/sniff.ts` (`Sniffer`/`sniffType`), never from the extension. One rule,
  one place: the file browser calls it and copies no thresholds; `sniff.ts` is not changed. A file larger than
  `MAX_TEXT_BYTES` is never read whole: the server reads only the head sniff needs to recognise an image; anything
  else over the cap is a `tooLarge` file.
- An empty file is empty text (`content: ""`, hash of zero bytes), editable. Sniff refuses empty uploads, so the
  browser handles size 0 before sniffing.
- `MAX_TEXT_BYTES` is 1 MiB (1,048,576 bytes, counted as bytes on disk). It is net-new on the server (the upload
  route caps at 20 MB; 1 MiB was only the web's chat preview threshold, `AUTO_PREVIEW_BYTES`). It lives in
  `@open-factory/shared` and the web's `AUTO_PREVIEW_BYTES` is replaced by it, so "the same as uploads" stays one
  number.
- `hash` is `fileHash` (sha-256 hex) from `profiles/profile-index.ts`, the profile and kit editors' hash.
- Only regular files are read. Anything else the path resolves to (a FIFO, socket or device, for example through a
  link to `/dev`) is `{ kind: "file", tooLarge: false }` and `GET /raw` refuses it with 422 `not_a_regular_file`:
  reading one could hang or never end. That is robustness, not a protection.

**`GET /raw?path=`**: the bytes, for image preview and Download.
- Images within the upload limits: `inline` with their sniffed MIME. Everything else, text included:
  `attachment` with `application/octet-stream`. Both with `x-content-type-options: nosniff`,
  `content-security-policy: default-src 'none'; sandbox` and `cache-control: private, no-store`, exactly as
  `routes/uploads.ts` serves an upload. Those headers and `disposition()` move into one shared helper that both
  routes call. `?download=1` forces `attachment` for an image (the card's Download button).
- Streams the file; no size cap on download. A folder → 422 `not_a_file`; a non-regular file → 422
  `not_a_regular_file`.

**`PUT /file?path=&baseHash=`**: save. The body is the file's raw bytes (`text/plain; charset=utf-8`), not JSON:
JSON escaping would push a near-1 MiB file past Fastify's default 1 MiB body limit, so a file that opens as text could
never be saved. The route sets its own `bodyLimit` to `MAX_TEXT_BYTES` (Fastify's 413 is the over-cap answer) and its
own raw-body parser, as `routes/uploads.ts` does.
- `baseHash` is the hash the editor opened; `baseHash=none` means "I expect no file here" (the editor never sends it
  today, but a missing file compares as none). A missing file's current hash is
  `null` in both directions, so "deleted on disk" is one more mismatch, with no separate code path.
- Under a per-path in-process lock (`KeyLock` from `profiles/key-lock.ts`, keyed by the resolved real path): read the
  current bytes, compare hashes; mismatch → 409 `stale` with `{ currentHash }`. Overwrite resends with
  `baseHash: currentHash`.
- Write: resolve the real path of the file (`realpath` of the walked path, or of its folder when the file is missing
  and the walked path isn't a link),
  write a temp file beside it, copy the original's mode onto the temp file, rename it over the real file. A link
  stays a link; its target gets the new content. This is the temp-and-rename pattern of kit-index `writeLocked`,
  but following links; if that pattern can be extracted into a shared helper without changing kit-index's
  no-follow behaviour, do that rather than writing a second copy (the builder's call after reading both).
- Body over `MAX_TEXT_BYTES` → 413. A walked path whose last component is a link whose target is gone → 422
  `fs_error` ("The link's target is missing"): the save neither replaces the link with a plain file nor creates the
  target (that would be create). A missing parent folder → 422 `fs_error` (no folder creation; create is out of
  scope). A save that recreates a deleted file is an Overwrite, not the create feature.
- Response: `{ hash, size, modifiedAt }`.
- Accepted limitation: the lock only orders saves inside this server. The agent writes outside it; the hash check
  catches its writes except in the short gap between compare and rename. No flock or anything heavier.
- Bytes are written exactly as sent: no newline, line-ending or encoding normalisation (CodeMirror keeps the file's
  line endings; the builder checks a CRLF file round-trips unchanged).

## 7. Web

### 7.1 Route and URLs

One splat route, `apps/web/src/routes/_app/agents.$ref_.files.$.tsx`: a sibling page like Usage and Configure (`$ref_`
keeps it out of the session layout), with `BackToAgent` in its header. The splat is the walked path, each segment
URL-encoded: `/agents/<ref>/files` is the root, `/agents/<ref>/files/projects/open-factory` a folder,
`/agents/<ref>/files/projects/open-factory/README.md` a file. Whether a path is a folder or a file is the server's
answer, not the URL's. Pasting the URL into chat links to exactly that place.

### 7.2 Layout

From 1024px: the tree on the left (resizable is not required; a fixed column in the spirit of Settings' sub-nav, width
the designer's call), the right pane shows the open folder's listing or the open file. The page header holds the
agent, a breadcrumb of the walked path (each segment a link), "→ <link target>" when the open item is a link, and
Refresh.

Below 1024px: no tree. The page shows the folder listing or the file full-width, and the breadcrumb goes up, like the
Inbox's list → item drill-down.

Sketch (desktop):

```
┌ ← Ada · Files   projects / open-factory / README.md  → /home/ubuntu/projects/open-factory   [Refresh] ┐
│ ▾ .claude-config        │  README.md · 4.2 KB · modified 3 min ago                     [Download] │
│ ▾ projects              │  ┌──────────────────────────────────────────────────────────────────┐ │
│   ▸ open-factory ↗      │  │ # Open Factory                                                   │ │
│ ▸ notes                 │  │ …                                                                │ │
│   AGENTS.md             │  └──────────────────────────────────────────────────────────────────┘ │
│   todo.md               │                                                     [Discard] [Save] │
└─────────────────────────┴───────────────────────────────────────────────────────────────────────┘
```

### 7.3 Tree and listing

- The tree shows names only (with a link mark on links and a distinct mark on broken links). It loads lazily: a folder
  fetches its entries when expanded. Opening a URL expands its ancestors. Expanded state lives in memory for the page.
- The folder listing (right pane) shows name, size and modified, folders first. A row opens its folder or file.
- Tree and listing read the same `GET /list` query, so one fetch feeds both.
- A capped folder ends with a line that says the list is partial and gives the total: "Showing 1,000 of 31,204. Open
  a file by its URL to reach the rest." (wording the designer's call; it must never read as complete).
- Reload: a folder's entries refetch when it is opened (expanded or navigated to) and when Refresh is pressed
  (Refresh refetches every loaded folder and the open file's metadata). No polling, no watching.
- A broken link opens to its row's state: "Link target missing: <target>". No editor, no download.

### 7.4 The open file

- **Text**: the shared code editor (`apps/web/src/components/code-editor`), always editable. Save and Discard appear
  once the text differs from what was loaded; `Mod-s` saves (the shared editor already binds it). Leaving with unsaved
  edits asks first, with the same `useBlocker` guard the profile editor uses. Syntax highlighting comes from
  CodeMirror's own language registry (`@codemirror/language-data`), matched by file name and lazy-loaded per language,
  through the editor's existing `languageSlot` compartment; unknown types are plain monospace. If the registry turns
  out heavy, fall back to the three languages already bundled (JSON, Markdown, YAML). [Q7, flagged for Or.]
- **Image**: a preview from `GET /raw` (fit to the pane, never upscaled), with name, size, dimensions and Download.
- **Everything else**: a card with name, size, modified and Download, plus "Larger than 1 MB" when `tooLarge`, else
  "Not previewed".
- **Save conflict** (409): the profile editor's conflict block, as is: "This file changed on disk since you opened
  it." with Reload (discard mine, show disk) and Overwrite (replace disk with mine). Extract it into a shared component
  if the profile editor's copy is tied to its form.
- **Changed on disk**: on window focus (and on Refresh), the page refetches the open file's `GET /file` (at most
  1 MiB of content, which is acceptable for a focus check). If the hash
  differs and there are no unsaved edits, a line says "Changed on disk" with Reload. If there are unsaved edits, the
  same line shows; Save will then hit the conflict block. Nothing reloads by itself.
- **Deleted on disk**: the same check finds the file gone (404 `path_not_found`). The line says "Deleted on disk";
  the editor keeps its text; Save sends the opened hash, gets 409 with `currentHash: null`, and Overwrite recreates the
  file. [Q9, flagged for Or.]
- **Refused save or read**: the OS reason inline under the editor or in the pane ("Permission denied"); edits stay.

### 7.5 Page states

- Loading: the tree and pane skeletons of the app's other pages.
- Unknown agent: the app's `ResourceNotFound` ("No agent …", back to agents), as Usage does.
- Workspace deleted: the whole page shows "This workspace was deleted" (and no tree), not an error.
- Path not found: the pane says the path doesn't exist, with a link up to the nearest folder in the breadcrumb.

### 7.6 Reaching the page

- The agent menu (`features/agents/agent-menu.tsx`) gets **Files** next to Usage, shown for every agent, terminated
  included.
- The command palette gets **Files** on every agent page except Files itself: `AGENT_PAGE` in
  `features/palette/command-palette.tsx` (today `chat|session|config`) learns `usage` and `files`, and Files is
  offered on chat, session, config and usage. It opens `/agents/<ref>/files`.
- Nothing more visible (no header button, no details-panel link). Or will say in the PR's UX review if he wants more.

## 8. Testing

Per AGENTS.md, behaviour at the cheapest level that can fail:

- Routes (real Postgres, real files in a temp FACTORY_HOME): list ordering, folders-first, link kinds and targets,
  broken links, the cap with `total`; read returning text, image, binary, SVG and HTML as download-only files, and the 1 MiB cap
  (exactly 1 MiB is text, one byte over is a `tooLarge` file; an empty file is empty text); raw headers for an image (inline, sniffed MIME) and for text,
  SVG and HTML (attachment, octet-stream, nosniff, the sandbox CSP); `?download=1`; save happy path, save with a stale
  hash → 409 with `currentHash`, Overwrite, save after delete → 409 `null` then recreate, save through a link whose target is gone → 422 and the link is untouched, saving through a link keeps
  the link and changes its target, the file's mode survives; a 1 MiB body with many newlines saves (the raw body, no JSON escaping); 413 over 1 MiB; invalid paths → 400 (`test.each`);
  unknown agent → 404; missing workspace → 404 `workspace_deleted` (terminated agent with a workspace still works);
  a folder path on `GET /file` answers `folder`; a FIFO is a download-only file and `GET /raw` refuses it without hanging; following a link outside the workspace works (the deliberate boundary, tested so nobody "fixes" it); no session →
  401 on every route.
- Web (app-level, mocked network): opening a URL opens that file with its ancestors expanded; edit then Save; a 409
  shows the conflict block and Overwrite saves; focus after an outside change shows "Changed on disk"; the deleted
  workspace state; leaving with unsaved edits asks; the palette's Files opens the page.
- Hardening untouched: the existing `SafeFs`, links and kit/profile tests must keep passing unchanged.

## 9. Left to the builder

The cap's exact value after measuring; whether the temp-and-rename and conflict-block code is extracted or reused in
place; the shared header helper's name and home; skeleton and empty-state details (the designer reviews the UI);
the exact error copy within the rules above.

## 10. Reused, not rebuilt

- The template editor of the task text is now the profile and kit editors: the base-hash check is `fileHash`
  (`profiles/profile-index.ts`) and kit-index `writeLocked`'s compare-then-temp-and-rename; `KeyLock` from
  `profiles/key-lock.ts`.
- ADR 0031 (not in this checkout) is implemented in `uploads/sniff.ts` and `routes/uploads.ts`; both are reused (sniff
  unchanged; the serving headers and `disposition()` extracted into a shared helper). The 1 MiB text cap is the one
  new number and moves to `@open-factory/shared`.
- The shared code editor, its `Mod-s` binding and `languageSlot`; the profile editor's conflict block and `useBlocker`
  guard; `BackToAgent`, `ResourceNotFound`, the agent menu and the palette.

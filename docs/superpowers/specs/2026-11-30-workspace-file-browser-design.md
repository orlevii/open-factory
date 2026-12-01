# Workspace file browser: design

Status: draft for review · Task: T-7 · Builds on the profiles-and-kits layout (`agents/<ref>/workspace`) and ships in
the same pre-release deploy as that stack.

Delivered as two stacked PRs: the server (`docs/superpowers/plans/2026-11-30-workspace-file-browser-1-server.md`, part
of #233) and the web page on top (`…-2-web.md`, closes #233).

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
- `baseHash` is the hash the editor opened; `baseHash=none` means "I expect no file here": Recreate file sends it after a
  file was deleted on disk (§7.5), and a missing file compares as none. A missing file's current hash is
  `null` in both directions, so "deleted on disk" is one more mismatch, with no separate code path.
- Under a per-path in-process lock (`KeyLock` from `profiles/key-lock.ts`, keyed by the resolved real path): read the
  current bytes, compare hashes; mismatch → 409 `changed_on_disk` (the profile editor's code) with `{ currentHash }`. Overwrite resends with
  `baseHash: currentHash`.
- Write: resolve the real path of the file (`realpath` of the walked path, or of its folder when the file is missing
  and the walked path isn't a link),
  write a temp file beside it, copy the original's mode onto the temp file, rename it over the real file. A link
  stays a link; its target gets the new content. The write is the existing `writeAtomic` (`workspace/files.ts`), called on the resolved real path,
  with an optional `mode` added (chmod on the temp file before the rename) and its doc comment made neutral about
  links (the caller decides). Kit-index `writeLocked` isn't the helper: it writes several files without following links.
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

The design review (designer, against DESIGN.md) is folded in below; §7.9 lists the DESIGN.md amendments this needs.

### 7.1 Route and URLs

One splat route, `apps/web/src/routes/_app/agents.$ref_.files.$.tsx`: a sibling page like Usage and Configure (`$ref_`
keeps it out of the session layout). The splat is the walked path, each segment URL-encoded: `/agents/<ref>/files` is
the root, `/agents/<ref>/files/projects/open-factory` a folder, `/agents/<ref>/files/projects/open-factory/README.md`
a file. The page calls `GET /file` for the URL's path; its `view.kind` says folder or file. Pasting the URL into chat
links to exactly that place. The document title is "README.md · Files · Ada" (the root: "Files · Ada").

**Terminated agents.** A terminated agent keeps its row and principal, so `store.agentByRef` and
`GET /api/agents/:ref` still resolve it (no status filter), and the Files route's loader, like Usage's, 404s only for
an unknown ref. The server's file routes look the agent up with `store.agentByRef` (any status, never creating a
runtime), then check the workspace folder. `BackToAgent` ("← @ada") resolves its handle through `useHandle`, which
covers ended agents, and links to the agent's Chat, which renders for a terminated agent (its ended session). The
"terminated agents have no page" note in the kits plan is about Configure only; Files never gates on `canConfigure`
or on the agent's status. A test opens Files for a terminated agent with a workspace.

### 7.2 Layout

**The breakpoint is measured on the page's content container, not the viewport width.** One hook measures the page body
(a `ResizeObserver`) and alone decides the layout; CSS container queries are used only for styling within it. The
tree shows when the page's content container is at least **46rem**: a fixed **14rem** tree and a pane of at least 32rem. Below that (768px, 375px, and a 1024px viewport
at 125% text and up with the sidebar open) the page is the **drill layout**: the folder listing or the file
full-width. The tree and the pane scroll independently, like the Inbox; the page header stays put.

**The page header** is the 48px page header, mirroring Usage's exactly: `BackToAgent`, the h1 "Files" (as Usage's is "Usage"), and
Refresh at the end (a ghost button with icon and label, icon-only when narrow; while pending a spinner and
"Refreshing…"). Refresh refetches the loaded folders and the open file's metadata; it never touches a dirty editor's
text.

**The path strip** is a second 40px strip under the header, over the pane (tree layout) or full-width (drill), with a
rule. It holds the breadcrumb: Geist 13px, each segment a link, the current segment plain and never truncated; when it
overflows, the middle segments collapse into a "…" menu listing those folders. It wraps and never scrolls sideways. In
the drill layout it leads with a ghost **Up** button (icon and the parent's name, like the Inbox's back to the list).
When the open item is a link, "→ <target>" is its own line in the strip: mono (it is a path), wrapping anywhere, never
truncated.

Sketch (tree layout):

```
┌ ← @ada   Files                                                                     [⟳ Refresh] ┐
├──────────────┬─────────────────────────────────────────────────────────────────────────────────┤
│ ▸ .claude-   │ projects / open-factory / README.md                                             │
│ ▾ projects   │ → /home/ubuntu/projects/open-factory                                            │
│   ▸ open-f 🔗 ├─────────────────────────────────────────────────────────────────────────────────┤
│ ▸ notes      │ README.md · 4.2 KB · 30 Nov, 14:32                                  [Download]  │
│   AGENTS.md  │ ┌─────────────────────────────────────────────────────────────────────────────┐ │
│   todo.md    │ │ # Open Factory                                                              │ │
│              │ └─────────────────────────────────────────────────────────────────────────────┘ │
│              ├─────────────────────────────────────────────────────────────────────────────────┤
│              │ Saved                                              [Discard] [Save changes]     │
└──────────────┴─────────────────────────────────────────────────────────────────────────────────┘
```

### 7.3 Navigation, expansion and history

- Clicking a tree row navigates (pushes the URL) and, for a folder, expands it. Clicking the chevron only toggles.
  Enter navigates. Arrow keys only move focus: no fetch, no history entry and no leave prompt per keypress.
- Browser Back walks the visited paths. Expansion isn't in the URL; it lives in memory for the page.
- The unsaved-edits guard (`useBlocker`, as in the profile editor: DESIGN's "Leaving dirty asks first") fires on any
  path change: tree, listing row, breadcrumb, Up, Back, and leaving the page.
- In the drill layout, opening an item moves focus to the pane's heading; Back returns focus to the row it came from and
  the listing restores its scroll (the Peeks rule).
- On a deep-link arrival the tree expands the ancestors and scrolls the selected row to the centre, without moving
  focus and without the timeline's arrival tint. The open row takes `steel-selected`.

### 7.4 Tree and listing

- **Tree**: names only. `role="tree"` with `treeitem`s and `group`s; folders carry `aria-expanded`; rows carry
  `aria-level`, `aria-posinset` and `aria-setsize` (a capped folder's `aria-setsize` is its `total`); the open item is
  `aria-current="page"`. Roving tabindex: Tab enters on the open item (or the first row) and Tab leaves. Keys: Up/Down
  move; Right expands or moves to the first child; Left collapses or moves to the parent; Home/End; Enter opens;
  typeahead by name. Single-key app shortcuts never fire inside the tree.
- **Tree rows**: 32px (40px hit on touch); 16px indent per level, capped at 8 levels; Geist 13px names (labels, not
  mono) truncated in the middle keeping the extension (the Attachments rule), full name as a tooltip. Hover
  `steel-hover` on fine pointers, selected `steel-selected`, the inset focus ring. The chevron rotates only on its own
  click; content never animates.
- **Links**: a 12px muted lucide `Link2` glyph after the name; the accessible name is "<name>, link to <target>". A
  link to a folder keeps the chevron. A **broken link** has the `Unlink` glyph and the accessible name "<name>, link,
  target missing"; never colour alone, never crimson (it is information, not an error). Opening it shows "Link target
  missing: <target>", with no editor and no download.
- **Folder states in the tree**: loading is a "Loading…" child row with a spinner, shown only after about 200ms; a
  failed folder is a child row "Couldn't load · Retry" with the alert icon and the error text in crimson; an empty
  folder is a muted "Empty" row.
- **A capped folder** ends with a muted, non-interactive row, in the tree and in the listing: "Showing 1,000 of
  31,204 items. The rest aren't listed; open one by its address." It never reads as complete.
- **Listing** (the pane, for a folder): from 40rem of container, columns Name · Size · Modified; below, the name on
  line one and "4.2 KB · 30 Nov, 14:32" muted on line two. Rows are linked rows (hover and press fills, inset focus
  ring), at least 32px (40px on touch), wrapping rather than truncating; the accessible name is the name plus its
  kind. An empty folder: "This folder is empty." (one muted line).
- **Times are absolute** everywhere ("30 Nov, 14:32", with the year when it isn't the current one), tabular numerals:
  the page doesn't update live, so a relative time would go stale (the Live rows rule).
- Tree and listing read the same `GET /list` query. A folder refetches when opened (expanded or navigated to) and on
  Refresh. No polling, no watching.

### 7.5 The open file

- **File strip**, for every kind: the name (wraps), size, modified and, for text and images, an outline Download.
- **Text**: the shared code editor (`apps/web/src/components/code-editor`), always editable, its height filling the
  pane (svh) with its own scroll. `Mod-s` saves (the shared editor binds it). Tab indents (`indentWithTab`); Esc then
  Tab leaves the editor (CodeMirror's convention). On touch below `md`, the editor follows whatever the profile editor
  does about the 16px font that stops iOS zooming. An empty file is a normal editor with one empty line.
- **Untrusted text.** The file text is third-party text, and DESIGN's Untrusted text rule applies except its
  40-line clamp (an amendment, §7.9). The editor must wrap lines (`EditorView.lineWrapping`, no sideways scroll at
  375px), show invisible, bidi and control characters as visible tokens (`highlightSpecialChars` with bidi overrides
  and zero-width characters included), and render nothing as markdown or links. The shared editor wraps only for
  Markdown today and doesn't configure special characters, so this changes the shared editor: wrapping becomes an
  option, and the special-characters set applies to every use (the profile and kit editors gain it too, which DESIGN's
  rule already asks of them). Syntax colours are the code-block tokens, never orange.
- **Syntax highlighting**: CodeMirror's own language registry (`@codemirror/language-data`), matched by file name and
  lazy-loaded per language, through the editor's `languageSlot`; unknown types are plain. If the registry turns out
  heavy, fall back to the three languages already bundled (JSON, Markdown, YAML). [Q7, flagged for Or.]
- **Save footer**: DESIGN's Page forms footer at the bottom of the pane column: the outcome line above ghost Discard
  and primary **Save changes**, side by side (at 200% text, Save wraps under Discard, right-aligned), sticky only while
  dirty or while an outcome shows, plate background and top rule, no blur. Saving shows "Saving…" with a spinner, and
  the elapsed time after 10s; success shows "Saved" in the outcome line, faded in over 150ms (no toast). Discard is
  instant with an inline Undo. Focus stays in the editor after Save or Discard.
- **One note at a time**, in DESIGN's priority (error, refusal, conflict, hint). A conflict replaces the "Changed on
  disk" line; they never stack.
- **Changed on disk**: on window focus (and on Refresh) the page refetches the open file's `GET /file` (at most
  1 MiB of content, acceptable for a focus check), not while a save is in flight, and never replacing a conflict block
  already shown. If the hash differs, a quiet inline line above the editor, `role="status"` (polite): clean, "Changed
  on disk · Reload"; dirty, "Changed on disk. Your edits are kept." with Reload. Nothing reloads by itself.
- **Save conflict** (409 with a hash): the conflict block. Its copy and its Reload and Overwrite are the profile
  editor's, with two changes so typed text is never lost by one keypress: on mount focus goes to the block container
  (`tabindex="-1"`, `role="alert"`), never to a button (DESIGN: a submit moves focus to the problem, not its remedy);
  and **Reload with a dirty draft is instant with an inline Undo** ("Reloaded from disk · Undo") that restores the
  draft. The same Undo applies to the "Changed on disk" line's Reload. Extract the block into a shared component; the
  profile editor takes the same two changes (its Reload has the same flaw).
- **Deleted on disk**: the focus check finds the file gone (404 `path_not_found`): the line says "Deleted on disk.
  Your edits are kept." A save then gets 409 with `currentHash: null`, and the block reads "This file was deleted on
  disk." with one action, **Recreate file** (the Overwrite call, `baseHash=none`), and no Reload: there is nothing to
  reload. [Q9, flagged for Or.]
- **Image**: on a plate, fit to the pane, never upscaled, `alt` the file name; dimensions in the file strip. No
  checkerboard.
- **Everything else**: the download card (a plate with a rule edge, never nested): a 16px file icon, the reason
  ("Larger than 1 MB", or "This type isn't previewed"), and one outline Download. The file strip then has no Download,
  so there are never two. Download is an `<a download>` to `GET /raw?download=1`, named "Download <file name>", per the
  Attachments rule, not a fetch button.
- **Refused read or save**: an error-toned line with the alert icon, in the outcome line for a save (edits stay) and
  in the pane for a read ("Couldn't open it: Permission denied" with Retry).
- **Skeletons** are static plates at real row heights, no shimmer: eight tree rows; a strip and a plate in the pane. The
  editor mounts once the content is known, so nothing shifts.

### 7.6 Page states

- Unknown agent: the app's `ResourceNotFound`, as Usage does.
- **Workspace deleted**, with no draft: the page keeps the 48px header with `BackToAgent` and shows an Archivo 16/20
  state heading "This workspace was deleted", one muted line "Its files are no longer on this host.", and a "Back to
  Ada" link. No tree, no Refresh.
- **Workspace deleted while the editor holds a draft**: the page, the editor and the draft stay; an error line says
  "This workspace was deleted. Your edits are kept.", and Save fails with that message.
- Path not found: an Archivo state heading "Nothing at this path" and a link "Open <nearest existing folder>" from
  the breadcrumb.

### 7.7 Reaching the page

- The agent menu (`features/agents/agent-menu.tsx`) gets **Files** right after Usage ("Configure, Usage, Files, Open
  tasks…"), with lucide `Folder` like its neighbours. It shows for every agent, terminated and archived included: never
  gated by `canConfigure`, and listed for ended agents on the Agents page too (`endedInList`, which today lists only
  Usage and Open tasks).
- The command palette gets **Files** on every agent page except Files itself: `AGENT_PAGE` in
  `features/palette/command-palette.tsx` (today `chat|session|config`) learns `usage` and `files` and accepts the
  splat (`/files/...`); Files is a plain entry in the agent-page group, worded like its siblings, with no key hint. It
  opens `/agents/<ref>/files`. Offering Chat, Session and Configure on the Usage and Files pages too (the designer's
  suggestion) is out of scope: a separate palette change.
- Nothing more visible (no header button, no details-panel link). Or will say in the PR's UX review if he wants more.

### 7.8 Navigation highlight

The agent's sidebar row is active on its Files page, as on Chat, Session and Configuration. Files is not a nav item and
has no `g` shortcut.

### 7.9 DESIGN.md amendments (shipped in the implementation PR)

1. **Layout → Agent views**: the agent's sidebar row is active on its Files page too, alongside Chat, Session and
   Configuration. Files is not a nav item and has no `g` shortcut.
2. **Components → Untrusted text**: add "The Files editor is the one exception to the clamp: an editable whole file
   opens in full. It still wraps, shows invisible, bidi and control characters as tokens, and is never markdown or
   links."
3. **Components → a new "Files" entry**: the 46rem container breakpoint (a 14rem tree and a pane of at least 32rem,
   else the drill layout with Up); the 48px header plus the 40px path strip (breadcrumb with a "…" collapse, the
   link target as its own mono line); the tree (names only, link and broken-link glyphs, capped-folder row, folder
   states); the listing (columns from 40rem, absolute times); the editor's Untrusted-text exception; the Page forms
   footer; Reload with Undo; and the conflict block's focus on the container, not a button.
4. **Components → Page forms / conflict**: "A conflict block takes focus on its container, never on Reload or
   Overwrite; Reload over a dirty draft is instant with an inline Undo." This applies to the profile and kit editors
   too.

The profile and kit editors' Discard has no Undo today (a gap that was already there); adding it is out of scope here.
Only the conflict block's two changes reach them.

No pitch or Don'ts change: the tree uses no orange except the focus ring, and no 30° shapes.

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
- Web (app-level, mocked network): opening a URL opens that file with its ancestors expanded; a folder URL shows its
  listing; edit then Save shows "Saved"; a 409 moves focus to the conflict block (not a button) and Overwrite saves;
  Reload over a dirty draft then Undo restores the draft; focus after an outside change shows "Changed on disk"; a
  deleted file offers Recreate file; the deleted-workspace page without a draft, and the kept draft with the error
  line when it has one; leaving with unsaved edits asks; Files opens for a terminated agent and its BackToAgent links
  to its Chat; the tree's keyboard (arrows move without navigating, Enter opens); the agent menu shows Files for an
  ended agent; the palette offers Files on chat, session, config and usage pages.
- Shared editor: invisible and bidi characters render as tokens in every editor (the profile editor too).
- Hardening untouched: the existing `SafeFs`, links and kit/profile tests must keep passing unchanged.

## 9. Left to the builder

The cap's exact value after measuring; whether the temp-and-rename and conflict-block code is extracted or reused in
place; the shared header helper's name and home; skeleton and empty-state details (the designer reviews the UI);
the exact error copy within the rules above.

## 10. Reused, not rebuilt

- `writeAtomic` (`workspace/files.ts`) for the save's temp-and-rename, with an optional mode.
- The template editor of the task text is now the profile and kit editors: the base-hash check is `fileHash`
  (`profiles/profile-index.ts`) and kit-index `writeLocked`'s compare-then-temp-and-rename; `KeyLock` from
  `profiles/key-lock.ts`.
- ADR 0031 (not in this checkout) is implemented in `uploads/sniff.ts` and `routes/uploads.ts`; both are reused (sniff
  unchanged; the serving headers and `disposition()` extracted into a shared helper). The 1 MiB text cap is the one
  new number and moves to `@open-factory/shared`.
- The shared code editor, its `Mod-s` binding and `languageSlot` (gaining a wrapping option and special-character
  tokens, §7.5); the profile editor's conflict block, extracted and amended (focus on the container, Reload with
  Undo), and its `useBlocker` guard; `BackToAgent`, `ResourceNotFound`, the agent menu and the palette.

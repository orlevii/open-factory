# Workspace File Browser, Part 1 of 2: Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal (part 1):** the shared schemas and the four server routes, behind a signed-in session, that follow links by design (spec §4, §6). Part 2 (`2026-11-30-workspace-file-browser-2-web.md`) builds the web page on top. **Whole feature:** a Files page per agent at `/agents/<ref>/files/<path>`: browse the workspace tree (following every link), view text, preview images, edit and save text with the base-hash conflict check, and download any file.

**Architecture:** A new server module `apps/server/src/files/` (plain `fs` that follows links, by design) behind four signed-in-human routes under `/api/agents/:ref/files` (`list`, `file`, `raw`, `PUT file`). Zod schemas and the 1 MiB text cap live in `@open-factory/shared`. The web gets one splat route `agents.$ref_.files.$.tsx`, a `features/files/` folder (tree, listing, path strip, open-file views, a draft hook), a shared conflict block extracted from the profile editor, and small changes to the shared code editor (wrapping, special-character tokens, a lazy language by file name).

**Tech Stack:** TypeScript, Fastify + fastify-type-provider-zod, Zod, Postgres (tests only), React 19, TanStack Router/Query, CodeMirror 6 (`@codemirror/language-data` new), Tailwind 4 container queries, Vitest + Testing Library, Biome.

**Spec:** `docs/superpowers/specs/2026-11-30-workspace-file-browser-design.md` (decision issue #233). Read it first; section numbers below (§n) point into it.

**Branch:** `files/1-server`, created from `spec/files-file-browser`. Its own PR, "Part of #233" (it doesn't close the issue). Part 2 stacks on it.

## Before Task 1: environment

- [ ] Work in a worktree: `git -C /home/ubuntu/projects/open-factory worktree add .worktrees/files-1 -b files/1-server spec/files-file-browser`, then `cd /home/ubuntu/projects/open-factory/.worktrees/files-1 && pnpm install` (your own `node_modules`; never share one).
- [ ] Test Postgres (never :5432): `docker run -d --name pg-files -e POSTGRES_PASSWORD=password -p 5444:5432 postgres:18` (if it exists: `docker start pg-files`). Then `export DATABASE_URL=postgres://postgres:password@localhost:5444/postgres` in every shell that runs server tests.
- [ ] Baseline: `pnpm lint 2>&1 | tail -3` shows **57 warnings** and no errors. Record it; the branch must not add warnings.
- [ ] The host has 7 GB: run one heavy job at a time (never the full suite, a build and a dev server together).

## Global Constraints

- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"`, **no Co-Authored-By trailer**. Check with `git log -1 --format='%an <%ae>%n%B'` → `Or Levi <orlevi128@gmail.com>`, no trailer. Never push. One commit per task unless a step says otherwise.
- **No backward compatibility (ADR 0028):** replace and delete; no shims, aliases or fallbacks. `AUTO_PREVIEW_BYTES` is replaced by `MAX_TEXT_BYTES`, not aliased.
- **Plain names only** in code, comments, commits and the PR (no factory mentions).
- **Never** ports 3000/3001/5432 or the real `FACTORY_HOME`. Dev server: `PORT=3144` (agent port 3145), `FACTORY_HOME=/tmp/files-home`.
- **The boundary (§4):** only `apps/server/src/files/` follows links. `workspace/safe-fs.ts`, `workspace/links.ts`, `kits/kit-index.ts`, `profiles/profile-index.ts` write paths and every MCP tool are **not modified**. Their tests must pass unchanged.
- **Values:** `MAX_TEXT_BYTES = 1_048_576` (bytes on disk, shared). `MAX_LIST_ENTRIES = 1000` (server, `apps/server/src/files/workspace-files.ts`). Hash is `fileHash` (sha-256 hex) from `apps/server/src/profiles/profile-index.ts`. Images: whatever `uploads/sniff.ts` says (no thresholds copied).
- **Error codes:** 400 `invalid_path`; 401 (no session); 404 `agent_not_found` / `workspace_deleted` / `path_not_found`; 409 `changed_on_disk` with `currentHash` (the code the profile editor already handles); 413 (body over cap); 422 `fs_error` / `not_a_folder` / `not_a_file` / `not_a_regular_file`.
- **Exact copy (§7):** "This workspace was deleted" / "Its files are no longer on this host." / "Back to <name>"; "Nothing at this path" / "Open <folder>"; "Showing 1,000 of 31,204 items. The rest aren't listed; open one by its address." (numbers with `toLocaleString("en-US")`); "This folder is empty."; "Empty"; "Loading…"; "Couldn't load · Retry"; "Link target missing: <target>"; "Changed on disk · Reload" (clean) / "Changed on disk. Your edits are kept." + Reload (dirty); "Deleted on disk. Your edits are kept."; conflict "This file changed on disk since you opened it." with Reload and Overwrite; deleted conflict "This file was deleted on disk." with "Recreate file"; "Reloaded from disk" + "Undo"; "Saving…", "Saved", "Discarded" + "Undo"; "This workspace was deleted. Your edits are kept."; "Larger than 1 MB" / "This type isn't previewed"; "Couldn't open it: <reason>" + Retry; document title "<file> · Files · <name>" (root: "Files · <name>"); h1 "Files" (as Usage's is "Usage"; the agent is in the document title and BackToAgent).
- **Testing (AGENTS.md):** behaviour only; no class or style assertions; failure cases beside happy paths; server tests on real Postgres via `makeTestApp`; web tests through `renderApp` + `mockApi`; one behaviour per test, named for it.
- **React (react-best-practices, composition-patterns):** derive state in render, never mirror it in effects; parallel queries for ancestor folders (`useQueries`), never a waterfall; no boolean-prop variants: the open file is a switch over `view.kind` rendering explicit components (`TextFile`, `ImageFile`, `DownloadCard`, `FolderListing`, `BrokenLink`); no components defined inside components; CodeMirror and `@codemirror/language-data` stay in lazy chunks.

## Review Focus

1. **A file name or folder with spaces, `#`, `?`, `%` or non-ASCII characters.** Expected: the URL round-trips (each segment encoded once), the API gets the right path, Download names it correctly. Test in Task 9 (`paths.ts`) and Task 14 (opening `notes/a b#1%.md`).
2. **A link cycle (`loop -> .`) or a link chain.** Expected: listing works (the entry is a folder); walking deeper eventually gets the OS's ELOOP as 422 `fs_error`, never a hang or 500. Test in Task 4.
3. **The agent rewrites the open file while the human types, then the human saves.** Expected: 409, edits kept, focus on the block. Test in Task 19.
4. **A CRLF file and a file without a trailing newline.** Expected: saved bytes equal what the editor holds; an untouched file's Save is disabled and a round trip changes nothing. Test in Task 7 (server, bytes exact) and Task 18 (CRLF content isn't dirty on open).
5. **Pressing Back after editing.** Expected: the leave guard asks; cancelling keeps the draft and the URL. Test in Task 18.

---

## Phase A: shared and server

### Task 1: Shared schemas, the text cap, and raw-text fetch

**Files:**
- Create: `packages/shared/src/files.ts`, `packages/shared/src/files.test.ts`
- Modify: `packages/shared/src/index.ts` (export `./files.ts`), `packages/shared/src/api-fetch.ts`, `packages/shared/src/api-fetch.test.ts`
- Modify: `apps/web/src/features/session/attachment-list.tsx:17` (delete `AUTO_PREVIEW_BYTES`, import `MAX_TEXT_BYTES`), and every importer (`git grep -n AUTO_PREVIEW_BYTES`)
- Modify: `apps/web/src/test/mock-api.ts` (a non-JSON request body is recorded as its string, not parsed)

**Interfaces (Produces):**
```ts
export const MAX_TEXT_BYTES = 1_048_576;
export const fileEntrySchema: z.ZodType<FileEntry>;   // { name, kind: "folder"|"file"|"broken", isLink, linkTarget?, size?, modifiedAt? (ISO) }
export const folderListingSchema;                      // { path, linkTarget?, entries: FileEntry[], total: number }
export const fileViewSchema;                           // discriminated on kind:
//   { kind:"folder" } | { kind:"text", content, hash } | { kind:"image", mime, width, height } | { kind:"file", tooLarge: boolean }
export const openFileSchema;                           // { path, linkTarget?, size, modifiedAt, view: FileView }
export const savedFileSchema;                          // { hash, size, modifiedAt }
export type FileEntry, FolderListing, FileView, OpenFile, SavedFile;
// apiFetch gains: text?: string  → sends it raw with content-type "text/plain; charset=utf-8" (exclusive with body)
```

- [ ] **Step 1: failing tests.** `files.test.ts`: `test("a text view without a hash is refused", …)` → `fileViewSchema.safeParse({ kind: "text", content: "" }).success === false`; `test("an unknown view kind is refused", …)`. `api-fetch.test.ts`: `test("text sends the raw string as text/plain", …)` with a fake `fetchImpl` capturing `init`: `init.body === "a\nb"`, `headers.get("content-type") === "text/plain; charset=utf-8"`.
- [ ] **Step 2:** `pnpm vitest run packages/shared/src/files.test.ts packages/shared/src/api-fetch.test.ts` → FAIL (missing module / wrong body).
- [ ] **Step 3:** implement; replace `AUTO_PREVIEW_BYTES` with `MAX_TEXT_BYTES` at every use; make `mockApi` record `body` as `JSON.parse` when it parses, else the raw string.
- [ ] **Step 4:** same command → PASS; `pnpm test:related apps/web/src/features/session/attachment-list.tsx` → PASS.
- [ ] **Step 5:** commit `feat(shared): file browser schemas and the 1 MiB text cap`.

### Task 2: Walked paths

**Files:** Create `apps/server/src/files/walked-path.ts`, `apps/server/src/files/walked-path.test.ts`

**Interfaces (Produces):**
```ts
/** "" is the root. Throws ApiError(400, "invalid_path", "That isn't a valid path.") */
export function parseWalkedPath(raw: string): string[];          // segments
export function resolveWalked(workdir: string, segments: string[]): string; // path.join(workdir, ...segments)
```

- [ ] **Step 1: failing test.** `test.each(["/etc", "a/../b", "..", "./a", "a//b", "a/", "a\0b"])("%j is refused as invalid_path", …)` expecting a thrown `ApiError` with `status 400`, `code "invalid_path"`; `test.each([["", []], ["projects/open-factory/a b#1%.md", ["projects","open-factory","a b#1%.md"]], [".claude-config", [".claude-config"]]])("%j parses to its segments", …)`.
- [ ] **Step 2:** `pnpm vitest run apps/server/src/files/walked-path.test.ts` → FAIL.
- [ ] **Step 3:** implement (split on `/`; reject leading `/`, empty, `.`, `..`, NUL; `ApiError` from `apps/server/src/errors.ts`).
- [ ] **Step 4:** → PASS. **Step 5:** commit `feat(server): walked workspace paths`.

### Task 3: One helper for served-file headers

**Files:** Create `apps/server/src/http/served-file.ts`; Modify `apps/server/src/routes/uploads.ts:24-36,130-145`.

**Interfaces (Produces):**
```ts
export function contentDisposition(type: "inline" | "attachment", asciiName: string, originalName: string): string;
/** content-type, nosniff, CSP "default-src 'none'; sandbox", cache-control "private, no-store", content-disposition */
export function servedFileHeaders(reply: FastifyReply, o: { mime: string; type: "inline" | "attachment"; asciiName: string; originalName: string }): FastifyReply;
```
`asciiName` is the safe ASCII form (uploads keeps computing it from `storedPath`, stripping its prefix; the file browser passes the file name with non-ASCII and `"` replaced by `_`).

- [ ] **Step 1:** move `disposition()` and the five headers into the helper; uploads calls it. No behaviour change.
- [ ] **Step 2:** `pnpm vitest run apps/server/src/routes/uploads.test.ts` → PASS (the existing header assertions are the guard).
- [ ] **Step 3:** commit `refactor(server): share the served-file headers`.

### Task 4: `GET /list` and the route boundary

**Files:**
- Create: `apps/server/src/files/workspace-files.ts`, `apps/server/src/files/fs-error.ts`, `apps/server/src/routes/files.ts`, `apps/server/src/routes/files.test.ts`, `apps/server/src/routes/files.fixtures.ts`
- Modify: `apps/server/src/app.ts` (import and `await app.register(filesRoutes)` beside `uploadsRoutes`)

**Interfaces (Produces):**
```ts
// fs-error.ts: ENOENT → ApiError(404,"path_not_found","Nothing at this path."); any other errno → ApiError(422,"fs_error", plain reason)
export function fsError(e: unknown): ApiError;
export const plainReason: (code: string | undefined) => string; // EACCES→"Permission denied", EROFS→"Read-only file system", ELOOP→"Too many links", ENOTDIR→"Not a folder", EISDIR→"Is a folder", other→"The file system refused it"
// workspace-files.ts
export const MAX_LIST_ENTRIES = 1000;
export class WorkspaceFiles {
  constructor(factoryHome: string);
  /** Throws 404 workspace_deleted when agents/<ref>/workspace isn't a folder. */
  root(ref: string): Promise<string>;
  list(ref: string, segments: string[]): Promise<FolderListing>;
}
// files.ts: export const filesRoutes: FastifyPluginAsyncZod; addHook("onRequest", requireUser);
// every handler: agent = await app.store.agentByRef(ref) → 404 agent_not_found (NO_AGENT_AT_REF); any status (terminated too)
// files.fixtures.ts (tests only): seedWorkspace(workdir) writes the tree below and returns nothing
```
Fixture tree (in `files.fixtures.ts`), used by Tasks 4 to 8:
```
AGENTS.md ("# Agent\n"), notes/todo.md, notes/crlf.txt ("a\r\nb"), .claude-config/settings.json,
pic.png (a valid 2×3 PNG; reuse the PNG builder from apps/server/src/uploads/sniff.test.ts if exported, else a 67-byte literal),
bin.dat (bytes 0..255), page.html ("<html><body>x</body></html>"), big.txt (MAX_TEXT_BYTES+1 bytes of "a"),
exact.txt (MAX_TEXT_BYTES bytes of "a"), empty.txt (""), many/ (1,005 empty files f0000..f1004),
outside -> <a mkdtemp folder outside FACTORY_HOME holding secret.txt> (symlink), gone -> ./nope (broken symlink), loop -> . (symlink)
```

List algorithm (§6.3): `readdir(dir, { withFileTypes: true })`; for symlink dirents only, `stat` to learn folder/file/broken; sort folders first, then by name with `a < b ? -1 : a > b ? 1 : 0` (code-unit order: dotfiles first, locale-independent); `total = all.length`; cut to `MAX_LIST_ENTRIES`; only then `lstat` (size, mtime) and `readlink` the kept entries, in parallel (`Promise.all`). `linkTarget` on the listing itself when the folder's own walked path is a link (`lstat` the folder). A file path → 422 `not_a_folder`.

- [ ] **Step 1: failing tests** in `files.test.ts` (one `makeTestApp` per file, `seedAgent({handle:"ada"})`, `seedWorkspace(t.seededWorkdir("ada"))`, signed-in cookie; `const ROUTES = [["GET","list?path="]]` exported at the top: later tasks append rows):
  - `test("the root lists folders first, then files, dotfiles included, with link kinds and targets")`: the first five names are exactly `[".claude-config","loop","many","notes","outside"]` (folders first, code-unit order), then the files, `AGENTS.md` first; `outside` has `isLink: true, kind: "folder", linkTarget: <the outside path>`; `gone` has `kind: "broken"`, `linkTarget: "./nope"`; `AGENTS.md` has `size: 8` and an ISO `modifiedAt`.
  - `test("a folder over the cap returns 1,000 entries and the full total")` on `many` → `entries.length === 1000`, `total === 1005`, last entry `f0999`.
  - `test("a link outside the workspace is followed")` → `list?path=outside` lists `secret.txt` (the deliberate boundary).
  - `test("walking a link cycle ends in fs_error, never a hang")` → `list?path=` + `"loop/".repeat(50) + "notes"` → 422 `fs_error`.
  - `test("a file path is not a folder")` → `list?path=AGENTS.md` → 422 `not_a_folder`.
  - `test("a missing path is path_not_found")` → 404.
  - `test.each(ROUTES)("%s %s needs a session", …)` → 401 without the cookie.
  - `test.each(ROUTES)("%s %s refuses a .. path", …)` → 400 `invalid_path` (path `a/../b`).
  - `test.each(ROUTES)("%s %s for an unknown agent is agent_not_found")` (ref `UNKNOWN_REF` from `apps/server/src/test/principals.ts`) → 404.
  - `test.each(ROUTES)("%s %s for a missing workspace is workspace_deleted")`: seed `bo`, `rm -rf` its workdir → 404 `workspace_deleted`.
  - `test("a terminated agent's workspace still lists")`: set `terminatedAt` on `ada2` as `routes/uploads.test.ts:40-48` does → 200.
- [ ] **Step 2:** `DATABASE_URL=… pnpm vitest run apps/server/src/routes/files.test.ts` → FAIL (404s from no route).
- [ ] **Step 3:** implement `fsError`, `WorkspaceFiles.root/list`, `filesRoutes` with `GET /api/agents/:ref/files/list` (`querystring: z.object({ path: z.string().default("") })`, `response: { 200: folderListingSchema }`).
- [ ] **Step 4:** → PASS. Also `pnpm vitest run apps/server/src/workspace` → PASS unchanged.
- [ ] **Step 5:** commit `feat(server): list an agent's workspace folders`.

### Task 5: `GET /file`

**Files:** Modify `apps/server/src/files/workspace-files.ts`, `apps/server/src/routes/files.ts`, `apps/server/src/routes/files.test.ts`.

**Interfaces (Produces):** `WorkspaceFiles.open(ref, segments): Promise<OpenFile>`.

Algorithm: `stat` (follows links) → folder: `{kind:"folder"}`; not `isFile()` (FIFO, socket, device): `{kind:"file", tooLarge:false}` without opening it; size 0: `{kind:"text", content:"", hash: fileHash(empty)}`; otherwise read the first `min(size, MAX_TEXT_BYTES)` bytes with `open`+`read` (never the whole of a bigger file), `sniffType(head)`: image → image view; size > cap → `{kind:"file", tooLarge:true}`; text → `{kind:"text", content: head.toString("utf8"), hash: fileHash(head)}`; else `{kind:"file", tooLarge:false}`. `linkTarget` when the walked path's last segment is a link.

- [ ] **Step 1: failing tests:**
  - `test("a text file opens with its content and hash")`: `AGENTS.md` → `view: { kind: "text", content: "# Agent\n", hash: <sha256 hex of it> }`.
  - `test("exactly 1 MiB is text; one byte more is a too-large file")` (`exact.txt`, `big.txt`).
  - `test("an empty file is empty text")`.
  - `test("an image within the upload limits opens as an image")` → `{ kind:"image", mime:"image/png", width:2, height:3 }`.
  - `test.each(["bin.dat","page.html"])("%s is download-only")` → `{ kind:"file", tooLarge:false }`.
  - `test("a folder answers folder")` (`notes`).
  - `test("a FIFO is download-only and opening it doesn't hang")`: `execFileSync("mkfifo", [path])` in the workdir → `{ kind: "file", tooLarge: false }` within the default test timeout.
  - `test("a file through a link carries the link target")`: symlink `notes/link.md -> todo.md` → `linkTarget: "todo.md"`.
  - Append `["GET","file?path="]` to `ROUTES`.
- [ ] **Step 2:** run the file → FAIL. **Step 3:** implement. **Step 4:** → PASS. **Step 5:** commit `feat(server): open a workspace file`.

### Task 6: `GET /raw`

**Files:** Modify `workspace-files.ts`, `files.ts`, `files.test.ts`.

**Interfaces (Produces):** `WorkspaceFiles.raw(ref, segments): Promise<{ stream: ReadStream; size: number; name: string; image?: ImageMime }>`; folder → 422 `not_a_file`; non-regular → 422 `not_a_regular_file`. Route: `?path=&download=1`; image and not `download` → `inline` with its mime; else `attachment` with `application/octet-stream`; via `servedFileHeaders` (Task 3) plus `content-length`.

- [ ] **Step 1: failing tests:**
  - `test("an image is served inline with its sniffed type")`: headers `content-type: image/png`, `x-content-type-options: nosniff`, `content-security-policy: default-src 'none'; sandbox`, `cache-control: private, no-store`, `content-disposition` starts with `inline`.
  - `test.each(["AGENTS.md","page.html","bin.dat","big.txt"])("%s downloads as an octet-stream attachment")`: `content-type: application/octet-stream`, disposition starts with `attachment`, body bytes equal the file.
  - `test("download=1 makes an image an attachment")`.
  - `test("a non-ASCII name keeps its original in filename*")`: `ü.txt` → disposition contains `filename*=UTF-8''%C3%BC.txt`.
  - `test("a FIFO is refused, not streamed")` → 422 `not_a_regular_file`. `test("a folder is not a file")` → 422 `not_a_file`.
  - Append `["GET","raw?path="]` to `ROUTES`.
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS; commit `feat(server): download and preview workspace files`.

### Task 7: `PUT /file` (save)

**Files:** Modify `apps/server/src/workspace/files.ts` (`writeAtomic`), `workspace-files.ts`, `files.ts`, `files.test.ts`.

**Interfaces (Produces):**
```ts
// workspace/files.ts: the existing writeAtomic gains an optional mode, applied with chmod to the temp file before the rename
export async function writeAtomic(file: string, data: string | Buffer, mode?: number): Promise<void>;
// WorkspaceFiles
save(ref: string, segments: string[], content: Buffer, baseHash: string | null): Promise<SavedFile>;
```
Reuse `writeAtomic` (`apps/server/src/workspace/files.ts`), the existing single-file temp-and-rename helper, called on the resolved real path. Not `kit-index.ts` `writeLocked` (it writes several files without following links). Changes to `writeAtomic`: (a) an optional `mode` parameter: `if (mode !== undefined) await chmod(tmp, mode);` between `writeFile` and `rename` (one line; `chmod` is already imported); (b) its doc comment becomes "Atomic write of one file: a temp file beside it, then a rename. It follows whatever `file` names; callers decide whether that may be a link (agent workdirs go through `SafeFs`)." Its `mkdir -p` of the parent is harmless here: step 3 resolves the real folder first, so a missing parent already fails as 422 before the write (the `a missing parent folder is fs_error` test below pins it and must show the folder was not created). Its existing caller passes no mode and is unchanged.

Route: `PUT /api/agents/:ref/files/file?path=&baseHash=` where `baseHash` is 64 hex chars or `none` (→ `null`). Its own content-type parser for `text/plain` returning a `Buffer` (`parseAs: "buffer"`), scoped to the plugin, and `bodyLimit: MAX_TEXT_BYTES` on the route (Fastify answers 413).

Save algorithm, under `KeyLock` (`profiles/key-lock.ts`, one instance per `WorkspaceFiles`) keyed by the real path:
1. `walked = resolveWalked(root, segments)`; `l = lstat(walked)` (catch ENOENT).
2. If `l` is a symlink and `stat(walked)` fails with ENOENT → 422 `fs_error`, message "The link's target is missing".
3. `real = l ? realpath(walked) : path.join(realpath(dirname(walked)), basename(walked))` (a missing parent → ENOENT → 422 `fs_error`, not 404: map it explicitly).
4. If `real` exists and isn't a regular file → 422 `not_a_regular_file`.
5. `current = exists ? fileHash(readFile(real)) : null`; `current !== baseHash` → `ApiError(409, "changed_on_disk", "This file changed on disk since you opened it.", { currentHash: current })`.
6. `writeAtomic(real, body, existingMode)` (`existingMode` = `stat.mode & 0o7777` of the existing file, `undefined` when recreating); respond `{ hash: fileHash(body), size, modifiedAt }`.

- [ ] **Step 1: failing tests:**
  - `test("a save with the opened hash writes the bytes exactly")`: `notes/crlf.txt` with body `"x\r\ny"` → 200; disk equals `"x\r\ny"`; response `hash` equals sha256 of it.
  - `test("a stale hash is changed_on_disk with the current hash, and the file is untouched")`.
  - `test("after a delete, the opened hash gets currentHash null, and baseHash=none recreates the file")`.
  - `test("saving through a link keeps the link and changes its target")`: `notes/link.md -> todo.md`; after save `lstat(link).isSymbolicLink()` and `todo.md` has the new bytes.
  - `test("saving through a link whose target is gone is refused and the link stays")` (`gone`) → 422 `fs_error`, `readlink` unchanged.
  - `test("the file's mode survives a save")`: `chmod 0o640` before; after, `(stat.mode & 0o777) === 0o640`.
  - `test("a 1 MiB body of newlines saves")`: `"\n".repeat(MAX_TEXT_BYTES)` → 200.
  - `test("a body over 1 MiB is 413")`.
  - `test("a missing parent folder is fs_error")` (`nope/new.md`, `baseHash=none`) → 422, and `nope/` does not exist afterwards.
  - `test("a read-only file's save shows the OS reason")`: `chmod 0o444` on the file **and** `0o555` on its folder → 422 `fs_error` with message "Permission denied" (skip with `test.skipIf(process.getuid?.() === 0)`).
  - `test("two saves with the same base hash: one wins, one is changed_on_disk")` (`Promise.all`).
  - `test("a save through a link outside the workspace writes there")` (`outside/secret.txt`).
  - Append `["PUT","file?baseHash=none&path="]` to `ROUTES` (send a `text/plain` body).
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS (`pnpm vitest run apps/server/src/routes/files.test.ts apps/server/src/kits apps/server/src/profiles` → PASS); commit `feat(server): save workspace files with the base-hash check`.

### Task 8: Server wrap-up check

- [ ] **Step 1:** `pnpm --filter @open-factory/server exec tsc --noEmit` → clean. `pnpm biome check apps/server/src/files apps/server/src/routes/files.ts apps/server/src/http` → no new warnings.
- [ ] **Step 2:** `git diff spec/files-file-browser -- apps/server/src/workspace apps/server/src/kits apps/server/src/profiles apps/server/src/mcp` → only `apps/server/src/workspace/files.ts`'s `writeAtomic` (the optional mode and its doc comment). Everything else is untouched (the hardened paths).
- [ ] **Step 3:** commit fixes, if any.

## Part 1 close

### Task 8R: Whole-branch review

- [ ] **Step 1:** use superpowers:requesting-code-review: a fresh reviewer over `git diff spec/files-file-browser...HEAD` with the spec (§4, §6), this plan's Global Constraints and Review Focus items 2 and 4. Ask specifically: does anything outside `apps/server/src/files/` follow links or change no-follow behaviour (the only allowed change outside it is `writeAtomic`'s optional mode and doc comment); can any route be reached without a session; is a FIFO or a file over 1 MiB ever read whole; does a save through a link keep the link; does a missing parent fail without creating the folder; are errors 4xx with plain reasons, never 500.
- [ ] **Step 2:** fix each finding in its own commit; re-run the touched test files.

### Task 8V: Verification

- [ ] **Step 1:** `pnpm typecheck` → clean.
- [ ] **Step 2:** `pnpm lint 2>&1 | tail -3` → 0 errors and **57 warnings** (the base count; no new ones).
- [ ] **Step 3:** `DATABASE_URL=postgres://postgres:password@localhost:5444/postgres pnpm test` → all pass (alone on the host; nothing else heavy running).
- [ ] **Step 4:** `pnpm build` → succeeds.
- [ ] **Step 5:** record the totals (tests passed, warnings) for the PR body.

### Task 8P: PR body

- [ ] **Step 1:** write `/home/ubuntu/projects/open-factory/.worktrees/files-1-pr-body.md` (never committed) following `.github/pull_request_template.md`, every section filled, template comments removed:
  - Title line: `feat(server): workspace file routes (list, read, raw, save) that follow links`.
  - What / Why: link the spec and both plans; "Part 1 of 2 of the workspace file browser; stacked on spec/files-file-browser (itself on status/2-ui, #232); ships in the same deploy. Part 2 adds the web page."
  - A short section **The boundary** summarising spec §4: only `apps/server/src/files/` follows links, why, what stays untouched, and the tests that pin it (the link-outside-workspace test, the 401 sweep).
  - Approach: one bullet per decision, "<decision>, rather than <alternative>, because <reason>": following links only in the new module (not a SafeFs mode, not a static server); walked-path URLs; raw-body save (Fastify's JSON body limit); sniff reuse unchanged; `writeAtomic` reused with an optional mode; regular files only.
  - Changes grouped: shared (schemas, `MAX_TEXT_BYTES`), server (files module, routes, served-file header helper used by uploads too, `writeAtomic` mode).
  - Verification totals (Task 8V).
  - Last lines: `Part of #233` then `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 2:** report the PR body path and the head SHA. Don't push or open the PR.

---

## Spec coverage (part 1)

| Spec | Task(s) |
|---|---|
| §2 decisions 1, 2, 7 (server side) | 4-7 |
| §4 boundary | 4 (link outside workspace test), 7 (save outside), 8, 8R |
| §5 approach A | Phase A layout |
| §6.1 paths | 2 |
| §6.2 states | 4 (401/400/404/workspace_deleted/terminated), 5-7 (fs_error) |
| §6.3 list / file / raw / PUT | 4 / 5 / 6 / 7 |
| §6.3 empty file, 1 MiB, FIFO, mode, link target gone, raw body | 5, 6, 7 |
| §8 testing (routes) | every task's Step 1 |
| §10 reuse | 3 (headers), 7 (fileHash, KeyLock, writeAtomic) |

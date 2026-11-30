# Workspace File Browser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Files page per agent at `/agents/<ref>/files/<path>`: browse the workspace tree (following every link), view text, preview images, edit and save text with the base-hash conflict check, and download any file.

**Architecture:** A new server module `apps/server/src/files/` (plain `fs` that follows links, by design) behind four signed-in-human routes under `/api/agents/:ref/files` (`list`, `file`, `raw`, `PUT file`). Zod schemas and the 1 MiB text cap live in `@open-factory/shared`. The web gets one splat route `agents.$ref_.files.$.tsx`, a `features/files/` folder (tree, listing, path strip, open-file views, a draft hook), a shared conflict block extracted from the profile editor, and small changes to the shared code editor (wrapping, special-character tokens, a lazy language by file name).

**Tech Stack:** TypeScript, Fastify + fastify-type-provider-zod, Zod, Postgres (tests only), React 19, TanStack Router/Query, CodeMirror 6 (`@codemirror/language-data` new), Tailwind 4 container queries, Vitest + Testing Library, Biome.

**Spec:** `docs/superpowers/specs/2026-11-30-workspace-file-browser-design.md` (decision issue #233). Read it first; section numbers below (§n) point into it.

**Branch:** `files/file-browser`, created from `spec/files-file-browser`. One PR.

## Before Task 1: environment

- [ ] Work in a worktree: `git -C /home/ubuntu/projects/open-factory worktree add .worktrees/files-impl -b files/file-browser spec/files-file-browser`, then `cd /home/ubuntu/projects/open-factory/.worktrees/files-impl && pnpm install` (your own `node_modules`; never share one).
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

**Files:** Create `apps/server/src/files/atomic-write.ts`; Modify `workspace-files.ts`, `files.ts`, `files.test.ts`.

**Interfaces (Produces):**
```ts
// atomic-write.ts: temp "<real>.<8 hex>.tmp" beside the real file, writeFile, chmod(mode), rename; the temp is removed on any failure
export async function writeFileAtomic(realPath: string, content: Buffer, mode: number | undefined): Promise<void>;
// WorkspaceFiles
save(ref: string, segments: string[], content: Buffer, baseHash: string | null): Promise<SavedFile>;
```
Not extracted from `kit-index.ts` `writeLocked`: that one writes every temp first, then renames several files, without following links; sharing would change it. This is a fresh single-file helper (the spec leaves this to the builder; recorded here).

Route: `PUT /api/agents/:ref/files/file?path=&baseHash=` where `baseHash` is 64 hex chars or `none` (→ `null`). Its own content-type parser for `text/plain` returning a `Buffer` (`parseAs: "buffer"`), scoped to the plugin, and `bodyLimit: MAX_TEXT_BYTES` on the route (Fastify answers 413).

Save algorithm, under `KeyLock` (`profiles/key-lock.ts`, one instance per `WorkspaceFiles`) keyed by the real path:
1. `walked = resolveWalked(root, segments)`; `l = lstat(walked)` (catch ENOENT).
2. If `l` is a symlink and `stat(walked)` fails with ENOENT → 422 `fs_error`, message "The link's target is missing".
3. `real = l ? realpath(walked) : path.join(realpath(dirname(walked)), basename(walked))` (a missing parent → ENOENT → 422 `fs_error`, not 404: map it explicitly).
4. If `real` exists and isn't a regular file → 422 `not_a_regular_file`.
5. `current = exists ? fileHash(readFile(real)) : null`; `current !== baseHash` → `ApiError(409, "changed_on_disk", "This file changed on disk since you opened it.", { currentHash: current })`.
6. `writeFileAtomic(real, body, existingMode)`; respond `{ hash: fileHash(body), size, modifiedAt }`.

- [ ] **Step 1: failing tests:**
  - `test("a save with the opened hash writes the bytes exactly")`: `notes/crlf.txt` with body `"x\r\ny"` → 200; disk equals `"x\r\ny"`; response `hash` equals sha256 of it.
  - `test("a stale hash is changed_on_disk with the current hash, and the file is untouched")`.
  - `test("after a delete, the opened hash gets currentHash null, and baseHash=none recreates the file")`.
  - `test("saving through a link keeps the link and changes its target")`: `notes/link.md -> todo.md`; after save `lstat(link).isSymbolicLink()` and `todo.md` has the new bytes.
  - `test("saving through a link whose target is gone is refused and the link stays")` (`gone`) → 422 `fs_error`, `readlink` unchanged.
  - `test("the file's mode survives a save")`: `chmod 0o640` before; after, `(stat.mode & 0o777) === 0o640`.
  - `test("a 1 MiB body of newlines saves")`: `"\n".repeat(MAX_TEXT_BYTES)` → 200.
  - `test("a body over 1 MiB is 413")`.
  - `test("a missing parent folder is fs_error")` (`nope/new.md`, `baseHash=none`) → 422.
  - `test("a read-only file's save shows the OS reason")`: `chmod 0o444` on the file **and** `0o555` on its folder → 422 `fs_error` with message "Permission denied" (skip with `test.skipIf(process.getuid?.() === 0)`).
  - `test("two saves with the same base hash: one wins, one is changed_on_disk")` (`Promise.all`).
  - `test("a save through a link outside the workspace writes there")` (`outside/secret.txt`).
  - Append `["PUT","file?baseHash=none&path="]` to `ROUTES` (send a `text/plain` body).
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS (`pnpm vitest run apps/server/src/routes/files.test.ts apps/server/src/kits apps/server/src/profiles` → PASS); commit `feat(server): save workspace files with the base-hash check`.

### Task 8: Server wrap-up check

- [ ] **Step 1:** `pnpm --filter @open-factory/server exec tsc --noEmit` → clean. `pnpm biome check apps/server/src/files apps/server/src/routes/files.ts apps/server/src/http` → no new warnings.
- [ ] **Step 2:** `git diff spec/files-file-browser -- apps/server/src/workspace apps/server/src/kits apps/server/src/profiles apps/server/src/mcp` → empty (the hardened paths are untouched).
- [ ] **Step 3:** commit fixes, if any.

## Phase B: web building blocks

### Task 9: Paths and formatting helpers

**Files:** Create `apps/web/src/features/files/paths.ts`, `paths.test.ts`, `format.ts`, `format.test.ts`.

**Interfaces (Produces):**
```ts
export const segmentsOf: (path: string) => string[];        // "" → []
export const joinPath: (segments: string[]) => string;
export const parentOf: (path: string) => string;            // "a/b" → "a", "a" → ""
export const nameOf: (path: string) => string;              // "" → ""
export const ancestorsOf: (path: string) => string[];       // "a/b/c" → ["", "a", "a/b"]
/** The splat for the router: each segment encodeURIComponent'd once, joined by "/". */
export const toSplat: (path: string) => string;
export const fromSplat: (splat: string | undefined) => string; // decodes each segment with safeDecode (lib/safe-decode.ts)
export const apiPath: (path: string) => string;              // encodeURIComponent(path) for ?path=
export const formatSize: (bytes: number) => string;          // 0 → "0 B", 4300 → "4.2 KB", 1_048_576 → "1 MB" (1024 base, one decimal under 10)
export const formatModified: (iso: string, now: Date) => string; // same year: "30 Nov, 14:32"; else "30 Nov 2025, 14:32" (en-GB, local time)
export const formatCount: (n: number) => string;             // 31204 → "31,204"
```
- [ ] **Step 1: failing tests:** `test.each` round trips: `fromSplat(toSplat(p)) === p` for `"a b#1%.md"`, `"ü/ä?.txt"`, `""`; `ancestorsOf("a/b/c")`; `formatSize` table; `formatModified` same year vs other year (fixed `now`, `TZ` independent by constructing local dates).
- [ ] **Steps 2-5:** `pnpm vitest run apps/web/src/features/files` → FAIL; implement; → PASS; commit `feat(web): file browser paths and formatting`.

### Task 10: Shared editor: wrapping and special-character tokens

**Files:** Modify `apps/web/src/components/code-editor/code-editor-setup.ts`, `code-editor.tsx`, `code-surface.tsx`, `code-textarea.tsx` (accepts and ignores the new props), `code-editor.test.tsx`.

**Interfaces (Produces):** `CodeEditor`/`CodeSurface` props gain `wrap?: boolean` (default `false`; Markdown keeps wrapping as today). `extensionsFor` adds `wrapSlot.of(wrap ? EditorView.lineWrapping : [])` and, for every editor, `highlightSpecialChars({ addSpecialChars: /[‪-‬⁨]/ })` (CodeMirror's defaults already cover the other bidi controls, zero-width space and BOM).

- [ ] **Step 1: failing test** in `code-editor.test.tsx`: `test("a bidi override is shown as a visible token")`: value `"a‮b"`; the rendered editor contains an element with `title` matching `/u202e/i` (CodeMirror's special-char placeholder title).
- [ ] **Step 2:** `pnpm vitest run apps/web/src/components/code-editor` → FAIL. **Step 3:** implement. **Step 4:** → PASS (and `pnpm vitest run apps/web/src/test/profiles.test.tsx` → PASS). **Step 5:** commit `feat(web): code editor wraps on request and shows hidden characters`.

### Task 11: Shared editor: a language by file name

**Files:** Modify `apps/web/package.json` (`pnpm --filter @open-factory/web add @codemirror/language-data`); Create `apps/web/src/components/code-editor/file-language.ts`, `file-language.test.ts`; Modify `code-editor.tsx`, `code-surface.tsx`, `code-editor-setup.ts`.

**Interfaces (Produces):**
```ts
// file-language.ts (imported only from code-editor.tsx, so it stays in the lazy chunk)
export function describeFile(fileName: string): LanguageDescription | null; // LanguageDescription.matchFilename(languages, fileName)
// code-editor-setup.ts: Lang gains "plain" → languageFor("plain") = []
// CodeEditor / CodeSurface: language: Lang | { fileName: string }
//   { fileName } → starts as "plain"; an effect awaits describeFile(name)?.load() and dispatches languageSlot.reconfigure(support);
//   a stale load (the name changed meanwhile) is dropped.
```
- [ ] **Step 1: failing tests** `file-language.test.ts`: `test.each([["main.py","Python"],["app.tsx","TSX"],["Dockerfile","Dockerfile"],["run.sh","Shell"]])("%s is %s")` on `describeFile(n)?.name`; `test("an unknown extension has no language")` (`"notes.zzz"` → `null`).
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS; `pnpm --filter @open-factory/web build` and check the main entry chunk didn't grow by more than 5 kB gzip (compare `dist/assets/index-*.js` gzip size before/after with `gzip -c … | wc -c`); commit `feat(web): code editor highlights any file by name`.

### Task 12: The shared conflict block (and the profile editor's two fixes)

**Files:** Create `apps/web/src/components/forms/conflict-block.tsx`; Modify `apps/web/src/features/profiles/profile-editor.tsx:159,632-656,398-410`, `apps/web/src/test/profiles.test.tsx`.

**Interfaces (Produces):**
```tsx
/** role="alert", tabIndex={-1}, focused on mount (the container, never a button). */
export function ConflictBlock(props: { message: string; detail?: string; children: ReactNode }): JSX.Element;
// children are the actions (Reload / Overwrite / Recreate file), as ghost Buttons
/** "Reloaded from disk · Undo" as an Outcome for the footer line (components/forms/form-outcome.tsx). */
export function reloadedOutcome(onUndo: () => void, key: number): Outcome;
```
Profile editor: render its block through `ConflictBlock` (copy unchanged), delete `focusOnMount`; Reload over a dirty draft keeps the draft in a ref, sets the outcome to `reloadedOutcome(undo)`, and Undo restores it (content and conflict state) and focuses the editor.

- [ ] **Step 1: failing tests** in `apps/web/src/test/profiles.test.tsx`: `test("a refused save moves focus to the conflict message, not a button")` (`screen.getByRole("alert")` has focus); `test("Reload over unsaved edits can be undone")`: after Reload the textbox shows the disk text; click `Undo` → the edited text is back.
- [ ] **Steps 2-5:** `pnpm vitest run apps/web/src/test/profiles.test.tsx apps/web/src/test/profile-config-tab.test.tsx` → FAIL; implement; → PASS; commit `feat(web): conflict block focuses the message and Reload can be undone`.

## Phase C: the Files page

All web tests for the page live in `apps/web/src/test/agent-files.test.tsx`, using `renderApp` and `mockApi` like `apps/web/src/test/agent-usage.test.tsx` (same `vi.mock` of `auth-client` and `ws`). Create `apps/web/src/test/files-fixtures.ts` with builders `listing(path, entries, total?)`, `entry(name, kind, o?)`, `textFile(path, content, hash)`, `imageFile(path)`, `opaqueFile(path, tooLarge)`, `folderFile(path)`, and `filesApi(tree: Record<string, FolderListing>, files: Record<string, OpenFile>)` that answers `GET /api/agents/<ref>/files/list?path=` and `…/file?path=` by decoding `path`, else 404 `path_not_found`.

### Task 13: Route, data, page shell and page states

**Files:** Create `apps/web/src/routes/_app/agents.$ref_.files.$.tsx`, `apps/web/src/features/files/api.ts`, `apps/web/src/features/files/files-page.tsx`, `apps/web/src/features/files/page-states.tsx`; regenerate `apps/web/src/routeTree.gen.ts` (the Vite plugin does it on `pnpm --filter @open-factory/web build`, or run the dev server once).

**Interfaces (Produces):**
```ts
// api.ts
export const filesKey = (ref: string) => ["files", ref] as const;   // one invalidation refreshes the page
export const folderQuery = (ref: string, path: string) => queryOptions({ queryKey: [...filesKey(ref), "list", path], queryFn, staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: false });
export const openFileQuery = (ref: string, path: string) => queryOptions({ queryKey: [...filesKey(ref), "file", path], queryFn, staleTime: 0, refetchOnWindowFocus: "always" });
export const saveFile = (ref: string, path: string, content: string, baseHash: string | null) => Promise<SavedFile>; // apiFetch PUT with text, baseHash ?? "none"
export const rawUrl = (ref: string, path: string, download?: boolean) => string;
// route: params agentRefParams; loader like agents.$ref_.usage.tsx (agent_not_found → notFound()); path = fromSplat(params._splat)
// files-page.tsx
export function FilesPage(props: { agentRef: string; path: string }): JSX.Element;
```
Layout: the page body is an `@container`; the tree column is `hidden @min-[46rem]:block w-56` (14rem); the pane takes the rest. The 48px `PageHeader` with `title` "Files", `documentTitle` per Global Constraints, `actions` = Refresh (ghost, `RefreshCw` icon + "Refresh", icon-only under `@min-[40rem]`, spinner + "Refreshing…" while `useIsFetching({ queryKey: filesKey(ref) }) > 0` after a Refresh press). `BackToAgent` sits at the top of the body as on Usage. Refresh = `qc.invalidateQueries({ queryKey: filesKey(ref) })`. The pane dispatches on `openFileQuery(ref, path)` (Task 15 fills the kinds; here: folder → `FolderListing` placeholder list of names).

Loading: static `Skeleton` plates (`apps/web/src/components/ui/skeleton.tsx`, no shimmer) at real heights: eight 32px tree rows, then a 40px strip and a plate in the pane; the editor mounts only once the content is known.

States (`page-states.tsx`): unknown agent → the route's `notFoundComponent` = `ResourceNotFound` as Usage; `workspace_deleted` (and no draft: Task 19 adds the draft case) → `WorkspaceDeleted` (Archivo state heading, muted line, `Link` "Back to <name>" to `/agents/$ref/chat`), no tree and no Refresh; `path_not_found` → `NothingHere` with "Open <nearest folder>" (the deepest ancestor; root reads "Open Files"); other errors → `ErrorLine` "Couldn't open it: <message>" with Retry.

- [ ] **Step 1: failing tests:**
  - `test("/agents/<ref>/files opens the root's listing")`: heading `"Files"`, `document.title === "Files · Lead"`, the listing shows `notes`.
  - `test("a deleted workspace says so, without a tree or Refresh")`: `GET …/file?path=` → 404 `workspace_deleted` → text "This workspace was deleted", link "Back to Lead" (href `/agents/<ref>/chat`), no `button` named Refresh, no `tree` role.
  - `test("a path that doesn't exist offers its nearest folder")`: `/files/notes/gone.md` → "Nothing at this path", link "Open notes".
  - `test("an unknown agent is not found")` (like Usage's test).
  - `test("Files opens for a terminated agent and Back goes to its chat")`: agent summary with `terminatedAt` set; link `← @lead` has href `/agents/<ref>/chat`.
  - `test("Refresh refetches the open folder")`: count `GET …/list?path=` calls before and after clicking Refresh.
- [ ] **Steps 2-5:** `pnpm vitest run apps/web/src/test/agent-files.test.tsx` → FAIL; implement; → PASS; commit `feat(web): the Files page, its route and states`.

### Task 14: Path strip and folder listing

**Files:** Create `apps/web/src/features/files/path-strip.tsx`, `apps/web/src/features/files/folder-listing.tsx`; Modify `files-page.tsx`, `agent-files.test.tsx`.

**Interfaces (Produces):**
```tsx
export function PathStrip(p: { agentRef: string; path: string; linkTarget?: string }): JSX.Element;
// nav aria-label="Path": "Files" root link, each ancestor a Link to /agents/$ref/files/$ (toSplat), the current segment plain text (aria-current="page");
// when more than 3 segments overflow, the middle ones go in a "…" DropdownMenu (button aria-label "More folders") listing them;
// an "Up" ghost button (ArrowLeft + parent's name, or "Files") shown only under @min-[46rem] (class hidden at and above it);
// linkTarget → its own line: <p>→ <code>{target}</code></p>, mono, break-all.
export function FolderListing(p: { agentRef: string; listing: FolderListing; now: Date }): JSX.Element;
// <ul aria-label="<folder name or Files> contents">; each row a Link with accessible name "<name>, folder|file|link to <target>|link, target missing";
// from @min-[40rem]: columns Name · Size · Modified (absolute, tabular-nums); below: two lines;
// empty → "This folder is empty."; total > entries.length → the cap line (Global Constraints copy).
```
- [ ] **Step 1: failing tests:**
  - `test("the breadcrumb links every ancestor and names the current folder")` at `/files/projects/open-factory/apps`: links "Files", "projects", "open-factory"; "apps" has `aria-current="page"`.
  - `test("a link's target shows under the path")`: listing with `linkTarget: "/home/u/p"` → text `→ /home/u/p`.
  - `test("a listing row opens its folder")`: click `notes, folder` → URL `/agents/<ref>/files/notes` and the listing shows `todo.md`.
  - `test("a capped folder says it's partial and gives the total")`: `total: 31204`, 1,000 entries → "Showing 1,000 of 31,204 items. The rest aren't listed; open one by its address."
  - `test("an empty folder says so")`.
  - `test("a name with spaces and # opens by its own URL")`: click `a b#1%.md, file` → `GET …/file?path=notes%2Fa%20b%231%25.md` was called (Review Focus 1).
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS; commit `feat(web): Files path strip and folder listing`.

### Task 15: The open file: image, download card, broken link, refused read

**Files:** Create `apps/web/src/features/files/open-file.tsx` (the switch), `file-strip.tsx`, `image-file.tsx`, `download-card.tsx`, `broken-link.tsx`; Modify `files-page.tsx`, `agent-files.test.tsx`.

**Interfaces (Produces):**
```tsx
export function OpenFile(p: { agentRef: string; path: string; file: OpenFile }): JSX.Element;
// switch (file.view.kind): "folder" → FolderListing (via folderQuery), "text" → TextFile (Task 18; until then a read-only <pre>),
// "image" → ImageFile, "file" → DownloadCard. A listing entry of kind "broken" opened by URL: the open-file query returns 404,
// and the page shows BrokenLink when the parent listing's entry for this name is "broken".
export function FileStrip(p: { name: string; size: number; modifiedAt: string; download?: string /* href */; dims?: string }): JSX.Element;
// Download is <a download href={rawUrl(ref, path, true)}> with accessible name "Download <name>" (outline button look).
export function ImageFile(…): <img src={rawUrl(ref,path)} alt={name}> fit, never upscaled; strip shows "2 × 3" dims.
export function DownloadCard(p: { name; tooLarge: boolean; href }): plate with FileIcon, "Larger than 1 MB" | "This type isn't previewed", Download link; the strip then has no Download.
export function BrokenLink(p: { target: string }): "Link target missing: <target>"; no editor, no download.
```
- [ ] **Step 1: failing tests:**
  - `test("an image previews with its name as alt text and one Download")`: `img` with `alt="pic.png"` and `src` ending `raw?path=pic.png`; exactly one link named "Download pic.png" whose href has `download=1`.
  - `test.each([[true,"Larger than 1 MB"],[false,"This type isn't previewed"]])("a download-only file says %s's reason")` and exactly one Download link.
  - `test("a broken link says its target is missing")`.
  - `test("a refused read shows the reason and Retry")`: `GET …/file` → 422 `fs_error` "Permission denied" → "Couldn't open it: Permission denied"; Retry refetches.
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS; commit `feat(web): Files image preview and download card`.

### Task 16: The tree

**Files:** Create `apps/web/src/features/files/file-tree.tsx`, `apps/web/src/features/files/use-tree-keys.ts`; Modify `files-page.tsx`, `agent-files.test.tsx`.

**Interfaces (Produces):**
```tsx
export function FileTree(p: { agentRef: string; openPath: string }): JSX.Element;
// role="tree" aria-label="Files"; expanded: Set<string> in useState, seeded once (lazy init) with ancestorsOf(openPath),
//   and every new openPath adds its ancestors (derived during render: expandedFor = union(state, ancestorsOf(openPath))).
// Each expanded folder renders a TreeGroup that reads folderQuery(ref, folder) (refetchOnMount "always": opening reloads it).
// Ancestor folders of a deep link are fetched in parallel (each group mounts at once; no group waits for its parent's data
//   when its path is already known), never one after another.
// Row: role="treeitem", aria-level, aria-posinset, aria-setsize (total for a capped folder), aria-expanded (folders only),
//   aria-current="page" on the open item, roving tabIndex (0 on the focused row, -1 elsewhere).
//   Row click → navigate to the item (and expand a folder); chevron (aria-hidden, its own click target with
//   aria-label "Expand <name>"/"Collapse <name>", tabIndex -1) only toggles.
// Group states: "Loading…" row after 200 ms (a timer in the row, cleared on unmount); "Couldn't load · Retry" row; "Empty" row; cap row.
// Indent 16px per level, capped at 8; names middle-truncated keeping the extension (reuse the Attachments truncation helper:
//   git grep -n "middle" apps/web/src/features/session | head), title = full name; Link2 / Unlink glyphs after links.
// On mount with a deep link: scrollIntoView({ block: "center" }) on the open row; never focus it.
// use-tree-keys.ts: (rows: VisibleRow[], focused, actions) → onKeyDown handling Up/Down/Home/End (move focus only),
//   Right (expand closed folder | first child), Left (collapse open folder | parent), Enter (navigate), printable char (typeahead
//   by name prefix, 500 ms buffer). Arrow keys never navigate, fetch or push history.
```
- [ ] **Step 1: failing tests:**
  - `test("a deep link expands its ancestors and marks the open file")`: `/files/notes/todo.md` → `treeitem` "notes" has `aria-expanded="true"`, "todo.md" has `aria-current="page"`; the list calls for `""` and `"notes"` were both made before either resolved (handler resolves after a microtask; assert both calls recorded when the first resolves).
  - `test("arrow keys move focus without navigating")`: focus the open row, `{ArrowDown}` → next row focused, URL unchanged, no new `GET` recorded.
  - `test("Enter opens the focused row")`.
  - `test("Right expands a folder and Left collapses it")`.
  - `test("the chevron toggles without navigating")`.
  - `test("a capped folder's rows report the full set size")`: `aria-setsize="1005"` and the cap row text.
  - `test("a folder that fails to load offers Retry")`.
  - `test("a link row is named with its target")`: treeitem named "outside, link to /tmp/x".
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS; commit `feat(web): the Files tree`.

### Task 17: Drill-layout navigation and focus

**Files:** Modify `path-strip.tsx`, `files-page.tsx`, `folder-listing.tsx`, `agent-files.test.tsx`.

Behaviour (§7.3): opening an item from the listing moves focus to the pane heading (the file strip's name, `h2` with `tabIndex={-1}`) **only in the drill layout** (detect with `useMediaQuery`-style container check: `matchMedia` can't see containers, so measure the page body with a `ResizeObserver` → `drill = width < 46 * rem`; put this in `apps/web/src/features/files/use-drill.ts`, returning a boolean); Up and browser Back return focus to the row it came from (store the opened row's path in router state `{ fromRow }` on navigate; on arrival, if `fromRow` is in the listing, focus that row) and restore the listing's scroll (TanStack Router's `scrollRestoration` is already on for the app: check `apps/web/src/router.tsx`; if not, keep a `Map<path, scrollTop>` in a ref).

- [ ] **Step 1: failing tests** (stub `ResizeObserver` to report 375px wide): `test("in the drill layout, opening a file focuses its name")`; `test("Up returns focus to the row it came from")`.
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS; commit `feat(web): Files drill layout focus`.

### Task 18: Editing text

**Files:** Create `apps/web/src/features/files/text-file.tsx`, `apps/web/src/features/files/use-file-draft.ts`; Modify `open-file.tsx`, `agent-files.test.tsx`.

**Interfaces (Produces):**
```ts
type Draft = { content: string; saved: string; baseHash: string | null };
export function useFileDraft(ref: string, path: string, file: { content: string; hash: string }): {
  draft: Draft; dirty: boolean;             // dirty = content !== saved (derived)
  edit(content: string): void;
  save(): Promise<void>;                     // PUT with draft.baseHash; on 409 sets conflict
  discard(): void;                           // content = saved; keeps the previous content for undo
  undo(): void;                              // restores the content discard or reload replaced
  reload(): Promise<void>;                   // refetch openFileQuery; saved = content = disk; baseHash = disk hash; keeps undo
  overwrite(): Promise<void>;                // save with baseHash = conflict.currentHash
  conflict: { currentHash: string | null } | undefined;
  outcome: Outcome;                          // for PageFooter: Saving… (spinner, elapsed after 10 s), Saved, Discarded+Undo, Reloaded from disk+Undo, errors
};
// The draft is seeded once per path (key the TextFile by path), never re-seeded from query refetches: the query is "the disk".
```
`TextFile`: `FileStrip` + `CodeSurface` (`language: { fileName: name }`, `wrap`, `onSave` = save, id/labelledBy = the strip's name) + `PageFooter` (`apps/web/src/features/config/page-footer.tsx`; `sticky` when dirty or an outcome shows; `canSave` = dirty and not saving; `canDiscard` = dirty). Leave guard: `useBlocker` exactly as `profile-editor.tsx:166-172`, copy `CONFIG_PAGE_COPY.leaveConfirm`. Focus stays in the editor after Save and Discard.

- [ ] **Step 1: failing tests:**
  - `test("editing then Save changes writes the text with the opened hash")`: type into `textbox` named `todo.md`; click "Save changes" → `PUT …/file?path=notes%2Ftodo.md&baseHash=<hash>` with the raw body; "Saved" shows; editor keeps focus.
  - `test("Mod-s saves")` (`{Control>}s{/Control}`).
  - `test("Discard restores the file and Undo brings the edits back")`.
  - `test("an untouched CRLF file isn't dirty")`: content `"a\r\nb"` → "Save changes" is `aria-disabled="true"` (Review Focus 4).
  - `test("leaving with unsaved edits asks, and cancelling keeps them")`: `vi.spyOn(window, "confirm").mockReturnValue(false)`; click a breadcrumb link → URL unchanged, edits kept; then browser back (`history.back()`) also asks (Review Focus 5).
  - `test("a refused save shows the OS reason and keeps the edits")`: PUT → 422 `fs_error` "Permission denied".
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS; commit `feat(web): edit and save workspace text files`.

### Task 19: Changed, deleted and conflicting on disk

**Files:** Create `apps/web/src/features/files/disk-note.tsx`; Modify `text-file.tsx`, `use-file-draft.ts`, `files-page.tsx`, `agent-files.test.tsx`.

Behaviour (§7.5): the open-file query refetches on window focus (`refetchOnWindowFocus: "always"`, Task 13). `DiskNote` derives from `(query.data, query.error, draft, conflict, saving)` during render: ignored while saving or while a conflict shows; 404 `path_not_found` → "Deleted on disk. Your edits are kept."; `view.hash !== draft.baseHash` → clean: "Changed on disk · Reload", dirty: "Changed on disk. Your edits are kept." + Reload; `role="status"`. One note at a time: a conflict replaces it. Conflict with `currentHash` string → `ConflictBlock` "This file changed on disk since you opened it." + Reload + Overwrite; with `null` → "This file was deleted on disk." + "Recreate file" (= `overwrite()`, which sends `baseHash=none`). A 404 `workspace_deleted` from the focus check or a save while dirty → keep the page and draft, show the error line "This workspace was deleted. Your edits are kept.", and Save shows that message; without a draft the page shows `WorkspaceDeleted` (Task 13).

- [ ] **Step 1: failing tests** (focus via `focusManager.setFocused(false); focusManager.setFocused(true)` from `@tanstack/react-query`, inside `act`):
  - `test("coming back to a changed file offers Reload")`: second `GET …/file` returns another hash → status "Changed on disk · Reload"; Reload shows the new text.
  - `test("a changed file with unsaved edits keeps them")`: → "Changed on disk. Your edits are kept."; Reload → disk text and "Reloaded from disk" with Undo; Undo → the edits (Review Focus 3).
  - `test("saving over an agent's change is a conflict that takes focus")`: PUT → 409 `changed_on_disk` `{currentHash:"h2"}` → `alert` has focus; Overwrite → PUT with `baseHash=h2`.
  - `test("a file deleted on disk can be recreated")`: focus check → 404 `path_not_found` → "Deleted on disk. Your edits are kept."; Save → 409 `currentHash: null` → "This file was deleted on disk."; no Reload button; "Recreate file" → PUT with `baseHash=none`.
  - `test("a workspace deleted under a draft keeps the draft")`: focus check → 404 `workspace_deleted` while dirty → error line, editor still holds the edits.
  - `test("the focus check never replaces a conflict")`.
- [ ] **Steps 2-5:** run → FAIL; implement; → PASS; commit `feat(web): Files notices for changes on disk`.

### Task 20: Reaching the page: agent menu, palette, sidebar

**Files:** Modify `apps/web/src/features/agents/agent-menu.tsx:168-178`, `apps/web/src/features/palette/rank.ts` (`ActionKind` gains `"files"`; `ActionItem.on` gains `"not-files"`), `apps/web/src/features/palette/command-palette.tsx:78-95,300-320`, `apps/web/src/components/app-sidebar.tsx:99-101`; tests `apps/web/src/test/agent-menu.test.tsx`, the palette's existing test file (`git grep -ln "agentPageOf\|Save as profile" apps/web/src --include=*.test.tsx | head`), `apps/web/src/components/app-sidebar.test.tsx` (or where `matchSession` is tested).

Changes:
- Agent menu: after Usage, `<AdaptiveMenuItem key="files" asChild><Link to="/agents/$ref/files/$" params={{ ref: agentRef, _splat: "" }}><Folder aria-hidden /> Files</Link></AdaptiveMenuItem>` (icons as the neighbours do; if they have none, no icon). Not gated by `canConfigure`; shown for ended agents in the list too.
- Palette: `AGENT_PAGE = /^\/agents\/(?!new\/)([^/]+)\/(chat|session|config|usage|files)(?:\/.*)?$/`, `PageView` gains `"usage" | "files"`; existing `on` rules keep their pages (`agent` = chat|session, `agent-page` = chat|session|config); new action `{ id: "files", label: "Files", kind: "files", on: "not-files" }` where `offeredOn` treats `"not-files"` as `view !== undefined && view !== "files"`; `runAction` case `"files"` → `navigate({ to: "/agents/$ref/files/$", params: { ref: pageRef, _splat: "" } })`. Keep `chat|session|config` actions unchanged on usage/files (out of scope, §7.7).
- Sidebar: `matchSession` regex → `/^\/agents\/([^/]+)(?:\/(?:chat|session|config|files(?:\/.*)?))?\/?$/`.

- [ ] **Step 1: failing tests:** `test("the menu offers Files after Usage, for a terminated agent too")`; palette `test.each(["chat","session","config","usage"])("Files is offered on the %s page")` and `test("Files isn't offered on the Files page")`; `test("the agent's sidebar row is active on its Files page")` (`matchSession("/agents/<ref>/files/notes/a.md") === ref`).
- [ ] **Steps 2-5:** run those files → FAIL; implement; → PASS; commit `feat(web): reach Files from the agent menu, the palette and the sidebar`.

### Task 21: DESIGN.md amendments (§7.9)

**Files:** Modify `DESIGN.md` (Layout → Agent views; Components → Untrusted text; Components → new "Files" entry after the Profile editor entry; Components → Page forms).

- [ ] **Step 1:** write the four amendments of spec §7.9 in DESIGN.md's voice (short declarative bullets, the exact values: 46rem container, 14rem tree, 32rem pane, 40px strip, 16px indent capped at 8 levels, 200 ms loading delay, absolute times). Plain names only.
- [ ] **Step 2:** `pnpm biome check DESIGN.md` is not applicable; proofread with `git diff DESIGN.md | head -80`.
- [ ] **Step 3:** commit `docs(design): the Files page and the conflict block`.

## Phase D: close

### Task 22: Whole-branch review

- [ ] **Step 1:** use superpowers:requesting-code-review: a fresh reviewer over `git diff spec/files-file-browser...HEAD` with the spec, this plan's Global Constraints and Review Focus. Ask specifically: does anything outside `apps/server/src/files/` follow links or change no-follow behaviour; can any route be reached without a session; is any typed text lost on Reload, conflict, delete, workspace deletion or navigation; does a FIFO or a huge file ever get read whole; are ancestor folders fetched in parallel; is CodeMirror or language-data in the main chunk.
- [ ] **Step 2:** fix each finding in its own commit; re-run the touched test files.

### Task 23: Verification

- [ ] **Step 1:** `pnpm typecheck` → clean.
- [ ] **Step 2:** `pnpm lint 2>&1 | tail -3` → 0 errors and **57 warnings** (the base count; no new ones).
- [ ] **Step 3:** `DATABASE_URL=postgres://postgres:password@localhost:5444/postgres pnpm test` → all pass (alone on the host; nothing else heavy running).
- [ ] **Step 4:** `pnpm build` → succeeds.
- [ ] **Step 5:** record the totals (tests passed, warnings) for the PR body.

### Task 24: Screenshots for the design review

Use the `run` skill. Run the built app, never on 3000/3001/5432:
```bash
rm -rf /tmp/files-home && mkdir -p /tmp/files-home
DATABASE_URL=postgres://postgres:password@localhost:5444/files_demo FACTORY_HOME=/tmp/files-home PORT=3144 \
  FACTORY_AGENT_PORT=3145 FACTORY_SECRET_KEY=$(openssl rand -base64 32) FACTORY_ALLOW_LOCAL_RUNTIME=true pnpm start
```
(create the `files_demo` database first: `docker exec pg-files createdb -U postgres files_demo`). Sign up in the browser, create agents `ada` (persistent) and `old` (then terminate it, or archive and terminate through its menu), and seed `ada`'s workspace on disk under `/tmp/files-home/agents/<ref>/workspace`: `notes/todo.md` (a few paragraphs), `src/app.tsx` (real TS), `pic.png` (any small PNG), `bin.dat` (`head -c 4096 /dev/urandom`), `big.log` (over 1 MiB), `big/` with 1,200 files, `projects/demo -> /tmp/files-demo-project` (a folder with a README), `gone -> ./nope`.

- [ ] **Step 1:** screenshots of the Files page with `src/app.tsx` open, a folder listing (`big/`, showing the cap line), `pic.png`, `bin.dat`, the conflict block (edit, change the file on disk with `echo x >> …`, Save), and `old`'s Files page, each at: desktop 1440 with the sidebar open, desktop 1440 with it collapsed, 1024, 768, 375, and 200% text (browser zoom 200% at 1440), in light and dark. Save under `/tmp/files-shots/` named `<scene>-<width>-<theme>.png`.
- [ ] **Step 2:** stop the server; list the paths for the PR body and the designer.

### Task 25: PR body

- [ ] **Step 1:** write `/home/ubuntu/projects/open-factory/.worktrees/files-pr-body.md` (never committed) following `.github/pull_request_template.md`, every section filled, template comments removed:
  - Title line: `feat: workspace file browser (browse and edit an agent's files)`.
  - What / Why (link the spec and this plan; "Stacked on status/2-ui (#232); ships in the same deploy").
  - Approach: one bullet per decision, "<decision>, rather than <alternative>, because <reason>": following links only in the new module; walked-path URLs; raw-body save; sniff reuse; the container breakpoint; Reload with Undo; language-data.
  - Changes grouped: server (files module, routes, served-file helper), shared, web (page, tree, editor changes, conflict block, menu/palette/sidebar), DESIGN.md.
  - Done-whens from T-7 as checked boxes, each naming its test.
  - Verification totals (Task 23) and the screenshot paths (Task 24).
  - For Or: Q7 (language-data, 3/5) and Q9 (Recreate file, 3/5) from #233.
  - Last lines: `Closes #233` then `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 2:** report the PR body path and the head SHA. Don't push or open the PR.

---

## Spec coverage

| Spec | Task(s) |
|---|---|
| §2 decisions 1-7 | 4-7 (follow links, any human, routes), 13-20 (page, URLs, palette), 13/19 (deleted workspace), 19 (focus check), 5-6 (viewer rules) |
| §3 non-goals / anti-goals | 18-19 (no lost text), 4 (cap line), 8 (hardening untouched) |
| §4 boundary | 4 (link outside workspace test), 7 (save outside), 8, 22 |
| §5 approach A | Phase A layout |
| §6.1 paths | 2 |
| §6.2 states | 4 (401/400/404/workspace_deleted/terminated), 5-7 (fs_error) |
| §6.3 list / file / raw / PUT | 4 / 5 / 6 / 7 |
| §6.3 empty file, 1 MiB, FIFO, mode, link target gone, raw body | 5, 6, 7 |
| §7.1 route, URLs, terminated agents | 13, 9, 14 |
| §7.2 layout, header, path strip | 13, 14, 17 |
| §7.3 navigation, history, guard | 16, 17, 18 |
| §7.4 tree and listing | 16, 14 |
| §7.5 open file, untrusted text, highlighting, footer, notes, conflict, deleted, image, card, errors, skeletons | 15, 10, 11, 18, 19, 12 (skeletons: 13/16 render static `Skeleton` plates at row heights) |
| §7.6 page states | 13, 19 |
| §7.7 reaching the page | 20 |
| §7.8 sidebar highlight | 20 |
| §7.9 DESIGN.md | 21 |
| §8 testing | every task's Step 1 |
| §10 reuse | 3 (headers), 7 (fileHash, KeyLock), 10-12 (editor, conflict block), 18 (PageFooter, useBlocker) |

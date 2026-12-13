# Brownie PR 1: identifiers. Implementation plan

> **Amended 2026-12-13 (spec §14):** a fresh start on an empty database. There is no data migration (0072 is deleted), the migrations are rebuilt as domain baselines, there is no cutover guide, the HKDF salt is now `keys/v1`, the repo is `usebrownie/brownie`, and the license is Apache 2.0. Where this plan describes those, it is history.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename every `open-factory` / `OPEN_FACTORY_` / `of` identifier to `brownie` / `BROWNIE_` / `bwn`, including every Docker name and in-image path, with CI green at this PR's head.

**Architecture:** A mechanical rename done one identifier family at a time. Each family is replaced with a reviewed script, then gets its own tests and its own commit. No behaviour changes. The existing tests move with their strings and pin the renamed behaviour. The `FACTORY_*` names, the factory concept, the visible UI name and the palette belong to PRs 2–4 and are left alone here.

**Tech Stack:** TypeScript pnpm monorepo (Fastify, Drizzle, React + Vite), Biome, Vitest, Docker images (bash entrypoint), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-12-brownie-rebrand-design.md` (§2, §3, §4, §9, §10, §11). Read it first. It's the contract.

## Global Constraints

- Branch `spec/brownie-rebrand` (draft PR #406), worktree `/home/ubuntu/projects/open-factory/.worktrees/brownie`. Postgres on **:5502**, `PORT=3202`. Never :5432, :3000 or :3001.
- Test DB, once: `docker run -d --name bwn-pr1-pg -p 5502:5432 -e POSTGRES_PASSWORD=postgres postgres:18`. Every DB test command starts with `DATABASE_URL=postgres://postgres:postgres@localhost:5502/postgres`. Stop it at the end with `docker rm -f bwn-pr1-pg` (yours, by name).
- Commits: `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"`. That's author and committer Or Levi, with no `Co-Authored-By` trailer. Never merge, never force-push, never `git stash`.
- Never the full suite locally (`pnpm test`, `vitest related`, `test:fast`). Run the named test files only. CI is the gate.
- Scratch files go in `/tmp/bwn-pr1/` only. Delete only there, with absolute paths.
- Names: `open-factory`→`brownie`, `Open Factory`/`OpenFactory`→`Brownie` (only where §4 says PR 1 owns it), `OPEN_FACTORY_X`→`BROWNIE_X`, `of-`/`of_`/`of.`→`bwn-`/`bwn_`/`bwn.`. The CLI binary is `bwn`. GHCR is `ghcr.io/orlevii/brownie/{base,browser}`. The repo is `github.com/orlevii/brownie`, and the docs live at `orlevii.github.io/brownie`.
- **Out of scope (don't touch):**
  - `README.md` and `apps/docs/src/content/**`, except `of-band` in `index.mdx`;
  - every `FACTORY_*` name and the word "factory" (PR 2), except the in-image path `/opt/factory`, which moves here;
  - the visible UI name "Open Factory" in `apps/web`, `apps/server/src/routes/push.ts`, `workspace/instructions.ts` and `workspace/settings.ts`, and the prose in AGENTS.md, CONTRIBUTING.md, DESIGN.md and PRODUCT.md (PRs 2–4);
  - `brand/*.svg` (PR 3 deletes them);
  - agent-name fixtures such as `of-cpo`, `of-cto`, `of-cpo-pricing`, `of-chief-product-officer`, `of-cpo-*` (names, not the prefix).
- **Keep `SALT = "open-factory/v1"`** in `apps/server/src/crypto/keys.ts`. It is the HKDF salt that every encrypted secret, credential, better-auth session and VAPID key is derived with. Changing it makes the live DB's secrets undecryptable. Add one comment line above it: `// A cryptographic constant, not a name: changing it orphans every stored secret (Brownie rename, T-16).` The done-check exempts this line (Task 10).
- **Spec §11 rules, in full:** never touch live things (the server on :3000, the DB on :5432 and the `open-factory-postgres-1` container, `/home/ubuntu/open-factory`, the main checkout, the tmux session, live agent containers); never rename or move paths on this host (that's Or's cutover); never use the live server's credentials or vault; stop only your own processes, by pid file or port, never `pkill`/`killall` by pattern; on GitHub use plain names only, with every `@handle` in backticks; no images or other binaries committed (screenshots go to `/tmp/bwn-pr1/`); pipe raw Docker exec output through `tr -d '\000'`; never print secrets or env values. If a command is denied, stop and report it to the tech-lead; don't route around it.
- **After any rebase or cherry-pick**, re-check every commit: `git log --format='%h %an|%ae|%cn|%ce %(trailers)' origin/main..` shows Or Levi in both fields and no trailers. A rebase rewrites the committer.
- Replacement scripts: `git grep -lz -E '<pattern>' -- <pathspecs> | xargs -0 perl -pi -e 's/<from>/<to>/g'`, one family at a time. After each script, run `git diff --stat` and read the diff for that family before moving on. Never run a global `s/factory/…/`.

## Review Focus

1. **Stored secrets after deploy.** A new server on the old DB must still decrypt credentials. Task 5 pins it: `keys.test.ts` gains a known-answer test for `deriveKey`.
2. **Root exec in containers (#362).** Moving `/opt/factory`→`/opt/brownie` must not turn a root command into a PATH lookup. Task 6 runs the root-exec tests and a diff review of the entrypoint.
3. **Image ↔ server path agreement.** `TOOLS_TARGET`, `CLI_BUNDLE_TARGET`, `READY_MARKER`, `DOCKER_FAILED_MARKER` and the tmpfs must match the Dockerfile and entrypoint exactly, or every Docker agent fails to start. Task 6 cross-greps both sides, and CI's base-image smoke builds the image.
4. **The reserved env prefix.** An agent must not be able to set `BROWNIE_URL`/`BROWNIE_AGENT_TOKEN` through its env. Task 3 renames the existing refusal tests, so they cross the boundary with `BROWNIE_*`.
5. **Test DB pool on a dev box with old `of_*` DBs.** `bwn_pool_` pool lookups must not pick up old `of_pool_*` databases. Task 4 runs `packages/db/src/testing.test.ts`.

---

### Task 1: Packages, workspace and lockfile

**Files** (about 1,392 uses in 913 files, from `git grep -c '@open-factory/'`):
- Modify: root `package.json` (`"name": "brownie"`, every `--filter @open-factory/…` script), `apps/{cli,docs,server,web}/package.json`, `packages/{db,harness,shared}/package.json`, `scripts/build.mjs`, `packages/harness/scripts/codex-protocol.mjs`, `.github/workflows/{base-image-build,ci,docs}.yml` (`--filter`), every import, `tsconfig*.json` path, vitest alias and biome config that names `@open-factory/`.
- Regenerate: `pnpm-lock.yaml`.

**Interfaces:** Produces the package names `@brownie/{cli,docs,server,web,db,harness,shared}`. Every later task imports from these.

- [ ] **Step 1: Replace the scope**
  `git grep -lz -F '@open-factory/' -- . ':!pnpm-lock.yaml' ':!README.md' ':!apps/docs/src/content/**' ':!docs/superpowers/specs/2026-12-12-brownie-*' | xargs -0 perl -pi -e 's#\@open-factory/#\@brownie/#g'`, then the root `"name": "open-factory"` → `"brownie"` by hand. Old docs (`docs/**`) are included: identifier only.
- [ ] **Step 2: Regenerate the lockfile**
  Run: `pnpm install`. Expected: success. `git grep -c '@open-factory' pnpm-lock.yaml` prints nothing.
- [ ] **Step 3: Check**
  Run: `pnpm typecheck` (all packages; it is the only whole-repo check allowed, and it's cheap compared with tests), then `pnpm lint`. Expected: both clean.
  Run: `pnpm vitest run packages/shared/src/env-names.test.ts apps/cli/src/cli.test.ts`. Expected: PASS (import resolution smoke).
- [ ] **Step 4: Commit**: `refactor: rename @open-factory packages to @brownie`.

### Task 2: The CLI `bwn`

**Files:**
- Modify:
  - `apps/cli/package.json` (`"bin": { "bwn": "./dist/bwn.js" }`);
  - `apps/cli/build.mjs` (outfile `dist/bwn.js`);
  - `apps/cli/src/commands.ts` (the summaries: `bwn login [--url <url>]` …);
  - `apps/cli/src/commands/help.ts` (`Usage: bwn <command> [options]`);
  - `apps/cli/src/commands/{login,status}.ts` and `apps/cli/src/client.ts` (every `open-factory` string);
  - `apps/cli/src/config-store.ts` (the `"open-factory"` folder → `"brownie"`, and the doc comment `${XDG_CONFIG_HOME:-~/.config}/brownie/cli.json`);
  - `scripts/smoke-cli.sh`;
  - `apps/server/src/config.ts:52` (the default bundle URL `../../../apps/cli/dist/bwn.js`);
  - `apps/server/src/workspace/mounts.ts:10` (`CLI_BUNDLE_TARGET = "/opt/brownie/bin/bwn"`, coordinated with Task 6).
- Test: `apps/cli/src/cli.test.ts`, `apps/cli/src/config-store.test.ts`, `apps/server/src/config.test.ts`, `apps/server/src/workspace/mounts.test.ts`.

**Interfaces:** Produces the bundle path `apps/cli/dist/bwn.js`, the in-container CLI path `/opt/brownie/bin/bwn` and the config path `<XDG>/brownie/cli.json`.

- [ ] **Step 1: Update the tests first.** In `config-store.test.ts`, expect `path.join(xdg, "brownie", "cli.json")` and `path.join(os.homedir(), ".config", "brownie", "cli.json")`. In `cli.test.ts`, expect the help line `Usage: bwn <command> [options]`. In `mounts.test.ts`, expect the CLI mount target `/opt/brownie/bin/bwn`.
- [ ] **Step 2: Run them.** `pnpm vitest run apps/cli/src/config-store.test.ts apps/cli/src/cli.test.ts apps/server/src/workspace/mounts.test.ts`. Expected: FAIL on the new strings.
- [ ] **Step 3: Rename** in the files listed.
- [ ] **Step 4: Check.** Run the same command plus `DATABASE_URL=… pnpm vitest run apps/server/src/config.test.ts`. Expected: PASS. `pnpm --filter @brownie/cli build && ls apps/cli/dist/bwn.js`, then `scripts/smoke-cli.sh`. Expected: OK.
- [ ] **Step 5: Commit**: `refactor(cli): the CLI is bwn`.

### Task 3: `OPEN_FACTORY_*` env → `BROWNIE_*`

**Files** (158 uses in 67 files):
- Modify:
  - `packages/shared/src/env-names.ts` (`FACTORY_ENV_PREFIX = "BROWNIE_"`; keep the constant's name, which PR 2 renames; the `prefixes` list entry `"BROWNIE_"`);
  - `apps/server/src/agents/runtime-spec.ts`;
  - `apps/server/src/harnesses/codex/mcp.ts` (`bearer_token_env_var: "BROWNIE_AGENT_TOKEN"`);
  - `apps/server/src/workspace/mcp.ts`;
  - `apps/cli/src/{config-store,commands/help}.ts`;
  - `scripts/smoke-cli.sh`, `apps/server/scripts/smoke-docker.ts`;
  - every test file `git grep -l OPEN_FACTORY_` lists (for example `agent-folders.test.ts`, `profiles/validate.test.ts`, `routes/profiles.config.test.ts`, `env-names.test.ts`, `agent-policy.test.ts`, `config-base.test.ts`, `claude-settings-keys.test.ts`, `codex/mcp.test.ts`, `codex/config-toml.test.ts`);
  - old docs.
- Also: the agent git email `${extra.ref}@open-factory.local` → `@brownie.local` (`runtime-spec.ts:64`) and its tests.

**Interfaces:** Produces the env names `BROWNIE_URL`, `BROWNIE_AGENT_TOKEN`, `BROWNIE_TOKEN` and the reserved prefix `BROWNIE_`.

- [ ] **Step 1: Script.** `perl -pi -e 's/\bOPEN_FACTORY_/BROWNIE_/g'` over `git grep -lz 'OPEN_FACTORY_' -- . ':!README.md' ':!apps/docs/src/content/**' ':!docs/superpowers/specs/2026-12-12-brownie-*'`. Then the `@open-factory.local` → `@brownie.local` replacement.
- [ ] **Step 2: Check.** `git grep -n 'BROWNIE_X\|BROWNIE_URL' -- '*agent-folders.test.ts' '*validate.test.ts' '*env-names.test.ts'` shows the refusal cases now use `BROWNIE_*`. These are the tests that cross the reserved-prefix boundary (Review Focus 4). Confirm `env-names.test.ts` asserts that a `BROWNIE_`-prefixed name is reserved and that an unrelated name is not. If no test asserts the prefix itself, add `test("a BROWNIE_ name is reserved, an unrelated one isn't")` with `isFactoryEnvName("BROWNIE_ANYTHING") === true` and `isFactoryEnvName("MY_VAR") === false`.
- [ ] **Step 3: Run.** `DATABASE_URL=… pnpm vitest run packages/shared/src/env-names.test.ts packages/shared/src/agent-policy.test.ts packages/shared/src/config-base.test.ts packages/shared/src/harnesses/claude-settings-keys.test.ts apps/server/src/workspace/agent-folders.test.ts apps/server/src/profiles/validate.test.ts apps/server/src/routes/profiles.config.test.ts apps/server/src/agents/runtime-spec.test.ts apps/server/src/harnesses/codex/mcp.test.ts apps/server/src/harnesses/codex/config-toml.test.ts apps/cli/src/cli.test.ts apps/cli/src/config-store.test.ts`. Expected: PASS. Then the rest of the `git grep -l BROWNIE_ -- '*.test.ts*'` files this task changed, in one `vitest run`.
- [ ] **Step 4: Typecheck and lint.** `pnpm --filter @brownie/shared --filter @brownie/server --filter @brownie/cli exec tsc --noEmit` and `pnpm biome check packages/shared apps/server apps/cli`.
- [ ] **Step 5: Commit**: `refactor: OPEN_FACTORY_* env is BROWNIE_*`.

### Task 4: The `of` prefixes

**Files:**
- Test DBs: `packages/db/src/testing.ts` (`bwn_test_`, `bwn_tmpl_`, `bwn_pool_`, and the `slice("bwn_tmpl_".length)`).
- Temp dirs: the about 70–80 `mkdtemp`/`tmpdir()` prefixes `"of-…"` (`git grep -nE "(mkdtemp|tmpdir\(\)).*[\"'\`]of-" -- apps packages scripts`).
- Web localStorage keys and their tests:
  - `lib/theme.ts` (`bwn-theme`), `index.html` and `public/offline.html` (the inline theme script's key);
  - `lib/drafts.ts` (`bwn-draft…`);
  - `features/notifications/push-state.ts` (`bwn-push`), `features/install/{hint-policy,install-state}.ts` (`bwn-install-hint`, `bwn-notify-hint`);
  - `lib/shortcuts.ts` (`bwn-keys`/`bwn-single-keys`), `features/harnesses/use-harness-options.ts` (`bwn-last-harness`), `features/palette/recent.ts` (`bwn-recent-agents`);
  - `features/agents/{agent-tree,sidebar-tree}.tsx`, `features/files/file-tree.tsx` (`bwn-tree-*`), `features/skills/*` (`bwn-skills-collapsed`), `features/branches/branches-section.tsx` (`bwn.branches.archived.v1`);
  - `test-setup.ts`.
- CSS: `apps/web/src/styles.css` (`bwn-row`, `bwn-tooth`, `bwn-tooth-breathe`, `bwn-ignite`, `bwn-avatar-cut`, and **`.prose-of` → `.prose-bwn`**: the prefix as a suffix, which the `of-` scripts don't catch) and every `className` user (`git grep -lE '\bof-(row|tooth|ignite|avatar-cut)\b' -- apps/web`), `styles.test.ts`.
- DOM/test ids: `of-markdown-view-*`, `of-agent-details`, `of-mention` → `bwn-…`.
- Service worker: `public/sw.js` `bwn-offline-v1`, `src/sw.test.ts`, `src/offline-page.test.ts`.
- Keys mount: `apps/server/src/workspace/paths.ts:40-41` (`.bwn-keys`), `mounts.ts:200`, `harnesses/codex/{credential,workspace}.ts` comments, and their tests (`codex/{adapter,credential,workspace}.test.ts`, `routes/files.test.ts`, `workspace/mounts.test.ts`, `agents/codex-local.assembled.test.ts`).
- Shots scripts under `apps/server/scripts/shots/`.

**Interfaces:** Produces `workspaceKeysMount(workdir) = <workdir>/.bwn-keys` and the CSS class names `bwn-*` that PR 4 replaces.

- [ ] **Step 1: Script, in four passes, reviewing the diff after each:**
  - (a) `s/\bof_(test|tmpl|pool)_/bwn_$1_/g` on `packages/db/src/testing.ts`;
  - (b) the mkdtemp/tmpdir prefixes `s/(["'\x60])of-/$1bwn-/` restricted to lines matching `mkdtemp|tmpdir`;
  - (c) web keys, classes and ids by explicit alternation: `s/\bof([-.])(theme|draft|push|install-hint|notify-hint|keys|single-keys|last-harness|recent-agents|tree-|skills-collapsed|branches\.archived|offline-v1|row|tooth|ignite|avatar-cut|markdown-view|agent-details|mention)/bwn$1$2/g` over `apps/web apps/server/scripts/shots`;
  - (d) `.of-keys` → `.bwn-keys` over `apps/server`;
  - (e) `prose-of` → `prose-bwn` over `apps/web` (`git grep -n 'prose-of' -- apps/web` lists the class and its users; check it's empty afterwards).
  Never touch `of-cpo*`, `of-cto`, `of-chief-*`, or single-letter fixtures (`of-i`, `of-x`…; check each by eye, since they're handles in tests).
- [ ] **Step 2: Check the leftovers.** `git grep -nE "(\"|'|\`|\.|\s)of[-_.][a-z]" -- apps packages scripts | grep -vE 'of-(cpo|cto|chief)'`. Every remaining hit is an agent handle fixture. Note them for the PR body.
- [ ] **Step 3: Run.** `DATABASE_URL=… pnpm vitest run packages/db/src/testing.test.ts apps/web/src/styles.test.ts apps/web/src/sw.test.ts apps/web/src/offline-page.test.ts apps/web/src/lib/drafts.test.ts apps/web/src/features/install/hint-policy.test.ts apps/web/src/features/install/install-state.test.ts apps/web/src/features/notifications/push-state.test.ts apps/server/src/workspace/mounts.test.ts apps/server/src/harnesses/codex/workspace.test.ts apps/server/src/harnesses/codex/credential.test.ts apps/server/src/harnesses/codex/adapter.test.ts apps/server/src/routes/files.test.ts`. Expected: PASS. Then one `vitest run` over every other test file this task changed (`git diff --name-only HEAD -- '*.test.ts' '*.test.tsx'`).
- [ ] **Step 4: Typecheck and lint.** Typecheck `@brownie/web @brownie/server @brownie/db`; run `pnpm biome check apps/web apps/server packages/db`.
- [ ] **Step 5: Commit**: `refactor: the of prefix is bwn`.

### Task 5: Docker names, labels, image defaults and other server identifiers

**Files:**
- `apps/server/src/runtime/docker/containers.ts`: `LABEL_*` → `io.brownie.*` (`agent-id`, `spec-hash`, `image-id`, `image`, `docker-engine`); the container name `` `brownie-${ref}` ``. `docker-data.ts`: `LABEL_HELPER = "io.brownie.helper"`.
- `apps/server/src/browser/spec.ts`: `LABEL_BROWSER_OF = "io.brownie.browser-of"`, the names `brownie-browser-<ref>`, and `io.open-factory.check` → `io.brownie.check`.
- `apps/server/src/harnesses/{claude/index.ts:75,codex/adapter.ts:133,types.ts:113}`: `io.brownie.claude.version` / `io.brownie.codex.version`; `runtime/docker/testing/fake-docker.ts:300-301`.
- `apps/server/src/config.ts`: the image defaults `ghcr.io/orlevii/brownie/{base,browser}:${imageTag}`, and the `FACTORY_HOME` default **value** `"~/brownie"` (the var name stays for PR 2). `.env.example`'s comment `# FACTORY_HOME=~/brownie`.
- `apps/server/src/runtime/docker/refresh-main.ts:6`: the value `"ghcr.io/orlevii/brownie/"` (the constant name stays for PR 2).
- `apps/server/src/runtime/docker/exec-transport.ts:23`: `` `/tmp/brownie-harness-${ref}.pid` ``, and the fake-docker matcher `/^\/tmp\/brownie-harness-[^/]+\.pid$/`.
- Codex client identity: `harnesses/codex/models.ts:87`, `codex/sign-in/device-login.ts:206`, `packages/harness/src/codex/process.ts:294` → `clientInfo: { name: "brownie", title: "Brownie", version: "1" }`, and the recorded fixtures `packages/harness/fixtures/codex/e2e-*.jsonl` (`open-factory` → `brownie` inside `clientInfo` and `userAgent`).
- `apps/server/src/push/sender.ts:39`: `mailto:noreply@brownie.invalid`.
- `apps/web/vite/pwa-icons.ts:79`: plugin name `brownie:pwa-icons`.
- `apps/server/src/crypto/keys.ts`: **keep the SALT** and add the comment (Global Constraints).
- Tests: every `git grep -l` hit for `io\.open-factory|open-factory-(p|browser)|ghcr\.io/orlevii/open-factory|open-factory-harness` under `apps/server/src`, `apps/web/src`, `packages/shared/src` (for example `containers.test.ts`, `docker-data.test.ts`, `spec.test.ts`, `browser/{controller,manager,reconcile,relay}.test.ts`, `refresh-main.test.ts`, `config.test.ts`, `config.image-tag.test.ts`, `agents/image-tag.test.ts`, `start.docker.test.ts`, `exec-transport.test.ts`, `registry.test.ts`, `codex-adapter.test.ts`, the web config tests, `profiles.test.ts`).

**Interfaces:** Produces `LABEL_*`/`LABEL_BROWSER_OF` values `io.brownie.*`, container names `brownie-<ref>`/`brownie-browser-<ref>`, image defaults under `ghcr.io/orlevii/brownie/`. PR 4's cutover guide lists the old `io.open-factory.*` labels to clean up.

- [ ] **Step 1: Pin the salt first.** In `apps/server/src/crypto/keys.test.ts`, add `test("subkeys derive with the original salt, so stored secrets stay readable")`: `deriveKey("a".repeat(32), "secret-encryption").toString("hex")` equals the hex value computed at HEAD. Compute it once with `node -e` before any change, and paste the literal.
- [ ] **Step 2: Run it.** `pnpm vitest run apps/server/src/crypto/keys.test.ts`. Expected: PASS. Then change the SALT to anything and check it FAILs, and revert.
- [ ] **Step 3: Script per family** (labels; container/browser names; GHCR prefix; pid file; clientInfo + fixtures; the mailto, plugin name and home default by hand), reviewing each diff.
- [ ] **Step 4: Run.** `DATABASE_URL=… pnpm vitest run` over the test files above, in one command. Expected: PASS. Then `FACTORY_DOCKER_TESTS` stays unset. The Docker integration tests run in CI only.
- [ ] **Step 5: Typecheck and lint.** Typecheck `@brownie/server @brownie/harness @brownie/web`; run biome on the same paths.
- [ ] **Step 6: Commit**: `refactor(server): Docker labels, names and image paths are brownie`.

### Task 6: Images, entrypoint and in-image paths

> **Container root-exec (#362):** root commands the factory or the entrypoint runs in agent containers use absolute paths and the fixed system PATH, never the agent's PATH. Keep that hardening intact while renaming paths in images/ and the runtime.

**Files:**
- `images/base/Dockerfile`:
  - every `/opt/factory` → `/opt/brownie` (the `ENV` block at lines 16–25, `install -d` at 109 with `/run/brownie`, the stand-in at 172, the CLI comment at 174–175, the empty-folder check at 266);
  - `COPY … entrypoint.sh /usr/local/bin/brownie-entrypoint`, `COPY --from=cli --chmod=0755 bwn.js /usr/local/bin/bwn`;
  - `ENTRYPOINT [… "/usr/local/bin/brownie-entrypoint"]`;
  - the labels `io.brownie.{claude,codex,agent-browser,mise}.version` and `io.brownie.docker-engine`;
  - `org.opencontainers.image.source="https://github.com/orlevii/brownie"`, and the description "Brownie agent base image: …";
  - the header comment `ghcr.io/orlevii/brownie/base`.
- `images/base/entrypoint.sh`: `TOOLS_DIR=/opt/brownie/tools`, `READY_DIR=/run/brownie`, the log prefix `brownie-entrypoint:`, and the comments.
- `images/base/docker-standin.sh`, `images/base/test/smoke.sh`, `images/base/test/sysbox-check/run-check.sh`, `images/base/README.md`, `images/browser/README.md` (and `images/browser/*` if it names any path or label).
- Server side, which must match:
  - `runtime/docker/containers.ts:27,31` (`/run/brownie/ready`, `/run/brownie/docker-failed`);
  - `runtime/docker/spec-hash.ts:8,12` (`TMPFS` key `/run/brownie`, `TOOLS_TARGET = "/opt/brownie/tools"`);
  - `workspace/mounts.ts:10` (from Task 2), the `agents/start.ts:58` comment, the `workspace/paths.ts` tools comment;
  - the tests `containers.test.ts`, `spec-hash.test.ts`, `workspace/hardening.test.ts`, `workspace/mounts.test.ts`, `workspace/workspace.test.ts`, `docker-inside.db.test.ts`, `codex-local.assembled.test.ts`, `agent-runtime.terminate.test.ts`, and `harnesses/types.ts`.

**Interfaces:** Consumes `CLI_BUNDLE_TARGET` from Task 2. Produces the image contract `/opt/brownie/{bin,tools}`, `/run/brownie/{ready,docker-failed}`, `/usr/local/bin/{bwn,brownie-entrypoint}`.

- [ ] **Step 1: Script.** `s#/opt/factory#/opt/brownie#g; s#/run/open-factory#/run/brownie#g; s#/usr/local/bin/open-factory-entrypoint#/usr/local/bin/brownie-entrypoint#g; s#open-factory-entrypoint#brownie-entrypoint#g; s#/opt/brownie/bin/open-factory\b#/opt/brownie/bin/bwn#g; s#/usr/local/bin/open-factory\b#/usr/local/bin/bwn#g; s#\bopen-factory\.js\b#bwn.js#g; s#io\.open-factory\.#io.brownie.#g` over `images/` and the server files above. Then the remaining `open-factory` text in `images/` by hand.
- [ ] **Step 2: Cross-check both sides.** `git grep -nE '/opt/factory|/run/open-factory|open-factory' -- images apps/server/src packages` prints nothing (bar the SALT line). `git grep -hoE '/(opt/brownie|run/brownie)[a-z/._-]*' -- images apps/server/src | sort -u`: every server-side path appears in the Dockerfile or entrypoint (Review Focus 3).
- [ ] **Step 3: Root-exec check (#362).**
  - `git diff origin/main -- images/base/entrypoint.sh`: only path literals and comments changed, and the `export PATH=/usr/sbin:/usr/bin:/sbin:/bin` line and every `/usr/bin/…` call are untouched.
  - `git grep -nE 'user: "root"' -- apps/server/src ':!*.test.ts'`: each hit's `cmd[0]` starts with `/`, and its `env` is `ROOT_EXEC_ENV`.
  - Run: `pnpm vitest run apps/server/src/runtime/docker/containers.test.ts -t "root exec"` and `apps/server/src/runtime/docker/exec-transport.test.ts`. Expected: PASS, including "every root exec names its binary by absolute path and brings a system-only PATH".
- [ ] **Step 4: Run.** `DATABASE_URL=… pnpm vitest run apps/server/src/runtime/docker/spec-hash.test.ts apps/server/src/runtime/docker/containers.test.ts apps/server/src/workspace/hardening.test.ts apps/server/src/workspace/mounts.test.ts apps/server/src/workspace/workspace.test.ts apps/server/src/agents/docker-inside.db.test.ts apps/server/src/agents/codex-local.assembled.test.ts apps/server/src/agents/agent-runtime.terminate.test.ts`. Expected: PASS.
- [ ] **Step 5: Lint the shell.** `bash -n images/base/entrypoint.sh images/base/docker-standin.sh images/base/test/smoke.sh`, plus `shellcheck` on them if it's installed. The image itself builds in CI (`base-image` and `browser-image` run on this PR because it touches `images/`). Don't build it locally.
- [ ] **Step 6: Commit**: `refactor(images): in-image paths are /opt/brownie and /run/brownie`.

### Task 7: Compose, CI, workflows and `.env.example`

**Files:**
- `docker-compose.dev.yml`: add top-level `name: brownie`; `POSTGRES_DB: brownie`; `volumes: { pgdata: { name: brownie-pgdata } }` (the service still mounts `pgdata`).
- `.github/workflows/ci.yml`: Postgres `POSTGRES_USER/PASSWORD/DB: brownie` in both services, `pg_isready -U brownie`, `DATABASE_URL: postgres://brownie:brownie@localhost:5432/brownie`, `docker build -t brownie-browser:test`, the env value `brownie-browser:test` (keep the var name `FACTORY_BROWSER_IMAGE` for PR 2).
- `.github/workflows/{base-image-build,base-image-merge,browser-image-build,browser-image,release}.yml`: `ghcr.io/orlevii/brownie/{base,browser}`, local tags `brownie-base:test` / `brownie-browser:test`, the `cli` build context file `bwn.js` if named.
- `.env.example`: `DATABASE_URL=postgres://postgres:password@localhost:5432/brownie`, `brownie-base:dev`, `ghcr.io/orlevii/brownie/base:main`, `apps/cli/dist/bwn.js`.
- Smoke scripts `apps/server/scripts/smoke-*.ts`: `brownie-base:dev`, `~/.brownie-spike`, and the `open-factory-smoke` name → `brownie-smoke`.

- [ ] **Step 1: Edit** the files above (script the GHCR/tag strings; edit compose and the CI Postgres block by hand).
- [ ] **Step 2: Validate.** `docker compose -f docker-compose.dev.yml config` prints `name: brownie` and the volume `brownie-pgdata` (don't `up` it: :5432 is live). Check each changed workflow parses: `python3 -c 'import sys,yaml; [yaml.safe_load(open(f)) for f in sys.argv[1:]]' .github/workflows/*.yml`.
- [ ] **Step 3: Typecheck** the smoke scripts: `pnpm --filter @brownie/server exec tsc --noEmit`.
- [ ] **Step 4: Commit**: `chore: compose, CI and workflows use the brownie names`.

### Task 8: Docs site config and `--of-*`

**Files:**
- `apps/docs/astro.config.mjs`: `base: "/brownie"`, editLink `https://github.com/orlevii/brownie/edit/main/apps/docs/`, and any other repo or site URL. Leave the title and sidebar labels (they're the CMO's, PR 3).
- `apps/docs/package.json` (done in Task 1), `apps/docs/public/favicon.svg` `<title>Brownie</title>`, `src/authors.mjs`, `src/components/{Consent,PageTitle}.astro`, `src/og/{card,meta}.ts`, `src/og/card.test.ts`: every "Open Factory" / `open-factory` → "Brownie" / `brownie`.
- `apps/docs/src/styles/brand.css` and `blog.css`: `--of-*` → `--bwn-*` (21 uses), `.of-band` → `.bwn-band`, and the comments. Values unchanged.
- `apps/docs/src/content/docs/index.mdx`: `class="of-band"` → `class="bwn-band"`, the only edit in content.

- [ ] **Step 1: Edit**, using a script for `--of-` and `of-band`.
- [ ] **Step 2: Run.** `pnpm vitest run apps/docs/src/og/card.test.ts`. Expected: PASS. `pnpm --filter @brownie/docs build`: success, and `ls apps/docs/dist` shows the pages built under the new base (check that one built page's asset URLs start with `/brownie/`).
- [ ] **Step 3: Commit**: `chore(docs): docs site config and styles use the brownie names`.

### Task 9: Old docs identifiers and the history note

**Files:** `docs/superpowers/{specs,plans,reports,designs}/**` (excluding the T-16 spec, token table and plans), `docs/designs/**`, `docs/spikes/**`, `docs/shots.md`, `brand/USAGE.md` (until PR 3 deletes it), and the `images/*/README.md` leftovers.
- Create: `docs/superpowers/README.md`.

- [ ] **Step 1: Script** every PR 1 family over these paths:
  - `@open-factory/` (done in Task 1), `OPEN_FACTORY_`, `io.open-factory.`;
  - the GHCR paths, `github.com/orlevii/open-factory`, `orlevii.github.io/open-factory`;
  - `/opt/factory`, `/run/open-factory`;
  - the CLI `open-factory login|status|…` → `bwn …`, `open-factory.js`, `open-factory-base`, `open-factory-browser`, `~/.open-factory-spike`;
  - `of_test_`/`of_tmpl_`/`of_pool_`, the `of-` keys and classes from Task 4;
  - then `Open Factory`/`OpenFactory` → `Brownie`, and any remaining lowercase `open-factory` → `brownie`.
  Don't touch the bare word "factory" (Q10; PR 2 does the `FACTORY_*`/`mcp__factory__`/`@factory` identifiers in these files).
- [ ] **Step 2: Write `docs/superpowers/README.md`**, exactly:
  ```markdown
  # Specs, plans and reports

  The product was called Open Factory until 2026-12-12, when it was renamed Brownie (T-16). Identifiers in these documents were updated; the word "factory" in older prose means the team or the installation.
  ```
- [ ] **Step 3: Check.** `git grep -IinE 'open.?factory|open_factory' -- docs ':!docs/superpowers/specs/2026-12-12-brownie-*' ':!docs/superpowers/plans/2026-12-12-brownie-*' ':!docs/superpowers/README.md'` prints nothing.
- [ ] **Step 4: Commit**: `chore(docs): rename identifiers in old specs and plans`.

### Task 10: Done-check and the PR

- [ ] **Step 1: The PR 1 greps** (spec §9, PR 1 subset). Each must print nothing:
  - `git grep -IinE 'open.?factory|open_factory' -- . ':!README.md' ':!apps/docs/src/content/**' ':!brand/*.svg' ':!docs/superpowers/specs/2026-12-12-brownie-*' ':!docs/superpowers/plans/2026-12-12-brownie-*' ':!docs/superpowers/README.md'`. **The one listed exemption is the salt line, by file and line:** `apps/server/src/crypto/keys.ts:<n>` (`SALT = "open-factory/v1"`; spec §4.2, Q11 4/5). Record its exact `file:line` in the PR body and drop only that hit, never a pattern, except the PR 2/3 UI and instruction strings listed in Global Constraints (`apps/web/**`, `push.ts`, `instructions*.ts`, `settings*.ts`, AGENTS/CONTRIBUTING/DESIGN/PRODUCT.md). List those remaining files in the PR body as "PR 3 renames the visible name".
  - `git grep -nE '/opt/factory|io\.open-factory|OPEN_FACTORY_'` → nothing outside the exempt files.
  - `git grep -nE "(\"|'|\`|\.)of[-_.][a-z]" -- apps packages scripts` → agent-handle fixtures only.
  - `git ls-files | grep -iE '\.(png|ico|jpe?g|gif|webp)$'` → only `apps/web/public/favicon.ico` (PR 3 deletes it).
- [ ] **Step 2: Typecheck and lint, whole repo.** `pnpm typecheck && pnpm lint`. Expected: clean.
- [ ] **Step 3: Check identity.** `git log --format='%h %an|%ae|%cn|%ce %(trailers)' origin/main..`: every commit is Or Levi in both fields, with no trailers.
- [ ] **Step 4: Push.** `git push` (normal, never force).
- [ ] **Step 5: PR body.** `gh pr edit 406 --body-file /tmp/bwn-pr1/body.md`, following `.github/pull_request_template.md` with the HTML comments removed. It opens with the banner: "**Part 1 of 4 of the Brownie rename. Merge the whole stack together, then follow the cutover guide in PR 4. Don't deploy a partial stack.**" The sections:
  - What: the families renamed; links to the spec and this plan.
  - Why: the rename.
  - Approach: one bullet per decision, for example:
    - "`/opt/factory` moves here rather than in PR 2, because every in-image path changes in the one PR that rebuilds the images";
    - "The HKDF salt stays `open-factory/v1`, rather than following the rename, because stored secrets are derived with it (Q11, 4/5; `BROWNIE_SECRET_KEY` must keep the old key's value at cutover)";
    - "Old localStorage keys aren't read".
  - Changes: grouped by area.
  - The leftover lists from Step 1 and Task 4 Step 2.
  Plain names only; `@handles` in backticks.
- [ ] **Step 6: CI.** `gh pr checks 406 --watch` (in the background, with a timeout). When everything is green, including base-image and browser-image, run `gh pr ready 406`. If anything is red, fix it on the branch and repeat Steps 3–6. Never merge.
- [ ] **Step 7: Clean up.** `docker rm -f bwn-pr1-pg`; `rm -rf /tmp/bwn-pr1`.

import type { HarnessDriver } from "@open-factory/harness";
import type { CredentialKind, HarnessCapabilities, HarnessEvent, HarnessId } from "@open-factory/shared";

export type VerifyResult =
  | { ok: true }
  | { ok: false; kind: "rejected" | "unreachable"; message: string };

/** A credential as the factory stores it: its kind (per harness) and its decrypted value. */
export type ResolvedCredential = { kind: string; value: string };

/** What a credential becomes in a harness process: env variables and/or files (spec §8). Claude Code: env only. */
export type CredentialDelivery = {
  env: Record<string, string>;
  files: { path: string; content: string; mode: number }[];
  /** Env names the harness must not see, whatever a secret or the yaml `env:` calls them (the other credential's variable). */
  unset?: string[];
};

export type ModelInfo = { id: string; label?: string; default?: boolean };

/** One harness (spec §6.2): everything the factory does differently per harness lives behind this. */
export interface HarnessAdapter {
  id: HarnessId;
  /** "Claude Code": plain muted text in the UI. */
  label: string;
  binary: {
    name: "claude";
    /** The path on the host (`FACTORY_CLAUDE_BIN`). */
    host: string;
    /** The path in the image (`FACTORY_DOCKER_CLAUDE_BIN`). */
    docker: string;
    /** The image label that carries the harness's version. */
    imageLabel: "io.open-factory.claude.version";
  };
  harnessCapabilities: HarnessCapabilities;
  runtimes: readonly ("docker" | "local")[];
  credentialKinds: readonly CredentialKind[];
  /** The harness-owned files in `config/`. */
  configFiles: readonly string[];
  models(): Promise<ModelInfo[]>;
  efforts(model?: string): readonly string[];
  deliverCredential(c: ResolvedCredential): CredentialDelivery;
  verifyCredential(kind: string, value: string): Promise<VerifyResult>;
  driver: HarnessDriver;
  /** Where the generated instructions go. */
  contextFile(workdir: string): string;
  /** Whether a failed `--resume` can never succeed on retry (the session is gone, or its history is unusable). */
  isResumeUnrecoverable(e: Extract<HarnessEvent, { type: "error" }>): boolean;
}

/** The parts of an adapter a test may replace. */
export type HarnessOverrides = Partial<
  Record<
    HarnessId,
    Partial<Pick<HarnessAdapter, "driver" | "verifyCredential" | "harnessCapabilities">>
  >
>;

/** What the boot probe reads: the Docker image's labels, when Docker answers. */
export interface ImageLabels {
  imageId(ref: string): Promise<string | undefined>;
  imageLabel(ref: string, label: string): Promise<string | undefined>;
}

export interface HarnessRegistry {
  get(id: HarnessId): HarnessAdapter;
  all(): HarnessAdapter[];
  /** Whether the harness answered the boot probe (false before `probe()` has run). */
  installed(id: HarnessId): boolean;
  /** Runs once at boot; the result lives for the process. Never throws. */
  probe(): Promise<void>;
}

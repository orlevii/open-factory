import type { SysboxSupport } from "@open-factory/shared";
import { DOCKER_SETTING_COPY as COPY } from "./messages";
import { isRec } from "./tolerant";
import { readYamlRecord } from "./yaml-record";

/** Whether an agent.yaml text turns Docker inside on (`docker.enabled: true`). */
export function dockerEnabledIn(yaml: string | undefined): boolean {
  const docker = readYamlRecord(yaml ?? "")?.docker;
  return isRec(docker) && docker.enabled === true;
}

/** Whether a save turns Docker inside on or off: the saved and drafted agent.yaml differ on it. */
export const dockerEnabledChanged = (saved: string | undefined, draft: string | undefined) =>
  dockerEnabledIn(saved) !== dockerEnabledIn(draft);

/**
 * Whether saving this draft recreates the agent's container for Docker inside: the setting changes, and the draft isn't
 * Local (a Local agent ignores the setting and has no container).
 */
export const dockerSaveRecreates = (saved: string | undefined, draft: string | undefined) =>
  dockerEnabledChanged(saved, draft) && readYamlRecord(draft ?? "")?.runtime !== "local";

/**
 * The agent's last start, when it left a Docker-inside problem behind (its summary's `dockerInside`). `no_sysbox` and
 * `unknown` are not here: the host's Sysbox is read live (`sysbox`), so a stale start never warns after it is installed.
 */
export type DockerIssue = "no_engine" | "failed";

export type DockerSectionInput = {
  /** The runtime as the draft holds it: Local ignores the setting. */
  draftRuntime: "docker" | "local";
  /** The setting as saved, and as drafted. */
  savedOn: boolean;
  draftOn: boolean;
  sysbox: SysboxSupport;
  issue?: DockerIssue;
  /** A form error and a server warning on the field, both ahead of the fallbacks. */
  error?: string;
  warning?: string;
  /** The agent's handle for the turning-off note; a profile has none and says "the agent". */
  handle?: string;
};

export type DockerNote = {
  tone: "error" | "warning" | "muted" | "help";
  text: string;
  /** A held checkbox's reason links to the docs page. */
  link?: "docs";
  /** The note names the Run settings section in an inline link. */
  inlineLink?: "run";
};

export type DockerSectionState = {
  /** A checkbox; `held` keeps its shape but ignores input; `readonly` is a line (Local, setting off). */
  control: "checkbox" | "held" | "readonly";
  note: DockerNote | null;
};

/**
 * What the Docker inside section shows (T-11 spec §8.1). A held checkbox and a read-only line appear only while the
 * setting is off in both the draft and the saved config, so an uncheck can always be undone. The one note is the first
 * of: an error, a server warning, the one fallback warning (no Sysbox, then couldn't check, then no Docker Engine, then
 * didn't start), the held reason or Local's note, the turning-off note, the description.
 */
export function dockerSectionState(i: DockerSectionInput): DockerSectionState {
  const docker = i.draftRuntime === "docker";
  const off = !i.savedOn && !i.draftOn;
  const control: DockerSectionState["control"] = !off
    ? "checkbox"
    : !docker
      ? "readonly"
      : i.sysbox === "absent"
        ? "held"
        : "checkbox";
  const fallback = docker && i.draftOn ? fallbackWarning(i) : null;
  const reason: DockerNote | null =
    control === "held"
      ? { tone: "muted", text: COPY.heldReason, link: "docs" }
      : control === "readonly"
        ? { tone: "muted", text: COPY.localOff }
        : !docker && i.draftOn
          ? { tone: "muted", text: COPY.localOn }
          : null;
  const turningOff: DockerNote | null =
    i.savedOn && !i.draftOn
      ? {
          tone: "help",
          text: COPY.turningOff(i.handle === undefined ? COPY.anyAgent : `@${i.handle}`),
        }
      : null;
  // The note's priority, first to last: error, warning, fallback warning, held or Local reason, turning off, help.
  const ranked: (DockerNote | null)[] = [
    i.error ? { tone: "error", text: i.error } : null,
    i.warning ? { tone: "warning", text: i.warning } : null,
    fallback,
    reason,
    turningOff,
  ];
  const note = ranked.find((n) => n !== null) ?? { tone: "help", text: COPY.note };
  return { control, note };
}

/** The one fallback warning a setting that's on can show: the first that applies. */
function fallbackWarning(i: DockerSectionInput): DockerNote | null {
  const text =
    i.sysbox === "absent"
      ? COPY.noSysbox
      : i.sysbox === "unknown"
        ? COPY.couldntCheck
        : i.issue === "no_engine"
          ? COPY.noEngine
          : i.issue === "failed"
            ? COPY.didntStart
            : null;
  if (text === null) return null;
  return text === COPY.noEngine
    ? { tone: "warning", text, inlineLink: "run" }
    : { tone: "warning", text };
}

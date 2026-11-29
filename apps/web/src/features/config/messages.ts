import { CONFIG_MSG, MODEL_MSG } from "@open-factory/shared";

/** Field notes of the Configuration form (I4 rules: at most 40 characters, no interpolated value). */
export const CONFIG_FIELD_MSG = {
  duplicate: "Already in the list.",
  editInRaw: "Edit this in its file tab.",
  alsoChanged: "Also changed elsewhere.",
  modelChars: MODEL_MSG.chars,
  modelDash: MODEL_MSG.dash,
  enterModel: "Enter a model.",
  warmWindowRange: "Use 1 to 1,440 minutes.",
  envName: CONFIG_MSG.envName,
  /** The env-name row's errors (spec §13.0): tier 1, the syntax, and a name this agent already sets. */
  reservedEnv: "Reserved by the factory.",
  envSyntax: "Use A–Z, 0–9 and _.",
  alreadySetHere: "Already set here: pick one.",
  factoryServer: CONFIG_MSG.factoryServer,
  tooManyServers: CONFIG_MSG.tooManyServers,
  enterName: "Enter a name.",
  enterCommand: "Enter a command.",
  enterUrl: "Enter a URL.",
  urlScheme: "Use an http or https URL.",
  headerName: "Use a valid header name.",
} as const;

/** Labels and lines the spec fixes verbatim. Not field messages, so not bound by the 40-character rule. */
export const CONFIG_COPY = {
  inheritTemplate: "Claude Code default",
  aliases: "Aliases",
  modelIds: "Model ids",
  custom: "Custom…",
  thisAgent: "This agent",
  showInRaw: "Show in file",
  issuesHeading: "Issues the form can't show",
  /** Skill sources (spec §13.0): a text badge on each row. */
  library: "Library",
  bundled: "bundled",
  allSkillsAdded: "Every skill is already added.",
  noSkills: "No skills in Skills yet.",
  insertSecret: "Insert secret",
  secretsLoading: "Loading…",
  secretsLoadError: "Couldn't load secrets.",
  noSecrets: "No secrets yet.",
  addSecret: "Add secret",
  newSecret: "New secret",
  secret: "Secret",
  addServer: "Add server",
  addProject: "Add project",
  applyChanges: "Apply changes",
  kindCommand: "Command",
  kindUrl: "URL",
  urlUnreadable: "URL not shown",
  argsHelp: "One per line.",
  cancel: "Cancel",
  /** Spawning (spec §13.3), with "templates" until profiles land (PR 2). */
  spawningOff: "Off",
  allowTemplates: "Allow templates…",
  addTemplate: "Add template",
  permissionsTitle: "Permissions and harness settings",
  settingsFileNote:
    "Permission rules, hooks and other Claude Code settings are edited in settings.json.",
  personaHelp: "The agent's role, rendered at each start. The agent can't change it.",
} as const;

/** A spawnable template that no longer exists or has errors (spec §13.3): a red row, never removed by itself. */
export const templateMissing = (name: string) => `Template ${name} is missing`;

/** "Adds GH_TOKEN to this agent's secrets." (spec §12.2), shown under the value an Insert secret filled. */
export const secretAddedNote = (name: string) => `Adds ${name} to this agent's secrets.`;

/** The Configuration page's own lines (spec §12.4; I4 rules: at most 40 characters, no interpolated value). */
export const CONFIG_PAGE_MSG = {
  discarded: "Discarded.",
  saved: "Saved.",
  changedSince: "Changed since you opened it.",
  hasErrors: "Fix the errors to save.",
  couldntSave: "Couldn't save. Try again.",
  couldntReload: "Couldn't reload. Try again.",
  couldntLoad: "Couldn't load the configuration.",
  appliesAtNextStart: "Applies at next start.",
  restartingWhenIdle: "Restarting when idle.",
} as const;

/** Fixed labels of the Configuration page. */
export const CONFIG_PAGE_COPY = {
  title: "Configuration",
  tabForm: "Configuration",
  /** The tab picker below 40rem. */
  tabPicker: "File",
  unsaved: "unsaved",
  hasErrors: "has errors",
  /** The stale-write line (spec §8.3), with Reload. */
  stale: "This configuration changed since you opened it. Reload to see the change.",
  /** The status line after a hand edit on the host (spec §13.3), with Restart. */
  nextStart: "Changes apply at next start",
  restart: "Restart",
  restarting: "Restarting…",
  /** The disclosure beside the status line: the change lines it is about (spec §13.3). */
  whatChanged: "What changed",
  save: "Save changes",
  saving: "Saving…",
  discard: "Discard",
  undo: "Undo",
  reload: "Reload",
  openConfiguration: "Open configuration",
  leaveConfirm: "You have unsaved changes. Leave this page and discard them?",
  /** The spawned view's sentence, around the spawner's link: "…can't be edited. @lead's deny rules…". */
  spawnedLead: "A spawned agent's configuration can't be edited.",
  spawnedLimits: "'s deny rules and secret limits apply too.",
} as const;

/** "@ana is archived. Changes apply when it's restored." */
export const archivedLine = (handle: string) =>
  `@${handle} is archived. Changes apply when it's restored.`;
/** The Configure footer's outcome line, before Save (spec §13.0): what saving will do. */
export const restartsWhenIdle = (handle: string) => `Restarts @${handle} when idle.`;
/** An agent route whose ref names no agent. */
export const NO_AGENT_LINE = "No agent at this link.";

/** The template editor's Configuration tab (spec §12.5). */
export const TEMPLATE_TAB_COPY = {
  tab: "Configuration",
  /** On a config file tab while the form holds a draft of it (R2: one draft per file). */
  formHasEdits: "Unsaved changes in Configuration.",
  /** The form while the template has errors: there is no valid doc to edit. */
  broken: "This template has errors. Fix them in the file tabs to edit its configuration here.",
  tabPicker: "File",
  unsaved: "unsaved",
  hasErrors: "has errors",
} as const;

/** "1 agent", "3 agents", "No agents": the template editor's plurals. */
export const agentsPhrase = (n: number) =>
  n === 0 ? "No agents" : n === 1 ? "1 agent" : `${n} agents`;
/** The tab's header line, from the template config GET's counts. */
export const templateUsageLine = (live: number, cantStart: number, valid: boolean) => {
  if (!valid)
    return cantStart > 0 ? `${agentsPhrase(cantStart)} can't start until this is fixed.` : "";
  if (live === 0) return "No agents use this template.";
  return `Used by ${agentsPhrase(live)}. Saving restarts the ones whose configuration changes, when idle.`;
};
/** The jump from the locked form to the file tab holding the edits. */
export const openFileLabel = (file: string) => `Open ${file}`;
/** On the form while a config file tab has unsaved edits (R2). */
export const fileHasEdits = (file: string) =>
  `${file} has unsaved edits. Save or discard them first.`;

/** The Runtime section's notes (spec §2.3). The wording of the local-runtime reason matches Agent details. */
export const RUNTIME_COPY = {
  runtimeNote: "Applies to new agents",
  localDisabled: "Disabled on this factory: set `FACTORY_ALLOW_LOCAL_RUNTIME` on the server",
  imageNote: "Applies at each agent's next start",
  imageNotUsed: "Not used by Local agents",
  permissionNote: "Applies at each agent's next start",
  bypassNeedsDocker: "Bypass needs Docker",
  switchedToAuto: "Set to Auto: Bypass needs Docker",
} as const;

/** The Run settings section (spec §13.3): each row inherits the factory default or is set here. */
export const RUN_SETTINGS_COPY = {
  title: "Run settings",
  factoryDefault: "Factory default",
  override: "Override",
  setHere: "Set here",
  useDefault: "Use default",
  fixedAtCreation: "Fixed at creation",
  /** An inherited model or effort the factory doesn't set: Claude Code picks. */
  claudeDefault: "Claude Code default",
  none: "None",
  minutes: "minutes",
  credentialPlaceholder: "Pick a credential",
  /** agent.yaml doesn't parse (a hand edit): the rows show what applies, and the file tab is where it gets fixed. */
  fixYaml: "Fix agent.yaml to change these.",
} as const;

/** Empty uses the factory's default image: named once it is known, never as a placeholder. */
export const imageNote = (defaultImage: string | undefined) =>
  defaultImage
    ? `${RUNTIME_COPY.imageNote}. Empty uses \`${defaultImage}\``
    : RUNTIME_COPY.imageNote;

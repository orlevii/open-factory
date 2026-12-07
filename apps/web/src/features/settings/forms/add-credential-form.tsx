import {
  ApiError,
  type AttemptView,
  type CredentialKind,
  type CredentialSummary,
  HARNESSES,
  type HarnessId,
  MSG,
  nameSchema,
} from "@open-factory/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { FieldShell } from "@/components/field-shell";
import { FormField } from "@/components/form-field";
import { useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toaster";
import { HarnessPicker } from "@/features/harnesses/harness-picker";
import { useHarnessOptions } from "@/features/harnesses/use-harness-options";
import { createCredential, credentialsQueryOptions } from "@/features/settings/api";
import { codexSignInQueryOptions } from "@/features/settings/codex-sign-in/api";
import { ChatgptSignIn } from "@/features/settings/codex-sign-in/chatgpt-sign-in";
import { isLiveCreate, signInQueryOptions } from "@/features/settings/sign-in/api";
import { SignInPanel } from "@/features/settings/sign-in/sign-in-panel";
import { useSignIn } from "@/features/settings/sign-in/use-sign-in";
import { setupQueryOptions } from "@/features/setup/api";
import { FORM_MSG } from "@/lib/form-messages.ts";
import {
  type EmbedProps,
  FormFrame,
  type FormFrameKind,
  useEmbedDirty,
  useEmbedDraft,
} from "./form-frame";
import { enterValueMessage, TokenField, valueNoun, verdictOf } from "./shared";

const isPaste = (m: Method): m is PasteMethod => m === "paste_token" || m === "api_key";
const cap = (s: string) => s[0]?.toUpperCase() + s.slice(1);
type Field = "name" | "value" | "code";
const FIELDS: readonly Field[] = ["name", "value", "code"];

/** How the credential is added (spec §8.1): UI state only; the first two store an `oauth_token`. */
type Method = "sign_in" | "paste_token" | "api_key" | "chatgpt";
type PasteMethod = "paste_token" | "api_key";
const METHODS: readonly { value: Method; label: string }[] = [
  // Codex only, offered while the server says device sign-in is available (not a harness credential kind of its own list).
  // First, so Codex lists and preselects it ahead of the API key; Claude never offers it.
  { value: "chatgpt", label: "Sign in with ChatGPT" },
  { value: "sign_in", label: "Sign in with Claude" },
  { value: "paste_token", label: "Paste a token" },
  { value: "api_key", label: "Paste an API key" },
];
/** Under the ChatGPT entry of the Method list. */
const CHATGPT_ROW_HELP =
  "Device sign-in is a ChatGPT beta: enable it in ChatGPT's security settings first.";
const KIND_OF: Record<PasteMethod, CredentialKind> = {
  paste_token: "oauth_token",
  api_key: "api_key",
};
/** The kind each Method stores: a harness offers only the Methods of the kinds it has (Codex: API keys). */
const KIND_OF_METHOD: Record<Method, CredentialKind> = {
  sign_in: "oauth_token",
  chatgpt: "chatgpt",
  ...KIND_OF,
};
const CLAUDE: { id: HarnessId; credentialKinds: readonly CredentialKind[] } = {
  id: "claude",
  credentialKinds: ["oauth_token", "api_key"],
};
/** Module-level, so the `select` is stable and its result structurally shared. */
const formView = (d: { available: boolean; attempt: AttemptView | null }) => ({
  restoring: isLiveCreate(d),
  available: d.available,
});

export function AddCredentialForm({
  frame,
  existing,
  embed,
  harness: fixed = CLAUDE,
  pick,
  pasteOnly,
  initialName,
  submitLabel: pasteLabel,
  autoFocus = true,
  onDone,
  onCancel,
}: {
  frame: FormFrameKind;
  existing: string[];
  /** The frame `embedded` only: what its host gives an inline prerequisite. */
  embed?: EmbedProps;
  /** The harness the credential is for (default Claude Code): its kinds decide the Methods offered. */
  harness?: { id: HarnessId; credentialKinds: readonly CredentialKind[] };
  /** Settings and the setup sheet: the Harness is chosen from the installed ones; without it `harness` is fixed. */
  pick?: true;
  /** Onboarding's "Use an API key or token": its own rows run the sign-ins, so only the paste Methods are offered. */
  pasteOnly?: true;
  /** A Name to start from (onboarding suggests one). */
  initialName?: string;
  /** The primary's label for a paste Method (onboarding: "Connect"). */
  submitLabel?: string;
  /** False when the form opens with its host's page rather than on a press: the page's own focus stays. */
  autoFocus?: boolean;
  onDone(c: CredentialSummary): void;
  onCancel(): void;
}) {
  const qc = useQueryClient();
  const lockId = useId();
  const [name, setName] = useState(embed?.start.name ?? initialName ?? "");
  const [chatgptLive, setChatgptLive] = useState(false);
  const [chosen, setChosen] = useState<Method | undefined>(
    METHODS.find((m) => m.value === embed?.start.method)?.value,
  );
  // Each paste method keeps its own value across switches.
  // A value belongs to the harness it was typed for; `valuesFor` lets a later change of harness drop it.
  const [stored, setStored] = useState<{
    harness?: HarnessId;
    values: Record<PasteMethod, string>;
  }>({
    values: { paste_token: "", api_key: "" },
  });
  // A transient verification problem: described under the token but not invalid.
  const [warning, setWarning] = useState<string>();
  const o = useOutcome();
  const [pending, setPending] = useState(false);
  const formRef = useRef<HTMLElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  // `restoring` decides the mount focus; `available` the Method. Read here, before the checks that use the Method.
  const { data: view } = useQuery({ ...signInQueryOptions, select: formView });
  const restoring = view?.restoring ?? false;
  const available = view?.available ?? true;
  const { options, pending: optionsPending, preferred, remember } = useHarnessOptions();
  const [pickedHarness, setPickedHarness] = useState<HarnessId>();
  const pickedId = pickedHarness ?? preferred;
  const harness =
    pick && pickedId
      ? { id: pickedId, credentialKinds: HARNESSES[pickedId].credentialKinds }
      : fixed;
  // A value typed for another harness is not this one's: it reads as empty (never POSTed to the wrong provider).
  const values = stored.harness === harness.id ? stored.values : { paste_token: "", api_key: "" };
  // `pick` waits for the harness list (a failed one is not waited for): until then which harness this is isn't known, so nothing is asked for.
  const harnessPending = pick !== undefined && optionsPending;
  // Derived in render: unavailable sign-in falls back to Paste a token, so no footer shows a dead primary (R1).
  // Codex's ChatGPT sign-in is offered by the sign-in route's own answer; a failed or pending GET offers nothing.
  const { data: codexStatus } = useQuery({
    ...codexSignInQueryOptions,
    enabled: harness.id === "codex",
  });
  const chatgptOffered = harness.id === "codex" && codexStatus?.available === true;
  const methods = METHODS.filter((m) =>
    pasteOnly && !isPaste(m.value)
      ? false
      : m.value === "chatgpt"
        ? chatgptOffered
        : harness.credentialKinds.includes(KIND_OF_METHOD[m.value]),
  );
  // One kind reads "API key" where the harness has no other; the harness's note sits under its kind.
  const labelOf = (m: { value: Method; label: string }) =>
    m.value === "api_key" && methods.length === 1 ? "API key" : m.label;
  const hintOf = (m: Method) => HARNESSES[harness.id].credentialHints?.[KIND_OF_METHOD[m]];
  const usable = (m: Method) =>
    methods.some((x) => x.value === m) && (m !== "sign_in" || available);
  const method: Method =
    chosen !== undefined && usable(chosen)
      ? chosen
      : (methods.find((m) => usable(m.value))?.value ?? methods[0]?.value ?? "api_key");

  const f = useFieldErrors<Field>({
    form: formRef,
    fields: FIELDS,
    checks: {
      name: () => {
        const r = nameSchema.safeParse(name);
        if (!r.success) return r.error.issues[0]?.message;
        return existing.includes(name) ? FORM_MSG.nameTaken : undefined;
      },
      value: () =>
        isPaste(method) && values[method].trim() === ""
          ? enterValueMessage(KIND_OF[method])
          : undefined,
    },
  });
  // Both paths (paste and sign-in) add a credential: the first-run state changes for Settings, the sheet and New agent.
  const done = (c: CredentialSummary) => {
    void qc.invalidateQueries({ queryKey: setupQueryOptions.queryKey });
    if (pick) remember(c.harness);
    onDone(c);
  };
  // The panel has settled the credential on the server: the list has it, the form hands it to its host.
  async function finishChatgpt(n: string) {
    const list = await qc.fetchQuery({ ...credentialsQueryOptions, staleTime: 0 });
    const c = list.find((x) => x.name === n);
    if (c) {
      done(c);
      notify({ text: `Added ${c.name}` });
    } else onCancel();
  }
  const s = useSignIn({ purpose: "create", fields: f, outcome: o, onDone: done });
  const signingIn = method === "sign_in";
  const busy = signingIn && (s.phase === "exchanging" || s.phase === "verifying");
  // Switching Method mid sign-in would show a paste body while its save still lands (onDone).
  const methodLocked = signingIn && (s.phase === "starting" || busy);

  async function paste(m: PasteMethod) {
    o.clear();
    setWarning(undefined);
    if (!f.submit(["name", "value"])) return;
    setPending(true);
    try {
      const c = await createCredential({
        name,
        harness: harness.id,
        kind: KIND_OF[m],
        value: values[m],
      });
      // The server ended this caller's sign-in attempt (spec §5.4).
      void qc.invalidateQueries({ queryKey: signInQueryOptions.queryKey });
      done(c);
    } catch (err) {
      setPending(false);
      const v = verdictOf(err);
      if (v?.error) f.set("value", v.error, { focus: true });
      else if (v?.warning) {
        setWarning(v.warning);
        o.fail(FORM_MSG.addCredentialFailed);
      } else if (err instanceof ApiError && err.code === "credential_exists")
        f.set("name", FORM_MSG.nameTaken, { focus: true });
      else if (err instanceof ApiError && err.code === "validation_error") {
        const fields = (err.body.fields ?? {}) as Record<string, string>;
        if (!f.server(fields)) o.fail(err.message);
      } else o.fail(err instanceof ApiError ? err.message : FORM_MSG.addCredentialFailed);
    }
  }

  function submit() {
    if (isPaste(method)) return void paste(method);
    // ChatGPT has its own Start sign-in inside the panel.
    if (method === "chatgpt") return;
    // R8: Start runs no field checks; Name is checked only at the code submit.
    if (s.phase !== "ready") return void s.start();
    if (f.submit(["name"])) void s.submit(name);
  }

  const chatgpt = method === "chatgpt";
  const submitLabel = !signingIn
    ? (pasteLabel ?? "Verify and add")
    : s.phase === "ready"
      ? "Sign in and add"
      : s.line?.tone === "error"
        ? "Start again"
        : "Start sign-in";
  const signInPending = signingIn && s.pendingLabel !== undefined;
  // A closed sheet keeps the name and the method, never the token.
  useEmbedDraft(embed, { name, method: chosen ?? "" });
  useEmbedDirty(
    embed,
    name !== "" ||
      values.paste_token !== "" ||
      values.api_key !== "" ||
      (signingIn && s.phase !== "idle" && s.phase !== "loading"),
  );

  return (
    <FormFrame
      frame={frame}
      label="Add credential"
      onSubmit={submit}
      onCancel={onCancel}
      submitLabel={submitLabel}
      pendingLabel={signInPending ? (s.pendingLabel ?? "") : "Verifying…"}
      pending={pending || signInPending}
      outcome={o.outcome}
      // A restored attempt moves focus itself (to Open sign-in page), so the frame's mount focus stays off.
      autoFocus={autoFocus && !restoring}
      hideSubmit={chatgpt}
      // The live panel has its own Cancel (it ends the attempt); a second one here would close the form under it.
      hideCancel={chatgpt && chatgptLive}
      embed={embed}
      ref={formRef}
    >
      {chatgptLive ? (
        <p id={lockId} className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
          Locked while a sign-in is in progress
        </p>
      ) : null}
      <FormField
        name="credential-name"
        label="Name"
        error={f.errors.name}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          f.change("name");
        }}
        onBlur={(e) => f.blur("name", e)}
        // readOnly, not disabled, so focus stays while the code is exchanged (spec §8.2).
        readOnly={busy || chatgptLive}
        aria-disabled={busy || chatgptLive || undefined}
        {...(chatgptLive ? { "aria-describedby": lockId } : {})}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className="font-mono"
      />
      {pick && options ? (
        <HarnessPicker
          value={harness.id}
          onChange={(id) => {
            setPickedHarness(id);
            // A key typed for one provider must never be submitted to the other's verify.
            setStored({ harness: id, values: { paste_token: "", api_key: "" } });
            setWarning(undefined);
            f.change("value");
          }}
          options={options}
          disabled={methodLocked || chatgptLive}
          describedBy={chatgptLive ? lockId : undefined}
        />
      ) : null}
      {/* Embedded, one Method is no choice: no control. Settings always lists the kinds of the harness. */}
      {harnessPending ? (
        <div role="status" aria-label="Loading harnesses" className="grid gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : methods.length > 1 || (pick && methods.length === 1) ? (
        <FieldShell
          name="credential-method"
          label="Method"
          legend
          help={available ? undefined : MSG.signInUnavailable}
        >
          {() => (
            <RadioGroup
              name="credential-method"
              value={method}
              disabled={chatgptLive}
              aria-describedby={chatgptLive ? lockId : undefined}
              onValueChange={(v) => {
                setChosen(v as Method);
                setWarning(undefined);
                f.change("value");
              }}
              className="gap-1.5"
            >
              {methods.map((m) => (
                <label
                  key={m.value}
                  htmlFor={`credential-method-${m.value}`}
                  className="flex items-center gap-2 text-sm has-disabled:text-muted-foreground"
                >
                  <RadioGroupItem
                    id={`credential-method-${m.value}`}
                    value={m.value}
                    disabled={methodLocked || chatgptLive || (m.value === "sign_in" && !available)}
                  />
                  <span className="grid">
                    <span className="flex flex-wrap items-center gap-x-2">{labelOf(m)}</span>
                    {m.value === "chatgpt" ? (
                      <span className="text-xs text-muted-foreground">{CHATGPT_ROW_HELP}</span>
                    ) : null}
                    {hintOf(m.value) && (
                      <span className="text-xs text-muted-foreground">{hintOf(m.value)}</span>
                    )}
                  </span>
                </label>
              ))}
            </RadioGroup>
          )}
        </FieldShell>
      ) : null}
      {harnessPending ? null : method === "chatgpt" ? (
        <ChatgptSignIn
          key={harness.id}
          purpose="create"
          name={name}
          // The Method hint above already says it: no second beta line.
          betaNote={false}
          beforeStart={() => f.submit(["name"])}
          onLive={setChatgptLive}
          onDone={({ name: n }) => void finishChatgpt(n)}
        />
      ) : method === "sign_in" ? (
        <SignInPanel s={s} frame={frame === "inline" ? "inline" : "sheet"} codeRef={codeRef} />
      ) : isPaste(method) ? (
        <TokenField
          key={method}
          name="credential-value"
          label={cap(valueNoun(KIND_OF[method]))}
          value={values[method]}
          onChange={(v) => {
            setStored({ harness: harness.id, values: { ...values, [method]: v } });
            setWarning(undefined);
            f.change("value");
          }}
          onBlur={(e) => f.blur("value", e)}
          verdict={{ error: f.errors.value, warning }}
          kind={KIND_OF[method]}
        />
      ) : null}
    </FormFrame>
  );
}

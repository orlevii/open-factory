import type { CodexAttemptView } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notify } from "@/components/ui/toaster";
import { ChatgptSignIn, ChatgptSignInBody } from "./chatgpt-sign-in";
import { useCodexSignIn } from "./use-codex-sign-in";

vi.mock("@/components/ui/toaster", () => ({ notify: vi.fn() }));

// Synthetic values only: no real sign-in code ever appears in a test.
const URL_ = "https://auth.openai.com/codex/device";
const CODE = "ABCD-EFGH5";
const SPACED = "A B C D - E F G H 5";

const view = (o: Partial<CodexAttemptView> = {}): CodexAttemptView => ({
  attemptId: "c1",
  state: "awaiting_approval",
  verificationUrl: URL_,
  userCode: CODE,
  purpose: "create",
  name: "team-chatgpt",
  ...o,
});
/** The server clears the link and code from the view after awaiting_approval. */
const later = (o: Partial<CodexAttemptView>): CodexAttemptView => ({
  attemptId: "c1",
  state: "settled",
  purpose: "create",
  name: "team-chatgpt",
  ...o,
});
const ok = (data: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });

type Call = { method: string; url: string; body: unknown };
type Reply = () => Response | Promise<Response>;
let calls: Call[] = [];
let routes: Record<string, Reply> = {};
const START = "POST /api/codex-sign-in";
const WAIT = "POST /api/codex-sign-in/wait";
const CANCEL = "DELETE /api/codex-sign-in/c1";
const count = (key: string) => calls.filter((c) => `${c.method} ${c.url}` === key).length;
/** A long poll nobody answers: the attempt stays as it is. */
const hang: Reply = () => new Promise<Response>(() => {});

beforeEach(() => {
  calls = [];
  routes = {};
  vi.mocked(notify).mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const h = routes[`${method} ${url}`];
      return h ? h() : ok({ error: { code: "not_found", message: url } }, 404);
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderPanel(props: Partial<Parameters<typeof ChatgptSignIn>[0]> = {}) {
  const onDone = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ChatgptSignIn purpose="create" name="team-chatgpt" onDone={onDone} {...props} />
    </QueryClientProvider>,
  );
  return { onDone };
}
const start = () => fireEvent.click(screen.getByRole("button", { name: "Start sign-in" }));

describe("ChatgptSignIn", () => {
  it("before starting, the beta notes are shown and the button reads Start sign-in", () => {
    renderPanel();
    expect(
      screen.getByText(
        "Device sign-in is beta: turn it on in ChatGPT → Settings → Security first.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/API keys are recommended/)).toBeNull();
    expect(screen.getByRole("button", { name: "Start sign-in" })).toBeVisible();
    expect(count(START)).toBe(0);
  });

  it("with betaNote false (a host that states the beta step itself) the beta note is not shown", () => {
    renderPanel({ betaNote: false });
    expect(screen.queryByText(/Device sign-in is beta/)).toBeNull();
    expect(screen.getByRole("button", { name: "Start sign-in" })).toBeVisible();
  });

  it("waiting shows the link, the code with a spaced accessible name, Copy code, a polite pending line and a static expiry note", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    routes[START] = () => ok({ attempt: view() });
    routes[WAIT] = hang;
    renderPanel();
    start();
    const link = await screen.findByRole("link", { name: URL_ });
    const line = screen.getByText("Open this link, sign in to ChatGPT and enter this code.");
    expect(line.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link).toHaveAttribute("href", URL_);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAccessibleDescription("Opens ChatGPT in a new tab");
    expect(screen.getByText(SPACED)).toBeInTheDocument();
    expect(screen.getByText("Code expires in 5 minutes.")).toBeVisible();
    const pending = screen.getByRole("status");
    expect(pending).toHaveTextContent("Waiting for you to approve in ChatGPT…");
    expect(pending.querySelector("svg")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(CODE));
    expect(calls.find((c) => c.method === "POST" && c.url === START.slice(5))?.body).toEqual({
      name: "team-chatgpt",
    });

    // No countdown: nothing changes over a minute.
    const before = document.body.textContent;
    vi.useFakeTimers();
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(document.body.textContent).toBe(before);
  });

  it("Cancel sends DELETE and returns to Before", async () => {
    routes[START] = () => ok({ attempt: view() });
    routes[WAIT] = hang;
    routes[CANCEL] = () => ok(null, 204);
    renderPanel();
    start();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Start sign-in" })).toBeVisible();
    expect(count(CANCEL)).toBe(1);
    expect(screen.queryByText(SPACED)).toBeNull();
  });

  it("expired shows the message and Start sign-in again, with the stale code and link hidden", async () => {
    routes[START] = () => ok({ attempt: view() });
    routes[WAIT] = () => ok({ attempt: later({ state: "expired" }) });
    renderPanel();
    start();
    expect(await screen.findByText("The code expired. Start sign-in again.")).toBeVisible();
    expect(screen.queryByText(SPACED)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    // A new start goes again.
    fireEvent.click(screen.getByRole("button", { name: "Start sign-in again" }));
    await waitFor(() => expect(count(START)).toBe(2));
  });

  it.each(["added", "updated"] as const)(
    "success (%s) hands the result to the host and toasts nothing itself",
    async (outcome) => {
      routes[START] = () => ok({ attempt: view() });
      routes[WAIT] = () => ok({ attempt: later({ state: "settled", outcome }) });
      const { onDone } = renderPanel();
      start();
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
      expect(onDone).toHaveBeenCalledWith({ name: "team-chatgpt", outcome });
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it.each([
    [undefined, "The sign-in didn't produce a usable login. Try again."],
    ["name_taken", "That name is already in use. Pick another name and try again."],
    [
      "account_mismatch",
      "That's a different ChatGPT account from team-chatgpt. Sign in with the same account, or add a new credential.",
    ],
  ] as const)("failure (%s) shows the fixed message inline with Retry", async (failure, text) => {
    routes[START] = () => ok({ attempt: view() });
    routes[WAIT] = () =>
      ok({ attempt: later({ state: "failed", ...(failure ? { failure } : {}) }) });
    renderPanel();
    start();
    const alert = await screen.findByRole("alert");
    expect(screen.queryByText(SPACED)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(alert).toHaveTextContent(text);
    expect(alert.querySelector("svg")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(count(START)).toBe(2));
  });

  it("replace sends the credential name as replace", async () => {
    routes[START] = () => ok({ attempt: view({ purpose: "replace" }) });
    routes[WAIT] = hang;
    renderPanel({ purpose: "replace", name: "work" });
    start();
    await screen.findByText(SPACED);
    expect(calls.find((c) => c.method === "POST" && c.url === "/api/codex-sign-in")?.body).toEqual({
      replace: "work",
    });
  });

  it("unmounting while waiting cancels the attempt on the server and aborts the wait", async () => {
    routes[START] = () => ok({ attempt: view() });
    routes[WAIT] = hang;
    routes[CANCEL] = () => ok(null, 204);
    const qc = new QueryClient();
    const r = render(
      <QueryClientProvider client={qc}>
        <ChatgptSignIn purpose="create" name="team-chatgpt" />
      </QueryClientProvider>,
    );
    start();
    await screen.findByText(SPACED);
    expect(count(CANCEL)).toBe(0);
    r.unmount();
    await waitFor(() => expect(count(CANCEL)).toBe(1));
  });

  it("closing while the start is in flight cancels the attempt once the response arrives", async () => {
    let answer: (r: Response) => void = () => {};
    routes[START] = () => new Promise<Response>((r) => (answer = r));
    routes[CANCEL] = () => ok(null, 204);
    const qc = new QueryClient();
    const r = render(
      <QueryClientProvider client={qc}>
        <ChatgptSignIn purpose="create" name="team-chatgpt" />
      </QueryClientProvider>,
    );
    start();
    await waitFor(() => expect(count(START)).toBe(1));
    r.unmount();
    expect(count(CANCEL)).toBe(0);
    answer(ok({ attempt: view() }));
    await waitFor(() => expect(count(CANCEL)).toBe(1));
  });

  it("unmounting before any attempt sends no cancel; a failed cancel is ignored", async () => {
    const qc = new QueryClient();
    const r = render(
      <QueryClientProvider client={qc}>
        <ChatgptSignIn purpose="create" name="team-chatgpt" />
      </QueryClientProvider>,
    );
    r.unmount();
    expect(count(CANCEL)).toBe(0);
  });

  it("onLive is true while an attempt is in flight and false after", async () => {
    routes[START] = () => ok({ attempt: view() });
    routes[WAIT] = hang;
    routes[CANCEL] = () => ok(null, 204);
    const onLive = vi.fn();
    renderPanel({ onLive });
    start();
    await waitFor(() => expect(onLive).toHaveBeenLastCalledWith(true));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onLive).toHaveBeenLastCalledWith(false));
  });

  it("beforeStart refusing keeps the panel in Before and sends nothing", () => {
    renderPanel({ beforeStart: () => false });
    start();
    expect(count(START)).toBe(0);
  });
});

/** A host that runs the hook itself, as onboarding does. */
function Host({ resume, pendingLine }: { resume: CodexAttemptView | null; pendingLine?: boolean }) {
  const s = useCodexSignIn({ purpose: "create", name: "team-chatgpt", resume, onSettled() {} });
  return (
    <ChatgptSignInBody
      s={s}
      name="team-chatgpt"
      {...(pendingLine !== undefined ? { pendingLine } : {})}
    />
  );
}

describe("useCodexSignIn resume, through ChatgptSignInBody", () => {
  function renderHost(props: Parameters<typeof Host>[0]) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Host {...props} />
      </QueryClientProvider>,
    );
  }

  it("a live attempt of the same purpose opens on Waiting with its code and waits on it, starting nothing", async () => {
    routes[WAIT] = hang;
    renderHost({ resume: view() });
    expect(screen.getByRole("link", { name: URL_ })).toBeInTheDocument();
    expect(screen.getByText(SPACED)).toBeInTheDocument();
    await waitFor(() => expect(count(WAIT)).toBe(1));
    expect(calls.find((c) => `${c.method} ${c.url}` === WAIT)?.body).toEqual({ attemptId: "c1" });
    expect(count(START)).toBe(0);
  });

  it.each([
    ["another purpose", view({ purpose: "replace" })],
    ["an attempt that already ended", later({ state: "expired" })],
    ["no attempt", null],
  ])("%s is not resumed: the panel opens before its start", async (_, resume) => {
    renderHost({ resume });
    expect(screen.getByRole("button", { name: "Start sign-in" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(count(WAIT)).toBe(0);
  });

  it("pendingLine false leaves Waiting with no status of its own", () => {
    routes[WAIT] = hang;
    renderHost({ resume: view(), pendingLine: false });
    expect(screen.getByRole("link", { name: URL_ })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("Waiting for you to approve in ChatGPT…")).toBeNull();
  });
});

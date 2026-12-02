import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { ErrorLine } from "@/components/error-line";
import { Button } from "@/components/ui/button";
import { visibleControls } from "@/components/untrusted-text";
import { FORM_MSG } from "@/lib/form-messages";
import { refetchSource } from "@/lib/library";
import { Pending } from "../peeks/sections";

/** The skill left the Library (its detail is 404 `skill_not_found`): the whole body. */
export function SkillGone() {
  return (
    <div className="grid max-w-xl justify-items-start gap-3 py-2">
      <h2 className="font-heading text-base leading-5 font-semibold tracking-[-0.01em]">
        This skill isn't in the Library anymore
      </h2>
      <Link
        to="/skills"
        className="inline-flex h-8 items-center rounded-lg border px-3 text-sm hover:bg-muted"
      >
        Back to Skills
      </Link>
    </div>
  );
}

/** A GitHub skill whose cache holds no code: refetch the source, then the detail and the Library re-read. */
function FetchAgain({ sourceId }: { sourceId: string }) {
  const qc = useQueryClient();
  const fetchAgain = useMutation({
    mutationFn: () => refetchSource(sourceId),
    // Returned, so the button stays "Fetching…" until the detail and the Library have re-read.
    onSuccess: () => qc.invalidateQueries({ queryKey: ["library"] }),
  });
  return (
    <div className="grid justify-items-start gap-2">
      <Button
        variant="outline"
        aria-disabled={fetchAgain.isPending}
        onClick={() => !fetchAgain.isPending && fetchAgain.mutate()}
      >
        {fetchAgain.isPending ? (
          <Pending label="Fetching…" since={fetchAgain.submittedAt} />
        ) : (
          FORM_MSG.fetchAgain
        )}
      </Button>
      {fetchAgain.isError && (
        <ErrorLine
          text={visibleControls(fetchAgain.error.message)}
          onRetry={() => fetchAgain.mutate()}
        />
      )}
    </div>
  );
}

/** The server's words for a state it has no better reason for. */
const PLACEHOLDER_DETAILS = new Set(["Missing", "Fetch again"]);
const KNOWN_REASONS: Record<string, string> = { "It's a link": "the skill folder is a link" };

/** The one sentence the body gives for why a skill's files can't be read; the facts line carries only the state word.
 *  A reason the server sent is shown (neutralised) only when it is a real one, not a stand-in for the state. */
export function unavailableSentence(
  state: string,
  detail: string | undefined,
  notFetched: boolean,
): string {
  if (notFetched) return "This skill hasn't been fetched yet.";
  const known = detail === undefined ? undefined : KNOWN_REASONS[detail];
  const real = detail !== undefined && !PLACEHOLDER_DETAILS.has(detail) ? detail : undefined;
  const reason =
    known ??
    (real !== undefined
      ? visibleControls(real).replace(/\.$/, "")
      : state === "missing"
        ? "the skill folder is missing"
        : undefined);
  return reason ? `Its files can't be read: ${reason}.` : "Its files can't be read.";
}

/** In place of the tree and pane when the skill's files can't be read (the server answers its file routes 409). */
export function SkillUnavailable({
  state,
  detail,
  notFetched,
  sourceId,
}: {
  state: string;
  detail: string | undefined;
  /** A GitHub skill whose cache holds no code yet. */
  notFetched: boolean;
  /** Set when the cache is empty and a fetch can fill it. */
  sourceId: string | undefined;
}) {
  return (
    <div className="grid max-w-3xl justify-items-start gap-3 py-2">
      <p className="text-sm">{unavailableSentence(state, detail, notFetched)}</p>
      {sourceId !== undefined && <FetchAgain sourceId={sourceId} />}
    </div>
  );
}

/** SKILL.md has a `---` block that doesn't parse. */
export function FrontmatterError({ error }: { error: string }) {
  return (
    <p className="flex items-start gap-2 text-[0.8125rem]">
      <CircleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0 text-destructive" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {`SKILL.md frontmatter doesn't parse: ${visibleControls(error)}`}
      </span>
    </p>
  );
}

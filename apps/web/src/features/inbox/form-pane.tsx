import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { ErrorLine } from "@/components/error-line";
import { Button } from "@/components/ui/button";
import { useFormRequest } from "@/features/forms/api";
import { FormRequest } from "@/features/forms/form-request";
import type { InboxItem } from "./api";
import { requesterOf } from "./form-row";

type Form = NonNullable<InboxItem["form"]>;

/**
 * A `form_requested` notice (Chief of Staff design §10.4, spec §9.8): the same `FormRequest` the chat draws, from the
 * request itself (`GET /api/form-requests/:id`), so both places read one server state. It focuses its first field on
 * fine pointers. Under it, a ghost link to the requester's chat, except for a Chief of Staff the viewer can't see,
 * whose chat they can't open.
 */
export function FormPane({
  item,
  form,
  autoFocus,
}: {
  item: InboxItem;
  form: Form;
  /** False while the pane was reached by a j/k sweep: the list row keeps focus. */
  autoFocus: boolean;
}) {
  const query = useFormRequest(form.id);
  // Settled elsewhere (the chat, another tab, the expiry sweep): the item's effective state moves first, so refetch
  // this one request, not every ["form-request"] key (the picker feed is staleTime 0 and would reset a choice).
  const settledElsewhere = form.state !== "open" && query.data?.state === "open";
  const { refetch } = query;
  useEffect(() => {
    if (settledElsewhere) void refetch();
  }, [settledElsewhere, refetch]);
  const requester = requesterOf(item);
  const handle = typeof item.about === "string" ? item.about : undefined;
  return (
    <div data-pane-body className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
      <div className="grid max-w-[52rem] grid-cols-[minmax(0,1fr)] gap-3">
        {query.data ? (
          <FormRequest
            request={query.data}
            agentRef={query.data.agentRef}
            place="inbox"
            autoFocus={autoFocus}
          />
        ) : query.isError ? (
          <ErrorLine text="Couldn't load this request." onRetry={() => void query.refetch()} />
        ) : (
          <div data-pane-skeleton aria-hidden="true" className="grid gap-1.5">
            <div className="h-3 w-40 rounded-sm bg-muted" />
            <div className="h-3 w-full rounded-sm bg-muted" />
            <div className="h-3 w-2/3 rounded-sm bg-muted" />
          </div>
        )}
        {requester && requester.ownerLabel === undefined && handle && (
          // A ghost pulled back by its own padding, so its label keeps the card's edge.
          <div>
            <Button asChild variant="ghost" className="-ml-2.5 max-w-full">
              <Link to="/agents/$ref/chat" params={{ ref: requester.ref }}>
                <span className="min-w-0 truncate">Open chat with @{handle}</span>
              </Link>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

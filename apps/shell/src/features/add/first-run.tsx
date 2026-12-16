import { useState } from "react";
import { Wordmark } from "@/components/wordmark";
import { FIRST_RUN, SETUP_DOCS_URL } from "~/copy.ts";
import type { AddResult } from "~/lib/add-checks.ts";
import { AddForm } from "./add-form.tsx";
import { Checked } from "./checked.tsx";
import { Column, Title } from "./column.tsx";

type Props = Omit<Parameters<typeof AddForm>[0], "onAdded" | "onCancel"> & {
  onAdded?: (result: Extract<AddResult, { ok: true }>) => void;
};

/** No servers yet (design §5): no rail, the add form alone in the column. No Cancel: there is nowhere to go back to. */
export function FirstRun({ onAdded, ...props }: Props) {
  const [passed, setPassed] = useState<Extract<AddResult, { ok: true }> | null>(null);
  return (
    <Column centered>
      <Wordmark className="mb-10 h-8" />
      <Title>{FIRST_RUN.title}</Title>
      <p className="mb-6 text-sm text-muted-foreground">{FIRST_RUN.intro}</p>
      {passed ? (
        <Checked result={passed} />
      ) : (
        <>
          <AddForm
            {...props}
            onAdded={(r) => {
              setPassed(r);
              onAdded?.(r);
            }}
          />
          <Links />
        </>
      )}
    </Column>
  );
}

function Links() {
  return (
    <div className="mt-6 grid gap-2 border-t pt-6 text-[0.8125rem] text-muted-foreground">
      <p>
        {FIRST_RUN.noServer}{" "}
        <a
          href={SETUP_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground underline underline-offset-4"
        >
          {FIRST_RUN.setup}
        </a>
      </p>
      <p>{FIRST_RUN.invite}</p>
    </div>
  );
}

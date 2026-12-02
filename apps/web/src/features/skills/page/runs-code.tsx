import { UntrustedCode, UntrustedProse } from "@/components/untrusted-text";

type Hook = { event: string; matcher: string; command: string };

/** Frontmatter hooks, each with its event, matcher and full command (spec §10.3 "Runs code"). The caller supplies
 *  the heading. Skill text is untrusted: it shows through UntrustedProse and UntrustedCode, never clamped below 200 lines. */
export function RunsCode({ hooks }: { hooks: Hook[] }) {
  return (
    <ul className="space-y-2">
      {hooks.map((h) => (
        <li key={`${h.event}\0${h.matcher}\0${h.command}`} className="space-y-0.5">
          <p className="font-mono text-[0.8125rem]">
            <UntrustedProse text={h.event} />
          </p>
          {h.matcher && <UntrustedCode text={h.matcher} clampLines={200} />}
          <UntrustedCode text={h.command} clampLines={200} />
        </li>
      ))}
    </ul>
  );
}

import { visibleControls } from "@/components/untrusted-text";
import { rawUrl } from "@/features/files/api";

export function ImageFile({
  agentRef,
  path,
  name,
}: {
  agentRef: string;
  path: string;
  name: string;
}) {
  return (
    // On a plate, so a tiny image shows as one: centred, never scaled up.
    <div className="mt-2 flex min-h-48 items-center justify-center rounded-md border border-border bg-card p-4">
      <img
        src={rawUrl(agentRef, path)}
        alt={visibleControls(name)}
        className="h-auto max-h-[70vh] w-auto max-w-full object-contain"
      />
    </div>
  );
}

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
    <img
      src={rawUrl(agentRef, path)}
      alt={name}
      className="mt-2 h-auto max-h-[70vh] w-auto max-w-full self-start object-contain"
    />
  );
}

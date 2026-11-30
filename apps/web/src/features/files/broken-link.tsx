export function BrokenLink({ target }: { target: string }) {
  return (
    <p className="py-2 text-sm text-muted-foreground break-words">Link target missing: {target}</p>
  );
}

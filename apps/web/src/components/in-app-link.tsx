import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

/**
 * A link to a page of this server, opened in place in every mode (the same tab, or the frame): the router
 * navigates, and a modified click (new tab, new window) keeps the browser's own behaviour.
 */
export function InAppLink({
  path,
  title,
  className,
  children,
}: {
  path: string;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <a
      href={path}
      title={title}
      className={className}
      onClick={(e) => {
        if (
          e.defaultPrevented ||
          e.button !== 0 ||
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.altKey
        )
          return;
        e.preventDefault();
        void router.navigate({ href: path });
      }}
    >
      {children}
    </a>
  );
}

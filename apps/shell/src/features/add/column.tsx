import type { ReactNode } from "react";

/** The auth-page column (22rem), centred on the page ground: no panel, no illustration. */
export function Column({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-svh justify-center px-4 pt-12 pb-12 sm:items-center">
      <div className="w-full max-w-[22rem]">{children}</div>
    </main>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return (
    <h1 className="mb-3 font-heading text-[1.375rem] leading-7 font-bold tracking-[-0.015em]">
      {children}
    </h1>
  );
}

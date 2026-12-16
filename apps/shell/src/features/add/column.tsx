import type { ReactNode } from "react";

/** The auth-page column (22rem) on the page ground: no panel, no illustration. Top-aligned on desktop (a fixed
 *  offset), so a note or block grows the form downward and nothing above it moves; `centered` is first run's. */
export function Column({ children, centered }: { children: ReactNode; centered?: boolean }) {
  return (
    <main
      className={`flex min-h-svh justify-center px-4 pt-12 pb-12 ${centered ? "sm:items-center" : "sm:pt-[20vh]"}`}
    >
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

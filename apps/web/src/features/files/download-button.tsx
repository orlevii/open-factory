import { ApiError } from "@brownie/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { notify } from "@/components/ui/toaster";
import { reportSignedOut } from "@/lib/embedded";
import { refreshSession } from "@/lib/session";
import { downloadSigned } from "@/lib/signed-url";

/** The toast when no link could be minted (any failure but an ended session). */
const DOWNLOAD_FAILED = "Couldn't start the download. Try again.";
/** The spinner replaces the icon only once the mint has taken this long, so a quick one flashes nothing. */
const SPINNER_AFTER_MS = 200;

/**
 * A Download that mints its signed link when clicked (a link minted at render could be expired by the click). While
 * it mints, repeat clicks are ignored (`aria-busy`, not `disabled`, so the button looks the same). A 401 means the
 * session ended: no toast, the app takes its signed-out path.
 */
export function DownloadButton({
  path,
  className,
  children,
}: {
  /** The root's `rawPath(path, true)`. */
  path: string;
  className?: string;
  children: ReactNode;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  async function start() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    timer.current = setTimeout(() => setSlow(true), SPINNER_AFTER_MS);
    try {
      await downloadSigned(path);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // The session ended: the usual signed-out path (as a refused socket's), and the shell is told.
        if (!(await refreshSession(qc).catch(() => undefined))) {
          reportSignedOut();
          void navigate({ to: "/sign-in" });
        }
      } else notify({ text: DOWNLOAD_FAILED });
    } finally {
      running.current = false;
      clearTimeout(timer.current);
      if (mounted.current) {
        setBusy(false);
        setSlow(false);
      }
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      className={className}
      aria-busy={busy || undefined}
      onClick={() => void start()}
    >
      {slow ? <Spinner /> : <Download aria-hidden="true" />}
      {children}
    </Button>
  );
}

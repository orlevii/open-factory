import { SHELL_CONTRACT_VERSION } from "@brownie/shared";
import { Bell, Download, Info, SunMoon } from "lucide-react";
import { type ReactNode, useId } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { APP_MENU, SETUP_DOCS_URL } from "~/copy.ts";
import { useInstallPrompt } from "~/lib/install-prompt.ts";
import { type ThemePreference, useThemePreference } from "~/lib/theme.ts";
import type { DeviceState } from "~/push/device-state.ts";
import { useDeviceState } from "~/push/use-device-state.ts";
import { APP_VERSION } from "~/version.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";
import { FOOTER_ICON, FOOTER_ROW } from "./switcher-drawer.tsx";

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: "system", label: APP_MENU.system },
  { value: "light", label: APP_MENU.light },
  { value: "dark", label: APP_MENU.dark },
];

const isThemePreference = (v: string): v is ThemePreference => THEMES.some((t) => t.value === v);

const VERSION_LINE = APP_MENU.version(APP_VERSION, SHELL_CONTRACT_VERSION);

/** The state beside the Notifications item; a browser that can't notify has none (the sheet says why). */
function stateLabel(device: DeviceState): string | null {
  switch (device) {
    case "on":
      return APP_MENU.notificationsState.on;
    case "off":
      return APP_MENU.notificationsState.off;
    case "blocked":
      return APP_MENU.notificationsState.blocked;
    case "install-first":
      return APP_MENU.notificationsState.installFirst;
    case "unsupported":
      return null;
  }
}

/**
 * The app menu (design §2.5) from the rail's App settings button: Notifications (On, Off, Blocked or Install first;
 * opens the Notifications sheet), Theme (a radio group), Install app (only when the browser offered to install and
 * the app isn't installed) and About (the app's and the contract's versions, a link to the docs). The rail is drawn
 * from 768px only, so this is always the desktop dropdown; a phone has the same items as the switcher's footer rows
 * (`AppMenuRows`).
 */
export function AppMenu({ trigger }: { trigger: ReactNode }) {
  const [theme, setTheme] = useThemePreference();
  const { canInstall, install } = useInstallPrompt();
  const { actions } = useWorkspaces();
  const device = stateLabel(useDeviceState());
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" className="min-w-56">
        <DropdownMenuItem onSelect={() => actions.setNotificationsOpen(true)}>
          <span className="flex-1">{APP_MENU.notifications}</span>
          {device === null ? null : (
            <>
              {" "}
              <span className="text-muted-foreground">{device}</span>
            </>
          )}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {APP_MENU.theme}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          aria-label={APP_MENU.theme}
          value={theme}
          onValueChange={(v) => {
            if (isThemePreference(v)) setTheme(v);
          }}
        >
          {THEMES.map((t) => (
            <DropdownMenuRadioItem key={t.value} value={t.value}>
              {t.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        {canInstall ? (
          <DropdownMenuItem onSelect={() => void install()}>{APP_MENU.install}</DropdownMenuItem>
        ) : null}
        <DropdownMenuItem asChild>
          <a
            href={SETUP_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-col items-start gap-0"
          >
            <span>{APP_MENU.about}</span>
            <span className="text-xs text-muted-foreground"> {VERSION_LINE}</span>
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The app menu as the phone switcher's footer rows (design §3.3), under Add a server, each 48px: Theme as a row of
 * three radio buttons (native radios: arrow keys move the choice), Install app when offered, and About, under a
 * Notifications row.
 */
export function AppMenuRows() {
  const [theme, setTheme] = useThemePreference();
  const { canInstall, install } = useInstallPrompt();
  const { actions } = useWorkspaces();
  const device = stateLabel(useDeviceState());
  const id = useId();
  return (
    <>
      <button
        type="button"
        className={FOOTER_ROW}
        onClick={() => {
          // One drawer at a time: the sheet takes the switcher's place.
          actions.setSwitcherOpen(false);
          actions.setNotificationsOpen(true);
        }}
      >
        <Bell aria-hidden="true" className={FOOTER_ICON} />
        <span className="flex-1">{APP_MENU.notifications}</span>
        {device === null ? null : (
          <>
            {" "}
            <span className="text-muted-foreground">{device}</span>
          </>
        )}
      </button>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-theme`}
        className={cn(FOOTER_ROW, "hover:bg-transparent")}
      >
        <SunMoon aria-hidden="true" className={FOOTER_ICON} />
        <span id={`${id}-theme`} className="flex-1">
          {APP_MENU.theme}
        </span>
        {THEMES.map((t) => (
          <label
            key={t.value}
            className="grid min-h-10 cursor-pointer place-items-center rounded-md px-2.5 text-muted-foreground has-checked:bg-muted has-checked:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-ring"
          >
            <input
              type="radio"
              name={`${id}-theme-choice`}
              value={t.value}
              checked={theme === t.value}
              onChange={() => setTheme(t.value)}
              className="sr-only"
            />
            {t.label}
          </label>
        ))}
      </div>
      {canInstall ? (
        <button type="button" className={FOOTER_ROW} onClick={() => void install()}>
          <Download aria-hidden="true" className={FOOTER_ICON} />
          {APP_MENU.install}
        </button>
      ) : null}
      <a href={SETUP_DOCS_URL} target="_blank" rel="noopener noreferrer" className={FOOTER_ROW}>
        <Info aria-hidden="true" className={FOOTER_ICON} />
        <span className="flex-1">{APP_MENU.about}</span>
        <span className="text-muted-foreground"> {VERSION_LINE}</span>
      </a>
    </>
  );
}

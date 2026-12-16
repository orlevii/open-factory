import { CircleAlert } from "lucide-react";
import {
  type ChangeEvent,
  createContext,
  type FocusEvent,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
} from "react";
import { SMALL_REVERSED, SMALL_VIEWBOX } from "@/components/brand-paths";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTeamIdentity } from "@/lib/team-identity";
import { cn } from "@/lib/utils";
import { IconCrop } from "./icon-crop";
import { readImageFile } from "./icon-render";
import { smallClass } from "./shared";

const NAME_MAX = 40;
const COUNTER_FROM = 32;

/** What Save does with the icon: nothing, delete the custom one, or upload the cropped PNGs. */
export type IconDraft =
  | { kind: "keep" }
  | { kind: "reset" }
  | { kind: "set"; icon: Blob; maskable: Blob };

interface Identity {
  name: string;
  nameError: string | undefined;
  onNameChange: (value: string) => void;
  onNameBlur: (e: FocusEvent<HTMLInputElement>) => void;
  icon: IconDraft;
  onIconChange: (draft: IconDraft) => void;
}
const IdentityContext = createContext<Identity | null>(null);
function useIdentity(): Identity {
  const v = use(IdentityContext);
  if (!v) throw new Error("TeamIdentityGroup.Name and .Icon belong inside a TeamIdentityGroup");
  return v;
}

/**
 * Settings → Team, Workspace (design §9.1): `<TeamIdentityGroup.Name />` and `<TeamIdentityGroup.Icon />` read the
 * page form's values and setters from the page (`team-section.tsx` owns the state and the one save bar).
 */
function Root({ children, ...value }: Identity & { children: ReactNode }) {
  return (
    <IdentityContext value={value}>
      <section aria-labelledby="workspace-group-title" className="grid gap-4">
        <h3 id="workspace-group-title" className="text-[0.9375rem] font-medium">
          Workspace
        </h3>
        {children}
      </section>
    </IdentityContext>
  );
}

function Name() {
  const { name, nameError, onNameChange, onNameBlur } = useIdentity();
  const length = [...name.trim()].length;
  const over = length > NAME_MAX;
  return (
    <FieldShell
      name="name"
      label="Name"
      help={`Shown in the Brownie app, in notifications and in this server's tab title. Leave empty for "Brownie".`}
      describedBy={nameError ? "field-name-alert" : undefined}
      below={
        nameError ? (
          <p
            id="field-name-alert"
            role="alert"
            className={`${smallClass} flex items-start gap-1.5 text-destructive`}
          >
            <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {nameError}
          </p>
        ) : null
      }
    >
      {(a) => (
        <div className="flex items-center gap-3">
          <Input
            id={a.id}
            name="name"
            autoComplete="off"
            placeholder="Brownie"
            aria-invalid={nameError ? true : undefined}
            aria-describedby={a.describedBy}
            className="h-9"
            value={name}
            onChange={(e: ChangeEvent<HTMLInputElement>) => onNameChange(e.target.value)}
            onBlur={onNameBlur}
          />
          {length >= COUNTER_FROM ? (
            <span
              className={cn(
                `${smallClass} flex shrink-0 items-center gap-1 tabular-nums`,
                over ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {over ? <CircleAlert aria-hidden="true" className="size-3.5" /> : null}
              {`${length} / ${NAME_MAX}`}
            </span>
          ) : null}
        </div>
      )}
    </FieldShell>
  );
}

/** The default icon: the Brownie mark on a Fudge tile (the brand's own tile colour, `--brand-fudge`). */
function DefaultIcon() {
  return (
    <svg
      viewBox={SMALL_VIEWBOX}
      aria-hidden="true"
      className="size-full rounded-lg bg-(--brand-fudge) p-2.5"
    >
      <path fill="var(--brand-caramel)" d={SMALL_REVERSED.d} />
      {SMALL_REVERSED.eyes.map((eye) => (
        <circle
          key={`${eye.cx}-${eye.cy}`}
          fill="var(--brand-paper)"
          cx={eye.cx}
          cy={eye.cy}
          r={eye.r}
        />
      ))}
    </svg>
  );
}

/** A blob as an object URL for as long as it is shown. */
function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

function Icon() {
  const { icon, onIconChange } = useIdentity();
  const team = useTeamIdentity();
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [refusal, setRefusal] = useState<string>();
  const picker = useRef<HTMLInputElement>(null);
  const draftUrl = useObjectUrl(icon.kind === "set" ? icon.icon : null);

  const custom = icon.kind === "set" || (icon.kind === "keep" && team.iconUrl !== null);
  const previewUrl = icon.kind === "set" ? draftUrl : icon.kind === "keep" ? team.iconUrl : null;

  // The chosen image's object URL lives while the crop shows it: given up on close and when the page is left.
  useEffect(() => {
    if (!image) return;
    return () => URL.revokeObjectURL(image.src);
  }, [image]);

  const closeCrop = () => setImage(null);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setRefusal(undefined);
    try {
      setImage(await readImageFile(file));
    } catch (err) {
      setRefusal(err instanceof Error ? err.message : "Use a PNG, JPG or WebP under 2 MB.");
    }
  }

  return (
    <FieldShell
      name="icon"
      label="Icon"
      plainLabel
      help="Square, at least 256 × 256. PNG, JPG or WebP."
      describedBy={refusal ? "field-icon-alert" : undefined}
      below={
        refusal ? (
          <p
            id="field-icon-alert"
            role="alert"
            className={`${smallClass} flex items-start gap-1.5 text-destructive`}
          >
            <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {refusal}
          </p>
        ) : null
      }
    >
      {() =>
        image ? (
          <IconCrop
            image={image}
            onCancel={closeCrop}
            onUse={(icons) => {
              onIconChange({ kind: "set", ...icons });
              closeCrop();
            }}
          />
        ) : (
          <div className="flex items-center gap-4">
            <div className="size-16 shrink-0 overflow-hidden rounded-lg">
              {previewUrl ? (
                <img src={previewUrl} alt="Current icon" className="size-full object-cover" />
              ) : (
                <DefaultIcon />
              )}
            </div>
            <div className="grid gap-1">
              <div className="flex flex-wrap items-center gap-1">
                <input
                  ref={picker}
                  hidden
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Upload image"
                  onChange={(e) => void choose(e)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => picker.current?.click()}
                >
                  Upload image
                </Button>
                {custom ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setRefusal(undefined);
                      onIconChange({ kind: "reset" });
                    }}
                  >
                    Reset to default
                  </Button>
                ) : null}
              </div>
              {custom ? null : (
                <p className={`${smallClass} text-muted-foreground`}>Brownie mark (default)</p>
              )}
            </div>
          </div>
        )
      }
    </FieldShell>
  );
}

export const TeamIdentityGroup = { Root, Name, Icon };

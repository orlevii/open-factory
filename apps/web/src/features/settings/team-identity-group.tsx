import { CircleAlert } from "lucide-react";
import {
  type ChangeEvent,
  createContext,
  type FocusEvent,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useRef,
  useState,
} from "react";
import { DefaultIcon } from "@/components/default-icon";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTeamIdentity } from "@/lib/team-identity";
import { cn } from "@/lib/utils";
import { IconCrop, type IconCropHandle } from "./icon-crop";
import { readImageFile } from "./icon-render";
import { smallClass } from "./shared";

const NAME_MAX = 40;
const COUNTER_FROM = 32;
const COUNTER_ID = "field-name-counter";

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
  /** The image being cropped, held by the page so an open crop counts as a change and Save can use it. */
  image: HTMLImageElement | null;
  onImageChange: (image: HTMLImageElement | null) => void;
  cropRef: RefObject<IconCropHandle | null>;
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
        <h3
          id="workspace-group-title"
          className="text-[0.8125rem] font-medium text-muted-foreground"
        >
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
      describedBy={nameError ? `field-name-alert ${COUNTER_ID}` : COUNTER_ID}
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
            className="h-9 max-w-80"
            value={name}
            onChange={(e: ChangeEvent<HTMLInputElement>) => onNameChange(e.target.value)}
            onBlur={onNameBlur}
          />
          {/* Always in the layout at a fixed width, so the field never changes width when the counter appears. */}
          <span
            id={COUNTER_ID}
            className={cn(
              `${smallClass} flex w-16 shrink-0 items-center justify-end gap-1 tabular-nums`,
              over ? "text-destructive" : "text-muted-foreground",
              length < COUNTER_FROM && "invisible",
            )}
          >
            {length >= COUNTER_FROM ? (
              <>
                {over ? <CircleAlert aria-hidden="true" className="size-3.5" /> : null}
                {`${length} / ${NAME_MAX}`}
              </>
            ) : null}
          </span>
        </div>
      )}
    </FieldShell>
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
  const { icon, onIconChange, image, onImageChange, cropRef } = useIdentity();
  const team = useTeamIdentity();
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

  const closeCrop = () => onImageChange(null);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setRefusal(undefined);
    try {
      onImageChange(await readImageFile(file));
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
            ref={cropRef}
            image={image}
            onCancel={closeCrop}
            onUse={(icons) => {
              onIconChange({ kind: "set", ...icons });
              closeCrop();
            }}
          />
        ) : (
          <div className="flex items-center gap-4">
            <div className="size-16 shrink-0 overflow-hidden rounded-[21%]">
              {previewUrl ? (
                <img src={previewUrl} alt="Current icon" className="size-full object-cover" />
              ) : (
                <DefaultIcon size={64} className="size-full" />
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
                  variant="ghost"
                  size="sm"
                  inForm
                  onClick={() => picker.current?.click()}
                >
                  Upload image
                </Button>
                {custom ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    inForm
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

# Brownie — Logo usage (The Hood)

> Final identity. One page, for anyone putting the logo somewhere.

## 1. The logo
- **Idea:** In folklore a brownie is the household helper who finishes the work overnight while everyone sleeps. The mark is that helper: a hood with a curled tip and a face opening, and two eyes. On dark grounds the hood turns caramel, like a lamp left on.
- **Versions:** horizontal (primary) · stacked · symbol only · wordmark only · app icon (tile).
- **Wordmark:** "brownie", always lowercase, set in Bricolage Grotesque Bold (SIL OFL 1.1) with the font's kerning, tracking −22/1000, `ie` opened by +10 and `wn` by +4, converted to outlines. The i-dot is redrawn as a true circle that echoes the eyes: the one custom detail that ties the type to the symbol. Never retype it.
- **Files:** `brand/` holds every master. Use `brownie-*.svg` on light grounds, `-reversed` on dark grounds (caramel hood, Paper eyes and Paper wordmark, ~1.5 % thinner), `-black` / `-white` for one-colour work. The repo keeps SVGs only; PNG and ICO files are rendered at build. The app icons are `brownie-app-icon*.svg` (rounded, square for the 180 px touch icon, maskable, monochrome) and `brownie-badge-96.svg` (notification badge).

## 2. Clear space
**S** = the width of one hood leg (42/224 of the symbol's height). Keep **1.5 S** clear on every side of every version. The clear space scales with the logo.

## 3. Minimum size
| Version | Screen | Print |
|---|---|---|
| Horizontal | 112 px wide | 28 mm wide |
| Stacked | 64 px wide | 18 mm wide |
| Symbol | 16 px (use the small cut) | 6 mm |

Small cut: `brownie-symbol-small*.svg` has larger eyes (r17 vs r12) and a wider face opening, so the eyes stay separate at 16 px. Use it at 32 px and below. The favicon and app icons are drawn from it.

## 4. Colour
| Name | HEX | RGB | CMYK (starting point) | Pantone | Use |
|---|---|---|---|---|---|
| Fudge | `#3A241A` | 58, 36, 26 | 0 38 55 77 | Black 4 C (approx.) | The mark, text, icon tile |
| Paper | `#FBF6F0` | 251, 246, 240 | 0 2 4 2 | Uncoated white stock | Light grounds, the eyes and wordmark on dark |
| Caramel | `#E8973F` | 232, 151, 63 | 0 35 73 9 | 7413 C (approx.) | The hood on dark and on the app icon, the one accent |
| Caramel Deep | `#A45F14` | 164, 95, 20 | 0 42 88 36 | 7517 C (approx.) | Caramel as text or links on light |
| Crumb | `#8A6A58` | 138, 106, 88 | 0 23 36 46 | 7531 C (approx.) | Secondary text, rules |
| Night | `#1A100C` | 26, 16, 12 | 0 38 54 90 | Black 4 C at depth (approx.) | Dark-mode app ground |

CMYK and Pantone values are conversions — proof against a swatch book before printing.

**Contrast (WCAG):** Fudge on Paper 13.5:1 · Caramel on Fudge 6.2:1 · Paper on Night 17.4:1 · Caramel on Night 8.0:1 · Crumb on Paper 4.6:1 · Caramel on Paper **2.2:1 — never use Caramel as text on light**; use Caramel Deep (4.6:1). In the app and docs, caramel text on light is the darker `--signal-text` `#894C14` (see DESIGN.md).

**Approved pairs:** Fudge mark on Paper or white · Caramel hood with Paper eyes and a Paper wordmark on Fudge or Night · all-black or all-white one-colour. App icon and favicon: Caramel hood with Paper eyes on a Fudge tile. On light grounds the mark is one colour Fudge; Caramel appears only on dark grounds.

**Dark mode:** always use the `-reversed` files. The Fudge mark on a dark page drops to about 1.3:1 and disappears. For the app's dark theme, Night (`#1A100C`) keeps the interface warm instead of a cool graphite.

## 5. Typography
- Wordmark: Bricolage Grotesque Bold, outlined (never typed).
- Headlines: Bricolage Grotesque (Medium/Bold). Body and UI: the app's existing UI face or the system stack.
- Bricolage Grotesque is SIL Open Font License 1.1 — free for logo and commercial use.

## 6. The eyes in the product
In the app, the hood's two caramel eyes are the working indicator. Agent status itself is shown by the avatar badge and its label. Never use the working indicator as the logo.

## 7. Don'ts
Don't stretch, squash or rotate · don't recolour outside the palette · no shadows, outlines, gradients or effects · don't rearrange or resize the parts of a lockup · don't place on busy backgrounds without a solid container. Don't close the face opening or add a floor — the open hood is the idea. Don't flip it; the tip always curls to the right. Don't use a Paper hood on dark grounds, or the Fudge mark on a dark ground. Don't capitalise the wordmark.

## 8. Open items
- Trademark clearance not done — run a professional search for "Brownie" and the mark before committing.
- Pantone references are approximate conversions; confirm on press.

---
name: Mileage Tracker
description: A single-column, forest-green review queue for tax-ready mileage records.
colors:
  forest: "#14532d"
  forest-deep: "#0f3f23"
  forest-wash: "#e7f2ea"
  amber-ink: "#7a4500"
  ink: "#171a16"
  ink-muted: "#5a6159"
  line: "#d9ddd5"
  border-control: "#858d83"
  placeholder: "#6b736a"
  field: "#f3f4f1"
  card-white: "#ffffff"
  danger: "#b42318"
  danger-wash: "#fef3f2"
  amber-wash: "#fff7e6"
  amber-line: "#f0d7a5"
  success-wash: "#e7f6ea"
typography:
  headline:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "1.35rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "1.15rem"
    fontWeight: 700
    lineHeight: 1.45
    letterSpacing: "-0.01em"
  body:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.45
  meta:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 650
    lineHeight: 1.45
  badge:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "0.01em"
rounded:
  control: "10px"
  md: "12px"
  lg: "16px"
  pill: "999px"
components:
  button-primary:
    backgroundColor: "{colors.forest}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.control}"
    padding: "0 18px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.forest-deep}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.control}"
    padding: "0 18px"
    height: "44px"
  button-block:
    backgroundColor: "{colors.forest}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.control}"
    padding: "0 18px"
    height: "44px"
    width: "100%"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.forest}"
    rounded: "{rounded.control}"
    padding: "0 18px"
    height: "44px"
    width: "100%"
  chip:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 15px"
    height: "44px"
  chip-selected:
    backgroundColor: "{colors.forest}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.pill}"
    padding: "0 15px"
    height: "44px"
  segmented-option-selected:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "44px"
  tab-button:
    backgroundColor: "transparent"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.md}"
    height: "52px"
  tab-button-active:
    backgroundColor: "{colors.forest-wash}"
    textColor: "{colors.forest}"
    rounded: "{rounded.md}"
    height: "52px"
  badge-unreviewed:
    backgroundColor: "{colors.amber-wash}"
    textColor: "{colors.amber-ink}"
    rounded: "{rounded.pill}"
    padding: "5px 10px"
  badge-reviewed:
    backgroundColor: "{colors.success-wash}"
    textColor: "{colors.forest}"
    rounded: "{rounded.pill}"
    padding: "5px 10px"
  input:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
    height: "44px"
  trip-card:
    backgroundColor: "{colors.card-white}"
    rounded: "{rounded.lg}"
    padding: "16px"
  panel:
    backgroundColor: "{colors.card-white}"
    rounded: "{rounded.lg}"
    padding: "18px"
---

# Design System: Mileage Tracker

## Overview

**Creative North Star: "The Pocket Ledger"**

This is a working record book that fits one hand: a warm grey field, white sheets, and exactly one ink colour that means *confirmed*. Nothing on screen is decorative. Every element is either a record (time, vehicle, miles, address), a classification (business, commuting, personal), or a stamp (Reviewed / Unreviewed). The visual world was built to survive a phone in daylight, one thumb, and a tax-season backlog — so it trades flourish for legibility, target size, and a single accent that never competes with the data.

The density is deliberately uneven: the shell is quiet and wide-margined, while each drive expands into a small form (three address/note fields plus a category row) that the owner must clear. The result reads as a stack of forms on paper rather than a feed. Depth comes from one ambient shadow and hairline sage borders, never from elevation tiers, gradients, or imagery.

There is no icon set, no logo in the UI, no webfont, no dark theme, and no illustration. The only authored graphic in the product is the app icon: a forest-green square carrying a white road that bends into a check mark, with a forest dashed centre line and a single mint start stop — a captured drive becoming a confirmed record. The same geometry ships as the PWA SVG/PNG set and the Android adaptive icon (with a monochrome layer for themed icons). Motion is limited to 120ms colour, border, and shadow transitions plus a 1px press translation; the translation is removed under `prefers-reduced-motion`.

**Key Characteristics:**
- One forest-green accent (`#14532d`) on a warm off-white field (`#f3f4f1`); no second brand hue.
- One focus language: a 2px solid forest outline at 2px offset, fields included.
- System sans-serif only, 16px base, six sizes from 12–21.6px, no display scale.
- A single 720px column; cards stacked at 14px gaps; fixed bottom tab bar.
- Every interactive control is at least 44px tall, navigation 52px.
- One container recipe: white fill, 16px radius, 1px sage seam, one soft ambient shadow. Interactive boundaries wear a darker control border instead of the seam.
- Pills for categorical and status selection; 10px radius for action controls.
- Light-only, `color-scheme: light`, no `prefers-color-scheme` branch.
- All system states are text: no spinners, skeletons, or state icons.

## Colors

A near-monochrome warm-grey surface system interrupted by a single deep forest green, with amber and red reserved exclusively for state.

### Primary
- **Deep Forest** (`#14532d`): The only brand colour. Fills the primary button, the selected category chip, the active tab text, and the app's `theme-color`. Also carries the single focus ring: `:focus-visible` draws a 2px solid forest outline at 2px offset on every focusable control.
- **Forest Shade** (`#0f3f23`): Primary button hover and the pressed fill of an already-selected chip.
- **Forest Wash** (`#e7f2ea`): Active-tab fill and the lightest sanctioned green.

### Secondary
- **Amber Ink** (`#7a4500`): The densest text colour used on amber — the unreviewed badge label and, unusually, the session banner's button fill. It is a status colour that has drifted into a call to action.

### Neutral
- **Ledger Field** (`#f3f4f1`): Page background, the manifest `background_color`, and the press fill under quiet actions, unselected chips, and inactive tabs. A warm grey with a faint green cast, not a pure grey.
- **Sheet White** (`#ffffff`): Every card, panel, input, chip, and the tab bar at 96% alpha.
- **Near-Black Ink** (`#171a16`): Body and heading text, and the miles figure (17.56:1 on white).
- **Muted Moss** (`#5a6159`): Secondary text — subtitles, the card timestamp and vehicle line, field labels, chip hints, inactive tabs, empty-state copy, and the label of a blocked confirm (6.39:1 on white, 5.78:1 on the field).
- **Hairline Sage** (`#d9ddd5`): Container seams only — card and panel edges, the tab bar's top edge, the hint divider. At 1.38:1 against white it is a seam, deliberately below the 3:1 non-text mark, and it is never the sole boundary of a control.
- **Control Border** (`#8a9288`): Every interactive boundary — chip, text input, select, quiet action, and blocked confirm at rest. 3.21:1 on white, so a control's edge carries the affordance the container seam does not.
- **Placeholder Moss** (`#6b736a`): Placeholder and example text only. 4.90:1 on white, clearing AA for text at the one place the old palette failed it.

### Semantic
- **Signal Red** (`#b42318`) on **Red Wash** (`#fef3f2`): Error text and error state panel only, with an off-token `#f2c3bf` border.
- **Amber Wash** (`#fff7e6`), **Amber Line** (`#f0d7a5`), **Amber Ink** (`#7a4500`): Unreviewed badge and the session-expired banner. `--warning-soft` and `--warning-border` are tokenised; the amber ink family (`#5d3a00` copy, `#4a2d00` heading, `#623700` hover) exists only inside that banner and is not tokenised.
- **Success Wash** (`#e7f6ea`) with Deep Forest text: Reviewed badge. `--success-text` is an alias of `--primary`, not a separate colour. `--focus` is likewise an alias of `--primary`.

### Named Rules
**The One Green Rule.** Forest green means *action*, *affirmative state*, or *focus* — a button, the selected chip, the active tab, the reviewed badge, the one focus ring. It is never used as decoration, a tint behind body copy, or a second status colour. Amber (`#fff7e6` / `#7a4500`) and red (`#fef3f2` / `#b42318`) are the only other filled colours, and both are strictly status.

**The One Focus Language Rule.** Every focusable control — buttons, chips, segments, tabs, text inputs, the select — takes the same 2px solid forest outline at 2px offset. Fields additionally deepen their border to forest underneath the outline; they do not substitute a ring, a glow, or a second colour. Do not add a third focus language.

*Incumbent gap:* the palette has no tonal or dark-mode layer. `--surface-muted` (`#f8faf7`) is declared and never referenced; `#7a4500` / `#5d3a00` / `#4a2d00` / `#623700` (amber ink family), and `#bbf7d0` (icon mint) are hardcoded literals outside `:root`. The mint in the icon has no counterpart in the UI. Container hairlines are still 1.38:1 on white — below the 3:1 non-text mark and deliberately kept as a seam, because the control border now carries every interactive edge.

## Typography

**Display Font:** none — the system UI stack (`ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`)
**Body Font:** the same stack
**Label/Mono Font:** none; labels are the body stack at 13px/650

**Character:** Utilitarian and slightly mechanical. The screen reads as an instrument panel for records: tight, neutral letterforms, near-black ink, no editorial serif and no mono voice. Positive tracking survives only in the 12px badge; negative tracking appears only in headings and the miles figure.

### Hierarchy
- **Headline** (700, 1.35rem / 21.6px, 1.2, -0.02em): The app title only — "Mileage Tracker", one per screen.
- **Title** (700, 1.15rem / 18.4px, 1.45, -0.01em): Section headings ("Trips", "Export") and the miles figure in a card head. Panel `h3` sits lower at 1rem/700 with no custom tracking.
- **Body** (400, 1rem / 16px, 1.45): Input values, button labels (at 650), chip labels (at 650), general copy.
- **Meta** (400, 0.875rem / 14px, 1.45): The header subtitle, the panel intro, and the vehicle · address line on each card.
- **Label** (650, 0.8125rem / 13px, 1.45): Field labels and the card timestamp. The chip hint and the hint paragraph share this size at 400 weight, the hint at 1.5 line-height. Sentence case, no uppercase, no letter-spacing.
- **Badge** (600, 0.75rem / 12px, 0.01em): Reviewed / Unreviewed pills — the smallest type in the system.

The size set spans 12→21.6px across six declared sizes, with ratios drifting from 1.17 (headline-to-title) down to 1.08 (meta-to-label). It is a literal set of per-element decisions, not a modular scale. Weights are 400, 650, and 700; 600 survives only on the 12px status badge, deliberately re-tiered below the 650 interactive controls.

### Named Rules
**The System Sans Rule.** No webfonts, no display face, no mono. The stack is downloaded zero bytes and renders offline — this is a zero-recurring-cost product constraint as much as a visual one.

**The Two-Track Rule.** Headings are bold with negative tracking; interactive and small text is 13–16px at 650 weight, and status badges drop to 600 at 12px. Never use heading tracking on body copy, and never use a size below 12px.

Figures are tabular (`font-variant-numeric: tabular-nums` on `:root`), so miles and times align down the column.

## Layout

One column, mobile-first, capped at **720px** and centred. The base stylesheet is the phone layout; a single breakpoint at **760px** loosens spacing rather than changing structure.

- Header: `calc(16px + safe-area-inset-top) 16px 8px`, title 21.6px with a 14px subtitle that changes with the active tab.
- Main: `8px 16px calc(96px + safe-area-inset-bottom)` — the bottom padding is the tab bar's reserved height.
- Stack rhythm: 14px between cards, 14px between the section head and the list, 14px between the card head and the chip row, 12px between the three fields inside a card, 8px between chips, 4px inside the segmented track.
- At ≥760px: header top padding 32px, main bottom 120px, card and panel padding 20px, tab bar padding 24px horizontal.

There is **no spacing token layer**. Every value is a literal (4/6/8/10/12/14/16/18/20/24/36), and the two container paddings disagree: trip cards are 16px, panels are 18px.

Density is form-dense, not list-dense. A trip card is roughly 440px tall by declaration math (16px padding + 48px head + 58px chip row + three ~81px labelled field blocks + 58px action + 16px padding), rising to about 465px when the "no category yet" hint appears, so about one and a half drives fit a phone screen at a time. The queue is therefore a stack of forms, and scroll length grows linearly with unreviewed drives.

### Named Rules
**The 720 Rule.** Content never exceeds 720px, and the page never gains a second column. A desktop visit is a wider phone, not a dashboard.

**The Thumb-Bottom Rule.** The primary action of each card is full-width and at the card's bottom; the only persistent navigation is a fixed bottom bar padded for the home indicator.

*Incumbent gap:* the API accepts vehicle, category, and date-range filters, but the UI exposes only `Unreviewed` / `All`. Pagination is now explicit — the queue asks for a 200-row page (the backend's `MAX_LIMIT`) and offers a "Load older drives" action when a cursor remains — but history beyond the loaded pages stays out of view until it is asked for. Export now has its own tab and picks years with pills instead of a native `<select>`, and both page heads use the same title-plus-summary block, so the heading sits identically on each tab.

## Elevation & Depth

The system is **flat with one shadow**, not layered. There is exactly one shadow token, applied to cards and panels:

### Shadow Vocabulary
- **Card Ambient** (`box-shadow: 0 1px 2px rgba(20, 30, 20, 0.06), 0 8px 24px rgba(20, 30, 20, 0.05)`): Lifts white containers off the field. Used on `.trip-card` and `.panel` only.

Two other depth cues exist: the fixed tab bar uses translucent white (`rgba(255,255,255,0.96)`) plus `backdrop-filter: blur(12px)` and a hairline top border instead of a shadow, and the selected segment carries an off-token `0 1px 2px rgba(20,30,20,0.14)`.

### Named Rules
**The One Shadow Rule.** Cards and panels are the only elevated surfaces. Chips, badges, inputs, segmented options, and tab buttons stay shadowless; state is expressed by fill and border, not by lift.

*Incumbent gap:* the segmented control's pressed shadow is a third shadow value in a system that documents one. Either promote it or remove it.

## Shapes

Corners are the system's only ornament, and they are strictly tiered by role:

- **10px** (un-tokenised literal): every action control — primary and quiet buttons, text and select inputs.
- **12px** (`--radius-md`): bottom tab buttons.
- **16px** (`--radius-lg`): cards, panels, and every state panel.
- **999px**: chips, badges, and the segmented track/option. Pills are reserved for *selection and status*, never for a commit action.

Borders are 1px throughout, in two weights of intent: container edges use Hairline Sage (`#d9ddd5`), interactive edges use Control Border (`#8a9288`), state panels swap to their own tint (red or amber), the `.btn` base carries a transparent 1px border so variants can swap colour without shifting layout, and the segmented options have no border at all. There are no gradients, no clipping, no inner shadows, and no dividers except the `border-top` above a hint paragraph.

The app icon echoes the language: a 512px square at 112px radius (≈22%) in Deep Forest, a 28px white route curve with round caps, and two 30px mint nodes ringed in white.

### Named Rules
**The Two-Border Rule.** A container edge is a seam (`#d9ddd5`, 1.38:1) and must stay quiet. Anything you can tap or type into wears the control border (`#8a9288`, 3.21:1). Never let a control's only boundary be the seam, and never promote a card's seam to control weight.

**The Pill-Is-A-Choice Rule.** If a control commits work (Confirm Reviewed, Download CSV, Reload), it is 10px. If it classifies or reports (Business, Unreviewed, Reviewed), it is a pill. A pill must never be the primary action.

## Components

### Buttons
- **Shape:** 10px radius, 44px minimum height, inline-flex centred, a 1px border that is transparent on primary and Control Border on quiet, `0 18px` padding, weight 650, 120ms background/border transition.
- **Primary:** Deep Forest fill with white label — the one committing action per card.
- **Quiet:** transparent fill, Control Border stroke, Deep Forest label. Used for reversible or secondary queue work: "Mark unreviewed" and "Load older drives". Hover darkens the border to Deep Forest; press fills with Ledger Field.
- **Block:** `width: 100%` with 14px top margin — used for Confirm Reviewed, Mark unreviewed, Load older drives, the tax-export download, Reload, and Try again.
- **Hover / Focus:** Hover deepens primary to `#0f3f23`. Press (`:active`) moves the control down 1px: primary fills with `#0f3f23`, quiet fills with `#f3f4f1`. Focus is the global 2px forest outline at 2px offset; there is no ripple.
- **Disabled:** `opacity: 0.62` with `cursor: progress` while a request is in flight, and the label switches to "Saving…", "Marking…", or "Preparing…" — progress is communicated as text, not a spinner.
- **Blocked:** a control that is focusable but cannot act (`aria-disabled="true"`, the category-gated Confirm) is *not* dimmed. It becomes a white-filled, Control-Border-stroked, Muted-Moss-labelled button at full opacity, keeps the full-strength focus ring, and points `aria-describedby` at the reason. Unavailability is stated, not faded.
- **Secondary / Ghost:** not implemented beyond Quiet. The session banner overrides the *primary* to amber (`#7a4500`, hover `#623700`).
- **Download:** the CSV control is a real `<button>`, not a link. It fetches the file through the same session guard as the JSON calls and only then saves a blob, so an expired session cannot masquerade as a `.csv`.

### Chips
- **Style:** 44px pill, white fill, 1px Control Border (`#8a9288`), near-black label at 650 weight, `0 15px` padding; wraps in an 8px-gap row 14px below the card header.
- **State:** rest stroke is the control border; hover turns the stroke Deep Forest with no fill change; `aria-pressed="true"` fills Deep Forest with white text. Press moves 1px down — an unselected chip fills with Ledger Field, a selected one with Forest Shade.
- **Hint:** when no chip is pressed the card prints a 13px Muted Moss sentence directly under the row — "No category yet. Choose one to confirm this drive." Exactly three chips exist — Business, Commuting, Personal — with no icons, counts, or per-chip colour.

### Cards / Containers
- **Corner Style:** 16px radius.
- **Background:** Sheet White on Ledger Field.
- **Shadow Strategy:** the single Card Ambient token (see Elevation & Depth).
- **Border:** 1px Hairline Sage seam.
- **Internal Padding:** 16px on trip cards, 18px on panels, 20px for both at ≥760px.

### Inputs / Fields
- **Style:** full-width, 44px, 10px radius, 1px Control Border, white fill, 10px/12px padding, 16px text. Label sits above at 13px/650 in Muted Moss with a 6px gap; the field block is 12px from its neighbour.
- **Focus:** the global 2px forest outline at 2px offset, plus the border deepening to Deep Forest. There is no glow and no second ring.
- **Placeholder:** `#6b736a` (4.90:1 on white) — now a token, and now legible. It carries example text ("Add start address", "Add destination", "e.g. Client site visit"), never the field's label.
- **Input attributes:** the two address fields opt into `autoComplete="street-address"`; `enterKeyHint` steps next / next / done across the three fields.
- **Error / Disabled:** no field-level error or disabled styling exists. Errors surface only as a page-level red state panel. The tax-year `<select>` inherits the field border and radius but keeps native chrome — no `appearance` reset, no custom arrow, no hover state.

### Navigation
- **Bottom tab bar:** fixed, full-bleed, `rgba(255,255,255,0.96)` with 12px backdrop blur, 1px top Hairline Sage, inner row capped at 720px with 8px gap and 8px/16px padding (10px/24px at ≥760px), padded for `safe-area-inset-bottom`.
- **Tab button:** 52px tall, 12px radius, weight 650, transparent with Muted Moss text; the current tab (`aria-current="page"`) fills Forest Wash and turns the label Deep Forest. Press moves 1px down and fills an inactive tab with Ledger Field; the current tab keeps its wash.
- **Segmented filter:** pill track (`#e6e9e1`, 4px padding, 4px gap) holding two 44px pill options; the pressed option is white with a subtle shadow and near-black label, the unpressed one muted with no border. Press moves 1px down with no fill change. It sits in the section head, right-aligned and wrapping at a 12px gap.
- **Two tabs only:** Trips, Export. (The second tab was called "Settings" but held nothing except the tax export, so it is named for what it does.) Both views stay mounted and are toggled with `hidden`, so switching tabs never discards typed drafts.
- **Queue count on the tab:** the Trips tab carries the Unreviewed queue's count ("3", or "200+" while older pages remain) in a small Amber Wash pill with Amber Ink text, so the queue stays visible from Export. Its accessible name reads "Trips, 3 to review". The count updates only from the Unreviewed filter and is hidden at zero.

### Queue Head
The section heading "Trips" (1.6rem/700) carries a 14px/650 Muted Moss summary directly under it — "5 to review · 47.7 mi" in Unreviewed, "6 drives · 49.9 mi" in All, with a `+` after the count while a cursor remains. The app title above it is a small 1rem forest wordmark; there is no subtitle. The category glossary rests as a one-line `<details>` ("What counts as business?") whose paragraph keeps `id="category-defs"`, so every category group still describes itself by it.

### Day Groups
Drives are filed under sticky day headings — "Today", "Yesterday", or a short weekday date (year only when it differs) — with the day's total miles right-aligned. Cards inside a day sit 10px apart; days sit 18px apart. Because the day is stated once, a card shows only its time.

### Receipt (confirmed this visit)
In the Unreviewed queue a confirmed drive does not vanish: it collapses in place into a one-line receipt on `--surface-muted` — "Reviewed · Business · 4.8 mi · 5:20 PM" with a quiet "Undo" beside it. Undo un-reviews the drive and restores its card with the chosen category still pressed. Receipts clear when the filter changes or the queue reloads; they are not `article`s and do not count toward "drives left".

### Card Alerts
A failed save or un-review is stated inside the card that failed, in a Red Wash box directly above its action, and the confirm label becomes "Try confirming again". Each action has its own sentence. The page-level red panel is used only when the first load fails.

### Trip Review Card (signature)
*Current layout (supersedes the order described below):* head row with the miles figure (1.5rem/700, tabular) leading, then `mi · vehicle`, then the time at the right; the Reviewed/Unreviewed badge appears only under All. Below it the route summary, then the three category chips as one equal-width row (they never wrap), then the purpose note, then the action. A typical card is ~310–340px at 390px wide, down from ~390–415px, so two drives fit above the tab bar.

The defining pattern: one card per captured drive, and the card *is* the review form. The head row puts the start time at 13px/650 in Muted Moss, then a meta line whose miles figure is the dominant element (18.4px/700 ink) followed by `mi · vehicle` in 14px muted, with the status badge pushed right. Below it a three-chip category row, then Start address, End address, Purpose note as stacked labelled inputs, then a full-width Confirm Reviewed button, then — on a reviewed card — a quiet "Mark unreviewed".

Behaviour that belongs to the design, not just the code:
- **Category gates the confirm.** A drive captured with no category renders the chip row unpressed, prints the hint, and leaves Confirm visibly blocked (control border, muted label, `aria-disabled="true"`, described by the hint). One tap on a chip releases it.
- **Every repeated control carries the drive.** The article is named by its time and meta via `aria-labelledby`, and the buttons read "Confirm Reviewed, {time}" / "Mark unreviewed, {time}", so a linear pass never hears the same control name twice without knowing which drive it belongs to.
- **Focus and announcement route forward.** A successful confirm moves focus to the next drive's first chip (or the section heading when the queue empties) and announces into a mounted visually-hidden `role="status"` line: "Drive reviewed: {time}. {n} drives left." when the queue is provably complete, otherwise "Drive reviewed: {time}." Un-review announces "Drive marked unreviewed: {time}." and returns focus to that card.
- **Drafts survive.** Drafts live in a record keyed by trip id, seeded only for ids that are new, so a filter switch, a page load, or a tab switch keeps typing intact.
- **Reviewed cards are reversible.** Under the All filter a reviewed card carries the quiet "Mark unreviewed" action; the badge flips back and `reviewed_at` clears.

### Queue Pagination
Below the list, when `next_cursor` is not null, a quiet full-width action reads "Load older drives" (and "Loading older drives…" while in flight). It appends the next 200-row page, deduplicating by id, and preserves drafts. The empty state only claims "You're all caught up. No unreviewed trips." when there is no cursor left — a short first page can no longer masquerade as an empty queue.

### Export Page (the year ledger)
The Export tab shows the export for one year before it is downloaded.

- **Head:** the same block as Trips: "Export" at 1.6rem/700 with a 14px/650 Muted Moss line, "Reviewed drives as a tax-ready CSV".
- **Year pills:** the tax years are chips (`aria-pressed`, a `role="group"` named "Tax year"), at least 72px and at most 120px wide, wrapping at a 6px gap. The years come from the ledger: every year that holds a drive, plus the current year. If the ledger can't be read, they fall back to the current year and four prior.
- **Lead figure:** "Business miles in {year}" (13px/650 muted) above the business total at 2rem/700 tabular. This is the deductible number, so it leads.
- **Category table:** a real `<table>` (visually-hidden caption and column headers) with rows for Business, Commuting and Personal: label in ink at 650, drive count in 14px muted, miles right-aligned at 650. Rows are separated by hairline seams. A "No category" row appears in Amber Ink only when reviewed drives are still unassigned. The Total row is ruled off with a 2px ink line, like a column sum.
- **Readiness:** one statement between the ledger and the download. If the year is clean, a Success Wash line reads "Every {year} drive is reviewed." If it isn't, an Amber Wash box says "3 drives (35.4 mi) from {year} still need review. The CSV leaves them out." and/or notes unassigned reviewed drives, with a quiet full-width "Review them now" that switches to the Trips tab. A year with no drives says so in plain muted text.
- **Download:** the full-width primary "Download {year} CSV" ("Preparing…" while in flight). The `role="status"` outcome line and the in-panel red alert are unchanged.
- **What's in the file?:** the column list rests closed as a one-line disclosure, styled like the category glossary, above a hairline seam.
- The ledger is re-read each time the tab opens, so it reflects drives confirmed a moment ago. While it loads the panel says "Adding up {year}…". If it fails, a muted sentence says the totals couldn't load and the download still works. Data comes from `GET /api/export/summary`, which uses the CSV's own UTC year boundaries, so the Total row matches the CSV's row count.

### State Panels
`state` is a white 16px-radius card with 24px/18px padding and centred muted copy; the empty variant grows to 36px top/bottom. Error: Red Wash fill, `#f2c3bf` border, Signal Red text, primary button. Session: Amber Wash fill, Amber Line border, `#5d3a00` copy, `#4a2d00` heading, amber button. Loading is a bare centred 16px paragraph in a white state card (`role="status"`, "Loading trips…") with no skeleton, spinner, or delay treatment. An error raised while cards are already on screen renders above the list rather than at the failing card.

## Do's and Don'ts

### Do:
- **Do** keep Deep Forest (`#14532d`) for the one committing action per card, full-width at the card's bottom.
- **Do** hold every tappable control at 44px minimum and the tab buttons at 52px.
- **Do** build containers from the same three parts: white fill, 16px radius, 1px `#d9ddd5` seam, Card Ambient shadow.
- **Do** give every interactive boundary the control border (`#8a9288`) and leave container seams at `#d9ddd5`.
- **Do** use one focus language everywhere: 2px solid `#14532d` at 2px offset; let a field deepen its own border underneath rather than inventing a ring.
- **Do** reserve 999px pills for category, filter, and status; use 10px for actions and 12px for tab buttons.
- **Do** use the system sans stack at 16px base — no webfonts, no monospace, no display face.
- **Do** keep the single 720px column, 16px gutters, and bottom padding of `96px + safe-area`.
- **Do** express progress and emptiness as text ("Saving…", "Loading trips…", "Loading older drives…", "You're all caught up.") rather than adding icons.
- **Do** name repeated controls after the record they act on, and announce results through the mounted `role="status"` line instead of a toast.
- **Do** render a blocked control as an outlined, fully legible button with the reason attached, so the owner can focus it and hear why it is inert.
- **Do** re-check contrast when touching secondary text: Muted Moss passes at 5.78:1 on the field, placeholders at 4.90:1 on white.

### Don't:
- **Don't** introduce a second brand hue. Amber is status, red is error; green is action, affirmative state, and focus — none of them is a second accent.
- **Don't** add shadows to chips, badges, inputs, segmented options, or tab buttons; the system has one shadow and it belongs to containers.
- **Don't** use 16px radius for a control or a pill for a commit action.
- **Don't** add an icon set, icon font, illustration, or photography; the incumbent has none and no icon grid has been decided.
- **Don't** add another hardcoded colour literal outside `:root`. The segmented track and error border are now `--track` and `--danger-border`; `#bbf7d0` and the amber banner ink family are existing strays, not precedent.
- **Don't** rely on placeholder text as a label, or on `opacity: 0.62` to say a control is *blocked*. Opacity belongs only to an in-flight `:disabled` control.
- **Don't** create a second focus treatment. The forest outline is the system ring, fields included.
- **Don't** end a list silently when more rows exist — the terminal affordance is the quiet "Load older drives" action, and the empty state must wait until the cursor is null.
- **Don't** ship a dark theme until a real token layer exists — the stylesheet declares `color-scheme: light` and every surface is hardcoded.

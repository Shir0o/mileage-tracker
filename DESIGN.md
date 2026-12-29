---
name: Mileage Tracker
description: A cool-grey, one-drive-at-a-time review flow for tax-ready mileage records, with ink for actions and one electric-blue accent for selection.
colors:
  field: "#edeff2"
  card-white: "#ffffff"
  ink: "#0e1116"
  ink-2: "#3a414b"
  muted: "#555c66"
  control-border: "#a3aab5"
  hairline: "#dce0e5"
  progress-track: "#c9ced6"
  field-wash: "#f6f7f9"
  accent: "#2140e8"
  accent-hover: "#1530b8"
  accent-soft: "#e8ecfd"
  danger: "#b3261e"
  danger-soft: "#fdeeec"
  danger-border: "#f1c0bb"
  warning-ink: "#6b3f00"
  warning-ink-strong: "#4f2d00"
  warning-soft: "#fff4dc"
  warning-border: "#ecd08f"
  success-text: "#0b5a3a"
  success-soft: "#e3f4ea"
typography:
  display-figure:
    fontFamily: "'Space Grotesk', 'Inter', ui-sans-serif, system-ui, sans-serif"
    fontSize: "4.5rem"
    fontWeight: 600
    lineHeight: 0.9
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "'Space Grotesk', 'Inter', ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.625rem"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  body:
    fontFamily: "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.45
  meta:
    fontFamily: "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.45
  badge:
    fontFamily: "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "0.01em"
rounded:
  control: "12px"
  button: "16px"
  category: "18px"
  list: "20px"
  card: "24px"
  pill: "999px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.button}"
    padding: "0 18px"
    height: "52px"
  button-primary-hover:
    backgroundColor: "{colors.ink-2}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.button}"
    padding: "0 18px"
    height: "52px"
  button-quiet:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.button}"
    padding: "0 18px"
    height: "48px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.button}"
    padding: "0 18px"
    height: "48px"
  category-tile:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.category}"
    height: "68px"
  category-tile-selected:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.category}"
    height: "68px"
  chip:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    height: "48px"
  segmented-option-selected:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "44px"
  tab-button:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    height: "52px"
  tab-button-active:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "52px"
  tab-count:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.card-white}"
    rounded: "{rounded.pill}"
    padding: "1px 6px"
  badge-unreviewed:
    backgroundColor: "{colors.warning-soft}"
    textColor: "{colors.warning-ink}"
    rounded: "{rounded.pill}"
    padding: "5px 10px"
  badge-reviewed:
    backgroundColor: "{colors.success-soft}"
    textColor: "{colors.success-text}"
    rounded: "{rounded.pill}"
    padding: "5px 10px"
  input:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "10px 14px"
    height: "46px"
  card:
    backgroundColor: "{colors.card-white}"
    rounded: "{rounded.card}"
    padding: "20px"
---

# Design System: Mileage Tracker

## Overview

**Creative North Star: "The Single Lane"**

One drive, one decision, then the next. The redesigned app takes the old stack of review forms and narrows it to a single lane: the Review tab shows one drive at a time as one large white card, with the category choice and the commit pushed down toward the thumb. A segmented progress strip at the top says how far through the queue you are, and when the queue is empty the screen says "All caught up". The rest of the interface stays out of that lane: a cool grey field, white cards, ink-black primary actions, and one electric-blue accent that appears only where something is selected, linked, focused, or done.

The product is used one-handed on a phone, so the design favours large figures and large targets over density. The miles for a drive are the biggest thing on its card (Space Grotesk, 72px). Actions are 52px tall. Everything else is small, quiet, and grey.

The theme is light only (`color-scheme: light`). There is no dark theme, no illustration, and no webfont loaded from a network: Inter and Space Grotesk are self-hosted through `@fontsource` and bundled with the app, so they work offline. Navigation and a few controls use stroke icons (a check, a ledger grid, a plus, and the category and route glyphs), drawn as inline SVG with `currentColor`.

**Key Characteristics:**
- Cool grey field (`#edeff2`) with white cards at a 24px radius and one soft shadow.
- Ink (`#0e1116`) fills the primary action; it is the only filled button colour.
- One accent, electric blue (`#2140e8`), for selection, links, the focus ring, the current-drive marker, the tab count, and the done check.
- Inter for body text, Space Grotesk for headings and for figures (miles, totals).
- Three tabs in a fixed bottom bar on a phone, a left sidebar from 1024px: Review, Ledger, Add trip.
- A single column capped at 720px, with 16px gutters; on desktop every tab widens to 1180px: Review to a two-column drive card with an "Up next" rail, Ledger to a summary beside the export with a reviewed-drive table beneath, Add trip to a form beside the past-drive search.
- Every tappable control is at least 44px tall; primary actions are 52px.

## Colors

A cool neutral surface system, ink for commitment, and one blue for choice. Amber, red, and green exist only to report state.

### Primary
- **Ink** (`#0e1116`): Body and heading text, the primary button fill, the selected year pill, the reviewed segments of the progress strip, and the app's `theme-color`. **Ink 2** (`#3a414b`) is the primary button's hover and pressed fill, field labels, and ghost-button text.

### Accent
- **Electric Blue** (`#2140e8`): The only accent. It fills the selected category tile and chip, the current segment in the progress strip, the Review tab's count pill, and the done check on the caught-up screen. It colours links, the glossary and disclosure toggles, the "Edit" route action, a missing address, and Undo. It is also the focus ring colour and the border colour on hover and focus. **Accent Hover** (`#1530b8`) is the pressed fill of a selected tile or chip and the link hover. **Accent Soft** (`#e8ecfd`) is the hover wash behind Undo, and fills the "Outing · {k} drives" pill and the current drive's row in an outing timeline.

### Neutral
- **Field** (`#edeff2`): Page background, the manifest `background_color`, and the pressed fill under quiet controls.
- **Card White** (`#ffffff`): Cards, inputs, tiles, chips, the selected segmented option, and the tab bar.
- **Muted** (`#555c66`): Secondary text: summaries, the vehicle and duration line, hints, inactive tabs, empty-state copy, and the label of a blocked button.
- **Control Border** (`#a3aab5`): Every interactive boundary: inputs, tiles, chips, quiet buttons, the blocked confirm.
- **Hairline** (`#dce0e5`): Container seams only: the tab bar's top edge, the route panel divider, table rules, the receipt separators, and the segmented track.
- **Progress Track** (`#c9ced6`): The unfilled part of the progress strip, the dotted route line, and the connector beside an unticked drive in an outing timeline.
- **Field Wash** (`#f6f7f9`): A lighter field, used only behind a ticked drive row in an outing timeline.

### Semantic
- **Danger** (`#b3261e`) on **Danger Soft** (`#fdeeec`) with **Danger Border** (`#f1c0bb`): error panels, card alerts, and the "Delete drive" text.
- **Warning** (`#6b3f00` ink, `#4f2d00` strong ink) on **Warning Soft** (`#fff4dc`) with **Warning Border** (`#ecd08f`): the Unreviewed badge, the "not in the CSV yet" box on the Ledger, and the session-expired notice.
- **Success** (`#0b5a3a`) on **Success Soft** (`#e3f4ea`): the Reviewed badge, the receipt stamp, and the "every drive is reviewed" line.

The stylesheet notes that every text and background pair in the status palette holds 4.5:1 or better.

### Named Rules
**The Ink Commits Rule.** Primary actions (Confirm & next, Add to review queue, Download CSV, Reload) are ink-filled. The accent is never a button fill for a commit; it marks what is chosen, linked, focused, or finished.

**The One Focus Language Rule.** Every focusable control takes the same 2px solid accent outline at 2px offset (`:focus-visible`). Inputs additionally turn their border blue underneath it.

## Typography

**Display Font:** Space Grotesk (500, 600, 700), then Inter, then the system sans stack.
**Body Font:** Inter (400, 500, 600, 700), then `ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif`.

**Character:** Plain and exact. Inter carries all reading and control text; Space Grotesk is reserved for page titles, the "All caught up" title, and any number that is a fact the owner checks.

### Hierarchy
- **Display figure** (Space Grotesk 600, 4.5rem / 72px, line-height 0.9, -0.04em): the miles on the current drive card. The compact cards in the All list use 2.5rem. Below 375px wide the figure drops to 3.75rem. The `mi` unit beside it is Space Grotesk 500 at 1.375rem in Muted.
- **Headline** (Space Grotesk 700, 1.625rem / 26px, 1.15, -0.02em): the one page title per screen: "Review", "Ledger", "Add a missed drive". The caught-up title is 1.75rem at 600.
- **Body** (Inter 400, 1rem / 16px, 1.45): general copy and input values; button labels are 600.
- **Meta** (Inter, 0.875rem / 14px): summaries, the drive time, receipts, and table text.
- **Label** (Inter 600, 0.8125rem / 13px, in Ink 2): field labels and group labels such as "This drive was…".
- **Badge** (Inter 600, 0.75rem / 12px, 0.01em): Reviewed and Unreviewed pills. Tab labels are also 12px.

Figures are tabular (`font-variant-numeric: tabular-nums` on `:root`), so miles and times align. The `.figure` class (Space Grotesk 600, -0.04em) is shared by the drive card and the Ledger's lead number.

### Named Rules
**The Figures Are Display Rule.** A number the owner verifies (miles, totals) is set in Space Grotesk and tightly tracked; copy around it stays in Inter.

## Layout

One column, mobile-first, capped at **720px** and centred. The base stylesheet is the phone layout. A breakpoint at **760px** raises the top padding to 40px, widens the tab bar's side padding, and adjusts the day headings in the All list. A second at **1024px** is the desktop layout: the tab bar becomes a left sidebar and every tab widens (see *Desktop* below).

- Main: `24px 16px calc(112px + safe-area-inset-bottom)`. The bottom padding clears the fixed tab bar, and `scroll-padding-bottom` keeps focused elements above it.
- Each tab owns exactly one `h1`. Ledger and Add trip stack their content with 12px gaps; Review uses a 12px flex column.
- In the queue view Review fills the space above the tab bar (`min-height` of the viewport minus the bar), so the dock of category tiles and actions rests at the bottom of the screen.
- Cards hold 20px of padding (18px on the Add trip card). Spacing values are literal pixels; there is no spacing token layer.

### Desktop (1024px and up)
- A 240px sidebar is fixed on the left (see Navigation); main sits to its right with 40px/48px padding and no bottom padding for a bar.
- Review, Ledger and Add trip are capped at **1180px**, centred in the content area.
- **Ledger:** the title and the tax-year chips share one row. Below, a 2:1 grid: the ledger card (from 1280px the business figure and the category table sit side by side inside it) and, beside it, the readiness row over a white card holding Download, its note and "What's in the file?". Under both, a full-width **Reviewed drives** card lists the year's reviewed drives newest first (Date, Route, Purpose, a Category pill, Miles in Space Grotesk), 50 at a time with "Load older drives", filtered by All, Business, Commute or Personal pills (the pressed pill is accent-filled). Phones never fetch or show this table.
- **Add trip:** the card becomes two columns, 28px padding: the fields on the left (from 1280px Date, Set off and Arrived share one row) and "Prefill from a past drive" on the right behind a Hairline rule, its list scrolling past 420px. Under the card, the category tiles fill a row with the 280px **Add to review queue** beside them.
- Review's head is one row: the title and "{n} of {total} · {miles} mi left" on the left, the Unreviewed/All control on the right, the progress strip full width beneath. The page title steps up to 2rem on every tab.
- In the queue, the drive card is one white card in two columns (32px apart, 28px padding): the drive on the left (time and vehicle, the miles at 6rem, the route, the purpose note, Delete drive) and the decision on the right ("This drive was…", the tiles, hint, Confirm & next and Skip, a muted row of `<kbd>` shortcuts, and the undo receipt). The dock is part of the card, not pushed to the bottom of the screen.
- From **1280px** a 320px "Up next" rail sits beside the card.
- The All list, the caught-up screen and the state panels stay a single 720px column, centred under the full-width head.

### Named Rules
**The 720 Rule.** On a phone, content never exceeds 720px and the page has one column. From 1024px the Review queue, Ledger and Add trip widen to 1180px and gain a second column; the All list, the caught-up screen and state panels keep the 720px column. The phone layout is never changed by the desktop one.

**The Thumb-Bottom Rule.** On a phone, the category choice and the commit sit in a dock pushed to the bottom of the screen. The only persistent navigation is the fixed bottom bar, padded for the home indicator. On desktop there is no thumb: the dock lives inside the card, and the sidebar replaces the bar.

## Elevation & Depth

Flat with one shadow. White cards float on the grey field with a single token:

- **Card Ambient** (`0 1px 2px rgba(14, 17, 22, 0.06), 0 8px 24px rgba(14, 17, 22, 0.06)`): cards and state panels.

The tab bar is solid white with a 1px Hairline top edge and no shadow. The selected segmented option carries a small off-token `0 1px 2px rgba(14, 17, 22, 0.14)`. The drive card eases in on each new drive (180ms rise and fade), disabled under `prefers-reduced-motion`.

## Shapes

Corners are tiered by role, all tokenised in `:root`:

- **12px** (`--radius-control`): inputs, selects, the tab buttons, the route toggle, the readiness note.
- **16px** (`--radius-button`): every button.
- **18px** (`--radius-category`): the category tiles.
- **20px** (`--radius-list`): the receipt rows and the list of receipts on the caught-up screen.
- **24px** (`--radius-card`): cards and state panels.
- **999px** (`--radius-pill`): chips, badges, the segmented control, the tab count.

Borders are 1px. Container seams use Hairline; anything you tap or type into uses Control Border, and turns blue on hover. The app icon (a forest-green square carrying a white check-shaped road) predates this palette and is unchanged.

## Components

### Buttons
- **Shape:** 16px radius, inline-flex centred, 48px minimum height, weight 600, 120ms colour transition.
- **Primary:** Ink fill, white label, 52px tall. Hover and pressed fill is Ink 2; pressed also moves down 1px.
- **Quiet:** white fill with a Control Border stroke and an ink label; hover darkens the border to ink. Used for secondary actions such as "Add missed drive", "Mark unreviewed", and "Load older drives".
- **Ghost:** transparent, Ink 2 text, a faint ink wash on hover. Used for Skip.
- **Block:** `width: 100%` with a 14px top margin (the dock and card action groups zero this and use their own gaps).
- **In flight:** `opacity: 0.62` with `cursor: progress`, and the label changes to text ("Saving…", "Adding…", "Preparing…", "Undoing…"). There are no spinners.
- **Blocked:** a control that is focusable but cannot act (`aria-disabled="true"`, the category-gated confirm) is not dimmed: it is a white button with a Control Border stroke and Muted label, keeps its full focus ring, and is described by the hint above it.
- **Download:** the CSV control is a real `<button>` that fetches through the same session guard as the JSON calls and only then saves a blob.

### Category tiles
Three tiles in an equal-width grid with 8px gaps: Business, Commute, Personal. Each is 68px tall with an icon above the label, white with a Control Border stroke, 18px radius. Selected (`aria-pressed="true"`) is the accent fill with white text; hover turns the stroke blue; press moves down 1px. Beside the "This drive was…" label, a "What counts as business?" disclosure holds the category definitions, and the tiles point at it. When no tile is selected a hint reads "No category yet. Choose one to confirm this drive." The same tiles are used on the Add trip card.

### Chips
Single-choice pills (48px, white, Control Border stroke, 15px type at 500 weight). Today they carry the Ledger's tax-year picker (44px, 18px side padding), where the selected year fills with ink rather than blue.

### Segmented control
A pill track in Hairline with two 44px options, Unreviewed and All. The pressed option is a white pill with ink text at 700; the other is muted.

### Progress strip
At the top of the Review queue, one 4px segment per drive with 4px gaps: reviewed drives are ink, the current drive is accent, the rest are Progress Track. With more than 20 drives, or while older pages remain to load, it becomes one continuous bar: reviewed in ink with a small accent marker for the current drive. The title row beside it reads "{n} of {total} · {miles} mi left" (on desktop, the line under the title).

### Drive card (signature)
One drive at a time, as one large white card. The top row has the day and time ("Yesterday · 2:05 PM", 14px at 600) with the vehicle and duration at the right in Muted; the Reviewed or Unreviewed badge appears there too under All. Below is the miles figure in display type. Below that is the route: a hollow start dot, a dashed line, and a filled end dot with the two addresses at 600. A blue "Edit" action, or a blue missing address, opens a panel with the address and distance fields. A "Purpose note" field and a small, quiet "Delete drive" action in danger text close the card.

### Route map
Optional map above the stops on the current drive only. Off by default (privacy): a hairline-bordered 18px-radius placeholder reads "Show route map" in Accent with a Muted "Loads map tiles from OpenFreeMap". When on, a 200px (240px desktop) OpenFreeMap Positron map with a 4.5px Accent route (recorded GPS only; a drive without one shows just its start and end dots and a Muted "No route saved. Showing start and end only." below the map), a white start dot with Ink ring and an Ink end dot, compact attribution, small +/- buttons, no scroll or drag capture, and a quiet "Hide maps" text button. A drive with no coordinates shows no map box, only its addresses. Failure reads a Muted "Map unavailable".

### Dock: Confirm & next and Skip
Under the card, the dock holds the "This drive was…" label and glossary toggle, the three category tiles, any hint or card alert, and then two actions on one row: a full-width ink **Confirm & next** (52px) and a 88px ghost **Skip**. Confirm is blocked until a category is chosen. A successful confirm moves to the next drive; Skip moves past a drive without reviewing it. On desktop the dock is the right column of the drive card, and the keys **B**, **C**, **P** (category), **Enter** (confirm, once a category is chosen) and **S** (skip) do the same while the Review queue is on screen. They are ignored while focus is in a field, on a button (which keeps its own Enter), or with a modifier held; a muted `<kbd>` row under the actions lists them (hidden on phones).

### Up next (desktop)
From 1280px, a white card to the right of the drive card lists the current drive and the ones waiting behind it (at most six) as an ordered list of rows: time ("Today · 8:42 AM"), a one-line route, and the miles in Space Grotesk. The current row has an Accent Soft wash and an accent dot; the others have a Progress Track dot and a field-grey hover. Choosing a row jumps to that drive. It is hidden on phones, and whenever at least one row remains it is shown — including a single drive or one collapsed outing, so the Tempo log status stays reachable.

### Outings
Unreviewed drives that are really one trip out are grouped: same local day, each start within 4 hours of the previous end, and within about 300 m of where it ended when both have coordinates. Arriving home ends an outing, so leaving home again later starts a new one; home is a saved place named "Home", or, when there is none, inferred from where most days' first drives start and last drives end (a 150 m circle that has to recur on at least two days). Drives under 0.1 mi are GPS blips: they stay in the outing but start unticked.

When the current drive belongs to an outing and two or more of its drives are ticked, the outing takes over the drive card. The top row reads "{Day} · {first start} – {last end}" (14px at 600) beside an Accent Soft pill, "Outing · {k} drives", counting the ticked drives. The miles figure keeps its display size and shows the total of the ticked drives, with the muted `mi`. Under it a 14px Ink 2 line explains the grouping: "You left home and came back, so these drives are grouped. Untick any that don't belong." when the outing starts and ends at home, else "These drives ran back to back, so they're grouped. Untick any that don't belong."

The route block gives way to a **stop timeline**, an ordered list down a 28px marker column. The first stop is a 28px circle: Ink with a white home stroke icon when it is home, otherwise an Accent ring. Each stop shows its short name once at 15px/600 (the saved-place name, else the street line of the address) over a 13px Muted line (the street under a place name, else the town; "815 N Bristol St, Santa Ana, CA 92703, USA" becomes "815 N Bristol St" over "Santa Ana"), with its time at the right in 13px Muted ("left 4:35 PM" for a start, the arrival time for a destination). Between stops, a 2px connector (Accent beside a ticked drive, Progress Track beside an unticked one) runs next to the drive's row: a real checkbox label, at least 48px tall with a 12px radius, on the Field Wash when ticked and Accent Soft for the current drive, which reads "{time} drive · this one" and is checked and disabled. Each row ends with the drive's miles in Space Grotesk 16/600. After each drive comes its destination: a numbered Accent circle (1, 2, …) or the Ink home circle. A GPS blip is a Muted row, "{time} · {miles} mi GPS blip", with no destination of its own; a drive that starts away from the last stop shows its start as a stop first. The Purpose note and Delete drive stay under the timeline and belong to the current drive.

The dock's label reads "These drives were…". **Confirm {k} drives · {Category}** (and Enter) applies the chosen category and note to every ticked drive in one batch request, each drive keeping its own times, miles and addresses, and a muted line under the actions says so: "Each ticked drive gets this category and note, and keeps its own times and miles." The undo receipt reads "{Category} · {k} drives" and one Undo puts them all back. Unticking down to the current drive returns the normal drive card and Confirm & next, with a quiet 13px Muted line under the route, "Part of an outing of {n} drives.", and a blue **Review together** action that brings the timeline back. On a phone the timeline sits in the one-column card and every row is a 44px or taller target; on desktop it fills the drive card's left column and the decision stays on the right. The Up next rail shows consecutive drives of one outing as a single row, "{Day} · outing of {n}", with the chained route in short stop names ("Home → McCrory Ln → Pacific Ave → Home", blips left out) and the total miles; choosing it selects the outing's first drive.

### Tempo match
When the owner's Tempo time log is connected, the dock shows a quiet Field-grey box "From your Tempo log" (small clock icon) between the category tiles and the actions. It reads as a short stretch of the log, oldest first, one row per entry split by Hairlines: a 12px/600 Ink 2 label in a 58px column, then the activity at 600 with its Muted `{start}–{end}` and the entry's note in quotes beneath, then an accent text action **Use** (44px target).

- **Before** and **After** are the entries either side of the drive. They show even when the drive's own entry has no note, which is the usual case.
- **This drive** is the drive's own entry, shown only when it has a note. It adds the duration, a pill saying "Covers the whole drive" (Success Soft) or "Overlaps this drive" (Hairline fill, Muted), and its two actions: **Use as purpose note** (hidden once the note equals it) and **Not this drive**, which hides the whole box for that drive for the session. Both are 44px tall on phones, 40px on desktop. Only with this row does a 12px Muted line remind that Tempo labels driving as "Commute" and the tax category is still chosen by hand.
- **During** is an entry the drive falls in that isn't "Commute", for a drive that was never logged as driving.
- **Between** appears for an outing: the box covers every ticked drive, so it lists what came before the first, between them, and after the last, each once.

**Use** copies the entry's note into the Purpose note, or its activity name when it has none, and then reads a Muted "Used" in place so the rows don't move. Nothing is filled in without a tap, and Tempo never sets the category. An activity Tempo split at midnight reads as one entry; other "Commute" entries without a note and entries shorter than a minute are passed over; an entry more than two hours from the drive is left out. With nothing to list, there is no box. On desktop the matched comment replaces the route as the second line of an Up next row. At the foot of the Up next rail (never on phones) a "Tempo log" status block shows "{n} records · up to {date}", the last sync error in Danger, a **Sync now** button ("Syncing…" while busy), and a danger-text **Remove Tempo data** action that asks first, calls `DELETE /api/tempo/records`, and resets the block to "0 records". Tempo is optional: when it is not configured or any request fails, none of this renders and review is unaffected.

### Recent notes
Under the Purpose note input on the Review card, up to three pill chips offer the most recent distinct notes (confirmed this visit, or on reviewed drives already loaded), led by "Same as last drive" when the drive confirmed just before had a note (that note is not repeated). Tapping one fills the note; the chips have a Hairline border, a 44px height on phones (34px on desktop), and the row is hidden when there is nothing to offer.

### Saved places
The owner can name a spot once ("Home", "Northgate Clinic (client)") and every drive that starts or ends within its radius (150 m by default) shows that name. On the drive card the place name takes the route line at 600 weight with the street address 13px Muted beneath it, and the route line stretches to fit. Under the route, each end that has coordinates gets a quiet row: a Muted "Start" or "End" tag, then either a blue **Save as place** action or an Accent Soft "Saved place" pill with **Edit place** (both 44px tall). The action opens an inline Field-grey form: a name (prefilled with the address up to its first comma), an optional "Suggest a category for drives that end here" select (None, Business, Commute, Personal), and **Save** / **Cancel**; editing adds a danger-text **Delete place** that asks first. When an unassigned drive ends at a place with a suggestion, an Accent Soft pill above the tiles reads "Usually Business here"; tapping it selects that tile. It is never applied on its own. Place names also replace addresses in the Up next rail, the Ledger's reviewed-drive table and Add trip's past-drive suggestions, with the street route kept as the hover title. Places are labels only: the CSV keeps street addresses, and a failed places load simply shows addresses.

### All caught up
When the Unreviewed queue is empty, the card holds a blue circle with a white check, the title "All caught up", and a line explaining that reviewed drives stay under All. Below it, a "Just reviewed" list shows each drive confirmed in this visit as a one-line receipt (category, miles, time) with a blue **Undo** that returns the drive to the queue. While the queue is still going, the most recent confirm is offered the same way as an inline receipt with a green "Reviewed" stamp. Two actions rest at the bottom: an ink **Open ledger** and a quiet **Add missed drive**.

### All list
Under the All filter, drives are filed under sticky day headings ("Today", "Yesterday", or a short date) with the day's miles at the right; cards inside a day sit 10px apart and days 18px apart. Cards are compact (2.5rem figure) and carry the badge. A reviewed card offers "Save changes" (only once something is edited) and "Mark unreviewed". When more rows exist the list ends with a quiet "Load older drives".

### Inputs / Fields
Full-width, 46px, 12px radius, 1px Control Border, white fill, 10px/14px padding, 15px text, with the label above in 13px/600 Ink 2. Focus is the accent outline plus a blue border. Placeholders use Muted. Errors are stated in the card that failed (a Danger Soft box directly above the action), not in a toast; the page-level red state panel is used only when the first load fails.

### Navigation: the tab bar
On a phone: fixed, full-bleed white with a 1px Hairline top edge and the inner row capped at 720px, padded for the home indicator. Three equal buttons, each a 22px stroke icon above a 12px label, 52px tall: **Review** (check), **Ledger** (grid), **Add trip** (plus). The current tab (`aria-current="page"`) is ink at 600; the others are Muted at 500. Press moves a tab down 1px. From 1024px the same nav is a **sidebar**: a fixed, full-height, 240px white column with a 1px Hairline right edge, the "Mileage" mark (an ink 36px square with a white check) and wordmark (Space Grotesk 700, 18px) on top, then the three tabs as vertical 44px rows, each icon and 15px label side by side. The current tab sits on a Field pill (ink at 600); the others are Muted at 500 and take the Field wash on hover. The count pill moves to the row's right edge. The Review tab carries the Unreviewed queue's count ("3", or "200+" while older pages remain) in a small accent pill; its hidden text reads ", 3 to review". All three views stay mounted and are toggled with `hidden`, so switching tabs never discards typed drafts; the Add trip form mounts on first visit.

### Ledger
The Ledger tab (internally the export view) shows one tax year before it is downloaded. Its head is "Ledger" with the muted line "Reviewed drives as a tax-ready CSV". Year pills (`role="group"`, "Tax year", 44px, 18px side padding) come from the ledger: every year with a drive, plus the current one; the selected year is ink-filled. A white card leads with "Business miles in {year}" and the business total as a 4rem display figure with a muted `mi` unit, over a table with a row per category (right-aligned drive count and miles; the first row at 600 weight, "No category" muted) ruled off by a 2px ink line above a bold Total row. Below the card one statement says whether the year is finished: a white outlined line (green text when every drive is reviewed), or, when drives remain, an outlined 56px row ("4 drives (38.7 mi) aren't in the CSV yet. Review them", with a chevron) that goes to the Review tab, followed by a muted note about any uncategorised drives. A full-width ink **Download {year} CSV** follows, with "Reviewed drives only, oldest first." and a "What's in the file?" disclosure. The ledger is re-read each time the tab opens. If it can't load, a muted sentence says so and the download still works.

### Add trip
"Add a missed drive": one white card holding the date on its own full-width row, then set-off and arrival (optional) times side by side so the native pickers never clip, a route block (start address, destination), miles (set in display type) beside vehicle, and a purpose note, then the category tiles and a full-width ink **Add to review queue**. A saved drive lands in the review queue and the app switches to Review.

### State panels
`state` is a white card with 24px/18px padding and centred muted copy; the empty variant is taller. Error is Danger Soft with a Danger Border and a primary button; session-expired is Warning Soft with a Warning Border and a warning-ink button.

### Android app
The phone app (`android/`, Jetpack Compose) uses the same field, white cards, ink buttons, accent and status colours, from `Mt` in `ui/MileageTheme.kt`. It uses the system sans font rather than bundling Inter and Space Grotesk; figures keep the tight tracking.

- **Setup, one step at a time.** While any step is missing (precise location, location all the time, drive detection, nearby devices, notifications, battery saver off, not paused when unused, a paired car, the sync server), the app shows only the first missing step: a headline ("Set up recording", or "Almost ready" with two or fewer left), "Step n of 9", a progress strip (done steps ink, the current step accent, the rest Progress Track), one white card with the step's number, title, a short explanation and one ink action, then a quiet "Skip for now". Permission steps add an accent "Not working? Open app settings". Done steps are listed underneath with green checks, and a muted "Next:" row names the following step. Background location waits until precise location is granted. Skips last until the app restarts.
- **Home.** Once setup is done or skipped: the live-drive card (a status pill, the miles in display type while recording, "End this drive now"), the upload row with **Sync now**, then Cars, Sync server, Phone settings (each with a check or an accent **Fix**), the privacy notice, and a diagnostic log hidden behind **Show**. A "setup steps left" card with **Finish setup** leads the page while anything was skipped.

## Do's and Don'ts

### Do:
- **Do** keep ink for the one committing action on a screen and accent blue for selection, links, focus, and the done check.
- **Do** show one drive at a time on Review, with the category choice and Confirm & next in the bottom dock.
- **Do** set miles and totals in Space Grotesk with tight tracking.
- **Do** use the same three-part container: white fill, 24px radius, Card Ambient shadow.
- **Do** give every interactive boundary the Control Border and keep Hairline for container seams.
- **Do** hold every tappable control at 44px minimum, primary actions at 52px, and tabs at 52px.
- **Do** report progress and failures as text ("Saving…", "Couldn't save this drive…") and announce results through the mounted `role="status"` line.
- **Do** keep a reversal beside every confirmed drive on the caught-up screen.

### Don't:
- **Don't** add a second accent hue. Amber and red are status; blue is choice.
- **Don't** fill a commit button with blue, or use a pill for a commit action.
- **Don't** add shadows to tiles, chips, badges, inputs, or tab buttons.
- **Don't** add a dark theme until a token layer for it exists.
- **Don't** rely on placeholder text as a label, or on opacity to say a control is blocked; opacity is for in-flight `:disabled` only.
- **Don't** create a second focus treatment.
- **Don't** end a list silently when more rows exist: the terminal affordance is "Load older drives".

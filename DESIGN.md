## Overview

Cognolith is a self-hosted knowledge workspace, and its interface is built to disappear behind the work. The look is a quiet, dense desktop tool. It uses warm bone neutrals in light mode and green-black in dark mode, a single sage accent, and Geist at 13px. Notes, documents, chats and the graph all sit in the same rounded panel, which floats on a slightly darker page. Panes inside the panel are split by hairlines rather than cards or shadows.

Everything is tuned for long sessions of reading and writing. Body text is small and tightly spaced so lists show many rows. The editor uses its own larger size (15px on 26px). Meta information (dates, counts, shortcuts, group headings) is set in Geist Mono so it reads as data, not prose. Colour carries meaning, not decoration:

- Sage means "do this" or "this is selected".
- Red means "this destroys data" or "this failed".
- Amber means "this needs attention soon".

**Key characteristics:**
- One accent colour (`sage`). Everything else is a warm neutral.
- Two typefaces: Geist for text and Geist Mono for meta. No display face.
- Flat panels separated by 1px hairlines. The only shadows and blur go on floating layers (menus, palette, phone tab bar).
- Small, consistent radii: 4px on small controls, 6px on buttons and fields, 8–12px on panels.
- Dense defaults: a 13px base, 30px controls, and an optional compact density.
- Light and dark themes share every token name, so components never branch on the theme.

The tokens are defined in `frontend/app/globals.css`, which is the source of truth for every value below. A shorter usage summary lives in `frontend/DESIGN.md`.

## Colors

The page carries three surface steps. The panel is lighter than the page in light mode and lighter than the page in dark mode, so the work area always sits forward.

### Brand & Accent
- **Sage** (`--sage`, light `#2F6F5B`, dark `#9FC7B8`): primary buttons, links, the focus ring, the caret, selection and active navigation. It is the only colour that asks for action.
- **On Sage** (`--on-sage`, light `#FFFFFF`, dark `#0E1211`): text and icons placed on a sage fill.
- **Sage Soft** (`--sage-soft`): sage at 10% (light) or 12% (dark). It is used for selected rows, pills, tag chips and text selection.

### Surface
| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--bg` | `#F4F3EE` | `#0E1211` | Page behind the panel and the sidebar |
| `--panel` | `#FAFAF7` | `#141918` | The main panel and its panes |
| `--raised` | `#FFFFFF` | `#1B2220` | Popovers, menus, outline buttons, the open conversation |
| `--field` | `#FFFFFF` | `#1B2220` | Text inputs |
| `--muted-solid` | `#EEEDE7` | `#171D1B` | Solid muted fills (shadcn `muted`) |
| `--glass` | white at 74% | raised at 72% | Floating layers, always with a backdrop blur |

### Lines
- **Hairline** (`--hairline`): ink at 11% (light) or 9% (dark). It draws pane dividers, section rules and the panel border.
- **Hairline Strong** (`--hairline-strong`): ink at 20% (light) or 18% (dark). It draws field borders, glass-layer borders and scrollbar thumbs.
- **Subtle** (`--subtle`): ink at 5% (light) or 6% (dark). It is the hover and selected-row wash.

### Text
- **Ink** (`--ink`, light `#161C1A`, dark `#E3E2DA`): body text, titles and icons.
- **Mute** (`--mute`, light `#5F6864`, dark `#8C9590`): meta, hints, timestamps, placeholders, group headings and inactive tabs.

### Semantic
- **Warn** (`--warn`, light `#8A6516`, dark `#D9B56C`): items about to be purged from Trash, a missing Ollama model, a backup that is overdue.
- **Danger** (`--danger`, light `#B9412F`, dark `#E5806E`): delete actions, errors and the danger groups in Settings. Destructive buttons are outlined in danger at 40% and filled with danger at 10% on hover, never with a solid red fill.

shadcn's token names (`--primary`, `--border`, `--ring` and so on) all point at the palette above, so library components follow the theme without being changed.

## Typography

### Font Family
- **Geist** (`--font-sans`, `--font-heading`): all interface and reading text.
- **Geist Mono** (`--font-mono`): dates, counts, word counts, keyboard shortcuts, group headings, kind badges, tag chips and code.
- Numbers use `tabular-nums` everywhere, so counts and times line up in lists.

### Hierarchy
| Role | Font | Size / Line height | Weight | Notes |
| --- | --- | --- | --- | --- |
| Note title (editor) | Geist | 30px / 38px (26px / 34px on phones) | 600 | Tracking -0.025em |
| Auth page title | Geist | 24px | 600 | Tracking -0.025em |
| Editor H1 | Geist | 22px / 30px | 600 | Tracking -0.015em |
| Editor H2 | Geist | 17px / 24px | 600 | |
| Editor H3 | Geist | 15px / 24px | 600 | |
| Editor body | Geist | 15px / 26px | 400 | 14px/24px or 17px/29px from Settings → Appearance |
| Panel header | Geist | 13.5px | 600 | |
| Body (base) | Geist | 13px / 20px | 400 | Set on `body` |
| Button | Geist | 12.5px | 500 | 11.5–13px across the sizes |
| Meta | Geist Mono | 11–11.5px | 400 | `text-mute` |
| Group heading | Geist Mono | 11px | 500 | Uppercase, `text-mute` (`SettingsGroup`) |
| Inline code | Geist Mono | 12.5–13px | 400 | `--panel` fill with a hairline border in the editor |

### Principles
- Hierarchy comes from weight and size steps of 1–2px, not from colour.
- Use Geist Mono whenever a value is data (a date, a count, a key). Use Geist when it is language.
- Titles are sentence case. Only the mono group headings are uppercase.
- On phones, every field is forced to 16px so iOS Safari does not zoom when it gains focus.

## Layout

### Spacing System
The layout uses Tailwind's 4px scale. The common steps are:

- **2–4px:** between an icon and its label, and inside chips.
- **8–12px:** inside rows and between controls in a toolbar.
- **16–24px:** pane padding and the gap between groups.
- **32–48px:** above a page title and at the end of a reading column.

### Grid & Container
- **Shell:** a collapsible sidebar on `--bg`, plus one rounded panel (`SidebarInset`) on `--panel` with a 1px border. The panel fills the window minus an 8px inset.
- **Panes:** list, content and details. The details pane shows from the `wide` breakpoint (1100px) up; below that it opens in a `Drawer`.
- **Reading widths:** note and document columns are 700–760px. Settings and support pages are 720px. Auth cards are 360px.
- **Full-height pages:** `h-[calc(100dvh-6.5rem-env(safe-area-inset-bottom))] md:h-[calc(100dvh-1rem-2px)]`, so content clears the phone tab bar and the panel inset.

### Whitespace Philosophy
The interface aims for dense, not cramped. Rows are tight so a list shows a full screen of notes, while reading columns get generous line height and margins. Space marks a change of topic; hairlines mark a change of pane.

## Elevation & Depth

| Level | Treatment | Used for |
| --- | --- | --- |
| 0, page | `--bg`, no border | The page behind the sidebar and the panel |
| 1, panel | `--panel`, 1px hairline, no shadow | The main work area |
| 2, raised | `--raised`, 1px hairline, `shadow-sm` at most | Popovers, dropdowns, cards in the documents grid |
| 3, floating | `.glass-layer`: `--glass`, `blur(20px) saturate(1.4)`, 1px hairline-strong, `0 12px 40px rgba(0,0,0,0.3)` | Phone tab bar, drawers, sheets, dialogs (including the command palette), graph controls |

### Decorative Depth
There is none. No gradients, glows or inner shadows. The only other shadow is a 4px `--sage-soft` ring on a few focused composite fields. Panels stay flat; frost is for things that float above them.

## Shapes

### Border Radius Scale
| Token | Value | Used for |
| --- | --- | --- |
| `rounded-sm` | 4px | Inline code, small chips, checkboxes |
| `rounded-md` | 6px | Buttons, inputs, menu items (`--radius`) |
| `rounded-lg` | 8px | Cards, popovers, list blocks |
| `rounded-xl` | 10px | The main panel, phone tab items, dialogs |
| `rounded-2xl` and up | 12px | Sheets and the largest floating layers (capped at 12px) |
| `rounded-full` | 999px | Avatars, status dots, pills, scrollbar thumbs |

## Components

All components come from shadcn (`radix-luma` style) in `frontend/components/ui`. Look there and in `components/features/*` before adding a new one.

### Buttons
| Variant | Style |
| --- | --- |
| `default` | Sage fill, `on-sage` text, 8% brighter on hover |
| `outline` / `secondary` | `--raised` fill, hairline border, `subtle` wash on hover |
| `ghost` | No border or fill, `subtle` wash on hover |
| `destructive` | Danger outline at 40%, danger text, danger at 10% on hover |
| `link` | Sage text, underline on hover |

Sizes: `xs` 24px, `sm` 28px, `default` 30px, `lg` 36px, with matching square `icon-*` sizes. Auth pages use 38px controls.

### Badges & Chips
- **`StatusPill`** (`components/features/settings/SettingsRows.tsx`) has three tones: `sage` (sage-soft fill), `danger` (danger at 10%) and `mute` (subtle fill). It takes an optional 6px dot.
- **Tag chips:** Geist Mono with `#` in front, in mute; the active tag is in sage.
- **Citation chips:** small numbered sage chips inside chat answers. Clicking one opens the source.

### Inputs & Forms
Fields are 30px tall in the app, filled with `--field`, with a 1px `hairline-strong` border and 6px radius. Focus shows a 2px sage outline 2px outside the field. Labels sit above fields in 12–13px Geist; help and error text sit below in mute or danger.

### Cards & Containers
- **Settings:** `SettingsGroup` gives a mono uppercase heading, and `SettingsRow` gives a label, a description and an action on the right. Groups stack with hairlines between rows.
- **Lists:** notes, chats and documents are rows rather than cards. Each row has a title, one line of preview in mute, and a mono timestamp on the right. Hover adds the `subtle` wash, and the selected row uses `sage-soft`.
- **Dialogs:** `Dialog` is for confirmations, `Drawer` for panes on phones, `Sheet` for side panels such as note history.

### Navigation
- **Desktop sidebar:** the logo, a search field with a `Ctrl K` hint, the main sections (Home, Notes, Documents, Chat, Graph), the folder tree, then Trash, Settings and the account row. The active item gets a `subtle` fill.
- **Command palette:** a dialog for jumping to any note, document, chat or command.
- **Phone tab bar:** a glass layer pinned to the bottom with 52px items, 10.5px labels and a sage "new" button in the middle.

### Editor
The editor is CodeMirror with a live Markdown preview:

- Markers (`#`, `**`, backticks, link brackets) hide on every line except the one with the cursor.
- Headings, bold, italics, inline code and links are styled in place.
- `[[Wiki links]]` show as sage text with a dotted underline.
- Task boxes are set in mono, and checked ones are in sage.
- Tables are drawn as real tables until the cursor enters one.

### Toasts
Toasts use sonner with its default placement. Keep them to one short sentence.

## Do's and Don'ts

### Do
- Use the semantic utilities (`bg-panel`, `text-mute`, `border-border`, `bg-sage-soft`), never raw hex.
- Keep sage for one primary action per view, plus selection and links.
- Put dates, counts and shortcuts in Geist Mono.
- Show row actions on hover on desktop, and always show them on phones.
- Write buttons that say what happens: "Restore this version", "Sign out all others".
- When something is missing, give self-hosters the exact fix, such as a copyable `ollama pull <model>` command.

### Don't
- Don't add a second accent colour, gradients or decorative shadows.
- Don't use red for anything that isn't destructive or a failure.
- Don't put cards inside the panel when hairline-separated rows will do.
- Don't use exclamation marks or vague labels ("OK", "Submit").
- Don't animate anything in a loop, or for longer than 200ms.

## Responsive Behavior

### Breakpoints
| Name | Width | What changes |
| --- | --- | --- |
| base | < 768px | Single pane, bottom tab bar, fields forced to 16px, row actions always visible |
| `md` | ≥ 768px | Sidebar and inset panel appear, the tab bar hides, list and content panes sit side by side |
| `wide` | ≥ 1100px | The details pane (outline, links, backlinks, ask about this note) shows inline |

### Touch Targets
Phone tab items are 52px tall and the new-item button is 52px square. Auth controls are 38px. In-app controls stay at 24–36px, which is a known gap for touch (see below).

### Collapsing Strategy
- On desktop the sidebar collapses to icons; on phones it is replaced by the tab bar.
- The details pane moves into a `Drawer` below `wide`.
- On phones, list and content become separate screens with a back button in the header.

## Motion

- Hovers, drawers, sheets and the palette use 150–200ms ease-out.
- Nothing loops except loading skeletons, and those stop under `prefers-reduced-motion`.
- With reduced motion on, transitions are instant.

## Themes & Preferences

- Light, dark and system themes come from `next-themes`; the choice is stored in `localStorage.theme`.
- In Settings → Appearance, users can set the editor size (14, 15 or 17px) and the list density (comfortable or compact). These are applied as `data-editor-size` and `data-density` on `<html>`.

## Iteration Guide

1. To add a colour, add it to both `:root` and `.dark` in `globals.css`, expose it in `@theme inline`, and document it here. Check its contrast in both themes.
2. To add a component, start from the shadcn version in `components/ui` and restyle it with the tokens above, rather than writing a new one from scratch.
3. Before shipping a screen, check it in light and dark themes, at a 390px phone width and at 1440px, and with compact density.
4. Keep this file and `frontend/DESIGN.md` in step with `globals.css` when values change.

## Known Gaps

- Chat answers render only inline Markdown (bold, code, citations). Lists and code blocks show as plain text.
- There are no named spacing tokens; spacing relies on Tailwind's 4px scale.
- In-app buttons and icon buttons (24–36px) are below the 44px touch-target guideline on phones.
- Some rarely used radii are hard-coded (`rounded-[5px]`, `rounded-[2px]`) instead of using the scale.

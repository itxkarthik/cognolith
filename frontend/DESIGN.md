# Cognolith design

A quiet, dense workspace for self-hosters. Notes and documents carry equal weight; the chrome stays out of the way.
Source of truth for values is `app/globals.css`. This file explains how to use them.

## Colour

One accent (sage) on warm neutrals. Use the semantic utilities, never raw hex.

| Token | Use | Light | Dark |
| --- | --- | --- | --- |
| `bg` | page behind the panels | #F4F3EE | #0E1211 |
| `panel` | page panels, sidebars | #FAFAF7 | #141918 |
| `raised` | cards, rows, open conversation | #FFFFFF | #1B2220 |
| `ink` | body text | #161C1A | #E3E2DA |
| `mute` | hints, meta, timestamps | #5F6864 | #8C9590 |
| `sage` / `on-sage` | primary action, links, selection | #2F6F5B | #9FC7B8 |
| `sage-soft` | pills, selected backgrounds | sage at 10% | sage at 12% |
| `warn` | days-left warnings, Ollama missing | #8A6516 | #D9B56C |
| `danger` | delete, errors, danger groups | #B9412F | #E5806E |
| `hairline` / `hairline-strong` | dividers / field borders | ink at 11% / 20% | ink at 9% / 18% |
| `subtle` | hover and selected rows | ink at 5% | ink at 6% |
| `glass` | floating headers, palette, graph controls (with backdrop blur) | white at 74% | raised at 72% |

Rules: sage is the only colour that means "do this". Red only for things that destroy data or failed. No gradients.

## Type

Geist for text, Geist Mono for meta. Base is 13–13.5px with 20px line height.

- Page title: 24px, semibold, tracking -0.025em (auth pages); panel headers are 13.5px semibold.
- Group headings: mono, 11px, uppercase, `text-mute` (`SettingsGroup`).
- Meta (dates, counts, "Step 1 of 2", shortcuts, kind badges): mono 11–11.5px, `text-mute`.

## Layout

- Shell: collapsible sidebar plus a rounded `PagePanel` with a `PageHeader` (`components/layout/PagePanel.tsx`).
- Panes: list / content / details. Details appear at the `wide:` breakpoint (1100px); below it they open in a `Drawer`.
- Phones: bottom tab bar. Full-height pages use `h-[calc(100dvh-6.5rem-env(safe-area-inset-bottom))] md:h-[calc(100dvh-1rem-2px)]` so content clears the bar.
- Reading columns: 700–760px. Settings and support: 720px. Auth: 360px.
- Controls are 32px tall in the app and 38px on auth pages.

## Components

shadcn (`radix-luma`) in `components/ui`. Reuse before adding:

- `SettingsGroup`, `SettingsRow`, `StatusPill` for any list of settings or links.
- `Dialog` for confirmations, `Drawer` for phone panes, `Sheet` for side panels (note history), sonner for toasts.
- Row actions show on hover on desktop and are always visible on phones.

## Motion

Short and functional: 150–200ms ease-out for hovers, drawers and the palette. Nothing loops. Respect `prefers-reduced-motion`.

## Copy

Plain and specific. Buttons say what happens ("Restore this version", "Sign out all others"). No exclamation marks.
Tell self-hosters the exact fix when something is missing (e.g. the copyable `ollama pull <model>` command).

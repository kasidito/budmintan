---
name: impeccable
description: "Review and refine existing Budmintan screens: critique, audit, polish, harden, adapt, clarify, layout. Use when asked to review, polish or fix the look, layout, wording or responsiveness of the app's UI."
user-invocable: true
argument-hint: "[critique | audit | polish | harden | adapt | clarify | layout] [screen or tab]"
license: Apache 2.0
---

A trimmed copy of Impeccable for refining a UI that already has a chosen look. What was removed and why is in `../THIRD_PARTY.md`.

## Rules

- **`CLAUDE.md` wins.** Thai UI, no emoji, no stripes, font Prompt, colour tokens only, 44 px targets, design C. Where a reference calls one of these a cliche, keep the app's design.
- **Refinement preserves.** Keep the identity, behaviour, wording and everything outside the request. Ask before changing factual copy. A new look needs the owner's request.
- **No visible change during a migration phase** (`docs/MIGRATION.md`) unless the owner asked for it. Reviews are fine; list the fixes for later.
- **Verify what renders**, on phone and iPad, light and dark, with `verify-budmintan`.
- The code samples in the references are React and Tailwind. This app is plain HTML, CSS and JS, so take the rule and write it that way. The app is Thai and left-to-right: skip the RTL checks.

## Use

1. Pick the command from the request. If two fit, ask once.
2. Read its reference, then the tab's code in `js/app.js` and `css/app.css`.
3. Read `reference/operate.md` for how a working tool should behave, and `reference/craft-floor.md` before any UI edit.

| Command | Reference | Result |
|---|---|---|
| `critique` | [critique.md](reference/critique.md) | UX review with a score, no edits |
| `audit` | [audit.md](reference/audit.md) | Accessibility, performance, theming and responsive checks, no edits |
| `polish` | [polish.md](reference/polish.md) | Final quality pass on one flow |
| `harden` | [harden.md](reference/harden.md) | Long names, errors, offline, empty states |
| `adapt` | [adapt.md](reference/adapt.md) | Phone, iPad, portrait, landscape |
| `clarify` | [clarify.md](reference/clarify.md) | Labels, errors and help text |
| `layout` | [layout.md](reference/layout.md) | Spacing, grouping, hierarchy |

With no command, list these and ask which one.

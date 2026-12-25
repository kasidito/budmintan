# Third-party skills

Copied on 25 Dec 2026, after reading every file. Licences are in `licenses/`. To update one, copy it again from the source at a newer commit, read the diff, and redo the changes listed here.

| Skills | Source | Commit | Licence |
|---|---|---|---|
| `in-your-own-words`, `reframe`, `sharpen`, `blast-radius`, `correct` | github.com/cursor/plugins, `pstack/` (Lauren Tan) | `3f7f415a493a0d5d42c8a178469f0146e8e7f6a1` | MIT |
| `grill-me`, `grilling`, `improve-codebase-architecture`, `codebase-design`, `retro`, `writing-for-agents` | github.com/mattpocock/skills | `688f28b1fffc493a91d0d92f4a41ec1a8a853194` | MIT |
| `security-and-hardening`, `ci-cd-and-automation`, `observability-and-instrumentation`, `shipping-and-launch` | github.com/addyosmani/agent-skills | `702dac3bb2282d8c88c003acb15070e21331cd08` | MIT |
| `impeccable` | github.com/pbakaus/impeccable 4.13.20 | `dfc1d237aa85aace4f0a0b5d3dfd14a41626803a` | Apache-2.0 |

`verify-budmintan` was written for this repo.

## Changes

- **All:** calls to skills that are not installed were removed or pointed at one that is. `agents/openai.yaml` files were left out.
- **blast-radius:** Claude may start it by itself, for changes to `js/db.js`, the schema, sync or `S`.
- **improve-codebase-architecture, codebase-design, retro:** project vocabulary and decisions come from `CLAUDE.md`, not `GLOSSARY.md`, ADRs or `CODING_STANDARDS.md`. Sub-agents only when the user asks.
- **grilling:** emoji markers replaced with words; facts are looked up directly instead of by a sub-agent.
- **The four from addyosmani:** a note on how each applies to this repo.
- **impeccable:** heavily trimmed. `SKILL.md` was rewritten and 10 of its reference files kept, with 7 commands. The launcher, live browser, font index, hooks and native-app guides were left out, because the launcher downloads and runs a compiled program that cannot be read first. Steps that used it now use `tests/a11y.js` and `verify-budmintan`.

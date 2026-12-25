### Purpose

Resolve one target, run two assessments, write one design critique, and ask what to improve next. The chat response is the deliverable; nothing is saved to the repo.

### Rules

- Run Assessment A (design review) to the end before starting Assessment B (scan and browser evidence), so scan results never anchor design judgment. Work in this context; use sub-agents only when the user asks for them.
- Look at the rendered page on phone and iPad, light and dark. Stop any server you started.
- Write the whole report first and put the closing questions last.

### Assessment A: Design Review

Read relevant source files and visually inspect the live page when browser automation is available; think like a design director. When the app cannot run and committed visual-regression goldens or screenshot fixtures exist, inspect them and verify their target and freshness against current tokens, CSS, components, or assets.

Evaluate:
- **Design specificity:** Is the composition, interaction, and visual language grounded in this product, or could an unrelated product use it unchanged? Judge this before seeing scan output.
- **Holistic design:** Hierarchy, information architecture, emotional fit, discoverability, composition, typography, color, accessibility, states, copy, and edge cases.
- **Cognitive load:** Consult the Cognitive Load Assessment in [critique-rubric.md](critique-rubric.md) and report checklist failures and decision points with more than four visible options.
- **Emotional journey:** Peak-end rule, emotional valleys, and reassurance at high-stakes moments.
- **Nielsen heuristics:** Consult the Heuristics Scoring Guide in [critique-rubric.md](critique-rubric.md) and score all ten heuristics from 0 to 4, marking any heuristic the mode-applicability rule allows as `n/a` rather than forcing a score.
- **Persona red flags:** Select personas using the table in [critique-rubric.md](critique-rubric.md), plus 1 to 2 project-specific personas from the end of that file, and walk each through the primary action.

Report every defect as its own finding (`F1`, `F2`, and so on) with P0-P3 severity, heuristic, location, what is wrong, and the fix, without capping or bundling so the next run can verify each one. For every heuristic below 4, name the findings whose fixes earn its next point (`F3, F7 -> 3`), P0 and P1 first. Return the design-specificity verdict, heuristic scores with next points, cognitive load, emotional journey, 2 to 3 strengths, every finding, persona red flags, and provocative questions.

### Assessment B: Scan and Browser Evidence

1. Run `node tests/a11y.js` (contrast and tap targets on every tab).
2. Take screenshots with `node .claude/skills/verify-budmintan/scripts/shots.js` and look at every one.
3. Report what was scanned, what failed, false positives, and what was not checked. A clean scan does not judge layout.

### Generate Combined Critique Report

Synthesize both assessments into one cohesive design-director critique rather than concatenating them, calling out agreement, issues only the scan caught, and false positives. Present the full structured report in chat rather than a summary and link.

#### Design Health Score
> *Use Assessment A's scores and the rating bands under [Scoring the report](#scoring-the-report).*

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | ? | [specific finding and next point, or "n/a" if solid] |
| 2 | Match System / Real World | ? | |
| 3 | User Control and Freedom | ? | |
| 4 | Consistency and Standards | ? | |
| 5 | Error Prevention | ? | |
| 6 | Recognition Rather Than Recall | ? | |
| 7 | Flexibility and Efficiency | ? | |
| 8 | Aesthetic and Minimalist Design | ? | |
| 9 | Error Recovery | ? | |
| 10 | Help and Documentation | ? | |
| **Total** | | **??/[applicable max]** | **[Rating band]** |

The applicable maximum is 4 times the number of scored heuristics (never print `/40` over a partial set). Score honestly: a 4 means genuinely excellent, and most real interfaces land between 20 and 32 out of 40. On Persuade and Experience surfaces, heuristics 7, 10, or any genuinely inapplicable heuristic may be marked `n/a` with a one-line reason, renormalizing the total and rating band (for example **24/32**).

#### Design Specificity Verdict

**Start here.** State whether the work feels authored for this product or category-interchangeable.
- **LLM assessment:** Unanchored evaluation of coherence, structural sameness, category-interchangeable choices, and missed product character.
- **Scan:** Summarize counts, locations, newly caught issues, and false positives.

#### Overall Impression
A brief gut reaction covering what works, what fails, and the single biggest opportunity.

#### What's Working
Highlight 2 to 3 specific strengths and why they work.

#### Priority Issues
List the 3 to 5 highest-impact problems ordered by importance, tagged with **P0-P3 severity**:
- **[F? · P?] What:** Name the problem clearly.
- **Why it matters:** How it hurts users or product goals.
- **Fix:** Concrete fix.
- **Suggested command:** From /impeccable adapt, /impeccable audit, /impeccable clarify, /impeccable critique, /impeccable harden, /impeccable layout, /impeccable polish.

#### Persona Red Flags
> *Use the personas selected from [critique-rubric.md](critique-rubric.md).*

Walk each persona through the primary action and name the exact elements and interactions that fail them rather than generic persona traits.

#### Minor Observations
Brief notes on smaller issues worth fixing.

#### Questions to Consider
Provocative questions that could unlock stronger solutions.

#### All Findings
List every surviving finding one per row: `| ID | P | H | Where | What | Fix |`.

#### Run Notes
List each skipped or failed step with the observed reason and the fallback used.

Be direct, specific, and honest: name exact elements, state user impact, give concrete fixes (never "consider exploring"), prioritize ruthlessly, and never soften criticism.

### Ask the User

After the report, ask 2 to 4 concrete, finding-grounded questions with 2 to 3 options each. Ask with the AskUserQuestion tool and wait for the answer before continuing. Cover priority direction (top issue categories), design intent (if a tonal mismatch appeared), scope (top 3, critical only, or all issues), and optional off-limits constraints if many areas are affected. Never ask generic audience questions or end with only open-ended prompts.

Skipping is permitted only when the report has **fewer than 3 Priority Issues** or on a read-only or delegated run. Emit either the targeted questions or the literal line `Questions skipped: <reason>` naming the count or delegated run.

### Recommended Actions

After receiving answers, list prioritized commands from /impeccable adapt, /impeccable audit, /impeccable clarify, /impeccable critique, /impeccable harden, /impeccable layout, /impeccable polish matching the user's priorities, scope, and off-limits constraints, mapping each Priority Issue with specific focus context, skipping zero-issue commands, and ending with `/impeccable polish` if any fixes were recommended. Close with:

> You can ask me to run these one at a time, all at once, or in any order you prefer.
>
> Re-run `/impeccable critique` after fixes to see your score improve.

---

## Reference Material

Assessment A scores against [critique-rubric.md](critique-rubric.md).

### Scoring the report

| Score Range (of 40) | Percentage | Rating | What It Means |
|---|---|---|---|
| 36–40 | 90%+ | Excellent | Minor polish only; ship it |
| 28–35 | 70%+ | Good | Address weak areas, solid foundation |
| 20–27 | 50%+ | Acceptable | Significant improvements needed before users are happy |
| 12–19 | 30%+ | Poor | Major UX overhaul required; core experience broken |
| 0–11 | <30% | Critical | Redesign needed; unusable in current state |

When heuristics were scored `n/a`, read the band from the percentage (for example 24/32 is 75%, which is Good).

#### Issue Severity (P0–P3)

- **P0 (Blocking):** Prevents task completion entirely; fix immediately.
- **P1 (Major):** Causes significant difficulty or confusion; fix before release.
- **P2 (Minor):** Annoyance with a workaround; fix in the next pass.
- **P3 (Polish):** Nice to fix with no real user impact; fix if time permits.

Rule of thumb: if a user would contact support about it, it is at least P1.

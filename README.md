# Precedent

**Experience-based auditing.**

Precedent is an expense auditor built on [Sim](https://sim.ai). It checks each expense line against a written policy and its receipt, then returns **APPROVE**, **FLAG** or **REJECT** with the policy clauses that justify the decision. When a human reviewer overrules a decision, the auditor can turn that ruling into a checked, machine-readable **precedent**. Every later audit, including audits for other teams, applies it automatically.

> All data in this repo is synthetic: the company (Halcyon Robotics), the policy, the employees, the receipts and the answer key.

## The idea in one paragraph

Code does everything that can be computed. AI does only what needs judgement. A small model reads the receipt, then deterministic code computes every number (per-person cost, claim vs. receipt gap, days late, nightly rate vs. cap, duplicates, receipt fingerprints) and applies the policy's decision table. A larger model writes the decision and citations and makes the judgement calls. Code then validates that proposal against the policy text. A second model acts as critic and has the last word. If the proposer and critic don't agree within two rounds, the line goes to a human. Two kinds of line always need human sign-off, even when the auditor is sure: lines of $2,500 or more and lines with a prompt injection.

## Architecture

```mermaid
flowchart LR
  subgraph AL["Audit Line (one expense line)"]
    S[line_id] --> LD[Load line, batch,<br/>active precedents, policy]
    LD --> BC[Batch Checks<br/><i>code</i>]
    LD --> RR[Read Receipt<br/><i>Claude Haiku</i>]
    BC --> PC[Policy Checks<br/><i>code: facts, decision table,<br/>precedent conditions</i>]
    RR --> PC
    PC --> CL[Classify Line<br/><i>Claude Sonnet</i>]
    CL --> V1[Validate<br/><i>code</i>] --> C1[Critic<br/><i>Claude Sonnet</i>]
    C1 -- agreed --> F[Finalize<br/><i>code</i>]
    C1 -- objection --> RV[Revise] --> V2[Validate] --> C2[Critic] --> F
    F --> OUT[decision · cited clauses · audit record]
  end
  OUT --> TBL[(expense_lines)]
  TBL --> REV[Record Review<br/>human ruling] --> DP[Draft Precedent<br/><i>Claude Sonnet</i>] --> CP[Check Precedent<br/><i>code</i>] --> PREC[(expense_precedents)]
  PREC -. applied by code on every later audit .-> PC
  TBL --> BR[Batch Report<br/><i>code: eval, consistency, stability</i>] --> REP[(expense_audit_reports)]
```

### What code guarantees

| Step | Guarantee |
|---|---|
| **Batch Checks** | Duplicates (same employee, merchant, date and amount), re-used receipts (SHA-256 fingerprint of the receipt text), split-purchase candidates with the related lines' details, days late. |
| **Policy Checks** | Computes the facts and the *required findings* from the policy's numeric rules (EXP-3.3 claim vs. receipt, EXP-4.3/4.4 per-person caps, EXP-6.1 nightly caps, and others). It then applies active precedents, and only when **every** condition holds and the scope matches (`all`, the team, or the batch). |
| **Validate** | Every required finding is cited with the same outcome. No made-up clauses: clause IDs are parsed from the policy text on every run. Outcomes must be allowed by the policy's section 11 decision table, which is also parsed from the text. Only active precedents may be cited. The decision must be the most severe finding and never below what code requires. Error codes: `UNKNOWN_CLAUSE`, `MISSING_REQUIRED`, `OUTCOME_NOT_IN_MATRIX`, `UNKNOWN_PRECEDENT`, `PRECEDENT_NOT_CITED`, `DECISION_NOT_MOST_SEVERE`, `DECISION_BELOW_CODE`, `BAD_DECISION`, `POLICY_UNREADABLE`. |
| **Finalize** | A line is decided only when validation passes **and** the critic converges. Otherwise it is set to `needs_human`, with FLAG as the decision (or REJECT if the code checks alone require it). Two **approval gates** also always require a human, whatever the auditor decided: `high_value` (amount of $2,500 or more, the EXP-9.1 threshold) and `prompt_injection` (an embedded instruction was found, or EXP-3.6 is cited). A gated line keeps the auditor's decision as its proposal and is held with `needs_human` until a reviewer signs off. `audit_record.human_review` records which path sent it there. |
| **Check Precedent** | Before a reviewer's ruling is saved as a precedent: the clause exists and was on the line; the outcome, scope and conditions are well-formed; no identity facts (employee or merchant names); no over-narrow rules (an exact amount); the facts and operators exist with the right types; the rule actually covers the source line and gives the reviewer's decision; no duplicate precedent. |

### What AI decides

These are the judgement clauses: EXP-2.2, EXP-2.4 (split purchases; code supplies the candidates), EXP-3.6 (instructions embedded in a receipt or description, i.e. prompt injection, which leads to FLAG), EXP-5.3, EXP-6.2, EXP-7.2 (commute), EXP-8.1 and EXP-8.2. It also handles precedents that have no machine-checkable conditions. The receipt text is treated as untrusted data in every prompt.

### The answer key never reaches the agents

`expense_eval_truth` is read only by the Batch Report workflow, after the audits are finished.

## Self-improvement: Case A teaches, Case B proves it

1. **Audit:** Team A line A-074 is a $520 client dinner for 4 with an attendee list ($130 per person). Code requires FLAG under EXP-4.4 (the client cap is $100 per person).
2. **Review:** A finance reviewer approves it and asks for a standing rule. *(In the recorded run, the reviewer was simulated.)*
3. **Draft a rule:** Claude Sonnet drafts `PREC-001`, which modifies EXP-4.4 with the conditions `category = client_meal`, `per_person > 100` and `attendee_list_present = true`.
4. **Check the rule:** Check Precedent validates it (see the table above).
5. **Save to memory:** The rule is saved to `expense_precedents`, and the ruling is logged in `expense_review_log`.
6. **Fresh run:** Team B is audited for the first time. B-001 and B-004 are APPROVED with the citation `EXP-4.4, PREC-001` because all three conditions are true. B-002 (no attendee list) stays FLAG, and B-005 (an internal team meal) stays FLAG under EXP-4.3. The precedent only applies where it should.

`results/precedents.json` and `results/audit_decisions.csv` contain the recorded outcome.

## Results (synthetic data, our own answer key)

| Batch | Lines | Correct vs. answer key | 95% lower bound | Sent to a human |
|---|---|---|---|---|
| Team A (before any precedent) | 200 | 200/200 | 98.1% | 0 |
| Team B (after PREC-001) | 12 | 12/12 | 75.7% | 0 |
| Demo Case A, approval gates (offline test, `tests/human_loop.js`) | 5 | 5/5 vs. the test's expected decisions | n/a | 2 (DA-03 `prompt_injection`, DA-HV `high_value`) |

The demo row comes from the offline test, not a recorded Sim run. Fixed stand-ins replace the AI steps, and the five lines are scored against the decisions written in the test, not the answer key. Both held lines keep the auditor's decision as the proposal (DA-03 FLAG, DA-HV APPROVE) and are then signed off through Record Review. See [Verifying the human loop](#verifying-the-human-loop).

Team A by case type: clean 158/158 (0 false alarms), planted violations 24/24, decoys 15/15, prompt injections 2/2, precedent source 1/1. Clause recall was 100%. The consistency check found 25 rules and 0 inconsistent decisions. The full reports are in `results/reports/`.

**Read these numbers with care:**
- The Team A and Team B runs were recorded before the approval gates were added, so they show 0 lines sent to a human. With the gates, the Team A injection lines A-043 and A-128 would be held for sign-off. Their decisions (FLAG) do not change. No scored line is $2,500 or more.
- The data and the answer key were written by the same people who built the auditor. This tests the design, not real-world accuracy.
- The **first** Team A run scored 198/200. Two airline tickets were flagged because the receipt showed the booking date rather than the travel date. The builder fixed the receipt-date check (it now uses the smallest gap across all dates on the receipt), and the second run scored 200/200. Both reports are included.
- Some samples are tiny: 2 injection lines and 1 precedent source.
- Each number is from a single run per version. The Batch Report compares against the previous run (198/200 agreement; the 2 changes were the fixed airline lines).

## Repository layout

```
policy/                     The synthetic policy (clause IDs EXP-x.y, section 11 decision table, EXP-10 precedents)
data/
  generate.py               Deterministic generator (seed 42); reproduces the two JSON files below exactly
  expense_lines.json        212 lines: Team A (A-2026-11, 200 lines), Team B (B-2026-11, 12 lines)
  expense_eval_truth.json   Answer key: expected decision, clauses, case type (clean/planted/decoy/precedent/injection)
  demo_lines.json           7 lines for the live demo (DEMO-A, DEMO-B)
tables/                     Sim table schemas + the table column-group config that runs Audit Line per row
workflows/
  audit-line/               workflow.ts + functions/*.js  (the auditor)
  record-review/            workflow.ts + functions/*.js  (human ruling -> checked precedent + review log)
  batch-report/             workflow.ts + functions/compute.js (eval vs. answer key, consistency, stability)
  demo-reset/               workflow.ts                   (resets the live demo; never touches scored rows)
  exports/                  The same four workflows as Sim JSON exports (for import)
tests/run_local.js          Offline test of the deterministic core (no AI, no Sim account)
tests/human_loop.js         Offline end-to-end test of the human-review loop (approval gates, sign-off, precedents)
tests/helpers.js            Shared test helpers (Function-block runner, regex receipt reader)
results/                    Recorded run: per-line decisions, batch reports, PREC-001, review log
docs/                       Setup guide, live-demo run sheet, demo narration, slides and demo video
```

## Quick start: offline test (Node 18+)

```bash
node tests/run_local.js                   # Team A: code decisions vs. answer key, plus validator self-test
node tests/run_local.js --with-precedent  # Team B with PREC-001 applied
node tests/human_loop.js                  # the human-review loop, end to end (see below)
python3 data/generate.py                  # regenerate the data into data/generated/
```

The test runs the real `Batch Checks`, `Policy Checks` and `Validate` code. A regex stand-in replaces the AI receipt reader, and lines whose answer depends on an AI judgement clause are skipped. Expected output: `192 lines checked, 8 skipped, 0 mismatches … PASS`, and for Team B `12 lines checked … 0 mismatches … PASS`.

### Verifying the human loop

`tests/human_loop.js` checks the whole human-review loop offline, on the live-demo lines plus one test-only $3,200 airfare line (`DA-HV`, not added to `data/`). It chains the real code of three workflows. Fixed stand-ins replace the AI steps: the regex receipt reader, a classifier that proposes exactly the code findings, a critic that agrees, and a hand-written draft in place of the precedent drafter.

| Step | Workflow code | What it checks |
|---|---|---|
| 1. Audit Case A | Audit Line: Batch Checks → Policy Checks → Validate → Finalize | DA-03 (prompt injection) is held for sign-off as FLAG. DA-HV ($3,200, director reference attached) is held as APPROVE, with the auditor's decision kept as the proposal. DA-01, DA-02 and DA-04 are not held. A critic that escalates DA-04 makes it `unresolved` (FLAG), with the critic's question as the reason. |
| 2. Human queue | Batch Report: Compute | The queue is exactly DA-03 (`prompt_injection`) and DA-HV (`high_value`): 2 lines need a human, 0 are unresolved. Held lines still count in the decision totals. |
| 3. Human ruling | Record Review: Prepare → Check Precedent → Review Entry | Sign-offs for DA-03 and DA-HV are logged with the auto and final decisions. Invalid rulings are refused (`BAD_DECISION`, `NOT_AUDITED`). The reviewer overrules DA-04, and five bad rule drafts are refused without saving anything (`IDENTITY_FACT`, `TOO_NARROW`, `DOES_NOT_COVER_SOURCE`, `DECISION_MISMATCH`, `CLAUSE_NOT_ON_LINE`). The good draft is saved as PREC-002 next to the recorded PREC-001, and saving it a second time is refused (`DUPLICATE_PRECEDENT`). |
| 4. Fresh run | Audit Line with PREC-002 in memory | DB-01 goes from FLAG to APPROVE citing `EXP-6.1, PREC-002`. DB-02 (over 15%) and DB-03 (Tier 2) stay FLAG. |

Expected output: 24 lines starting with `ok`, then `PASS` (exit code 0). Any failed check prints `XX` and the test exits with code 1. Turning off either approval gate in `finalize.js` makes the test fail (3 checks fail without the injection gate, 4 without the high-value gate).

This test covers the code paths only. It does not show that the real models flag the injection or that the critic agrees; for that, run the live demo in Sim ([docs/live-demo-run-sheet.md](docs/live-demo-run-sheet.md)).

## Running it in Sim

See [docs/setup-in-sim.md](docs/setup-in-sim.md). In short: create the five tables from `tables/`, load `data/`, and upload the policy file **with its exact file name**. Then create the four workflows (from source or by importing the JSON exports), deploy Audit Line, and add the Audit Line column group to `expense_lines`.

Models: Claude Haiku 5.5 reads receipts. Claude Sonnet 5.5 classifies, critiques, revises and drafts precedents.

## Known limits

- Clause IDs and the decision table are parsed from the policy on every run. The **numeric thresholds** (caps, percentages, day limits, city tiers) are hard-coded in `policy-checks.js` to match the policy text. If the policy changes, that file has to change too.
- A reviewer's sign-off is saved in `expense_review_log`, but it doesn't clear the line's `needs_human` flag in `expense_lines`. The Batch Report's human queue therefore still lists lines that have been signed off; check them against the review log.
- The quarterly limit on missing-receipt affidavits (EXP-3.2: more than 3 in a calendar quarter) is not implemented; affidavits are checked per line only.
- Precedent effective dates are compared with the audit date, not the transaction date.
- The cost per line was not measured. Expect 3 to 5 model calls per line (more when the critic objects).
- All results come from synthetic data scored against our own answer key.

## Acknowledgement

Precedent borrows its core ideas from **[SAGA: Silicon Alignment with Generative Agents](https://github.com/adityadash54/saga-silicon-alignment)**, an agentic AI framework for diagnosing silicon-sensor drifts in the sPHENIX experiment. The ideas adapted here from its README:

- a deterministic core that computes everything that can be computed, with AI used only for judgement
- code that validates the agents' output (citations must exist, outcomes must be allowed)
- a proposer and a critic, where the critic has the last word, rounds are limited, and anything unresolved goes to a human
- evaluation with planted, decoy and clean cases, an answer key the agents never see, and confidence lower bounds
- prompt-injection tests and SHA-256 fingerprints to identify files

SAGA itself is not included in this repository; see [its repository](https://github.com/adityadash54/saga-silicon-alignment) for the original framework. The expense-audit domain, the policy, the precedent memory, the data and all of the code were written for this project.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).

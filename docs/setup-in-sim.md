# Setting up Precedent in a Sim workspace

These steps use the Sim CLI (`sim`). Everything can also be done in the Sim web app.
They describe how the original workspace was built. They have not been re-run end to end in a fresh workspace, so check each step's output.

## 1. Policy file

Upload `policy/Synthetic Expense Policy - Halcyon Robotics.md` to the workspace's Files **without renaming it**. The Audit Line and Record Review workflows load it by that name.

## 2. Tables

The table names must be exactly these, because the workflows refer to them by name.

```bash
sim tables create --name expense_lines         --schema @tables/expense_lines.schema.json
sim tables create --name expense_eval_truth    --schema @tables/expense_eval_truth.schema.json
sim tables create --name expense_precedents    --schema @tables/expense_precedents.schema.json
sim tables create --name expense_review_log    --schema @tables/expense_review_log.schema.json
sim tables create --name expense_audit_reports --schema @tables/expense_audit_reports.schema.json

sim tables rows create <expense_lines id>      --rows @data/expense_lines.json
sim tables rows create <expense_eval_truth id> --rows @data/expense_eval_truth.json
# optional, for the live demo:
sim tables rows create <expense_lines id>      --rows @data/demo_lines.json
```

Load the rows **before** step 4. Inserting rows into a table that already has the Audit Line group can start audits automatically.

Leave `expense_precedents` empty. PREC-001 is created through the Record Review workflow (step 5), not loaded.

## 3. Workflows

**Option A, from source:** for each folder in `workflows/`:

```bash
cd workflows/audit-line
sim workflows source create --dir . --yes      # compiles workflow.ts + functions/ into a new workflow
```

**Option B, import:** import `workflows/exports/<name>.json` (web app import, or `sim workflows import --workflow @workflows/exports/<name>.json`). Map the table and policy-file references to your workspace's copies when asked.

Then deploy Audit Line, because the table group runs the deployed version:

```bash
sim workflows deploy <audit-line workflow id>
```

## 4. Run Audit Line once per row

Get the block IDs of the **Decision**, **Cited Clauses** and **Audit Record** blocks (`sim workflows state get <id>`). Put them and the workflow ID into `tables/audit-line.group.json`, then run:

```bash
sim tables groups create <expense_lines id> --group @tables/audit-line.group.json \
  --output-columns @tables/audit-line.output-columns.json --no-auto-run
sim tables dispatches create <expense_lines id> --group-ids <group id> --run-mode all   # or filter to one batch_id
```

Don't trust the dispatch status on its own. Confirm by counting rows that have a non-empty `audit_decision`.

## 5. Case A → Case B

1. Audit Team A only (`batch_id = A-2026-11`), then run **Batch Report** with `batch_id = A-2026-11`.
2. Run **Record Review** with `line_id = A-074`, `final_decision = APPROVE`, `create_precedent = true` and a reviewer name and note. This writes PREC-001 and a review-log row.
3. Only after PREC-001 exists, audit Team B (`batch_id = B-2026-11`) and run **Batch Report** for it.

## 6. Live demo (optional)

See `docs/live-demo-run-sheet.md`. The demo uses its own lines (DEMO-A, DEMO-B) and its own lesson (PREC-002, Tier 1 hotels up to 15% over the cap). **Demo Reset** removes only demo precedents and reviews and clears only demo audits. Note: the Record Review start form has the demo values pre-filled (line DA-04, APPROVE, create precedent). Override them for real reviews.

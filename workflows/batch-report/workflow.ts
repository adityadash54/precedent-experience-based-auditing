// @sim-sdk 1
import { codeFile, fn, response, t, table, trigger, workflow } from '@sim/workflow-sdk'

export default workflow(
  'Expense Audit - Batch Report',
  {
    description:
      'Code-only report for one audited batch: decision counts, human-review queue, eval accuracy against the truth table with 95% lower bounds, clause recall, false alarms, consistency (same rule, same outcome) and agreement with the previous run. Saves a row to expense_audit_reports.',
  },
  () => {
    const start = trigger.start('Start', { inputFormat: { batch_id: 'string' } })
    const loadLines = table.queryRows('Load Lines', {
      tableId: table('expense_lines'),
      filterInput: { all: [{ op: 'eq', field: 'batch_id', value: start.batch_id }] },
      limit: 1000,
    })
    start.to(loadLines)
    const loadTruth = table.queryRows('Load Truth', {
      tableId: table('expense_eval_truth'),
      filterInput: { all: [{ op: 'eq', field: 'batch_id', value: start.batch_id }] },
      limit: 1000,
    })
    loadLines.to(loadTruth)
    const loadPrevious = table.queryRows('Load Previous', {
      tableId: table('expense_audit_reports'),
      filterInput: { all: [{ op: 'eq', field: 'batch_id', value: start.batch_id }] },
      sortInput: [{ column: 'created_at', direction: 'desc' }],
      limit: 1,
    })
    loadTruth.to(loadPrevious)
    const compute = fn('Compute Report', { code: codeFile('./functions/compute.js') })
    loadPrevious.to(compute)
    const save = table.insertRow('Save Report', {
      tableId: table('expense_audit_reports'),
      data: {
        report_id: t`${compute.result.report_id}`,
        batch_id: t`${compute.result.batch_id}`,
        created_at: t`${compute.result.created_at}`,
        metrics: compute.result.metrics,
        decisions: compute.result.decisions,
        inconsistencies: compute.result.inconsistencies,
      },
    })
    compute.to(save)
    const done = response('Result', {
      body: {
        report_id: t`${compute.result.report_id}`,
        metrics: compute.result.metrics,
        inconsistencies: compute.result.inconsistencies,
      },
    })
    save.to(done)
  }
)

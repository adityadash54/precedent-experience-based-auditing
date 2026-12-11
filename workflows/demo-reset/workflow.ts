// @sim-sdk 1
import { response, table, trigger, workflow } from '@sim/workflow-sdk'

export default workflow(
  'Expense Audit - Demo Reset',
  {
    description:
      'Puts the live demo back to its starting point: removes precedents and review log entries learned from the demo lines (DA-xx, DB-xx) and clears the audit results on batches DEMO-A and DEMO-B. Never touches Team A, Team B or PREC-001.',
  },
  () => {
    const start = trigger.start('Start', { inputFormat: { note: 'string' } })
    const dropPrecedents = table.deleteRowsByFilter('Remove Demo Precedents', {
      tableId: table('expense_precedents'),
      filterInput: {
        all: [
          {
            op: 'in',
            field: 'source_line_id',
            value: ['DA-01', 'DA-02', 'DA-03', 'DA-04', 'DB-01', 'DB-02', 'DB-03'],
          },
        ],
      },
      limit: 100,
    })
    start.to(dropPrecedents)
    const dropReviews = table.deleteRowsByFilter('Remove Demo Reviews', {
      tableId: table('expense_review_log'),
      filterInput: {
        all: [
          {
            op: 'in',
            field: 'line_id',
            value: ['DA-01', 'DA-02', 'DA-03', 'DA-04', 'DB-01', 'DB-02', 'DB-03'],
          },
        ],
      },
      limit: 100,
    })
    dropPrecedents.to(dropReviews)
    const clearAudits = table.updateRowsByFilter('Clear Demo Audits', {
      tableId: table('expense_lines'),
      data: { audit_decision: '', audit_cited: '', audit_record: null },
      filterInput: { all: [{ op: 'in', field: 'batch_id', value: ['DEMO-A', 'DEMO-B'] }] },
      limit: 100,
    })
    dropReviews.to(clearAudits)
    const done = response('Done', {
      body: {
        precedents_removed: dropPrecedents.deletedCount,
        reviews_removed: dropReviews.deletedCount,
        demo_lines_cleared: clearAudits.updatedCount,
      },
    })
    clearAudits.to(done)
  }
)

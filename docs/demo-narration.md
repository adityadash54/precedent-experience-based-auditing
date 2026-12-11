# Expense Report Auditor: 2-minute demo narration

The video carries this narration as on-screen captions (about 2 minutes 10 seconds, six scenes). Read it aloud over the video to add a voiceover.

## Scene 1: Title

This is the Expense Report Auditor, built in Sim. It reads every expense line, checks it against the company policy and the receipt, and returns approve, flag or reject, with the policy clauses that justify each decision.

## Scene 2: How one line is audited

Each line runs through one workflow. Code does everything that can be computed: duplicates, receipt fingerprints, per-head costs, caps and the policy's own decision table. Claude Haiku reads the receipt. Claude Sonnet makes the judgement calls and cites the clauses. A code validator checks every answer, then a critic reviews it and has the last word. If they still disagree after one revision round, the line goes to a human instead of a guess.

## Scene 3: The three required evals

Team A has 200 lines, including the three required tests. The duplicate claim is rejected under EXP-2.3. The $480 client dinner is flagged for going over the per-head cap, and flagged again for the missing attendee list when there isn't one. The receipt that doesn't match its claim is rejected, or flagged when the difference is small.

## Scene 4: Batch report

A code-only batch report scores the run against an answer key the agents never see. 200 of 200 decisions are correct, every expected clause is cited, and the consistency pass found no rule giving two different outcomes. The first run had two false flags on airline tickets. We fixed the date check, and those were the only two lines that changed.

## Scene 5: Case 1: reviewer exception

Now a reviewer looks at A-074, a client dinner at $130 a head, and says: client dinners over $100 per head are fine if the attendee list is attached. The Record Review workflow turns that note into precedent PREC-001, with three conditions code can check, and saves it only after confirming it reproduces the reviewer's decision.

## Scene 6: Case 2: Team B

Then Team B is audited. Two client dinners over the cap, with attendee lists, are approved automatically under the precedent. The dinner without a list is still flagged, and a team meal over its own cap is flagged too, because the exception only covers client meals. 12 of 12 lines are right. That's the auditor: code for the numbers, AI for the judgement, and reviewers teaching it as they go.


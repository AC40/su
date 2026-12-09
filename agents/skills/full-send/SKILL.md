---
name: full-send
description: Take the feature that was just discussed from its current state to merged on the target branch (usually staging or dev) without stopping. Change, verify, prove, commit, push, open the PR, babysit it, merge. Only runs when explicitly invoked.
disable-model-invocation: true
---

# Full send

The user is happy with the discussion. They believe you have all the context you need to build the feature and land it on the target branch (usually `staging` or `dev`).

If a critical piece is missing, stop. Tell the user what is missing and discuss it with them. Do not guess on things that change the result.

If nothing critical is missing, do a full send: take the work from its current state to live on the target branch. Do not stop to ask for approval between the steps.

## Steps

1. **Make the required changes.**
2. **Verify.**
   1. Review your own code. Read the full diff as a reviewer would.
   2. Test the feature to a reasonable extent: the repo's tests and checks, plus the feature itself in the running app where that makes sense.
   3. Make proof of the change, usually screenshots. Put them in the PR.
3. **Commit and push.** Use a branch off the target branch, unless the repo works directly on the target.
4. **Open the PR** against the target branch. Mark it ready for review if it opens as a draft.
5. **Babysit the PR.**
   1. Wait for pending reviews (bots and people).
   2. Address each review comment. Reply to every comment. Fix it when the fix is reasonable; otherwise explain why not.
   3. Push the updates to the PR.
   4. Wait for the checks to pass. Fix failures that your change causes.
6. **Merge** the PR into the target branch.
7. **Wait for the deploy.** Watch the pipeline that runs after the merge until it finishes. Confirm the merge had no conflicts and the pipeline has no errors. If the deploy fails because of your change, fix it with a follow-up PR and send that one through steps 2 to 7 too.

At the end, report the PR link, what was merged, the deploy result, and anything you skipped or could not fix.

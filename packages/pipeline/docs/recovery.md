# Investigate a stalled run

Pause duplicate submissions before retrying. A failed run may still have active
branches. Restarting a worker alone cannot recover a missing job if nothing
triggers another delivery attempt.

## Determine what is still running

1. Match the run, scope, node, queue, and job IDs from the error against the
   [dashboard](../../dashboard/README.md) and BullMQ. Include the producer as
   well as the job it tried to enqueue.
2. Check for queued, delayed, active, and retrying jobs. A lost receipt can
   leave a job in BullMQ even when the caller saw an error.
3. Check `completedAt`, `pendingNodes`, and each scope's remaining members.
   `FAILED` can appear before the last branch settles.

## Check for retained input

The node hash `<prefix>:run:<runId>:node:<nodeId>` holds the original job
envelope in `pendingJob` until the node starts. **The 24-hour node expiry starts
when the run completes**, not when the node is registered. If the node never
starts and the run never settles, the input can outlive its scope and remain
without a TTL.

Check field presence and key TTL without logging or copying the payload. Include
retained data in the authorized retention and cleanup review. Scope expiry does
not establish settlement or authorize deletion.

## Decide whether to retry

First confirm that in-flight writes have stopped and reconcile committed results
with your application. Then choose the action that matches the evidence:

- **Job queued, active, delayed, or retrying:** do not submit a duplicate. Track
  its progress and [normal retry behavior](execution.md#make-retries-safe).
- **Missing delivery, original identity known:** if replay is safe, retry the
  original producer with the same identity. For a missing root, resubmit with
  the original business key and input.
- **State expired, key unknown, or terminal job conflicts with a pending node:**
  stop automatic retries and reconcile manually. Never reset counters or release
  per-tenant locks based on TTL alone.

## Before allowing another batch

Verify the expected business results, a terminal run, `completedAt`, and zero
pending nodes. If settlement cannot be established, keep duplicate submissions
paused. Retain redacted evidence and follow the application's approved failure
and cleanup procedure before releasing the lock.

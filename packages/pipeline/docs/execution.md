# Design a workflow

In the [catalog example](getting-started.md), a **run** processes one batch of
IDs. A **step** names a queue and handler. Each item that reaches `index`
creates a separate **node** in the run. A **scope** tracks the work that must
settle before a continuation such as `join` can proceed.

## Choose how to pass work downstream

Use stable lowercase step names. Choose the operator by what the next handler
should receive:

| Operator        | What happens next                                                                      |
| --------------- | -------------------------------------------------------------------------------------- |
| `map`           | Pass the transformed message.                                                          |
| `tap`           | Run a side effect and forward the original message.                                    |
| `filter`        | Forward only messages that pass the predicate.                                         |
| `flatMap`       | Send one message per element downstream.                                               |
| `paginate`      | Return `{ data, next }` per page. Set `next: null` on the last page.                   |
| `fork` / `join` | Materialize a finite iterable, run branches, then resume with the original fork input. |
| `parallel`      | Schedule named children.                                                               |
| `pipe`          | Run a child pipeline. By default the parent waits for settlement.                      |

For a dynamic target, call `this.dispatch(stepName, data)` during execution with
the name of a registered step.

## Decide what must finish first

Use `flatMap` when each item can continue independently. Use `fork` and `join`
when a later step must wait for all branches. For input `[1, 2]`, the catalog's
`index` runs once per item on the happy path. `join` receives `[1, 2]`, not the
two return values of `index`.

A waiting `pipe` can resume after a child fails. With `mode: 'background'`, the
parent continues immediately, but the root still tracks the child. Check
`this.execution.get().settlement?.status` before success-only side effects. Make
`finalize` safe on both success and failure.

## Make retries safe

BullMQ controls attempts and backoff. An unfinished producer can run again, so
emit items in a deterministic order and make writes idempotent. A retry of a
completed node resumes scope settlement without replaying its handler.

When a pending node is revisited, Pipeline uses its original job ID and payload
to enqueue it only if the job is missing. A lost receipt does not prove that
delivery failed. There is no background scan for abandoned runs. If no retry
remains, follow the [recovery checklist](recovery.md).

## Keep durable data in your application

Pass small plain JSON messages containing reference IDs. The shared run context
is a map, not a transactional database. Store durable results in your own
application. Never send credentials, personal data, or full provider responses:
[pending input can survive indefinitely](recovery.md#check-for-retained-input).
If the host starts an Elastic APM agent, Pipeline uses `elastic-apm-node` for
tracing.

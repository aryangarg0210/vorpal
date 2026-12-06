# Ready-Dispatch Workflow Execution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run every workflow node the moment all of its inputs exist, instead of waiting for its whole level, while guaranteeing a node never runs before (or alongside) anything it depends on.

**Architecture:** The orchestrator stops driving the run and becomes a tracker/supervisor: it plans the graph, seeds a per-run scheduling table in Postgres, starts the root nodes, then sleeps on a single waitpoint token. Each node task, after its executor succeeds, records its full output, atomically decrements its successors' `pending_parents` counters, and dispatches (fire-and-forget) every successor whose counter reached 0. The node that brings the run's remaining-node counter to 0 completes the token; the orchestrator wakes, collects the Response and closes the run. The existing level walk stays behind an env flag until the new path is verified.

**Tech Stack:** Trigger.dev v4 (`@trigger.dev/sdk` — `task`, `batch.trigger`, `wait.createToken` / `wait.forToken` / `wait.completeToken`, `idempotencyKeys`, `metadata.root`), Drizzle ORM on Neon Postgres (`neon-http`, `db.batch`), Next.js 16, Vitest.

**Spec:** This conversation's design ("orchestrator as tracker, nodes dispatch on readiness"). No separate spec doc.

## Global Constraints

- Never call `triggerAndWait`, `batchTriggerAndWait` or `wait.*` concurrently (no `Promise.all` around them) — unsupported by Trigger.dev (`node_modules/@trigger.dev/sdk/docs/triggering.mdx`).
- Readiness logic must not live in `onSuccess`: errors thrown there are ignored (`docs/tasks/overview.mdx`), which would silently stall a run. It lives inside `run`.
- A node dispatch is exactly-once per `(runId, nodeId, itemIndex)`: idempotency key created with `idempotencyKeys.create(key, { scope: "global" })`.
- Schema changes: edit `lib/db/schema.ts`, `pnpm db:generate`, `pnpm db:migrate`, commit the SQL. Never `drizzle-kit push`.
- Each PR ≤ 1.5K LOC, squash-merged; verify `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` locally before each merge.
- **Tests:** the standing instruction (2026-09-26) is "do not write new test cases for now". Tasks below therefore verify with typecheck plus scripted runs. Tasks 2 and 3 are the concurrency-critical pieces; the plan marks where a test would go so it can be added the moment that instruction is lifted. **Confirm with the user before executing whether to lift it for this feature.**
- **A run must survive the browser.** Closing the tab, reloading or losing the network must not stop, pause or lose a run. All execution and all state live server-side (Trigger.dev runs + Postgres); the browser only starts a run through the Server Action and subscribes to it. Nothing in this plan may move scheduling or results into the client.
- Read the relevant skill (`trigger-tasks`) and SDK doc before touching any Trigger.dev API.

## PR split

| PR | Tasks | Ships |
|---|---|---|
| 1 | 1–3 | Scheduling table + pure readiness module + repository. No behavior change. |
| 2 | 4–6 | Node-side completion, orchestrator ready mode behind `WORKFLOW_EXECUTION_MODE=ready`. Default stays `levels`. |
| 3 | 7–9 | Live per-node progress on the canvas, failure/cancel handling, verification, flip the default. |

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `lib/db/schema.ts` | modify | `workflow_run_nodes` scheduling table; `workflow_runs.done_token_id`, `workflow_runs.nodes_remaining` |
| `drizzle/0005_*.sql` | generate | migration for the above |
| `features/flows/execution/readiness.ts` | create | Pure: parents/successors per node, initial pending counts, roots |
| `features/flows/execution/schedule-repository.ts` | create | All SQL for the scheduling table: seed, record output, release successors, finish node, load outputs, clear |
| `features/flows/execution/local.ts` | create | `runLocally` and `collectResponse`, moved out of `trigger/workflow-run.ts` unchanged and exported |
| `features/flows/execution/advance.ts` | create | `startReadyNodes` (resolve inputs → run passthrough inline or dispatch task) and `completeNode` (record → release → maybe finish run) |
| `features/flows/execution/plan-cache.ts` | create | Per-process memo of `planExecution(getGraphSnapshot(hash))` for node workers |
| `trigger/nodes/node-task.ts` | modify | Resume check, call `completeNode` after executor, `onFailure` fails the run |
| `trigger/workflow-run.ts` | modify | `ready` mode: seed, token, start roots, wait, collect; `levels` mode untouched |
| `features/flows/nodes/registries/execution.ts` | modify | `context.graphHash`, `context.runCreatedAt` on `NodeExecutionInput` |
| `features/flows/execution/ui/run-provider.tsx` | modify | Merge per-node `step:<nodeId>` metadata keys over the seeded `steps` |
| `trigger/maintenance/stale-runs.ts` | modify | Delete scheduling rows of runs it closes |

---

### Task 1: Scheduling table and run counters

**Files:**
- Modify: `lib/db/schema.ts` (after `workflowNodeRuns`, ~line 330; and the `workflowRuns` column list ~line 140–180)
- Generate: `drizzle/0005_<name>.sql`

**Interfaces:**
- Produces: table `workflow_run_nodes` (`workflowRunNodes` in Drizzle), columns `run_id uuid`, `node_id text`, `pending_parents smallint`, `items_total integer`, `items_done integer`, `outputs jsonb`, `item_outputs jsonb`, `claimed / finished / released / counted boolean`; PK `(run_id, node_id)`. `workflow_runs.done_token_id text`, `workflow_runs.nodes_remaining integer`.

Why a separate, non-partitioned table instead of columns on `workflow_node_runs`: that table is partitioned by `created_at` (pg_partman), has one row *per fan-out item*, and stores **truncated** inputs/outputs (`truncateForTrace`). Scheduling needs one row per node, untruncated outputs for downstream inputs, and is transient (deleted when the run ends).

- [ ] **Step 1: Add the table to `lib/db/schema.ts`**

```ts
/**
 * Per-run scheduling state, one row per planned node.
 *
 * Transient: seeded when a run starts in ready mode and deleted when it ends.
 * It exists because a node may only start once every parent has finished, and
 * with parents finishing on different workers the only place that question can
 * be answered atomically is a row lock here. `outputs` is the untruncated value
 * successors read their inputs from — the trace in `workflow_node_runs` is
 * truncated and must not feed a provider.
 */
export const workflowRunNodes = pgTable(
  "workflow_run_nodes",
  {
    runId: uuid("run_id")
      .notNull()
      .references(() => workflowRuns.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    /** Distinct parent nodes not yet finished. The node is ready at 0. */
    pendingParents: smallint("pending_parents").notNull(),
    /** Dispatched items. 1 for a node that does not fan out; 0 for an empty map. */
    itemsTotal: integer("items_total"),
    itemsDone: integer("items_done").notNull().default(0),
    /** Untruncated outputs of a single-run node. */
    outputs: jsonb("outputs"),
    /** Untruncated per-item outputs of a fan-out, indexed by item. */
    itemOutputs: jsonb("item_outputs"),
    /**
     * Stage flags. Each is flipped in the same transaction as the work it
     * guards, so a retried node task can re-run every stage and each one
     * happens exactly once: claimed (trace rows seeded for dispatch), finished
     * (all items in), released (successors decremented), counted (run counter
     * decremented).
     */
    claimed: boolean("claimed").notNull().default(false),
    finished: boolean("finished").notNull().default(false),
    released: boolean("released").notNull().default(false),
    counted: boolean("counted").notNull().default(false),
  },
  (table) => [
    primaryKey({
      name: "workflow_run_nodes_pkey",
      columns: [table.runId, table.nodeId],
    }),
  ]
)
```

Add to `workflowRuns` columns (next to `triggerRunId`):

```ts
    /** Waitpoint the orchestrator sleeps on in ready mode. */
    doneTokenId: text("done_token_id"),
    /** Planned nodes not yet finished, in ready mode. The run ends at 0. */
    nodesRemaining: integer("nodes_remaining"),
```

- [ ] **Step 2: Generate the migration**

Run: `pnpm db:generate`
Expected: a new `drizzle/0005_*.sql` containing `CREATE TABLE "workflow_run_nodes"` and two `ALTER TABLE "workflow_runs" ADD COLUMN`. Open it and confirm it touches nothing else (in particular nothing on `workflow_node_runs` partitions).

- [ ] **Step 3: Apply to the dev branch**

Run: `pnpm db:migrate`
Expected: success against `DATABASE_URL_UNPOOLED` (dev branch `dev-drizzle-setup`).

- [ ] **Step 4: Verify**

Run: `pnpm typecheck`
Expected: exit 0.

- [ ] **Step 5: Commit**

```bash
git add lib/db/schema.ts drizzle/
git commit -m "feat(flows): add per-run scheduling table for ready dispatch"
```

---

### Task 2: Pure readiness module

**Files:**
- Create: `features/flows/execution/readiness.ts`
- (Test site when tests are allowed: `features/flows/execution/readiness.test.ts`)

**Interfaces:**
- Consumes: `ExecutionPlan`, `PlannedNode` from `./plan`; `FlowEdge` from `./graph`.
- Produces:
  - `type Readiness = { parents: Map<string, string[]>; successors: Map<string, string[]>; roots: string[] }`
  - `function buildReadiness(plan: ExecutionPlan): Readiness`
  - `function incomingEdges(plan: ExecutionPlan, nodeId: string): FlowEdge[]`

Parents are **distinct source nodes** of a node's incoming edges among planned nodes — two wires from the same parent count once (agreed in the design discussion).

- [ ] **Step 1: Implement**

```ts
/**
 * Who waits on whom, derived once from a plan.
 *
 * A node is ready when every distinct parent has finished. Distinct, because
 * two wires from one node into two ports of another are one dependency: the
 * child waits for the parent, not for each wire. `plan.edges` already holds
 * only edges between planned nodes, so nothing outside the plan can hold a
 * node back.
 */

import type { FlowEdge } from "./graph"
import type { ExecutionPlan } from "./plan"

export type Readiness = {
  parents: Map<string, string[]>
  successors: Map<string, string[]>
  /** Nodes with no parents, in plan order. Started by the orchestrator. */
  roots: string[]
}

export function buildReadiness(plan: ExecutionPlan): Readiness {
  const parents = new Map<string, Set<string>>()
  const successors = new Map<string, Set<string>>()
  for (const node of plan.nodes) {
    parents.set(node.id, new Set())
    successors.set(node.id, new Set())
  }

  for (const edge of plan.edges) {
    if (edge.source === edge.target) continue
    parents.get(edge.target)?.add(edge.source)
    successors.get(edge.source)?.add(edge.target)
  }

  const toLists = (map: Map<string, Set<string>>) =>
    new Map([...map].map(([id, set]) => [id, [...set]]))

  return {
    parents: toLists(parents),
    successors: toLists(successors),
    roots: plan.nodes
      .filter((node) => parents.get(node.id)!.size === 0)
      .map((node) => node.id),
  }
}

export function incomingEdges(plan: ExecutionPlan, nodeId: string): FlowEdge[] {
  return plan.edges.filter((edge) => edge.target === nodeId)
}
```

- [ ] **Step 2: Verify by script** (replace with a Vitest test when allowed: diamond `A→B, A→C, B→D, C→D` gives `parents(D)=[B,C]`, `roots=[A]`; double wire `A→B` on two ports gives `parents(B)=[A]`)

Run: `pnpm typecheck`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add features/flows/execution/readiness.ts
git commit -m "feat(flows): derive node readiness from an execution plan"
```

---

### Task 3: Scheduling repository

**Files:**
- Create: `features/flows/execution/schedule-repository.ts`
- (Test site when allowed: an integration script against the dev branch, see Step 3)

**Interfaces:**
- Consumes: `workflowRunNodes`, `workflowRuns` from `@/lib/db/schema`; `db` from `@/lib/db`; `Readiness` from Task 2.
- Produces:
  - `seedSchedule(runId: string, readiness: Readiness): Promise<void>` — one row per node with `pending_parents = parents.length`; sets `workflow_runs.nodes_remaining`.
  - `setItemsTotal(runId: string, nodeId: string, total: number, isFanOut: boolean)` — returns the update *statement*, conditioned on `items_total is null` so a retry can never re-size and wipe `item_outputs`; Task 5 batches it with the trace seeds.
  - `recordItem(args: { runId: string; nodeId: string; itemIndex?: number; outputs: Record<string, unknown> }): Promise<{ nodeFinished: boolean }>` — stores the item's output and counts it **only if that slot was empty** (a retried item is not counted twice); flips `finished` when all items are in. Returns the node's `finished` state *after* the write, not "did I flip it", so a retry of the last item still proceeds.
  - `releaseSuccessors(runId: string, nodeId: string, successorIds: string[]): Promise<string[]>` — in one transaction: decrement successors and set `released = true`, both conditional on `released = false`. Then returns every successor with `pending_parents = 0` and `claimed = false` (so a retry re-reports successors the crashed attempt released but never started).
  - `claimNodesStatement(runId: string, nodeIds: string[])` — flips `claimed` false→true, `RETURNING node_id`: the ids this call claimed.
  - `listClaimedUndispatched(runId: string, nodeIds: string[], since: Date): Promise<{ unseeded: string[]; untriggered: Map<string, string[]> }>` — claimed nodes with no trace rows yet, and claimed nodes whose trace rows (ids listed) have no `trigger_run_id`.
  - `countNode(runId: string, nodeId: string): Promise<{ runFinished: boolean }>` — in one transaction: decrement `nodes_remaining` and set `counted = true`, both conditional on `counted = false`; then returns `nodes_remaining = 0` (true on a retry too, so the token still gets completed).
  - `loadOutputs(runId: string, nodeIds: string[]): Promise<Map<string, { outputs: unknown; itemOutputs: unknown }>>`
  - `setDoneToken(runId: string, tokenId: string): Promise<void>` / `getDoneToken(runId: string): Promise<string | null>`
  - `clearSchedule(runId: string): Promise<void>`

Every "exactly once" guarantee comes from a single `UPDATE … RETURNING` whose `WHERE` only matches the transition. Postgres row locks serialize concurrent finishers, so exactly one of them observes the edge. Do **not** read-then-write.

- [ ] **Step 1: Implement**

```ts
import { and, eq, inArray, isNull, sql } from "drizzle-orm"

import { db } from "@/lib/db"
import { workflowRunNodes, workflowRuns } from "@/lib/db/schema"

import type { Readiness } from "./readiness"

export async function seedSchedule(
  runId: string,
  readiness: Readiness
): Promise<void> {
  const rows = [...readiness.parents].map(([nodeId, parents]) => ({
    runId,
    nodeId,
    pendingParents: parents.length,
  }))
  await db.batch([
    db.insert(workflowRunNodes).values(rows),
    db
      .update(workflowRuns)
      .set({ nodesRemaining: rows.length })
      .where(eq(workflowRuns.id, runId)),
  ])
}

export function setItemsTotal(
  runId: string,
  nodeId: string,
  total: number,
  isFanOut: boolean
) {
  return db
    .update(workflowRunNodes)
    .set({
      itemsTotal: total,
      // Pre-sized for a fan-out (even of one item) so concurrent items can each
      // write their own slot with `jsonb_set`.
      itemOutputs: isFanOut
        ? sql`to_jsonb(array_fill(null::jsonb, array[${total}]))`
        : null,
    })
    .where(
      and(
        eq(workflowRunNodes.runId, runId),
        eq(workflowRunNodes.nodeId, nodeId),
        // Sized once. A retry must never re-size and wipe recorded items.
        isNull(workflowRunNodes.itemsTotal)
      )
    )
}

/**
 * Stores one item's output and reports whether the node is now complete.
 *
 * Counting is conditional on the slot being empty, so a retried item that
 * already wrote does not count twice. The return value is the node's state
 * after the write rather than "this call completed it": a retry of the last
 * item must still see `true` and carry on to release, which is itself guarded.
 */
export async function recordItem(args: {
  runId: string
  nodeId: string
  itemIndex?: number
  outputs: Record<string, unknown>
}): Promise<{ nodeFinished: boolean }> {
  const value = JSON.stringify(args.outputs)
  const where = sql`run_id = ${args.runId} and node_id = ${args.nodeId}`

  const write =
    args.itemIndex === undefined
      ? sql`update workflow_run_nodes
              set outputs = ${value}::jsonb, items_done = items_done + 1
            where ${where} and outputs is null`
      : sql`update workflow_run_nodes
              set item_outputs = jsonb_set(item_outputs, array[${String(args.itemIndex)}], ${value}::jsonb),
                  items_done = items_done + 1
            where ${where}
              and jsonb_typeof(item_outputs -> ${args.itemIndex}) = 'null'`

  const flip = sql`update workflow_run_nodes
                      set finished = true
                    where ${where} and items_done >= coalesce(items_total, 1)
                returning node_id`

  // One batch is one transaction under neon-http.
  const [, flipped] = await db.batch([db.execute(write), db.execute(flip)])
  return { nodeFinished: flipped.rows.length > 0 }
}

/**
 * Decrements every successor once per parent, however often it is retried.
 *
 * The decrement and the `released` flag commit together, both conditional on
 * `released = false`, so a crash leaves either both or neither. The ready list
 * is read afterwards and includes successors at 0 that nobody has claimed yet,
 * which is what lets a retry finish the job a crashed attempt started.
 */
export async function releaseSuccessors(
  runId: string,
  nodeId: string,
  successorIds: string[]
): Promise<string[]> {
  if (successorIds.length > 0) {
    const notYet = sql`exists (select 1 from workflow_run_nodes
                                where run_id = ${runId} and node_id = ${nodeId}
                                  and released = false)`
    await db.batch([
      db
        .update(workflowRunNodes)
        .set({ pendingParents: sql`${workflowRunNodes.pendingParents} - 1` })
        .where(
          and(
            eq(workflowRunNodes.runId, runId),
            inArray(workflowRunNodes.nodeId, successorIds),
            notYet
          )
        ),
      db
        .update(workflowRunNodes)
        .set({ released: true })
        .where(
          and(eq(workflowRunNodes.runId, runId), eq(workflowRunNodes.nodeId, nodeId))
        ),
    ])
  }

  if (successorIds.length === 0) return []
  const ready = await db
    .select({ nodeId: workflowRunNodes.nodeId })
    .from(workflowRunNodes)
    .where(
      and(
        eq(workflowRunNodes.runId, runId),
        inArray(workflowRunNodes.nodeId, successorIds),
        eq(workflowRunNodes.pendingParents, 0),
        eq(workflowRunNodes.claimed, false)
      )
    )
  return ready.map((row) => row.nodeId)
}

/** Claims ready nodes for dispatch. Exactly one caller gets each node back. */
export function claimNodesStatement(runId: string, nodeIds: string[]) {
  return db
    .update(workflowRunNodes)
    .set({ claimed: true })
    .where(
      and(
        eq(workflowRunNodes.runId, runId),
        inArray(workflowRunNodes.nodeId, nodeIds),
        eq(workflowRunNodes.claimed, false)
      )
    )
    .returning({ nodeId: workflowRunNodes.nodeId })
}

/**
 * Counts a finished node against the run, once.
 *
 * Returns whether the run is finished after this call, not whether this call
 * finished it, so a retry of the last node still completes the token —
 * completing an already-completed token is caught and ignored by the caller.
 */
export async function countNode(
  runId: string,
  nodeId: string
): Promise<{ runFinished: boolean }> {
  const notYet = sql`exists (select 1 from workflow_run_nodes
                              where run_id = ${runId} and node_id = ${nodeId}
                                and counted = false)`
  await db.batch([
    db
      .update(workflowRuns)
      .set({ nodesRemaining: sql`${workflowRuns.nodesRemaining} - 1` })
      .where(and(eq(workflowRuns.id, runId), notYet)),
    db
      .update(workflowRunNodes)
      .set({ counted: true })
      .where(
        and(eq(workflowRunNodes.runId, runId), eq(workflowRunNodes.nodeId, nodeId))
      ),
  ])
  const [row] = await db
    .select({ remaining: workflowRuns.nodesRemaining })
    .from(workflowRuns)
    .where(eq(workflowRuns.id, runId))
  return { runFinished: row?.remaining === 0 }
}

export async function loadOutputs(runId: string, nodeIds: string[]) {
  if (nodeIds.length === 0) return new Map()
  const rows = await db
    .select({
      nodeId: workflowRunNodes.nodeId,
      outputs: workflowRunNodes.outputs,
      itemOutputs: workflowRunNodes.itemOutputs,
    })
    .from(workflowRunNodes)
    .where(
      and(
        eq(workflowRunNodes.runId, runId),
        inArray(workflowRunNodes.nodeId, nodeIds)
      )
    )
  return new Map(rows.map((row) => [row.nodeId, row]))
}

export async function setDoneToken(runId: string, tokenId: string) {
  await db
    .update(workflowRuns)
    .set({ doneTokenId: tokenId })
    .where(eq(workflowRuns.id, runId))
}

export async function getDoneToken(runId: string): Promise<string | null> {
  const [row] = await db
    .select({ token: workflowRuns.doneTokenId })
    .from(workflowRuns)
    .where(eq(workflowRuns.id, runId))
  return row?.token ?? null
}

export async function clearSchedule(runId: string): Promise<void> {
  await db.delete(workflowRunNodes).where(eq(workflowRunNodes.runId, runId))
}
```

Check while implementing: the exact result shape of `db.execute` under `neon-http` (`.rows`) and that `db.batch` accepts `db.execute(...)` entries — read `node_modules/drizzle-orm/neon-http/session.d.ts`. Adjust the two raw statements to the builder form if `execute` is not batchable.

- [ ] **Step 2: Typecheck**

Run: `pnpm typecheck`
Expected: exit 0.

- [ ] **Step 3: Race check against the dev branch** (becomes an integration test when allowed)

Write a throwaway script outside the repo's test globs that: inserts a `workflow_runs` row, seeds a diamond, then fires `releaseSuccessors(run, "B", ["D"])` and `releaseSuccessors(run, "C", ["D"])` **concurrently** with `Promise.all` 50 times on fresh seeds. Expected: D ends at `pending_parents = 0` every trial and at least one call returns `["D"]` (both may — the `claimed` flag, not this call, decides who dispatches). Same for `recordItem` with `items_total = 10`: fire the 10 items concurrently, then item 3 again. Expected: `items_done = 10` (the repeat is not counted), `finished = true`, and every call that ran after the 10th write returned `nodeFinished: true`. Delete the rows and the script afterwards.

- [ ] **Step 4: Commit**

```bash
git add features/flows/execution/schedule-repository.ts
git commit -m "feat(flows): atomic scheduling repository for ready dispatch"
```

**End of PR 1.** Run `pnpm lint && pnpm test && pnpm build`, open PR "feat(flows): scheduling primitives for ready dispatch".

---

### Task 4: Shared local helpers and plan cache

**Files:**
- Create: `features/flows/execution/local.ts` (move `runLocally`, `collectResponse` from `trigger/workflow-run.ts:688-761` verbatim, add `export`)
- Create: `features/flows/execution/plan-cache.ts`
- Modify: `trigger/workflow-run.ts` (import the two helpers instead of defining them)
- Modify: `features/flows/nodes/registries/execution.ts:134-142`

**Interfaces:**
- Produces:
  - `runLocally(node: PlannedNode, values: Record<PortId, PortValue>, input: Record<string, PortValue> | undefined): Record<PortId, PortValue>` — **signature change:** takes `input` instead of the whole `WorkflowRunPayload` so it no longer imports from `trigger/`.
  - `collectResponse(nodes, incomingByNode, outputs)` unchanged.
  - `getPlan(graphHash: string): Promise<{ plan: ExecutionPlan; readiness: Readiness }>`
  - `NodeExecutionInput.context` gains `graphHash: string` and `runCreatedAt: string`.

- [ ] **Step 1: Move the helpers**, update the one call site in `runLevel` to `runLocally(entry.node, entry.values, payload.input)`.

- [ ] **Step 2: Plan cache**

```ts
/**
 * Plans a frozen graph once per worker process.
 *
 * Every node task of a run needs the plan to find its successors. The graph is
 * addressed by content hash and never changes, so the memo cannot go stale.
 */
import "@/features/flows/nodes/definitions"

import { buildReadiness, type Readiness } from "./readiness"
import { planExecution, type ExecutionPlan } from "./plan"
import { toPlannableGraph } from "./snapshot"
import { getGraphSnapshot } from "./trace-repository"

const cache = new Map<string, Promise<{ plan: ExecutionPlan; readiness: Readiness }>>()

export function getPlan(graphHash: string) {
  let entry = cache.get(graphHash)
  if (!entry) {
    entry = (async () => {
      const graph = await getGraphSnapshot(graphHash)
      if (!graph) throw new Error(`No graph snapshot for hash ${graphHash}`)
      // Stored snapshots are flat; the planner reads `data`.
      const plan = planExecution(toPlannableGraph(graph))
      return { plan, readiness: buildReadiness(plan) }
    })()
    // A failed load must not poison the cache for the next attempt.
    entry.catch(() => cache.delete(graphHash))
    cache.set(graphHash, entry)
  }
  return entry
}
```

The `definitions` import matters: node types register on import, and without it `planExecution` reports every node as `unknown-type` (seen while checking a live workflow).

- [ ] **Step 3: Add context fields** to `NodeExecutionInput.context`:

```ts
    /** The frozen graph this run executes, for successor lookup. */
    graphHash: string
    /** The run row's `created_at`, ISO; bounds trace queries to its partitions. */
    runCreatedAt: string
```

and pass them where `trigger/workflow-run.ts` builds `context` (`graphHash: payload.graphHash, runCreatedAt: payload.runCreatedAt`).

- [ ] **Step 4: Verify** — `pnpm typecheck && pnpm test` (existing 38 tests must still pass; the level path is behavior-identical).

- [ ] **Step 5: Commit**

```bash
git add features/flows/execution/local.ts features/flows/execution/plan-cache.ts features/flows/nodes/registries/execution.ts trigger/workflow-run.ts
git commit -m "refactor(flows): share local node helpers and cache plans per worker"
```

---

### Task 5: The advance module

**Files:**
- Create: `features/flows/execution/advance.ts`

**Interfaces:**
- Consumes: Tasks 2–4; `resolveInputs`, `planDispatch`, `collectFanOut`, `outputDestinations` from `./values`; `insertNodeRuns`, `updateNodeRuns`, `traceKey` from `./trace-repository`; `queueFor` from `./queues`; `nodeRunTags` from `./tags`; `batch`, `idempotencyKeys`, `metadata`, `wait` from `@trigger.dev/sdk`.
- Produces:
  - `type RunContext = { runId: string; orgId: string; userId: string; workflowId: string; graphHash: string; runCreatedAt: string; input?: Record<string, PortValue> }`
  - `startReadyNodes(ctx: RunContext, nodeIds: string[]): Promise<void>`
  - `completeNode(ctx: RunContext, args: { nodeId: string; itemIndex?: number; outputs: Record<PortId, PortValue> }): Promise<void>`
  - `failRun(ctx: RunContext, message: string): Promise<void>`

Behavior:

`startReadyNodes(ctx, ids)`:
1. Return early if the run is no longer live (`select status from workflow_runs`) — a failed or canceled run stops spawning work.
2. `loadOutputs` for every parent of every id; build an `OutputsByNode` map where a fan-out parent's value is `collectFanOut(parent.resolved, itemOutputs)` and a single parent's is `outputs`.
3. Per node: `resolveInputs(planned, incomingEdges(plan, id), outputs)`; on `issues` → `failRun` with `${label}: ${issue.message}` and stop. Then `planDispatch`; enforce `MAX_FAN_OUT_ITEMS`.
4. **Claim:** run `claimNodesStatement(runId, ids)` on its own — one atomic `UPDATE … RETURNING`. Only the ids it returns proceed; any other caller racing for the same node gets nothing back.
5. **Seed** the claimed nodes in one `db.batch`: their `setItemsTotal` statements plus their trace-row inserts. Expose a statement builder from `trace-repository.ts` for this (split `insertNodeRuns` into `nodeRunInsertStatements(seeds)` + the existing wrapper).
   **Recovery** for a crash between claim, seed and trigger: `listClaimedUndispatched(runId, ids, since)` returns ids that are claimed but have no trace rows (seed them now) or trace rows without `trigger_run_id` (go straight to step 7 with the existing row ids). Re-triggering is safe because of the idempotency keys.
6. Passthrough (`runtime !== "task"`) → `runLocally(node, values, ctx.input)`, mark its trace row succeeded, `completeNode(ctx, { nodeId, outputs })` (recursion bounded by graph depth ≤ 200). Empty fan-out → trace row `skipped`, `completeNode` with `collectFanOut(node.resolved, [])`.
7. Task nodes → **one** `batch.trigger` (no wait) with every item of every claimed task node: payload as today plus `context.graphHash/runCreatedAt` and `mode: "ready"`; options `{ tags, queue, concurrencyKey, idempotencyKey: await idempotencyKeys.create(`${runId}:${nodeId}:${itemIndex ?? "-"}`, { scope: "global" }) }`. Wrap in `withBatchBackoff` (moved from `trigger/workflow-run.ts` into this module and exported). Then write each returned run id onto its trace row (`updateNodeRuns` with `triggerRunId`, state `running`) — that write is what step 5 keys recovery on.
8. `metadata.root.set(`step:${nodeId}`, { state: "running" })` per dispatched node. (Inside the orchestrator `metadata.root` is the run itself, so the same call works from both callers — verify in Task 9.)

`completeNode(ctx, { nodeId, itemIndex, outputs })` — every stage is safe to repeat, so a node task retried after a crash anywhere in here simply runs it again:
1. `recordItem(...)`; if `!nodeFinished` → return (other items still running).
2. `metadata.root.set(`step:${nodeId}`, { state: "succeeded" })`.
3. `ready = await releaseSuccessors(runId, nodeId, readiness.successors.get(nodeId) ?? [])`.
4. `if (ready.length) await startReadyNodes(ctx, ready)`.
5. `const { runFinished } = await countNode(runId, nodeId)`; if finished → `wait.completeToken(await getDoneToken(runId), { ok: true })`, catching "already completed".

Order matters: a node is counted against the run only after its successors are released *and* started. So `nodes_remaining` cannot reach 0 while any released successor is still undispatched — the last node to be counted is always a sink (the Response node).

`failRun(ctx, message)`: `finishRun({ status: "failed", error: message })`, then `wait.completeToken(token, { ok: false, error: message })`. Idempotent: `finishRun` is guarded to live rows; completing an already-completed token is caught and ignored.

- [ ] **Step 1: Implement** `advance.ts` per the above, reusing the exact trace-row field handling from `runLevel` (`trigger/workflow-run.ts:340-560`) for seeds and updates so the drawer shows identical rows.
- [ ] **Step 2:** `pnpm typecheck` → exit 0.
- [ ] **Step 3: Commit**

```bash
git add features/flows/execution/advance.ts trigger/workflow-run.ts
git commit -m "feat(flows): advance a run from finished nodes to ready successors"
```

---

### Task 6: Node tasks complete themselves; orchestrator ready mode

**Files:**
- Modify: `trigger/nodes/node-task.ts`
- Modify: `trigger/workflow-run.ts`
- Modify: `configs/env.ts` (add `WORKFLOW_EXECUTION_MODE`, default `"levels"`)

**Interfaces:**
- Consumes: `completeNode`, `failRun`, `startReadyNodes`, `RunContext` (Task 5); `getPlan` (Task 4); repository (Task 3).

Node task (`defineNodeTask` `run`), ready mode only (`payload.context.mode === "ready"`; add `mode?: "levels" | "ready"` to the payload so a levels-mode child behaves exactly as today):

```ts
// Resume: a previous attempt already produced and recorded this result, and
// only the completion step failed. Re-running the executor would bill twice.
const existing = await findNodeRunOutputs(payload.nodeRunId, since) // trace row, state 'succeeded'
const output = existing ?? (await executor.execute(payload))

if (!existing) {
  await updateNodeRuns([{ id: payload.nodeRunId, state: "succeeded", triggerRunId: ctx.run.id,
    outputs: output.outputs, costUsd: output.costUsd, finishedAt: new Date() }], since)
}
await completeNode(runCtx, { nodeId, itemIndex: context.itemIndex, outputs: output.outputs })
return output
```

Add `findNodeRunOutputs(id, since)` to `trace-repository.ts` (select `outputs` where `id` and `state = 'succeeded'`). The trace copy is truncated, so for the resume path read the untruncated value from `workflow_run_nodes` (`loadOutputs`) instead and only use the trace row as the "already succeeded" flag.

`onFailure` on the node task (fires after the final attempt): `failRun(runCtx, `${label}: ${error.message}`)`. Errors here are ignored by the platform, so the token's timeout and `maintenance.stale-runs` are the backstops.

Orchestrator, ready mode:

```ts
const { plan, readiness } = await getPlan(graphHash)   // after the runnable check
await seedSchedule(runId, readiness)
const token = await wait.createToken({ timeout: "1h", idempotencyKey: runId })
await setDoneToken(runId, token.id)
await startReadyNodes(runCtx, readiness.roots)
const result = await wait.forToken<{ ok: boolean; error?: string }>(token)
// collect: loadOutputs for the terminal's parents → collectResponse → finishRun(succeeded)
// failure: result.ok === false → run already marked failed by failRun; just flush metadata
await clearSchedule(runId)
```

`timeout: "1h"` matches `maxDuration: 3_600`; confirm in `docs/wait-for-token.mdx` that a 1h timeout is accepted on the current plan. Seed all `steps` metadata exactly as today before starting roots, so the canvas paints every node immediately.

- [ ] **Step 1:** implement env flag, node-task ready path, orchestrator ready branch (the `levels` branch is the current loop, untouched).
- [ ] **Step 2:** `pnpm typecheck && pnpm lint && pnpm test` → all pass.
- [ ] **Step 3: Manual run, ready mode** — set `WORKFLOW_EXECUTION_MODE=ready` in `.env.local` and the Trigger.dev dev env, `pnpm dev` + `npx trigger.dev dev`, run the live `Request → LLM → Response` workflow. Expected: run succeeds; `workflow_run_nodes` rows for the run are gone afterwards; trace rows identical in shape to a levels run.
- [ ] **Step 4: Commit**

```bash
git add trigger/ features/flows/execution/ configs/env.ts
git commit -m "feat(flows): ready-dispatch execution behind WORKFLOW_EXECUTION_MODE"
```

**End of PR 2.** Default is still `levels`; open PR "feat(flows): ready-dispatch execution (flagged)".

---

### Task 7: Live per-node progress on the canvas

**Files:**
- Modify: `features/flows/execution/ui/run-provider.tsx:100-170`

In ready mode nodes finish on different workers and the orchestrator is asleep, so the seeded `steps` array is stale. Each node writes its own key (`step:<nodeId>`) via `metadata.root.set`, which cannot clobber another node's key.

- [ ] **Step 1:** In `useNodeRunStates`, after reading `step`, overlay `latest.metadata?.[`step:${step.nodeId}`]` (shape `{ state, error?, durationMs? }`) when present. Keep `progress:<nodeId>` handling as is.
- [ ] **Step 2:** `pnpm typecheck`; manual run in ready mode — nodes glow running/succeeded as each finishes, not per level.
- [ ] **Step 3: Commit** `feat(flows): paint per-node live state in ready mode`

---

### Task 8: Failure, cancellation, stale runs

**Files:**
- Modify: `trigger/maintenance/stale-runs.ts` (call `clearSchedule(row.id)` next to `stopPendingNodeRuns`)
- Modify: `features/flows/execution/advance.ts` (`failRun` cancels in-flight children)

- [ ] **Step 1:** In `failRun`, after marking the run failed, list live child runs by the run tag (`runs.list({ tag: tag("run", runId), status: ["QUEUED","EXECUTING","WAITING"] })` — confirm filter names in `docs/management/runs/list.mdx`) and `runs.cancel` each. Successors are already blocked by the live-run check in `startReadyNodes`.
- [ ] **Step 2:** Stale sweep clears scheduling rows.
- [ ] **Step 3: Manual checks:**
  - Diamond `Request → {LLM-A, LLM-B} → Merge → Response` with LLM-A given an invalid model id: run fails with LLM-A's message, Merge never starts, no rows left in `workflow_run_nodes`.
  - Cancel a run mid-flight from the dashboard: within one sweep the row is `canceled` and scheduling rows are gone.
- [ ] **Step 4: Commit** `feat(flows): fail fast and clean up in ready dispatch`

---

### Task 9: Verify the scheduling property, then flip the default

- [ ] **Step 1: Parallelism check.** Graph: `Request → LLM-A (long prompt, max_tokens high) → Response` and `Request → LLM-B (short) → LLM-C (short) → Response`. In ready mode, read `workflow_node_runs.started_at/finished_at`: **LLM-C.started_at < LLM-A.finished_at** (it did not wait for the level). In levels mode the same graph shows LLM-C starting after LLM-A finished.
- [ ] **Step 2: Dependency check.** For every edge `u → v` in the run: `v.started_at ≥ u.finished_at`. Query:

```sql
select e.src, e.dst
from (values ('<u>','<v>') /* each edge */) e(src, dst)
join workflow_node_runs a on a.node_id = e.src and a.run_id = '<run>'
join workflow_node_runs b on b.node_id = e.dst and b.run_id = '<run>'
where b.started_at < a.finished_at;
```

Expected: zero rows.
- [ ] **Step 3: Fan-out check.** A `map` node over 5 items feeding one consumer: consumer starts once, after the 5th item finishes, with a 5-element list.
- [ ] **Step 4: Close-the-tab check.** Start the diamond run, close the browser tab immediately, wait for it to finish (watch the Trigger.dev dashboard). Reopen the workflow: the run shows as succeeded with every node's state and the Response output, read from `workflow_runs` / `workflow_node_runs` and the run's final output. Repeat closing the tab mid-way through a fan-out.
- [ ] **Step 5:** Set the default of `WORKFLOW_EXECUTION_MODE` to `ready`. Leave `levels` selectable for one release, then delete `runLevel` in a follow-up PR.
- [ ] **Step 6:** `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, commit `feat(flows): make ready dispatch the default`.

**End of PR 3.**

---

## Risks to watch during execution

- **Run nesting:** successors are triggered from node tasks, so the run tree deepens with graph depth (≤ 200). No nesting limit is documented in `docs/limits.mdx`; confirm `metadata.root` still targets the orchestrator from a depth-3+ child during Task 9.
- **Trigger rate limits:** many small `batch.trigger` calls instead of one per level. `withBatchBackoff` covers refusals at create time; watch the free plan's 100-runs-per-10s refill on wide graphs.
- **Untruncated outputs in Postgres:** `workflow_run_nodes.outputs` can be large (LLM text, URLs). It is deleted at run end, but a stuck run holds it until the sweep — acceptable, bounded by `MAX_RUN_DISPATCHES`.
- **Crash mid-completion:** handled by the stage flags (`claimed/finished/released/counted`) plus idempotent dispatch — a retried node task re-runs `completeNode` and each stage happens exactly once. The one unguarded window is a node task that crashes *and exhausts its retries* inside `completeNode`; its `onFailure` fails the run, and the token timeout plus `maintenance.stale-runs` are the final backstops.
- **Stage-flag race check (Task 3 Step 3):** extend it to call `releaseSuccessors` twice for the same parent and assert the successor's counter dropped by exactly 1.

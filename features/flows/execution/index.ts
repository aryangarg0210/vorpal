/**
 * Public surface of the execution layer.
 *
 * Everything exported here is pure and dependency-free — it runs in a Server
 * Action, in a Trigger.dev worker, and in a test with no database. Two things
 * are deliberately *not* re-exported:
 *
 *   - `executors/`, which pulls in provider SDKs and is server-only.
 *   - `trace-repository`, `run-service` and `snapshot`, which reach for the
 *     database or `node:crypto`. Import those by path from server code, so a
 *     client component cannot pick them up by reaching for this barrel.
 */

export {
  indexIncoming,
  indexNodes,
  indexOutgoing,
  parseGraph,
  type DroppedEntry,
  type FlowEdge,
  type FlowNode,
  type ParsedGraph,
} from "./graph"

export {
  planExecution,
  type ExecutionPlan,
  type PlanIssue,
  type PlanIssueCode,
  type PlannedNode,
} from "./plan"

export {
  collectFanOut,
  outputDestinations,
  planDispatch,
  resolveInputs,
  type DispatchItem,
  type InputSource,
  type NodeDispatch,
  type OutputDestination,
  type OutputsByNode,
  type ResolvedInputs,
} from "./values"

export {
  queueDeclarationFor,
  queueFor,
  type QueueAssignment,
  type QueueContext,
  type QueueDeclaration,
} from "./queues"

export {
  buildTags,
  nodeRunTags,
  runSubscriptionTag,
  tag,
  workflowRunTags,
  workflowSubscriptionTag,
  TAG_PREFIX,
  type TagPrefix,
} from "./tags"

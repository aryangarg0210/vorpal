/**
 * The executor catalogue's load order.
 *
 * Implementations register themselves as a side effect of import, exactly the
 * way node definitions do, so a task importing this file once is what populates
 * the map. Adding a node's implementation is one new file plus one line here.
 *
 * Server-only. The definitions barrel is safe to import anywhere; this one
 * pulls in provider SDKs and must never reach a client bundle.
 */

import "./llm-chat"
import "./media"

export {
  ExecutorError,
  PermanentExecutorError,
  executorFor,
  registerExecutor,
  requireExecutor,
  type NodeExecutionInput,
  type NodeExecutionOutput,
  type NodeExecutor,
} from "./registry"

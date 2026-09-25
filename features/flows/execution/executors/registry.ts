/**
 * Where node implementations live.
 *
 * The other half of the inversion the node registry describes: a definition is
 * pure data and says *which* task runs it, and this map says *how*. Keeping the
 * two apart is what lets the canvas resolve, price and validate every node in
 * the catalogue without a provider SDK ever reaching the browser bundle.
 *
 * Nothing under `features/flows/ui` may import this file, and nothing in this
 * folder may be imported from a client component. The import graph is the only
 * thing enforcing that, which is why implementations are registered here by node
 * type rather than reached for by name from wherever they are needed.
 */

import type {
  NodeExecutionInput,
  NodeExecutionOutput,
  NodeExecutor,
} from "../../nodes/registries"

const executors = new Map<string, NodeExecutor>()

export class ExecutorError extends Error {
  constructor(
    readonly nodeType: string,
    message: string
  ) {
    super(message)
    this.name = "ExecutorError"
  }
}

/**
 * A failure that another attempt cannot fix.
 *
 * A prompt the model refuses, a token cap too small for the answer, a malformed
 * credential — retrying any of these produces the identical failure and bills
 * for it. The node task translates this into the platform's abort signal, which
 * is why the type lives here rather than in `trigger/`: an executor must stay
 * runnable outside a Trigger.dev worker.
 */
export class PermanentExecutorError extends ExecutorError {
  constructor(nodeType: string, message: string) {
    super(nodeType, message)
    this.name = "PermanentExecutorError"
  }
}

/**
 * Registers an implementation.
 *
 * Re-registering the identical object is a no-op for the same reason the node
 * registry allows it: Next re-evaluates modules on hot reload, and a module
 * that threw on its second import would break every reload in the editor. Two
 * *different* implementations claiming one type is a real mistake and throws.
 */
export function registerExecutor(executor: NodeExecutor): void {
  const existing = executors.get(executor.type)
  if (existing && existing !== executor) {
    throw new ExecutorError(
      executor.type,
      `Two different executors are registered for "${executor.type}".`
    )
  }
  executors.set(executor.type, executor)
}

export function executorFor(nodeType: string): NodeExecutor | undefined {
  return executors.get(nodeType)
}

/**
 * For call sites that cannot proceed without one.
 *
 * A definition declaring `runtime: "task"` with no registered executor is a
 * deployment mistake — the definition shipped and the implementation did not —
 * so this throws rather than returning a value the caller would have to invent
 * behaviour around inside a paid run.
 */
export function requireExecutor(nodeType: string): NodeExecutor {
  const executor = executors.get(nodeType)
  if (!executor) {
    throw new ExecutorError(
      nodeType,
      `No executor is registered for "${nodeType}".`
    )
  }
  return executor
}

export type { NodeExecutionInput, NodeExecutionOutput, NodeExecutor }

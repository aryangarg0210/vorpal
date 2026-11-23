/**
 * What each node received and produced in one run, read off its stored trace.
 *
 * The canvas needs this to show a model's reply on the node that produced it
 * and the prompt a wired port was fed. Neither travels on the realtime socket:
 * run metadata is capped at 256KB and re-sent on every change, so the steps it
 * carries are state only, and the values live in `workflow_node_runs`.
 *
 * Pure, so it is tested on its own and safe to import from the browser.
 */

import type { RunTrace, RunTraceStep } from "./history/types"

/**
 * Which trace row a value came from, so a value the trace truncated can be
 * fetched in full from the run that produced it.
 */
export type NodeValueSource = { runId: string; nodeRunId: string }

export type NodeRunValues = {
  /** Port id → the value the node ran with. Wired ports carry upstream's. */
  inputs: Readonly<Record<string, unknown>>
  /**
   * Port id → the value produced. A node that fanned out has a list per port,
   * one entry per item in item order, matching what flowed downstream.
   */
  outputs: Readonly<Record<string, unknown>>
  /** Rows to fetch an input from, by port. */
  inputSources: Readonly<Record<string, NodeValueSource>>
  /**
   * Rows to fetch an output from, by port. A list for a fan-out, aligned with
   * the entries of the output's list.
   */
  outputSources: Readonly<Record<string, readonly NodeValueSource[]>>
  fannedOut: boolean
}

export function nodeValuesOf(
  trace: RunTrace
): ReadonlyMap<string, NodeRunValues> {
  const values = new Map<string, NodeRunValues>()
  for (const step of trace.steps) {
    const entry = valuesOfStep(trace.run.id, step)
    if (entry) values.set(step.nodeId, entry)
  }
  return values
}

function valuesOfStep(
  runId: string,
  step: RunTraceStep
): NodeRunValues | undefined {
  if (step.executions.length === 0) return undefined

  // One row per item, its attempt counter bumped on retry rather than a row
  // added, so item order is the only ordering there is.
  const executions = [...step.executions].sort(
    (a, b) => (a.itemIndex ?? 0) - (b.itemIndex ?? 0)
  )
  const fannedOut = executions.some((execution) => execution.itemIndex != null)

  // Inputs are written once per node, on the first item's row: repeating the
  // broadcast values on every row of a fan-out would multiply the trace.
  const first =
    executions.find((execution) => execution.inputs) ?? executions[0]
  const inputs = first.inputs ?? {}
  const inputSources: Record<string, NodeValueSource> = {}
  for (const portId of Object.keys(inputs)) {
    inputSources[portId] = { runId, nodeRunId: first.id }
  }

  const outputs: Record<string, unknown> = {}
  const outputSources: Record<string, NodeValueSource[]> = {}
  const portIds = new Set(
    executions.flatMap((execution) => Object.keys(execution.outputs ?? {}))
  )
  for (const portId of portIds) {
    const sources = executions.map((execution) => ({
      runId,
      nodeRunId: execution.id,
    }))
    outputSources[portId] = sources
    outputs[portId] = fannedOut
      ? executions.map((execution) => execution.outputs?.[portId] ?? null)
      : executions[0].outputs?.[portId]
  }

  return { inputs, outputs, inputSources, outputSources, fannedOut }
}

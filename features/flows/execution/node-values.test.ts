import { describe, expect, it } from "vitest"

import type { NodeExecution, RunTrace, RunTraceStep } from "./history/types"
import { nodeValuesOf } from "./node-values"

function execution(overrides: Partial<NodeExecution>): NodeExecution {
  return {
    id: "row",
    state: "succeeded",
    itemIndex: null,
    itemCount: null,
    attempt: 1,
    error: null,
    costUsdMicros: null,
    durationMs: null,
    startedAt: null,
    finishedAt: null,
    triggerRunId: null,
    inputs: null,
    outputs: null,
    ...overrides,
  } as NodeExecution
}

function step(nodeId: string, executions: NodeExecution[]): RunTraceStep {
  return {
    nodeId,
    nodeType: "llm.chat",
    label: nodeId,
    level: 1,
    portLabels: {},
    executions,
  }
}

function trace(steps: RunTraceStep[]): RunTrace {
  return { run: { id: "run-1" } as RunTrace["run"], steps }
}

describe("nodeValuesOf", () => {
  it("reads a single execution's inputs and outputs", () => {
    const values = nodeValuesOf(
      trace([
        step("llm", [
          execution({
            id: "a",
            inputs: { prompt: "Hi" },
            outputs: { response: "Hello" },
          }),
        ]),
      ])
    ).get("llm")

    expect(values?.inputs).toEqual({ prompt: "Hi" })
    expect(values?.outputs).toEqual({ response: "Hello" })
    expect(values?.fannedOut).toBe(false)
    expect(values?.inputSources.prompt).toEqual({
      runId: "run-1",
      nodeRunId: "a",
    })
    expect(values?.outputSources.response).toEqual([
      { runId: "run-1", nodeRunId: "a" },
    ])
  })

  it("collects a fan-out into lists in item order", () => {
    const values = nodeValuesOf(
      trace([
        step("llm", [
          execution({
            id: "b",
            itemIndex: 1,
            itemCount: 2,
            outputs: { response: "second" },
          }),
          execution({
            id: "a",
            itemIndex: 0,
            itemCount: 2,
            inputs: { prompt: "Describe" },
            outputs: { response: "first" },
          }),
        ]),
      ])
    ).get("llm")

    expect(values?.fannedOut).toBe(true)
    expect(values?.outputs.response).toEqual(["first", "second"])
    expect(values?.outputSources.response.map((s) => s.nodeRunId)).toEqual([
      "a",
      "b",
    ])
    expect(values?.inputs).toEqual({ prompt: "Describe" })
  })

  it("keeps a failed item's slot as null so positions still line up", () => {
    const values = nodeValuesOf(
      trace([
        step("llm", [
          execution({ id: "a", itemIndex: 0, outputs: { response: "ok" } }),
          execution({ id: "b", itemIndex: 1, state: "failed" }),
        ]),
      ])
    ).get("llm")

    expect(values?.outputs.response).toEqual(["ok", null])
  })

  it("keeps truncation markers so the canvas can fetch the full value", () => {
    const marker = { __truncated: true, bytes: 30_000 }
    const values = nodeValuesOf(
      trace([step("llm", [execution({ outputs: { response: marker } })])])
    ).get("llm")

    expect(values?.outputs.response).toEqual(marker)
  })

  it("skips nodes that never executed", () => {
    expect(nodeValuesOf(trace([step("llm", [])])).has("llm")).toBe(false)
  })
})

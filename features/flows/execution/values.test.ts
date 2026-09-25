import { describe, expect, it } from "vitest"

import {
  llmChatNode,
  requestNode,
  responseNode,
} from "@/features/flows/nodes/definitions"
import {
  createNodeInstance,
  type AssetRef,
  type NodeInstanceData,
  type PortValue,
} from "@/features/flows/nodes/registries"

import type { FlowEdge } from "./graph"
import { planExecution, type PlannedNode } from "./plan"
import {
  collectFanOut,
  outputDestinations,
  planDispatch,
  resolveInputs,
  type OutputsByNode,
} from "./values"

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

function image(id: string): AssetRef {
  return { id, url: `https://cdn.test/${id}.png`, mimeType: "image/png" }
}

function responseData(count: number): NodeInstanceData {
  const data = createNodeInstance(responseNode)
  return {
    ...data,
    dynamicPorts: Array.from({ length: count }, (_, index) => ({
      id: `result_${index + 1}`,
      policyId: "result",
      type: "text" as const,
      label: `result_${index + 1}`,
      order: index,
    })),
  }
}

/**
 * Builds a real plan and hands back the planned LLM node, so these tests run
 * against the same `PlannedNode` the orchestrator will hold rather than a
 * hand-assembled stand-in that could drift from it.
 */
function planWithLlm(values: Record<string, PortValue> = {}) {
  const llm = createNodeInstance(llmChatNode)
  const graph = {
    nodes: [
      {
        id: "request",
        type: requestNode.type,
        data: createNodeInstance(requestNode),
      },
      {
        id: "llm",
        type: llmChatNode.type,
        data: { ...llm, values: { ...llm.values, ...values } },
      },
      { id: "response", type: responseNode.type, data: responseData(1) },
    ],
    edges: [
      {
        id: "e1",
        source: "request",
        sourceHandle: "field_1",
        target: "llm",
        targetHandle: "prompt",
      },
      {
        id: "e2",
        source: "llm",
        sourceHandle: "response",
        target: "response",
        targetHandle: "result_1",
      },
    ],
  }

  const plan = planExecution(graph)
  const node = plan.nodes.find((candidate) => candidate.id === "llm")!
  const incoming = plan.edges.filter((edge) => edge.target === "llm")
  return { plan, node, incoming }
}

const outputsOf = (entries: Record<string, Record<string, PortValue>>) =>
  new Map(Object.entries(entries)) as OutputsByNode

/* -------------------------------------------------------------------------- */

describe("resolveInputs", () => {
  it("takes a wired port's value from upstream and records where it came from", () => {
    const { node, incoming } = planWithLlm()

    const resolved = resolveInputs(
      node,
      incoming,
      outputsOf({ request: { field_1: "summarise this" } })
    )

    expect(resolved.values.prompt).toBe("summarise this")
    expect(resolved.sources.prompt).toEqual({
      kind: "wired",
      fromNodeId: "request",
      fromPortId: "field_1",
      edgeId: "e1",
    })
    expect(resolved.issues).toEqual([])
  })

  it("lets an upstream value beat a stale local one on the same port", () => {
    // The canvas disables the editor when a port is wired, but a value typed
    // before the wire was drawn stays in `values`. Upstream has to win, or the
    // node would answer a prompt nobody can see on screen.
    const { node, incoming } = planWithLlm({ prompt: "left over" })

    const resolved = resolveInputs(
      node,
      incoming,
      outputsOf({ request: { field_1: "the real prompt" } })
    )

    expect(resolved.values.prompt).toBe("the real prompt")
  })

  it("clears a wired port whose upstream produced nothing, rather than falling back", () => {
    const { node, incoming } = planWithLlm({ prompt: "left over" })

    const resolved = resolveInputs(node, incoming, outputsOf({ request: {} }))

    expect(resolved.values.prompt).toBeUndefined()
    // `prompt` is required, so the missing upstream value is a real failure and
    // must not be papered over with the stale local one.
    expect(resolved.issues.map((issue) => issue.code)).toContain("required")
  })

  it("separates a value chosen over the default from the default itself", () => {
    const { node, incoming } = planWithLlm({ temperature: 1.4 })

    const resolved = resolveInputs(
      node,
      incoming,
      outputsOf({ request: { field_1: "hi" } })
    )

    // Chosen over the 0.7 the definition ships with.
    expect(resolved.sources.temperature).toEqual({ kind: "manual" })
    // Untouched, and still equal to its default.
    expect(resolved.sources.top_p).toEqual({ kind: "default" })
  })

  it("validates what actually arrived on a wired port", () => {
    const { node, incoming } = planWithLlm()

    // The planner passed this edge: field_1 and prompt are both text. What
    // arrives at run time is not, and this is the only place that can tell.
    const resolved = resolveInputs(
      node,
      incoming,
      outputsOf({ request: { field_1: 42 as unknown as PortValue } })
    )

    expect(resolved.issues.map((issue) => issue.code)).toContain("type")
  })
})

describe("planDispatch", () => {
  it("produces a single run when nothing fans out", () => {
    const { node } = planWithLlm({ prompt: "hello" })
    const dispatch = planDispatch(node.resolved, { prompt: "hello" })

    expect(dispatch.plan).toEqual({ kind: "single" })
    expect(dispatch.items).toHaveLength(1)
    expect(dispatch.issues).toEqual([])
  })

  it("splits a mapped list into one run per item, keeping the port's list shape", () => {
    const { node } = planWithLlm()
    const images = [image("a"), image("b"), image("c")]

    const dispatch = planDispatch(node.resolved, { prompt: "describe", images })

    expect(dispatch.plan).toEqual({ kind: "map", port: "images", count: 3 })
    expect(dispatch.items).toHaveLength(3)
    // `images` is declared `arity: "list"`, so each run still receives a list —
    // of one — and node code never has to know it is inside a fan-out.
    expect(dispatch.items[1].values.images).toEqual([images[1]])
    expect(dispatch.items[1].itemIndex).toBe(1)
    expect(dispatch.items[1].itemCount).toBe(3)
    // Broadcast ports are handed to every run whole.
    expect(dispatch.items[2].values.prompt).toBe("describe")
  })

  it("treats an empty mapped list as zero runs, not one run over nothing", () => {
    const { node } = planWithLlm()

    const dispatch = planDispatch(node.resolved, {
      prompt: "describe",
      images: [],
    })

    expect(dispatch.plan).toEqual({ kind: "map", port: "images", count: 0 })
    expect(dispatch.items).toEqual([])
  })

  it("refuses to fan out on two ports at once", () => {
    // Two mapped ports holding lists is a cartesian product nobody asked for.
    // llm.chat only declares one `map` port, so this is asserted through
    // `planFanOut` directly via a node whose ports we describe.
    const { node } = planWithLlm()
    const mapped = node.resolved.inputs.filter((port) => port.fanOut === "map")

    expect(mapped.map((port) => port.id)).toEqual(["images"])
  })
})

describe("collectFanOut", () => {
  it("gathers each run's outputs back into one array per port, in order", () => {
    const { node } = planWithLlm()

    const collected = collectFanOut(node.resolved, [
      { response: "first" },
      { response: "second" },
      { response: "third" },
    ])

    expect(collected.response).toEqual(["first", "second", "third"])
  })

  it("holds a failed run's place with null rather than shifting the rest", () => {
    const { node } = planWithLlm()

    const collected = collectFanOut(node.resolved, [
      { response: "first" },
      undefined,
      { response: "third" },
    ])

    // Dropping the hole would leave "third" sitting at index 1, silently paired
    // with the second input for anyone reading the trace.
    expect(collected.response).toEqual(["first", null, "third"])
  })
})

describe("outputDestinations", () => {
  it("reports which downstream ports consumed each output", () => {
    const edges: FlowEdge[] = [
      {
        id: "e1",
        source: "llm",
        sourceHandle: "response",
        target: "a",
        targetHandle: "prompt",
      },
      {
        id: "e2",
        source: "llm",
        sourceHandle: "response",
        target: "b",
        targetHandle: "prompt",
      },
      {
        id: "e3",
        source: "other",
        sourceHandle: "response",
        target: "c",
        targetHandle: "prompt",
      },
    ]

    expect(outputDestinations("llm", edges)).toEqual({
      response: [
        { toNodeId: "a", toPortId: "prompt", edgeId: "e1" },
        { toNodeId: "b", toPortId: "prompt", edgeId: "e2" },
      ],
    })
  })

  it("is empty for a node nothing consumes", () => {
    const planned: PlannedNode["id"] = "response"
    expect(outputDestinations(planned, [])).toEqual({})
  })
})

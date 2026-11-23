import { describe, expect, it } from "vitest"

import {
  llmChatNode,
  requestNode,
  responseNode,
} from "@/features/flows/nodes/definitions"
import {
  createNodeInstance,
  OPEN_SLOT_PORT_ID,
  type NodeInstanceData,
  type PortValue,
} from "@/features/flows/nodes/registries"

import { planExecution, type PlanIssueCode } from "./plan"

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

type RawNode = { id: string; type: string; data: NodeInstanceData }
type RawEdge = {
  id: string
  source: string
  sourceHandle?: string
  target: string
  targetHandle?: string
}

/**
 * Real definitions rather than hand-rolled fakes. The planner reads the
 * catalogue for behavior, limits, port types and arity, so a fake node would
 * only prove the planner agrees with the fake.
 */
function requestInstance(id = "request"): RawNode {
  return { id, type: requestNode.type, data: createNodeInstance(requestNode) }
}

function llmInstance(
  id = "llm",
  values: Record<string, PortValue> = {}
): RawNode {
  const data = createNodeInstance(llmChatNode)
  return {
    id,
    type: llmChatNode.type,
    data: { ...data, values: { ...data.values, ...values } },
  }
}

/**
 * A Response node holding `count` already-materialised result ports. The open
 * slot is synthesised at resolution time and is never persisted, so a fixture
 * that wants a wirable field has to store the instance the canvas would have
 * written when the slot was connected.
 */
function responseInstance(id = "response", count = 1): RawNode {
  const data = createNodeInstance(responseNode)
  return {
    id,
    type: responseNode.type,
    data: {
      ...data,
      dynamicPorts: Array.from({ length: count }, (_, index) => ({
        id: `result_${index + 1}`,
        policyId: "result",
        type: "text" as const,
        label: `result_${index + 1}`,
        order: index,
      })),
    },
  }
}

function edge(
  id: string,
  source: string,
  sourceHandle: string,
  target: string,
  targetHandle: string
): RawEdge {
  return { id, source, sourceHandle, target, targetHandle }
}

/** request -> llm -> response, wired and runnable. */
function happyGraph() {
  return {
    nodes: [requestInstance(), llmInstance(), responseInstance()],
    edges: [
      edge("e1", "request", "field_1", "llm", "prompt"),
      edge("e2", "llm", "response", "response", "result_1"),
    ],
  }
}

const codes = (plan: ReturnType<typeof planExecution>): PlanIssueCode[] =>
  plan.issues.filter((i) => i.severity === "error").map((i) => i.code)

/* -------------------------------------------------------------------------- */

describe("planExecution", () => {
  it("plans a wired request -> llm -> response flow", () => {
    const plan = planExecution(happyGraph())

    expect(codes(plan)).toEqual([])
    expect(plan.runnable).toBe(true)
    expect(plan.levels).toEqual([["request"], ["llm"], ["response"]])
    expect(plan.nodes.map((n) => n.level)).toEqual([0, 1, 2])
  })

  it("carries the resolved execution contract onto each planned node", () => {
    const plan = planExecution(happyGraph())
    const llm = plan.nodes.find((n) => n.id === "llm")!

    // Merged from the default variant, which is what the dispatcher reads to
    // pick a task id and a queue.
    expect(llm.execution.runtime).toBe("task")
    expect(llm.execution.taskId).toBe("llm.gemini.chat")
    expect(llm.execution.provider).toBe("google")
    expect(llm.variantId).toBe("gemini-3.5-flash")
  })

  it("groups independent nodes into one level", () => {
    const plan = planExecution({
      nodes: [
        requestInstance(),
        llmInstance("a"),
        llmInstance("b"),
        responseInstance("response", 2),
      ],
      edges: [
        edge("e1", "request", "field_1", "a", "prompt"),
        edge("e2", "request", "field_1", "b", "prompt"),
        edge("e3", "a", "response", "response", "result_1"),
        edge("e4", "b", "response", "response", "result_2"),
      ],
    })

    expect(plan.runnable).toBe(true)
    // The two model calls are independent, so they are one batch, not two.
    expect(plan.levels[1].sort()).toEqual(["a", "b"])
    expect(plan.levels).toHaveLength(3)
  })

  it("uses longest-path depth so a node waits for its deepest input", () => {
    // request -> a -> b -> response, and request -> b directly. `b` must sit
    // below `a`, not beside it: shortest-path levelling would dispatch it in
    // the same batch as `a` and it would run before `a` had produced anything.
    const plan = planExecution({
      nodes: [
        requestInstance(),
        llmInstance("a"),
        llmInstance("b"),
        responseInstance(),
      ],
      edges: [
        edge("e1", "request", "field_1", "a", "prompt"),
        edge("e2", "a", "response", "b", "prompt"),
        edge("e3", "request", "field_1", "b", "system_prompt"),
        edge("e4", "b", "response", "response", "result_1"),
      ],
    })

    expect(plan.runnable).toBe(true)
    expect(plan.levels).toEqual([["request"], ["a"], ["b"], ["response"]])
  })

  it("rejects a graph with no terminal node", () => {
    const plan = planExecution({
      nodes: [requestInstance(), llmInstance()],
      edges: [edge("e1", "request", "field_1", "llm", "prompt")],
    })

    expect(codes(plan)).toContain("no-terminal")
    expect(plan.runnable).toBe(false)
  })

  it("rejects an empty graph", () => {
    const plan = planExecution({ nodes: [], edges: [] })
    expect(codes(plan)).toEqual(["empty"])
  })

  it("warns about a node that does not reach the response, and omits it", () => {
    const graph = happyGraph()
    graph.nodes.push(llmInstance("orphan", { prompt: "hello" }))

    const plan = planExecution(graph)

    expect(plan.runnable).toBe(true)
    expect(plan.nodes.map((n) => n.id)).not.toContain("orphan")
    expect(
      plan.issues.filter((i) => i.severity === "warning").map((i) => i.code)
    ).toEqual(["unreachable"])
  })

  it("does not report input problems on a node that will not run", () => {
    const graph = happyGraph()
    // An unwired LLM node has no prompt, which would be a fatal `node-inputs`
    // issue if it were part of the plan. Being unreachable, it must not block a
    // run it takes no part in.
    graph.nodes.push(llmInstance("abandoned"))

    const plan = planExecution(graph)

    expect(codes(plan)).toEqual([])
    expect(plan.runnable).toBe(true)
  })

  it("enforces maxPerFlow", () => {
    const graph = happyGraph()
    graph.nodes.push(responseInstance("response_2"))

    const plan = planExecution(graph)

    expect(codes(plan)).toContain("too-many")
  })

  it("rejects a required input that is neither wired nor filled in", () => {
    const plan = planExecution({
      nodes: [requestInstance(), llmInstance(), responseInstance()],
      edges: [edge("e2", "llm", "response", "response", "result_1")],
    })

    expect(codes(plan)).toContain("node-inputs")
    expect(plan.issues.find((i) => i.code === "node-inputs")?.portId).toBe(
      "prompt"
    )
  })

  it("accepts a required input filled in by hand", () => {
    const plan = planExecution({
      nodes: [
        llmInstance("llm", { prompt: "write a poem" }),
        responseInstance(),
      ],
      edges: [edge("e2", "llm", "response", "response", "result_1")],
    })

    expect(codes(plan)).toEqual([])
    expect(plan.levels).toEqual([["llm"], ["response"]])
  })

  it("rejects a cycle", () => {
    const plan = planExecution({
      nodes: [
        llmInstance("a", { prompt: "x" }),
        llmInstance("b"),
        responseInstance(),
      ],
      edges: [
        edge("e1", "a", "response", "b", "prompt"),
        edge("e2", "b", "response", "a", "system_prompt"),
        edge("e3", "b", "response", "response", "result_1"),
      ],
    })

    expect(codes(plan)).toContain("cycle")
    expect(plan.runnable).toBe(false)
  })

  it("rejects an unknown node type", () => {
    const graph = happyGraph()
    graph.nodes.push({
      id: "ghost",
      type: "does.not.exist",
      data: { type: "does.not.exist" } as unknown as NodeInstanceData,
    })

    expect(codes(planExecution(graph))).toContain("unknown-type")
  })

  it("rejects a second connection onto a single-value input", () => {
    const plan = planExecution({
      nodes: [
        requestInstance(),
        llmInstance("a", { prompt: "x" }),
        llmInstance("llm"),
        responseInstance(),
      ],
      edges: [
        edge("e1", "request", "field_1", "llm", "prompt"),
        edge("e2", "a", "response", "llm", "prompt"),
        edge("e3", "llm", "response", "response", "result_1"),
      ],
    })

    expect(codes(plan)).toContain("port-arity")
  })

  it("rejects an edge left sitting on an unmaterialised open slot", () => {
    const plan = planExecution({
      nodes: [
        llmInstance("llm", { prompt: "x" }),
        responseInstance("response", 0),
      ],
      edges: [edge("e1", "llm", "response", "response", OPEN_SLOT_PORT_ID)],
    })

    expect(codes(plan)).toContain("open-slot")
  })

  it("rejects an edge whose types do not line up", () => {
    // The Request node's seeded field is text; the LLM node's `images` port
    // takes images. Nothing about the saved edge says so, which is exactly why
    // the check has to run again server-side.
    const plan = planExecution({
      nodes: [
        requestInstance(),
        llmInstance("llm", { prompt: "x" }),
        responseInstance(),
      ],
      edges: [
        edge("e1", "request", "field_1", "llm", "images"),
        edge("e2", "llm", "response", "response", "result_1"),
      ],
    })

    expect(codes(plan)).toContain("port-type")
  })

  it("rejects an edge pointing at a port that no longer exists", () => {
    const plan = planExecution({
      nodes: [
        requestInstance(),
        llmInstance("llm", { prompt: "x" }),
        responseInstance(),
      ],
      edges: [
        edge("e1", "request", "field_1", "llm", "removed_port"),
        edge("e2", "llm", "response", "response", "result_1"),
      ],
    })

    expect(codes(plan)).toContain("unknown-port")
  })

  it("rejects a malformed graph rather than silently running a smaller one", () => {
    const graph = happyGraph()
    const plan = planExecution({
      nodes: [...graph.nodes, { id: "broken" }],
      edges: graph.edges,
    })

    expect(codes(plan)).toContain("malformed")
    expect(plan.runnable).toBe(false)
  })

  it("drops an edge referencing a missing node, and says so", () => {
    const graph = happyGraph()
    const plan = planExecution({
      nodes: graph.nodes,
      edges: [...graph.edges, edge("e9", "llm", "response", "gone", "prompt")],
    })

    expect(codes(plan)).toContain("malformed")
  })

  it("is stable across repeated calls on the same graph", () => {
    // Definitions are frozen module singletons shared by every canvas in the
    // process; a planner that mutated one would make the second run of the same
    // graph differ from the first.
    const graph = happyGraph()
    const first = planExecution(graph)
    const second = planExecution(graph)

    expect(second.levels).toEqual(first.levels)
    expect(codes(second)).toEqual(codes(first))
  })

  describe("with a target", () => {
    it("plans only the target and its ancestors", () => {
      const plan = planExecution(happyGraph(), { target: "llm" })

      expect(codes(plan)).toEqual([])
      expect(plan.levels).toEqual([["request"], ["llm"]])
      expect(plan.edges.map((e) => e.id)).toEqual(["e1"])
    })

    it("does not need a Response node", () => {
      const graph = happyGraph()
      const plan = planExecution(
        {
          nodes: graph.nodes.filter((n) => n.id !== "response"),
          edges: [graph.edges[0]],
        },
        { target: "llm" }
      )

      expect(codes(plan)).toEqual([])
      expect(plan.runnable).toBe(true)
    })

    it("ignores problems outside the target's path", () => {
      const graph = happyGraph()
      const plan = planExecution(
        {
          nodes: [...graph.nodes, llmInstance("other", { prompt: "" })],
          edges: graph.edges,
        },
        { target: "llm" }
      )

      expect(codes(plan)).toEqual([])
      expect(plan.issues).toEqual([])
    })

    it("refuses a target that is not in the graph", () => {
      const plan = planExecution(happyGraph(), { target: "gone" })

      expect(codes(plan)).toEqual(["unknown-target"])
      expect(plan.runnable).toBe(false)
    })
  })
})

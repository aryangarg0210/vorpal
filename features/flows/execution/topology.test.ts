import toposort from "toposort"
import { describe, expect, it } from "vitest"

import { topologicalOrder } from "@/features/flows/nodes/registries"

/**
 * Differential and property tests for our topological sort.
 *
 * We do not use the `toposort` package in production: it returns a flat order,
 * and the executor needs *levels* — the sets of nodes whose dependencies are all
 * satisfied, which is what one batch dispatch takes. It also reports a cycle by
 * throwing with a single node name, where the canvas wants to highlight every
 * node in the loop.
 *
 * It earns its place here instead, as an independent implementation to check
 * ours against. `toposort` is DFS-based and ours is Kahn's, so agreeing on a few
 * hundred random graphs is meaningful evidence rather than two copies of one
 * bug agreeing with each other.
 */

/** Deterministic PRNG, so a failure names a seed that reproduces it. */
function rng(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

/**
 * A random DAG.
 *
 * Edges only ever point from a lower index to a higher one, which makes the
 * graph acyclic by construction — so any cycle these tests see is one the sort
 * invented.
 */
function randomDag(seed: number, nodeCount: number, edgeChance: number) {
  const random = rng(seed)
  const nodes = Array.from({ length: nodeCount }, (_, i) => `n${i}`)
  const edges: [string, string][] = []

  for (let from = 0; from < nodeCount; from += 1) {
    for (let to = from + 1; to < nodeCount; to += 1) {
      if (random() < edgeChance) edges.push([nodes[from], nodes[to]])
    }
  }
  return { nodes, edges }
}

const asEdgeLike = (edges: readonly [string, string][]) =>
  edges.map(([source, target], index) => ({
    id: `e${index}`,
    source,
    sourceHandle: "out",
    target,
    targetHandle: "in",
  }))

/** Position of each id, for checking that dependencies precede dependents. */
function positions(order: readonly string[]): Map<string, number> {
  return new Map(order.map((id, index) => [id, index]))
}

describe("topologicalOrder", () => {
  it("agrees with the toposort package across 200 random DAGs", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const nodeCount = 2 + (seed % 12)
      const { nodes, edges } = randomDag(seed, nodeCount, 0.3)

      const ours = topologicalOrder(nodes, asEdgeLike(edges))
      expect(ours, `seed ${seed} reported a cycle in an acyclic graph`).toHaveProperty("order")
      if (!("order" in ours)) continue

      // The two algorithms need not produce the *same* order — several are
      // valid — so the comparison is that each satisfies the other's edges.
      const theirs = toposort.array(nodes, edges)
      const ourPos = positions(ours.order)
      const theirPos = positions(theirs)

      expect(ours.order.slice().sort(), `seed ${seed}`).toEqual(nodes.slice().sort())

      for (const [from, to] of edges) {
        expect(ourPos.get(from)!, `seed ${seed}: ${from} -> ${to}`).toBeLessThan(
          ourPos.get(to)!
        )
        expect(theirPos.get(from)!).toBeLessThan(theirPos.get(to)!)
      }
    }
  })

  it("reports every node in a cycle, which toposort cannot", () => {
    const edges = asEdgeLike([
      ["a", "b"],
      ["b", "c"],
      ["c", "a"],
      ["d", "a"],
    ])

    const ours = topologicalOrder(["a", "b", "c", "d"], edges)
    expect(ours).toHaveProperty("cycle")
    if ("cycle" in ours) {
      // `d` feeds the loop but is not part of it, so it sorts fine and is left
      // out — the canvas highlights the loop, not everything touching it.
      expect(ours.cycle.slice().sort()).toEqual(["a", "b", "c"])
    }

    // The package's answer to the same graph is an exception naming one node.
    expect(() =>
      toposort.array(
        ["a", "b", "c", "d"],
        [
          ["a", "b"],
          ["b", "c"],
          ["c", "a"],
          ["d", "a"],
        ]
      )
    ).toThrow(/Cyclic dependency/)
  })

  it("handles a deep chain iteratively, where a recursive sort risks the stack", () => {
    // 10,000 nodes in a line. Ours is a loop; `toposort` recurses per node and
    // is the reason this test does not run the same graph through it.
    const nodes = Array.from({ length: 10_000 }, (_, i) => `n${i}`)
    const edges: [string, string][] = nodes
      .slice(0, -1)
      .map((id, i) => [id, nodes[i + 1]])

    const ours = topologicalOrder(nodes, asEdgeLike(edges))
    expect(ours).toHaveProperty("order")
    if ("order" in ours) expect(ours.order).toEqual(nodes)
  })

  it("ignores edges pointing at nodes outside the given set", () => {
    // The planner prunes nodes before sorting, so edges to pruned nodes are
    // normal input here. `toposort` throws on exactly this case.
    const ours = topologicalOrder(
      ["a", "b"],
      asEdgeLike([
        ["a", "b"],
        ["a", "ghost"],
      ])
    )

    expect(ours).toEqual({ order: ["a", "b"] })
    expect(() =>
      toposort.array(
        ["a", "b"],
        [
          ["a", "b"],
          ["a", "ghost"],
        ]
      )
    ).toThrow(/[Uu]nknown node/)
  })

  it("is stable: the same graph always sorts the same way", () => {
    // A run replayed from the same snapshot must dispatch in the same order, or
    // two runs of one graph produce traces that cannot be compared.
    const { nodes, edges } = randomDag(42, 10, 0.35)
    const first = topologicalOrder(nodes, asEdgeLike(edges))
    const second = topologicalOrder(nodes, asEdgeLike(edges))
    expect(second).toEqual(first)
  })
})

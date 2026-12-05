"use client"

import { useMemo } from "react"
import {
  useNodeConnections,
  useNodesData,
  type Node,
} from "@xyflow/react"

import { useNodeRunValues } from "@/features/flows/execution/ui/run-provider"
import {
  useFullValue,
  type FullValue,
} from "@/features/flows/execution/ui/use-full-value"
import { REQUEST_NODE_TYPE } from "../definitions/request"
import type { NodeInstanceData, PortId, PortValue } from "../registries"

export type UpstreamPort = {
  nodeId: string
  portId: PortId
}

export function useTargetUpstreamMap(
  nodeId: string
): ReadonlyMap<PortId, UpstreamPort> {
  const connections = useNodeConnections({ id: nodeId, handleType: "target" })
  return useMemo(() => {
    const map = new Map<PortId, UpstreamPort>()
    for (const connection of connections) {
      if (connection.targetHandle && connection.sourceHandle) {
        map.set(connection.targetHandle, {
          nodeId: connection.source,
          portId: connection.sourceHandle,
        })
      }
    }
    return map
  }, [connections])
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ""
}

export function useUpstreamPortValue(
  upstream: UpstreamPort | undefined,
  enabled: boolean,
  fallbackPortId: PortId
): {
  value: unknown
  source: "request" | "upstream" | null
  full: FullValue
} {
  const upstreamNode = useNodesData<Node<NodeInstanceData>>(
    upstream?.nodeId ?? ""
  )
  const upstreamRunValues = useNodeRunValues(upstream?.nodeId ?? "")

  const fromRequest: PortValue | undefined =
    enabled && upstream && upstreamNode?.data?.type === REQUEST_NODE_TYPE
      ? upstreamNode.data.values?.[upstream.portId]
      : undefined
  const hasRequestValue = hasValue(fromRequest)

  const upstreamOutputRaw =
    enabled && upstream && !hasRequestValue
      ? upstreamRunValues?.outputs[upstream.portId]
      : undefined

  const full = useFullValue(
    upstreamOutputRaw,
    upstream ? upstreamRunValues?.outputSources[upstream.portId] : undefined,
    "outputs",
    upstream?.portId ?? fallbackPortId
  )

  if (hasRequestValue) {
    return {
      value: fromRequest,
      source: "request",
      full: { status: "ready", value: fromRequest },
    }
  }

  const upstreamRunValue = full.status === "ready" ? full.value : undefined
  if (hasValue(upstreamRunValue)) {
    return { value: upstreamRunValue, source: "upstream", full }
  }

  return { value: undefined, source: null, full }
}

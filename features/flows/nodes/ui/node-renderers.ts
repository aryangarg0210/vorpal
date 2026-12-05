import type { NodeTypes } from "@xyflow/react"

import { IMAGE_BG_REMOVE_NODE_TYPE } from "../definitions/image-bg-remove"
import { IMAGE_CROP_NODE_TYPE } from "../definitions/image-crop"
import { IMAGE_ENHANCE_NODE_TYPE } from "../definitions/image-enhance"
import { IMAGE_FACE_DETECT_NODE_TYPE } from "../definitions/image-face-detect"
import { IMAGE_UPSCALE_NODE_TYPE } from "../definitions/image-upscale"
import { LLM_CHAT_NODE_TYPE } from "../definitions/llm-chat"
import { REQUEST_NODE_TYPE } from "../definitions/request"
import { RESPONSE_NODE_TYPE } from "../definitions/response"
import { LlmNode } from "./llm/llm-node"
import { RequestNode } from "./request/request-node"
import { ResponseNode } from "./response/response-node"

/**
 * Node type → React component.
 *
 * The counterpart to `nodeRegistry`: the registry says what a node *is*, this
 * says how to draw it. They are separate maps because the registry is imported
 * by Server Actions and Trigger.dev workers, and a component in it would drag
 * React into both.
 *
 * A node whose type is absent here still resolves and still runs — React Flow
 * falls back to its default renderer — so shipping a definition ahead of its
 * component degrades rather than breaks.
 */
export const nodeRenderers: NodeTypes = {
  [REQUEST_NODE_TYPE]: RequestNode,
  [LLM_CHAT_NODE_TYPE]: LlmNode,
  [IMAGE_CROP_NODE_TYPE]: LlmNode,
  [IMAGE_ENHANCE_NODE_TYPE]: LlmNode,
  [IMAGE_UPSCALE_NODE_TYPE]: LlmNode,
  [IMAGE_BG_REMOVE_NODE_TYPE]: LlmNode,
  [IMAGE_FACE_DETECT_NODE_TYPE]: LlmNode,
  [RESPONSE_NODE_TYPE]: ResponseNode,
}

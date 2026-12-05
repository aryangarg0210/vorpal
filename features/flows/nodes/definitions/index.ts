/**
 * The catalogue's load order.
 *
 * Definition modules register themselves as a side effect of being imported,
 * so importing this file once — from the canvas — is what populates
 * `nodeRegistry`. Adding a node is therefore one new file plus one line here,
 * and never an edit to a switch statement.
 *
 * The `export`s exist for call sites that need a definition by name (the
 * renderer needs `REQUEST_NODE_TYPE`); the registry itself is reached through
 * `nodeRegistry`, not through this barrel.
 */

import "./request"
import "./llm-chat"
import "./image-crop"
import "./image-enhance"
import "./image-upscale"
import "./image-bg-remove"
import "./image-face-detect"
import "./response"

export {
  requestNode,
  REQUEST_NODE_TYPE,
  REQUEST_FIELD_POLICY_ID,
} from "./request"

export { llmChatNode, LLM_CHAT_NODE_TYPE } from "./llm-chat"

export { imageCropNode, IMAGE_CROP_NODE_TYPE } from "./image-crop"
export { imageEnhanceNode, IMAGE_ENHANCE_NODE_TYPE } from "./image-enhance"
export { imageUpscaleNode, IMAGE_UPSCALE_NODE_TYPE } from "./image-upscale"
export { imageBgRemoveNode, IMAGE_BG_REMOVE_NODE_TYPE } from "./image-bg-remove"
export {
  imageFaceDetectNode,
  IMAGE_FACE_DETECT_NODE_TYPE,
} from "./image-face-detect"

export {
  responseNode,
  RESPONSE_NODE_TYPE,
  RESPONSE_FIELD_POLICY_ID,
} from "./response"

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
import "./response"

export {
  requestNode,
  REQUEST_NODE_TYPE,
  REQUEST_FIELD_POLICY_ID,
} from "./request"

export { llmChatNode, LLM_CHAT_NODE_TYPE } from "./llm-chat"

export {
  responseNode,
  RESPONSE_NODE_TYPE,
  RESPONSE_FIELD_POLICY_ID,
} from "./response"

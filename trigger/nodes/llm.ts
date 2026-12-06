/**
 * Tasks backing the LLM nodes.
 *
 * The id must match the `taskId` on the node definition's execution contract
 * exactly — that string is the whole binding between a node in the catalogue and
 * the worker that runs it, and a mismatch fails at dispatch rather than at build.
 *
 * Importing the executor barrel is what registers the implementations. It
 * happens here rather than inside `defineNodeTask` so the provider SDKs are
 * pulled into the bundles that need them and no others.
 */

import "@/features/flows/execution/executors"

import { queueDeclarationFor } from "@/features/flows/execution/queues"
import {
  ANTHROPIC_EXECUTION,
  GEMINI_EXECUTION,
  OPENAI_EXECUTION,
  llmChatNode,
} from "@/features/flows/nodes/definitions/llm-chat"

import { defineNodeTask } from "./node-task"

function defineLlmTask(execution: { taskId: string; provider: string }) {
  return defineNodeTask(execution.taskId, {
    machine: "micro",
    // Read from the node definition rather than restated so queue names and
    // concurrency limits always match what the orchestrator dispatches to.
    queue: queueDeclarationFor(llmChatNode.execution.concurrency, {
      nodeType: llmChatNode.type,
      provider: execution.provider,
    }),
    maxDuration: 300,
    retry: {
      maxAttempts: 4,
      minTimeoutInMs: 5_000,
      // Past a per-minute window, so an attempt lands in a fresh quota bucket
      // rather than into the same exhausted one it just bounced off.
      maxTimeoutInMs: 90_000,
      factor: 3,
      randomize: true,
    },
  })
}

export const llmGeminiChatTask = defineLlmTask(GEMINI_EXECUTION)
export const llmOpenAiChatTask = defineLlmTask(OPENAI_EXECUTION)
export const llmAnthropicChatTask = defineLlmTask(ANTHROPIC_EXECUTION)

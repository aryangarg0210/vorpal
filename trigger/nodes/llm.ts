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
  GEMINI_EXECUTION,
  llmChatNode,
} from "@/features/flows/nodes/definitions/llm-chat"

import { defineNodeTask } from "./node-task"

/**
 * `llm.chat` on Google, for every Gemini variant.
 *
 * `micro` because the work is a single HTTPS request that spends its life
 * waiting: the memory ceiling that matters belongs to the provider, not to us,
 * and media is passed by URL rather than pulled through this process.
 *
 * Retries are generous, and that is a correction rather than a preference.
 *
 * The instinct is to retry a model call barely at all, on the grounds that a
 * failure is usually a bad prompt or a refusal that a second attempt only bills
 * for again. That reasoning stopped applying once the executor learned to raise
 * `PermanentExecutorError` for exactly those cases — a refusal, an empty
 * completion, a token cap too small — and the task aborts them outright.
 *
 * What is left after that filter is overwhelmingly *rate limiting*, which is
 * precisely the failure a retry is for. Google's free tier allows as few as 5
 * requests a minute and 20 a day, so the backoff has to be long enough to
 * outlast a minute-long window rather than the couple of seconds a transient
 * network error would need.
 */
export const llmGeminiChatTask = defineNodeTask(GEMINI_EXECUTION.taskId, {
  machine: "micro",
  // Read from the node definition rather than restated. The registry already
  // declares `{ scope: "provider", limit: 5 }`, and a second copy of that
  // number here is a copy that will disagree with it one day.
  //
  // The provider comes from the Gemini variants' contract, not the node's
  // base one: the base contract names no provider, so the queue would be
  // declared as `provider-llm-chat` while the orchestrator — which resolves
  // the variant — dispatches to `provider-google`.
  queue: queueDeclarationFor(llmChatNode.execution.concurrency, {
    nodeType: llmChatNode.type,
    provider: GEMINI_EXECUTION.provider,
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

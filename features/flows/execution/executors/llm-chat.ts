/**
 * The `llm.chat` implementation.
 *
 * Reads the node's resolved port values and turns them into one `generateText`
 * call. Everything provider-specific stops here: the definition says the node
 * takes a prompt and some media and produces text, and this file is the only
 * place that knows Google is on the other end of it.
 *
 * Two things worth knowing about the SDK version pinned in this repo, both of
 * which differ from older releases:
 *
 *   - the system prompt is `instructions`. A `system` role inside `messages` is
 *     rejected unless `allowSystemInMessages` is set.
 *   - media is a `file` part with a `mediaType` and `data`. There is no `image`
 *     part any more.
 */

import { createAnthropic } from "@ai-sdk/anthropic"
import { createGoogle } from "@ai-sdk/google"
import { createOpenAI } from "@ai-sdk/openai"
import {
  APICallError,
  createDownload,
  DownloadError,
  generateText,
  LoadAPIKeyError,
  Output,
  type Experimental_DownloadFunction,
  type LanguageModel,
  type ModelMessage,
} from "ai"

import {
  GEMINI_EXECUTION,
  LLM_CHAT_NODE_TYPE,
  llmChatNode,
} from "../../nodes/definitions/llm-chat"
import {
  findVariant,
  isAssetRef,
  type AssetRef,
  type PortValue,
} from "../../nodes/registries"
import {
  PermanentExecutorError,
  registerExecutor,
  type NodeExecutor,
} from "./registry"

/**
 * Built once per worker process rather than per run. The provider object is a
 * stateless factory over an API key; rebuilding it on every node run would add
 * an allocation to the hot path for no behavioural difference.
 */
const google = createGoogle({
  // `GOOGLE_GENERATIVE_AI_API_KEY` is what the provider reads by default;
  // `GEMINI_API_KEY` is what Google AI Studio hands you and what most people
  // paste. Accepting both means the key works wherever it was copied from,
  // rather than failing with an auth error that names neither variable.
  apiKey:
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GEMINI_API_KEY,
})

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
})

const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
})

type GenerateTextCall = Parameters<typeof generateText>[0]
type ProviderOptions = GenerateTextCall["providerOptions"]

type LlmCallRequest = {
  modelId: string
  prompt: string
  instructions: string | undefined
  temperature: number | undefined
  topP: number | undefined
  topK: number | undefined
  maxOutputTokens: number | undefined
  stopSequences: string[] | undefined
  jsonMode: boolean
  reasoningEffort: string | undefined
}

type LlmProviderStrategy = {
  createModel: (modelId: string) => LanguageModel
  prepareCall: (request: LlmCallRequest) => {
    instructions?: string
    temperature?: number
    topP?: number
    topK?: number
    maxOutputTokens?: number
    stopSequences?: string[]
    providerOptions?: ProviderOptions
    output?: GenerateTextCall["output"]
  }
}

const PROVIDER_STRATEGIES: Readonly<Record<string, LlmProviderStrategy>> = {
  google: {
    createModel: (modelId) => google(modelId),
    prepareCall: (req) => ({
      instructions: req.instructions,
      temperature: req.temperature,
      topP: req.topP,
      topK: req.topK,
      maxOutputTokens: req.maxOutputTokens,
      stopSequences: req.stopSequences,
      ...(req.jsonMode
        ? { providerOptions: { google: { responseMimeType: "application/json" } } }
        : {}),
    }),
  },
  openai: {
    createModel: (modelId) => openai(modelId),
    prepareCall: (req) => ({
      // OpenAI json_object mode requires the input or instructions to mention "json".
      instructions:
        req.jsonMode && !/json/i.test(`${req.instructions ?? ""}\n${req.prompt}`)
          ? [req.instructions, "Respond with valid JSON."]
              .filter(Boolean)
              .join("\n\n")
          : req.instructions,
      temperature: req.temperature,
      topP: req.topP,
      maxOutputTokens: req.maxOutputTokens,
      ...(req.reasoningEffort
        ? { providerOptions: { openai: { reasoningEffort: req.reasoningEffort } } }
        : {}),
      ...(req.jsonMode ? { output: Output.json() } : {}),
    }),
  },
  anthropic: {
    createModel: (modelId) => anthropic(modelId),
    prepareCall: (req) => {
      const needsAdaptive =
        req.reasoningEffort !== undefined && req.modelId.endsWith("-4-6")
      const temperature = needsAdaptive ? undefined : req.temperature
      return {
        instructions: req.instructions,
        temperature,
        // Anthropic rejects requests setting both temperature and top_p on Claude 4.5/4.6.
        topP:
          temperature !== undefined || needsAdaptive ? undefined : req.topP,
        topK: needsAdaptive ? undefined : req.topK,
        maxOutputTokens: req.maxOutputTokens,
        stopSequences: req.stopSequences,
        ...(req.reasoningEffort
          ? {
              providerOptions: {
                anthropic: {
                  effort: req.reasoningEffort,
                  ...(needsAdaptive ? { thinking: { type: "adaptive" } } : {}),
                },
              },
            }
          : {}),
      }
    },
  },
}

function strategyFor(provider: string): LlmProviderStrategy {
  const strategy = PROVIDER_STRATEGIES[provider]
  if (!strategy) {
    throw new PermanentExecutorError(
      LLM_CHAT_NODE_TYPE,
      `Unsupported LLM provider "${provider}".`
    )
  }
  return strategy
}

/** The variant id is the provider's model id, which is why no mapping exists. */
const DEFAULT_MODEL = "gemini-3.5-flash"

function asText(value: PortValue | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function asNumber(value: PortValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

/**
 * Every asset on a port, whether it arrived alone or in a list.
 *
 * A `map` fan-out hands a list port a single-element array, so this has to
 * accept both shapes — the node does not know, and should not know, whether it
 * is the whole of a run or the third of ten.
 */
function assetsOf(value: PortValue | undefined): AssetRef[] {
  if (isAssetRef(value)) return [value]
  if (!Array.isArray(value)) return []
  // Widened to `unknown[]` before filtering: `PortValue` narrows under
  // `Array.isArray` to a *union* of array types, and `filter`'s narrowing
  // overload does not apply to one, so the predicate would be ignored.
  const items: unknown[] = value
  return items.filter((item): item is AssetRef => isAssetRef(item))
}

/**
 * Stop sequences arrive from a `tags` control, which stores a list, but a graph
 * saved before that control existed may hold a comma-separated string.
 */
function stopSequencesOf(value: PortValue | undefined): string[] | undefined {
  const items: unknown[] = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : []

  const cleaned = items
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)

  return cleaned.length > 0 ? cleaned : undefined
}

/**
 * Per-file ceiling for media the provider cannot fetch itself.
 *
 * Gemini fetches most https media on its own; the SDK downloads the rest into
 * this process and inlines it. Its default cap is 2 GiB, far past a `micro`
 * machine's memory, and Gemini rejects inline requests past about 20 MB anyway.
 */
const MAX_INLINE_BYTES = 20 * 1024 * 1024

const downloadCapped = createDownload({ maxBytes: MAX_INLINE_BYTES })

/**
 * Passes through every URL the model fetches itself and downloads the rest
 * under the cap. Replaces the SDK default only to lower its size limit.
 */
const download: Experimental_DownloadFunction = (requests) =>
  Promise.all(
    requests.map(({ url, isUrlSupportedByModel }) =>
      isUrlSupportedByModel ? null : downloadCapped({ url })
    )
  )

/**
 * Only https URLs reach the provider or the downloader.
 *
 * Asset URLs come from the graph, which a client wrote. `http:` would be
 * fetched in-process in the clear, and anything else — `file:`, `data:` or a
 * bare path — is not an asset this node should be handed at all.
 */
function assertHttpsAsset(asset: AssetRef): void {
  let url: URL
  try {
    url = new URL(asset.url)
  } catch {
    throw new PermanentExecutorError(
      LLM_CHAT_NODE_TYPE,
      "A media input is not a valid URL."
    )
  }
  if (url.protocol !== "https:") {
    throw new PermanentExecutorError(
      LLM_CHAT_NODE_TYPE,
      "Media inputs must be https URLs."
    )
  }
}

/**
 * Sorts a provider or download failure into retry-worthy and not.
 *
 * `APICallError.isRetryable` is the SDK's own reading of the status: true for
 * 408, 409, 429 and 5xx. Everything else — a bad request, an invalid key, an
 * unknown model — fails identically on every attempt, so it is made permanent
 * and the task stops rather than spending its retry budget on it.
 */
function classify(error: unknown): unknown {
  if (LoadAPIKeyError.isInstance(error)) {
    return new PermanentExecutorError(LLM_CHAT_NODE_TYPE, error.message)
  }
  if (APICallError.isInstance(error) && !error.isRetryable) {
    return new PermanentExecutorError(
      LLM_CHAT_NODE_TYPE,
      `The model provider rejected the request` +
        (error.statusCode ? ` (${error.statusCode})` : "") +
        `: ${error.message}`
    )
  }
  if (
    DownloadError.isInstance(error) &&
    (error.statusCode === undefined || error.statusCode < 500)
  ) {
    return new PermanentExecutorError(
      LLM_CHAT_NODE_TYPE,
      `A media input could not be downloaded: ${error.message}`
    )
  }
  return error
}

/** A model warning as one readable line, without depending on the union's shape. */
function describeWarning(warning: unknown): string {
  if (typeof warning !== "object" || warning === null) return String(warning)
  const record = warning as Record<string, unknown>
  const kind = typeof record.type === "string" ? record.type : "warning"
  const detail =
    typeof record.message === "string"
      ? record.message
      : typeof record.setting === "string"
        ? record.setting
        : undefined
  return detail ? `${kind}: ${detail}` : kind
}

export type LlmChatExecutorDeps = {
  resolveModel?: (provider: string, modelId: string) => LanguageModel
}

export function createLlmChatExecutor(
  deps: LlmChatExecutorDeps = {}
): NodeExecutor {
  return {
    type: LLM_CHAT_NODE_TYPE,

    async execute(input) {
      const { values } = input

      const prompt = asText(values.prompt)
      if (!prompt) {
        // The planner and `resolveInputs` both check this, so reaching it means
        // something bypassed them. Failing loudly beats sending an empty prompt
        // to a provider that will happily charge for answering it.
        throw new Error("The prompt is empty.")
      }

      // Media from every port that carries it, in the order the node lists them,
      // so a model that weights position sees a stable ordering across runs.
      const assets = [
        ...assetsOf(values.images),
        ...assetsOf(values.video),
        ...assetsOf(values.audio),
        ...assetsOf(values.file),
      ]
      assets.forEach(assertHttpsAsset)

      const messages: ModelMessage[] = [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            // Assets are passed by URL rather than downloaded and inlined: they
            // are already in object storage behind a signed URL, and pulling a
            // twenty-megabyte video into this process to base64 it would cost the
            // run its memory ceiling for nothing.
            ...assets.map((asset) => ({
              type: "file" as const,
              mediaType: asset.mimeType,
              data: asset.url,
            })),
          ],
        },
      ]

      const variant = findVariant(llmChatNode, input.variantId)
      const modelId = variant?.id ?? DEFAULT_MODEL
      const provider = variant?.execution?.provider ?? GEMINI_EXECUTION.provider
      const strategy = strategyFor(provider)
      const rawEffort = asText(values.reasoning_effort)
      const callOptions = strategy.prepareCall({
        modelId,
        prompt,
        instructions: asText(values.system_prompt),
        temperature: asNumber(values.temperature),
        topP: asNumber(values.top_p),
        topK: asNumber(values.top_k),
        maxOutputTokens: asNumber(values.max_tokens),
        stopSequences: stopSequencesOf(values.stop_sequences),
        jsonMode: values.json_mode === true,
        reasoningEffort:
          rawEffort && rawEffort !== "default" ? rawEffort : undefined,
      })

      const result = await generateText({
        experimental_download: download,
        model: deps.resolveModel
          ? deps.resolveModel(provider, modelId)
          : strategy.createModel(modelId),
        messages,
        ...callOptions,
        // The task owns retrying, and it can see the whole node — attempt number,
        // trace row, run state. A second retry loop inside the SDK would burn the
        // task's budget invisibly and report one attempt where several happened.
        maxRetries: 0,
      }).catch((error: unknown) => {
        throw classify(error)
      })

      // An empty completion is a failure, not an answer.
      //
      // Reasoning models bill reasoning tokens against `maxOutputTokens`, so a
      // cap that is merely small can produce `finishReason: "length"` with zero
      // text tokens. Surfacing that as a failure prevents silent blank answers.
      if (result.text.length === 0) {
        const reasoningTokens = result.usage.outputTokenDetails?.reasoningTokens
        if (result.finishReason === "length") {
          throw new PermanentExecutorError(
            LLM_CHAT_NODE_TYPE,
            `The model hit its token limit before producing an answer` +
              (reasoningTokens
                ? ` (${reasoningTokens} tokens went to reasoning).`
                : ".") +
              ` Raise Max Tokens on this node.`
          )
        }
        throw new PermanentExecutorError(
          LLM_CHAT_NODE_TYPE,
          `The model returned nothing (${result.finishReason}). This usually means the prompt was refused.`
        )
      }

      return {
        outputs: { response: result.text },
        logs: [
          `${result.usage.inputTokens ?? 0} in / ${result.usage.outputTokens ?? 0} out`,
          // Rendered structurally rather than by matching on the warning union.
          // These are one informational line in a run drawer, and the union gains
          // members between SDK releases — a switch here would be a compile error
          // on every upgrade in exchange for nothing a reader would notice.
          ...(result.warnings ?? []).map(describeWarning),
        ],
      }
    },
  }
}

export const llmChatExecutor: NodeExecutor = createLlmChatExecutor()

registerExecutor(llmChatExecutor)

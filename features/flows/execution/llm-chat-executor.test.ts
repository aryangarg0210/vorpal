import { LoadAPIKeyError } from "ai"
import { MockLanguageModelV4 } from "ai/test"
import { describe, expect, it } from "vitest"

import { createLlmChatExecutor } from "@/features/flows/execution/executors/llm-chat"
import { PermanentExecutorError } from "@/features/flows/execution/executors/registry"
import { LLM_CHAT_NODE_TYPE } from "@/features/flows/nodes/definitions"
import type {
  NodeExecutionInput,
  PortValue,
} from "@/features/flows/nodes/registries"

function makeInput(
  variantId: string,
  values: Record<string, PortValue>
): NodeExecutionInput {
  return {
    nodeId: "llm_1",
    nodeType: LLM_CHAT_NODE_TYPE,
    variantId,
    values,
    context: {
      orgId: "org_1",
      userId: "user_1",
      workflowId: "wf_1",
      runId: "run_1",
    },
  }
}

function makeMockModel(
  provider: string,
  modelId: string,
  text = '{"ok":true}'
) {
  return new MockLanguageModelV4({
    provider,
    modelId,
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: {
          total: 12,
          noCache: 12,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: {
          total: 8,
          text: 8,
          reasoning: undefined,
        },
      },
      warnings: [],
    }),
  })
}

describe("createLlmChatExecutor", () => {
  it("routes OpenAI variants with reasoningEffort and JSON mode", async () => {
    const seen: { provider: string; modelId: string }[] = []
    let capturedModel: MockLanguageModelV4 | undefined

    const executor = createLlmChatExecutor({
      resolveModel: (provider, modelId) => {
        seen.push({ provider, modelId })
        capturedModel = makeMockModel(provider, modelId, '{"answer":42}')
        return capturedModel
      },
    })

    const output = await executor.execute(
      makeInput("gpt-6.2-sol", {
        prompt: "Return the answer",
        reasoning_effort: "high",
        json_mode: true,
        top_k: 40,
        stop_sequences: ["END"],
      })
    )

    expect(seen).toEqual([{ provider: "openai", modelId: "gpt-6.2-sol" }])
    expect(output.outputs.response).toBe('{"answer":42}')

    const call = capturedModel?.doGenerateCalls[0]
    expect(call?.topK).toBeUndefined()
    expect(call?.stopSequences).toBeUndefined()
    expect(call?.responseFormat).toEqual({ type: "json" })
    expect(call?.providerOptions).toEqual({
      openai: { reasoningEffort: "high" },
    })
    expect(call?.prompt[0]).toMatchObject({
      role: "system",
      content: "Respond with valid JSON.",
    })
  })

  it("routes Anthropic Claude 5 variants with effort and stopSequences", async () => {
    const seen: { provider: string; modelId: string }[] = []
    let capturedModel: MockLanguageModelV4 | undefined

    const executor = createLlmChatExecutor({
      resolveModel: (provider, modelId) => {
        seen.push({ provider, modelId })
        capturedModel = makeMockModel(provider, modelId, "Claude reply")
        return capturedModel
      },
    })

    const output = await executor.execute(
      makeInput("claude-sonnet-5-5", {
        prompt: "Explain briefly",
        system_prompt: "Be concise.",
        reasoning_effort: "medium",
        stop_sequences: ["STOP"],
      })
    )

    expect(seen).toEqual([
      { provider: "anthropic", modelId: "claude-sonnet-5-5" },
    ])
    expect(output.outputs.response).toBe("Claude reply")

    const call = capturedModel?.doGenerateCalls[0]
    expect(call?.stopSequences).toEqual(["STOP"])
    expect(call?.providerOptions).toEqual({
      anthropic: { effort: "medium" },
    })
  })

  it("enables adaptive thinking without sampling when Claude 4.6 sets effort", async () => {
    let capturedModel: MockLanguageModelV4 | undefined
    const executor = createLlmChatExecutor({
      resolveModel: (provider, modelId) => {
        capturedModel = makeMockModel(provider, modelId, "Thoughtful reply")
        return capturedModel
      },
    })

    await executor.execute(
      makeInput("claude-sonnet-4-6", {
        prompt: "Solve this",
        temperature: 0.7,
        top_k: 20,
        reasoning_effort: "high",
      })
    )

    const call = capturedModel?.doGenerateCalls[0]
    expect(call?.temperature).toBeUndefined()
    expect(call?.topP).toBeUndefined()
    expect(call?.topK).toBeUndefined()
    expect(call?.providerOptions).toEqual({
      anthropic: { effort: "high", thinking: { type: "adaptive" } },
    })
  })

  it("omits topP when Claude 4.6 supplies temperature without adaptive effort", async () => {
    let capturedModel: MockLanguageModelV4 | undefined
    const executor = createLlmChatExecutor({
      resolveModel: (provider, modelId) => {
        capturedModel = makeMockModel(provider, modelId, "Sampled reply")
        return capturedModel
      },
    })

    await executor.execute(
      makeInput("claude-opus-4-6", {
        prompt: "Write a poem",
        temperature: 0.6,
        top_p: 0.9,
        top_k: 30,
        reasoning_effort: "default",
      })
    )

    const call = capturedModel?.doGenerateCalls[0]
    expect(call?.temperature).toBe(0.6)
    expect(call?.topP).toBeUndefined()
    expect(call?.topK).toBe(30)
  })

  it("keeps Google JSON mode via providerOptions", async () => {
    let capturedModel: MockLanguageModelV4 | undefined
    const executor = createLlmChatExecutor({
      resolveModel: (provider, modelId) => {
        capturedModel = makeMockModel(provider, modelId, '{"ok":true}')
        return capturedModel
      },
    })

    await executor.execute(
      makeInput("gemini-3.5-flash", {
        prompt: "Return JSON",
        json_mode: true,
      })
    )

    expect(capturedModel?.doGenerateCalls[0]?.providerOptions).toEqual({
      google: { responseMimeType: "application/json" },
    })
  })

  it("treats missing API key errors as permanent failures", async () => {
    const executor = createLlmChatExecutor({
      resolveModel: () =>
        new MockLanguageModelV4({
          doGenerate: async () => {
            throw new LoadAPIKeyError({
              message: "OPENAI_API_KEY is missing.",
            })
          },
        }),
    })

    await expect(
      executor.execute(makeInput("gpt-6.2-sol", { prompt: "Hi" }))
    ).rejects.toBeInstanceOf(PermanentExecutorError)
  })
})

/**
 * LLM Call — a prompt in, a completion out.
 *
 * One definition for every chat model rather than one per provider. The
 * registry's whole variant mechanism exists for this case: "Gemini 3.5 Flash"
 * and "Gemini 2.5 Pro" share a schema, an execution shape and a category, and
 * differ only in what the catalogue says about them. Adding Claude or GPT later
 * is a block in `variants.options` plus a provider package — not a second file
 * that drifts out of sync with this one.
 *
 * Ships with Gemini variants only. The execution contract below is declared but
 * dormant: nothing dispatches it yet, and the node renders and edits without a
 * worker existing. It is written now because `taskId`, `provider` and
 * `requiredCredentials` are the definition's half of the contract, and stating
 * them here is what lets the task be added later without touching the canvas.
 */

import { defineNode, type NodeVariant } from "../registries/definition"
import type { ControlOption } from "../registries/controls"
import { input, output } from "../registries/ports"
import { nodeRegistry } from "../registries/registry"

export const LLM_CHAT_NODE_TYPE = "llm.chat"

/**
 * Shared by every provider's variants; merged over the node's own contract.
 *
 * Exported for the tasks that serve these variants. Their queue names are
 * derived from `provider`, and so are the queues the orchestrator dispatches
 * to — both have to read them from here, or the dispatch names a queue the
 * worker never declared and Trigger.dev refuses it.
 */
export const GEMINI_EXECUTION = {
  provider: "google",
  taskId: "llm.gemini.chat",
} as const

export const OPENAI_EXECUTION = {
  provider: "openai",
  taskId: "llm.openai.chat",
} as const

export const ANTHROPIC_EXECUTION = {
  provider: "anthropic",
  taskId: "llm.anthropic.chat",
} as const

const GEMINI_KEYWORDS = ["gemini", "google"] as const
const OPENAI_KEYWORDS = ["openai", "chatgpt", "gpt"] as const
const ANTHROPIC_KEYWORDS = ["anthropic", "claude"] as const

function reasoningEffortPort(
  efforts: readonly string[],
  defaultValue = "default"
) {
  return input.select(
    "reasoning_effort",
    [
      { value: "default", label: "Default" },
      ...efforts.map((effort) => ({
        value: effort,
        label: effort.charAt(0).toUpperCase() + effort.slice(1),
      })),
    ],
    {
      label: "Reasoning Effort",
      group: "settings",
      order: 17,
      defaultValue,
      tooltip: "Controls how much internal reasoning the model performs before answering.",
    }
  )
}

const OPENAI_FULL_EFFORTS = [
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const
const OPENAI_REQUIRED_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const
const OPENAI_54_EFFORTS = ["none", "low", "medium", "high", "xhigh"] as const
const ANTHROPIC_5_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const
const ANTHROPIC_46_EFFORTS = ["low", "medium", "high", "max"] as const

// Reasoning-enabled OpenAI models use the Responses API without sampling or stop sequences.
const OPENAI_REASONING_OMIT = [
  "video",
  "audio",
  "temperature",
  "top_p",
  "top_k",
  "stop_sequences",
] as const

const OPENAI_SAMPLING_OMIT = [
  "video",
  "audio",
  "top_k",
  "stop_sequences",
] as const

// Claude 5 models use adaptive thinking and reject sampling controls and schemaless JSON mode.
const ANTHROPIC_ADAPTIVE_OMIT = [
  "video",
  "audio",
  "temperature",
  "top_p",
  "top_k",
  "json_mode",
] as const

// Anthropic rejects requests setting both temperature and top_p on Claude 4.5/4.6.
const ANTHROPIC_SAMPLING_INPUTS = {
  omit: ["video", "audio", "top_p", "json_mode"],
  patch: {
    temperature: {
      control: {
        kind: "slider" as const,
        min: 0,
        max: 1,
        step: 0.05,
        precision: 2,
        showValue: true,
      },
      validation: { min: 0, max: 1 },
    },
  },
} as const

type ModelEntrySpec = Omit<NodeVariant, "icon" | "keywords" | "execution">

type ProviderModelCatalog = {
  options: readonly ControlOption[]
  variants: readonly NodeVariant[]
}

function buildProviderCatalog(
  group: "Google" | "OpenAI" | "Anthropic",
  keywords: readonly string[],
  execution: NodeVariant["execution"],
  models: readonly ModelEntrySpec[]
): ProviderModelCatalog {
  return {
    options: models.map((model) => ({
      value: model.id,
      label: model.label,
      group,
      ...(model.badge ? { badge: model.badge } : {}),
    })),
    variants: models.map((model) => ({
      ...model,
      icon: "sparkles",
      keywords,
      execution,
    })),
  }
}

const GOOGLE_CATALOG = buildProviderCatalog(
  "Google",
  GEMINI_KEYWORDS,
  GEMINI_EXECUTION,
  [
    {
      id: "gemini-3.5-flash",
      label: "Gemini 3.5 Flash",
      description: "Fast and multimodal. The default for most flows.",
      capabilities: ["vision", "audio", "video", "tools", "json-mode"],
    },
    {
      id: "gemini-3.5-flash-lite",
      label: "Gemini 3.5 Flash Lite",
      description: "Cheapest tier. Text and images only.",
      capabilities: ["vision", "json-mode"],
      inputs: { omit: ["audio", "video"] },
    },
    {
      id: "gemini-3.7-flash",
      label: "Gemini 3.7 Flash",
      description: "Newest Flash generation.",
      badge: "new",
      capabilities: ["vision", "audio", "video", "tools", "json-mode"],
    },
    {
      id: "gemini-2.5-pro",
      label: "Gemini 2.5 Pro",
      description: "Strongest reasoning. Requires a billed API key.",
      // Paid-only quota on Google's API; surface warning badge in palette.
      badge: "paid",
      capabilities: ["vision", "audio", "video", "tools", "json-mode"],
      defaults: { temperature: 1 },
    },
    {
      id: "gemini-2.5-flash",
      label: "Gemini 2.5 Flash",
      description: "Previous generation, still widely used.",
      capabilities: ["vision", "audio", "video", "tools", "json-mode"],
    },
  ]
)

const OPENAI_CATALOG = buildProviderCatalog(
  "OpenAI",
  OPENAI_KEYWORDS,
  OPENAI_EXECUTION,
  [
    {
      id: "gpt-6.2-astra",
      label: "GPT-6.2 Astra",
      description:
        "OpenAI flagship reasoning model for complex coding and multi-step tasks.",
      badge: "new",
      capabilities: ["vision", "tools", "json-mode"],
      inputs: {
        omit: OPENAI_REASONING_OMIT,
        add: [reasoningEffortPort(OPENAI_REQUIRED_EFFORTS)],
      },
    },
    {
      id: "gpt-6.2-sol",
      label: "GPT-6.2 Sol",
      description: "Balanced OpenAI flagship for everyday workflows and agents.",
      badge: "new",
      capabilities: ["vision", "tools", "json-mode"],
      inputs: {
        omit: OPENAI_REASONING_OMIT,
        add: [reasoningEffortPort(OPENAI_REQUIRED_EFFORTS)],
      },
    },
    {
      id: "gpt-6.1-terra",
      label: "GPT-6.1 Terra",
      description:
        "Fast OpenAI model optimized for visual reasoning and automation.",
      capabilities: ["vision", "tools", "json-mode"],
      inputs: {
        omit: OPENAI_REASONING_OMIT,
        add: [reasoningEffortPort(OPENAI_FULL_EFFORTS)],
      },
    },
    {
      id: "gpt-6-luna",
      label: "GPT-6 Luna",
      description:
        "Fastest, most cost-effective GPT-6 tier for high-volume flows.",
      capabilities: ["vision", "tools", "json-mode"],
      inputs: {
        omit: OPENAI_REASONING_OMIT,
        add: [reasoningEffortPort(OPENAI_FULL_EFFORTS)],
      },
    },
    {
      id: "gpt-5.4",
      label: "GPT-5.4",
      description: "Previous-generation OpenAI frontier reasoning model.",
      capabilities: ["vision", "tools", "json-mode"],
      inputs: {
        omit: OPENAI_REASONING_OMIT,
        add: [reasoningEffortPort(OPENAI_54_EFFORTS)],
      },
    },
    {
      id: "gpt-5.4-mini",
      label: "GPT-5.4 Mini",
      description: "Compact GPT-5.4 tier for fast, low-cost runs.",
      capabilities: ["vision", "tools", "json-mode"],
      inputs: {
        omit: OPENAI_REASONING_OMIT,
        add: [reasoningEffortPort(OPENAI_54_EFFORTS)],
      },
    },
    {
      id: "gpt-4.1",
      label: "GPT-4.1",
      description:
        "Non-reasoning GPT-4.1 with full temperature and top-p control.",
      capabilities: ["vision", "tools", "json-mode"],
      inputs: { omit: OPENAI_SAMPLING_OMIT },
    },
    {
      id: "gpt-4o",
      label: "GPT-4o",
      description: "Multimodal GPT-4o with temperature and top-p control.",
      capabilities: ["vision", "tools", "json-mode"],
      inputs: { omit: OPENAI_SAMPLING_OMIT },
    },
  ]
)

const ANTHROPIC_CATALOG = buildProviderCatalog(
  "Anthropic",
  ANTHROPIC_KEYWORDS,
  ANTHROPIC_EXECUTION,
  [
    {
      id: "claude-fable-5-2",
      label: "Claude Fable 5.2",
      description:
        "Anthropic highest-tier model for deep reasoning and long-horizon tasks.",
      badge: "new",
      capabilities: ["vision", "tools"],
      inputs: {
        omit: ANTHROPIC_ADAPTIVE_OMIT,
        add: [reasoningEffortPort(ANTHROPIC_5_EFFORTS)],
      },
    },
    {
      id: "claude-opus-5-5",
      label: "Claude Opus 5.5",
      description: "Flagship Claude Opus for complex coding and knowledge work.",
      badge: "new",
      capabilities: ["vision", "tools"],
      inputs: {
        omit: ANTHROPIC_ADAPTIVE_OMIT,
        add: [reasoningEffortPort(ANTHROPIC_5_EFFORTS)],
      },
    },
    {
      id: "claude-sonnet-5-5",
      label: "Claude Sonnet 5.5",
      description:
        "Best balance of speed and intelligence for general Anthropic workflows.",
      badge: "new",
      capabilities: ["vision", "tools"],
      inputs: {
        omit: ANTHROPIC_ADAPTIVE_OMIT,
        add: [reasoningEffortPort(ANTHROPIC_5_EFFORTS)],
      },
    },
    {
      id: "claude-haiku-5-5",
      label: "Claude Haiku 5.5",
      description: "Fastest, most cost-effective Claude 5 model.",
      badge: "new",
      capabilities: ["vision", "tools"],
      inputs: {
        omit: ANTHROPIC_ADAPTIVE_OMIT,
        add: [reasoningEffortPort(ANTHROPIC_5_EFFORTS)],
      },
    },
    {
      id: "claude-opus-4-6",
      label: "Claude Opus 4.6",
      description: "Previous-generation Opus with temperature and top-k controls.",
      capabilities: ["vision", "tools"],
      inputs: {
        ...ANTHROPIC_SAMPLING_INPUTS,
        add: [reasoningEffortPort(ANTHROPIC_46_EFFORTS)],
      },
    },
    {
      id: "claude-sonnet-4-6",
      label: "Claude Sonnet 4.6",
      description:
        "Previous-generation Sonnet with temperature and top-k controls.",
      capabilities: ["vision", "tools"],
      inputs: {
        ...ANTHROPIC_SAMPLING_INPUTS,
        add: [reasoningEffortPort(ANTHROPIC_46_EFFORTS)],
      },
    },
    {
      id: "claude-haiku-4-5",
      label: "Claude Haiku 4.5",
      description:
        "Previous-generation Haiku with temperature and top-k controls.",
      capabilities: ["vision", "tools"],
      inputs: ANTHROPIC_SAMPLING_INPUTS,
    },
  ]
)

const CATALOGS = [GOOGLE_CATALOG, OPENAI_CATALOG, ANTHROPIC_CATALOG] as const

const LLM_MODELS: readonly ControlOption[] = CATALOGS.flatMap(
  (catalog) => catalog.options
)

const LLM_VARIANTS: readonly NodeVariant[] = CATALOGS.flatMap(
  (catalog) => catalog.variants
)

export const llmChatNode = defineNode({
  type: LLM_CHAT_NODE_TYPE,
  label: "LLM Call",
  description: "Send a prompt to a language model and return its reply.",
  icon: "sparkles",
  behavior: "action",
  domain: "text",
  category: { group: "llm-call" },
  keywords: ["llm", "chat", "completion", "prompt", "ai"],
  status: "experimental",

  // Collapsed, which is what keeps the sampling knobs out of the node's resting
  // height — the difference between the two states in the designs.
  groups: [{ id: "settings", label: "Settings", collapsed: true, order: 10 }],

  inputs: [
    input.text("prompt", {
      label: "Prompt",
      required: true,
      order: 0,
      tooltip: "The instruction sent to the model.",
      control: {
        kind: "textarea",
        rows: 4,
        expandable: true,
        placeholder: "Enter your prompt…",
        connectedPlaceholder: "Prompt supplied by wired input…",
      },
    }),
    input.text("system_prompt", {
      label: "System Prompt",
      order: 1,
      tooltip: "Standing instructions applied before the prompt.",
      control: {
        kind: "textarea",
        rows: 3,
        expandable: true,
        placeholder: "You are a helpful assistant.",
        connectedPlaceholder: "System prompt supplied by wired input…",
      },
    }),

    // `list` renders the affordance that grows the field; `map` is what turns n
    // images into n parallel runs collected back into a list. Swapping to
    // "broadcast" would instead hand all n to a single call.
    input.image("images", {
      label: "Image (Vision)",
      order: 2,
      arity: "list",
      fanOut: "map",
      validation: { maxItems: 10, maxBytes: 20 * 1024 * 1024 },
    }),
    input.video("video", { label: "Video", order: 3 }),
    input.audio("audio", { label: "Audio", order: 4 }),
    input.file("file", { label: "File", order: 5 }),

    /* --- Settings ------------------------------------------------------- */

    // The variant selector. An ordinary port, so the choice is savable, wirable
    // and validated like every other value instead of being a second channel of
    // state beside `variantId`.
    input.select("model", LLM_MODELS, {
      label: "Model",
      required: true,
      group: "settings",
      order: 10,
      defaultValue: "gemini-3.5-flash",
    }),

    input.slider(
      "temperature",
      { min: 0, max: 2, step: 0.05, precision: 2 },
      {
        label: "Temperature",
        defaultValue: 0.7,
        group: "settings",
        order: 11,
        tooltip: "Higher values make the reply more random.",
      }
    ),
    input.slider(
      "top_p",
      { min: 0, max: 1, step: 0.01, precision: 2 },
      { label: "Top P", defaultValue: 1, group: "settings", order: 12 }
    ),
    input.slider(
      "top_k",
      { min: 1, max: 64, step: 1 },
      { label: "Top K", defaultValue: 40, group: "settings", order: 13 }
    ),
    input.number("max_tokens", {
      label: "Max Tokens",
      // Sized for reasoning models, which is every Gemini variant here. Their
      // reasoning tokens are billed against this same ceiling before a single
      // token of the answer is emitted — measured, a one-word reply spent 63
      // tokens reasoning and 1 answering. A cap of 1024 is therefore not "a
      // thousand tokens of answer", it is a thousand shared with a process the
      // prompt has no direct control over, and a long prompt can exhaust it
      // before the model says anything at all.
      defaultValue: 8192,
      group: "settings",
      order: 14,
      tooltip:
        "Shared between the model's internal reasoning and its reply. Set it too low and the reply comes back empty.",
      validation: { min: 1, max: 200_000, integer: true },
    }),
    input.text("stop_sequences", {
      label: "Stop Sequences",
      group: "settings",
      order: 15,
      arity: "list",
      tooltip: "Generation halts as soon as one of these appears.",
      control: { kind: "tags", placeholder: "e.g. END, STOP, ###" },
    }),
    input.boolean("json_mode", {
      label: "JSON Mode",
      defaultValue: false,
      group: "settings",
      order: 16,
      control: { kind: "switch", labels: ["False", "True"] },
    }),
  ],

  outputs: [
    output.text("response", {
      label: "Response",
      preview: {
        kind: "textarea",
        rows: 3,
        expandable: true,
        placeholder: "No output yet",
      },
    }),
  ],

  variants: {
    portId: "model",
    defaultId: "gemini-3.5-flash",
    // People look for "Gemini", not for "LLM Call", so each model earns its own
    // row in the add-node menu.
    listInPalette: true,
    options: LLM_VARIANTS,
  },

  execution: {
    runtime: "task",
    taskId: "llm.chat",
    // Bucketed by provider because the ceiling that matters belongs to the
    // upstream rate limit, which every node pointed at Google shares.
    /**
     * Deliberately small, and smaller than it looks like it should be.
     *
     * A concurrency limit bounds how many calls are *in flight*; Google's free
     * tier bounds how many are made *per minute* — as few as 5 RPM and 20 per
     * day on the Flash models, 15 RPM and 500 per day on the Lite ones. Those
     * are different quantities, and no concurrency setting expresses a rate:
     * at 5 in flight with a two-second call, this queue would issue about 150
     * requests a minute and spend most of them collecting 429s.
     *
     * So this number is a blast-radius control, not the rate limiter. The real
     * defence against exceeding a provider's rate is the task's retry policy
     * backing off on a 429, which is why `llm.gemini.chat` treats a rate-limit
     * failure as retryable while treating a refusal as permanent.
     *
     * `scope: "provider"` means one ceiling shared by every tenant, which is
     * honest while the API key is also shared. The day keys become per-tenant,
     * this becomes `scope: "org"` and the limit rises to whatever that tenant's
     * own plan allows.
     */
    concurrency: { scope: "provider", limit: 5 },
    retry: { maxAttempts: 3, minTimeoutMs: 1_000, factor: 2 },
    timeoutMs: 120_000,
    // Sampling, so identical inputs promise nothing about identical outputs —
    // but still worth reusing within one run so a diamond does not pay twice.
    deterministic: false,
    cacheable: true,
    requiredCredentials: ["provider-api-key"],
    // `pricing` is deliberately absent. The field drives a cost badge shown to
    // users, and a plausible-looking wrong rate is worse than no badge; fill it
    // in from the published price list when the task lands.
  },
})

nodeRegistry.register(llmChatNode)

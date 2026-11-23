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

import { defineNode } from "../registries/definition"
import { input, output } from "../registries/ports"
import { nodeRegistry } from "../registries/registry"

export const LLM_CHAT_NODE_TYPE = "llm.chat"

/**
 * The model dropdown, and the variant ids it selects between.
 *
 * Values are the exact ids the `@ai-sdk/google` provider takes, so the task can
 * hand a variant id straight to `google(id)` with no translation table in
 * between. Keeping them identical is the reason a variant id is a model id
 * rather than a friendly slug.
 */
const GEMINI_MODELS = [
  { value: "gemini-3.5-flash", label: "Gemini 3.5 Flash" },
  { value: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite" },
  { value: "gemini-3.7-flash", label: "Gemini 3.7 Flash", badge: "new" },
  { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro" }, // paid keys only
  { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
] as const

/**
 * Shared by every Gemini variant; merged over the node's own contract.
 *
 * Exported for the task that serves these variants. Its queue name is derived
 * from `provider`, and so is the queue the orchestrator dispatches to — both
 * have to read it from here, or the dispatch names a queue the worker never
 * declared and Trigger.dev refuses it.
 */
export const GEMINI_EXECUTION = {
  provider: "google",
  taskId: "llm.gemini.chat",
} as const

export const llmChatNode = defineNode({
  type: LLM_CHAT_NODE_TYPE,
  label: "LLM Call",
  description: "Send a prompt to a language model and return its reply.",
  icon: "sparkles",
  behavior: "action",
  domain: "text",
  category: { group: "llm-call" },
  keywords: ["llm", "chat", "completion", "prompt", "gemini", "google", "ai"],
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
    input.select("model", GEMINI_MODELS, {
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
    options: [
      {
        id: "gemini-3.5-flash",
        label: "Gemini 3.5 Flash",
        description: "Fast and multimodal. The default for most flows.",
        icon: "sparkles",
        capabilities: ["vision", "audio", "video", "tools", "json-mode"],
        execution: GEMINI_EXECUTION,
      },
      {
        id: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash Lite",
        description: "Cheapest tier. Text and images only.",
        icon: "sparkles",
        capabilities: ["vision", "json-mode"],
        // The lite tier takes no audio or video, so those ports simply are not
        // there — a missing handle explains itself better than a run-time
        // refusal after someone has waited in a queue.
        inputs: { omit: ["audio", "video"] },
        execution: GEMINI_EXECUTION,
      },
      {
        id: "gemini-3.7-flash",
        label: "Gemini 3.7 Flash",
        description: "Newest Flash generation.",
        icon: "sparkles",
        badge: "new",
        capabilities: ["vision", "audio", "video", "tools", "json-mode"],
        execution: GEMINI_EXECUTION,
      },
      {
        id: "gemini-2.5-pro",
        label: "Gemini 2.5 Pro",
        description: "Strongest reasoning. Requires a billed API key.",
        icon: "sparkles",
        // Google grants the Pro tiers *zero* free-tier quota — 0 requests per
        // minute and 0 per day, not a small allowance. On an unbilled key this
        // variant fails on the first call with a quota error that names neither
        // the plan nor the model, so the badge is the only warning a user gets
        // before spending a run finding out.
        badge: "paid",
        capabilities: ["vision", "audio", "video", "tools", "json-mode"],
        defaults: { temperature: 1 },
        execution: GEMINI_EXECUTION,
      },
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash",
        description: "Previous generation, still widely used.",
        icon: "sparkles",
        capabilities: ["vision", "audio", "video", "tools", "json-mode"],
        execution: GEMINI_EXECUTION,
      },
    ],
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

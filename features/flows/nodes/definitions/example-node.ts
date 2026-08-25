/**
 * A worked example, not a shipping node.
 *
 * It exists so the registry can be reviewed against something concrete: it
 * exercises variants driven by a Model port, a collapsed Settings group, a list
 * input that fans out, per-variant port patches, pricing and concurrency. Delete
 * it — or rename it into a real definition — once the real catalogue lands.
 *
 * The shape of a real definition file is exactly this: declare, then register.
 * Nothing else imports it by name, so adding a node is one new file plus one
 * line in whatever barrel imports the folder.
 */

import { defineNode } from "../registries/definition"
import { input, output } from "../registries/ports"
import { nodeRegistry } from "../registries/registry"

export const exampleLlmChatNode = defineNode({
  type: "example.llm-chat",
  label: "LLM Call",
  description: "Send a prompt to a language model and return its reply.",
  icon: "sparkles",
  behavior: "action",
  domain: "text",
  category: { group: "llm-call" },
  keywords: ["llm", "chat", "completion", "prompt", "gemini", "claude"],
  status: "experimental",

  // Folded away by default, which is what puts the sampling knobs behind the
  // "Settings" disclosure rather than in the node's resting height.
  groups: [{ id: "settings", label: "Settings", collapsed: true, order: 10 }],

  inputs: [
    input.text("prompt", {
      label: "Prompt",
      required: true,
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
      defaultValue: "You are a helpful assistant.",
      control: { kind: "textarea", rows: 3, expandable: true },
    }),

    // The list arity is what renders the "+" that grows the field, and `map`
    // is what turns n images into n parallel runs whose results are collected
    // back into a list. Swap it to "broadcast" and the node instead gets all n
    // images in a single call.
    input.image("images", {
      label: "Image (Vision)",
      arity: "list",
      fanOut: "map",
      validation: { maxItems: 10, maxBytes: 20 * 1024 * 1024 },
    }),
    input.video("video", { label: "Video" }),
    input.audio("audio", { label: "Audio" }),
    input.file("file", { label: "File" }),

    // The variant selector. An ordinary port, so it is savable, wirable and
    // validated like everything else rather than being a second state channel.
    input.select(
      "model",
      [
        { value: "gemini-3.5-flash", label: "Gemini 3.5 Flash" },
        { value: "claude-4.5-sonnet", label: "Claude 4.5 Sonnet" },
      ],
      { label: "Model", required: true, group: "settings", order: 0 }
    ),

    input.slider(
      "temperature",
      { min: 0, max: 2, step: 0.05, precision: 2 },
      { label: "Temperature", defaultValue: 0.7, group: "settings", order: 1 }
    ),
    input.number("max_tokens", {
      label: "Max Tokens",
      defaultValue: 1024,
      group: "settings",
      order: 2,
      validation: { min: 1, max: 200_000, integer: true },
    }),
    input.text("stop_sequences", {
      label: "Stop Sequences",
      group: "settings",
      order: 3,
      arity: "list",
      control: { kind: "tags", placeholder: "e.g. END, STOP, ###" },
    }),
    input.boolean("json_mode", {
      label: "JSON Mode",
      defaultValue: false,
      group: "settings",
      order: 4,
    }),
  ],

  outputs: [
    output.text("response", {
      label: "Response",
      preview: { kind: "textarea", rows: 3, placeholder: "No output yet" },
    }),
  ],

  variants: {
    portId: "model",
    defaultId: "gemini-3.5-flash",
    listInPalette: true,
    options: [
      {
        id: "gemini-3.5-flash",
        label: "Gemini 3.5 Flash",
        icon: "gemini",
        capabilities: ["vision", "audio", "video", "json-mode"],
        execution: {
          provider: "google",
          taskId: "llm.gemini.chat",
          pricing: {
            currency: "USD",
            unit: "token",
            perUnit: 0.000_000_005,
            displayPer: 1_000_000,
            dependsOn: ["prompt", "system_prompt", "max_tokens"],
          },
        },
      },
      {
        id: "claude-4.5-sonnet",
        label: "Claude 4.5 Sonnet",
        icon: "anthropic",
        capabilities: ["vision", "tools", "json-mode"],
        // No audio or video on this model, so those ports simply are not there
        // — a missing handle is a better explanation than a run-time refusal.
        inputs: { omit: ["audio", "video"] },
        defaults: { temperature: 1 },
        execution: {
          provider: "anthropic",
          taskId: "llm.anthropic.chat",
          pricing: {
            currency: "USD",
            unit: "token",
            perUnit: 0.000_003,
            displayPer: 1_000_000,
            dependsOn: ["prompt", "system_prompt", "max_tokens"],
          },
        },
      },
    ],
  },

  execution: {
    runtime: "task",
    taskId: "llm.chat",
    // Bucketed by provider because the ceiling that matters is the upstream
    // rate limit, which both variants of this node share with every other node
    // pointed at the same vendor.
    concurrency: { scope: "provider", limit: 50 },
    retry: { maxAttempts: 3, minTimeoutMs: 1_000, factor: 2 },
    timeoutMs: 120_000,
    // Sampling, so identical inputs are not promised identical outputs — but
    // still worth reusing inside one run so a diamond does not pay twice.
    deterministic: false,
    cacheable: true,
    requiredCredentials: ["provider-api-key"],
  },
})

nodeRegistry.register(exampleLlmChatNode)

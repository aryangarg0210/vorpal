import { defineNode, input, nodeRegistry, output } from "../registries"

export const IMAGE_ENHANCE_NODE_TYPE = "image.enhance"

const PRESET_OPTIONS = [
  { value: "none", label: "None" },
  { value: "warm", label: "Warm" },
  { value: "cool", label: "Cool" },
  { value: "vintage", label: "Vintage" },
  { value: "vivid", label: "Vivid" },
  { value: "matte", label: "Matte" },
  { value: "cinematic", label: "Cinematic" },
  { value: "golden_hour", label: "Golden Hour" },
  { value: "bw_dramatic", label: "B&W Dramatic" },
  { value: "bw_classic", label: "B&W Classic" },
  { value: "noir", label: "Noir" },
  { value: "fade", label: "Fade" },
  { value: "pastel", label: "Pastel" },
  { value: "teal_orange", label: "Teal & Orange" },
] as const

export const imageEnhanceNode = defineNode({
  type: IMAGE_ENHANCE_NODE_TYPE,
  schemaVersion: 1,
  label: "Enhance Image",
  description: "Automatically enhance image lighting, color, and tone.",
  icon: "sparkles",
  behavior: "action",
  domain: "image",
  category: { group: "edit-image" },
  keywords: [
    "enhance",
    "color",
    "brightness",
    "contrast",
    "saturation",
    "image",
  ],
  status: "stable",
  groups: [{ id: "settings", label: "Settings", collapsed: true, order: 10 }],
  inputs: [
    input.image("image", {
      label: "Image",
      required: true,
      order: 0,
    }),
    input.select("preset", PRESET_OPTIONS, {
      label: "Preset",
      defaultValue: "none",
      group: "settings",
      order: 10,
    }),
    input.slider(
      "brightness",
      { min: 0, max: 2, step: 0.05, precision: 2 },
      {
        label: "Brightness",
        defaultValue: 1,
        group: "settings",
        order: 11,
      }
    ),
    input.slider(
      "contrast",
      { min: 0, max: 2, step: 0.05, precision: 2 },
      {
        label: "Contrast",
        defaultValue: 1,
        group: "settings",
        order: 12,
      }
    ),
    input.slider(
      "saturation",
      { min: 0, max: 2, step: 0.05, precision: 2 },
      {
        label: "Saturation",
        defaultValue: 1,
        group: "settings",
        order: 13,
      }
    ),
  ],
  outputs: [
    output.image("output", {
      label: "Output Image",
      preview: { kind: "upload", preview: true },
    }),
  ],
  execution: {
    runtime: "task",
    taskId: "node.media.ai",
    provider: "transloadit",
    concurrency: { scope: "provider", limit: 10, bucket: "transloadit" },
    retry: { maxAttempts: 3, minTimeoutMs: 1_000, factor: 2 },
    timeoutMs: 600_000,
    deterministic: false,
    cacheable: true,
  },
})

nodeRegistry.register(imageEnhanceNode)

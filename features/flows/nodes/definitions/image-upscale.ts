import { defineNode, input, nodeRegistry, output } from "../registries"

export const IMAGE_UPSCALE_NODE_TYPE = "image.upscale"

const SCALE_OPTIONS = [
  { value: "2", label: "2x" },
  { value: "4", label: "4x" },
] as const

export const imageUpscaleNode = defineNode({
  type: IMAGE_UPSCALE_NODE_TYPE,
  schemaVersion: 1,
  label: "Upscale Image",
  description: "Increase image resolution using AI upscaling.",
  icon: "sparkles",
  behavior: "action",
  domain: "image",
  category: { group: "edit-image" },
  keywords: ["upscale", "super resolution", "enlarge", "hd", "image"],
  status: "stable",
  inputs: [
    input.image("image", {
      label: "Image",
      required: true,
      order: 0,
    }),
    input.select("scale", SCALE_OPTIONS, {
      label: "Scale",
      defaultValue: "2",
      order: 1,
    }),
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

nodeRegistry.register(imageUpscaleNode)

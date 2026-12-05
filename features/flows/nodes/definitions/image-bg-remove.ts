import { defineNode, input, nodeRegistry, output } from "../registries"

export const IMAGE_BG_REMOVE_NODE_TYPE = "image.bg_remove"

export const imageBgRemoveNode = defineNode({
  type: IMAGE_BG_REMOVE_NODE_TYPE,
  schemaVersion: 1,
  label: "Remove Background",
  description: "Remove the background from an image with transparency.",
  icon: "image",
  behavior: "action",
  domain: "image",
  category: { group: "edit-image" },
  keywords: ["background", "remove", "cutout", "transparent", "png", "image"],
  status: "stable",
  inputs: [
    input.image("image", {
      label: "Image",
      required: true,
      order: 0,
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

nodeRegistry.register(imageBgRemoveNode)

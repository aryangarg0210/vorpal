import { defineNode, input, nodeRegistry, output } from "../registries"

export const IMAGE_CROP_NODE_TYPE = "image.crop"

const FORMAT_OPTIONS = [
  { value: "png", label: "PNG" },
  { value: "jpeg", label: "JPEG" },
  { value: "webp", label: "WebP" },
] as const

export const imageCropNode = defineNode({
  type: IMAGE_CROP_NODE_TYPE,
  schemaVersion: 1,
  label: "Crop Image",
  description: "Crop an image to a rectangular region.",
  icon: "image",
  behavior: "action",
  domain: "image",
  category: { group: "edit-image" },
  keywords: ["crop", "trim", "cut", "image", "resize"],
  status: "stable",
  groups: [{ id: "settings", label: "Settings", collapsed: true, order: 10 }],
  inputs: [
    input.image("image", {
      label: "Input Image",
      required: true,
      order: 0,
      control: { kind: "upload", preview: false, placeholder: "Upload Image" },
    }),
    input.number("x", {
      label: "X",
      defaultValue: 0,
      order: 1,
      validation: { min: 0, integer: true },
    }),
    input.number("y", {
      label: "Y",
      defaultValue: 0,
      order: 2,
      validation: { min: 0, integer: true },
    }),
    input.number("width", {
      label: "Width",
      required: true,
      order: 3,
      validation: { min: 1, integer: true },
    }),
    input.number("height", {
      label: "Height",
      required: true,
      order: 4,
      validation: { min: 1, integer: true },
    }),
    input.select("format", FORMAT_OPTIONS, {
      label: "Format",
      group: "settings",
      order: 10,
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
    taskId: "node.media.image",
    concurrency: { scope: "org", limit: 20 },
    retry: { maxAttempts: 3, minTimeoutMs: 1_000, factor: 2 },
    timeoutMs: 300_000,
    deterministic: true,
    cacheable: true,
  },
})

nodeRegistry.register(imageCropNode)

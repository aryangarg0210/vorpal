import { defineNode, input, nodeRegistry, output } from "../registries"

export const IMAGE_FACE_DETECT_NODE_TYPE = "image.face_detect"

export const imageFaceDetectNode = defineNode({
  type: IMAGE_FACE_DETECT_NODE_TYPE,
  schemaVersion: 1,
  label: "Detect Faces",
  description: "Detect face bounding boxes and confidence scores in an image.",
  icon: "image",
  behavior: "action",
  domain: "image",
  category: { group: "edit-image" },
  keywords: ["face", "detect", "bounding box", "vision", "image"],
  status: "stable",
  inputs: [
    input.image("image", {
      label: "Image",
      required: true,
      order: 0,
    }),
    input.slider(
      "min_confidence",
      { min: 0, max: 100, step: 1 },
      {
        label: "Min Confidence",
        order: 1,
      }
    ),
  ],
  outputs: [
    output.json("faces", {
      label: "Faces",
    }),
  ],
  execution: {
    runtime: "task",
    taskId: "node.media.ai",
    provider: "transloadit",
    concurrency: { scope: "provider", limit: 10, bucket: "transloadit" },
    retry: { maxAttempts: 3, minTimeoutMs: 1_000, factor: 2 },
    timeoutMs: 600_000,
    deterministic: true,
    cacheable: true,
  },
})

nodeRegistry.register(imageFaceDetectNode)

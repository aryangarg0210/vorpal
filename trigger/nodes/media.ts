import "@/features/flows/execution/executors"

import { queueDeclarationFor } from "@/features/flows/execution/queues"
import { imageCropNode } from "@/features/flows/nodes/definitions/image-crop"
import { imageEnhanceNode } from "@/features/flows/nodes/definitions/image-enhance"

import { defineNodeTask } from "./node-task"

export const mediaImageTask = defineNodeTask("node.media.image", {
  machine: "small-1x",
  maxDuration: 300,
  queue: queueDeclarationFor(imageCropNode.execution.concurrency, {
    nodeType: imageCropNode.type,
  }),
})

export const mediaAiTask = defineNodeTask("node.media.ai", {
  machine: "micro",
  maxDuration: 600,
  queue: queueDeclarationFor(imageEnhanceNode.execution.concurrency, {
    nodeType: imageEnhanceNode.type,
    provider: imageEnhanceNode.execution.provider,
  }),
})

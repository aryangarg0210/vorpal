import { describe, expect, it } from "vitest"

import "@/features/flows/execution/executors"
import {
  executorFor,
  PermanentExecutorError,
} from "@/features/flows/execution/executors/registry"
import {
  createMediaExecutor,
  MEDIA_IMAGE_OUTPUT_PORT_ID,
  MEDIA_FACES_OUTPUT_PORT_ID,
  toBgRemoveOperation,
  toCropOperation,
  toEnhanceOperation,
  toFaceDetectOperation,
  toUpscaleOperation,
} from "@/features/flows/execution/executors/media"
import { planExecution } from "@/features/flows/execution/plan"
import {
  imageBgRemoveNode,
  imageCropNode,
  imageEnhanceNode,
  imageFaceDetectNode,
  imageUpscaleNode,
  llmChatNode,
  requestNode,
  responseNode,
} from "@/features/flows/nodes/definitions"
import {
  createNodeInstance,
  nodeRegistry,
  type AssetRef,
  type NodeExecutionInput,
  type NodeInstanceData,
  type PortValue,
} from "@/features/flows/nodes/registries"
import {
  MediaError,
  type MediaProcessor,
  type MediaRequest,
  type MediaResult,
} from "@/lib/media"

function makeAsset(id = "asset_1"): AssetRef {
  return {
    id,
    url: `https://cdn.example.test/${id}.png`,
    mimeType: "image/png",
    bytes: 1024,
    width: 800,
    height: 600,
  }
}

function makeInput(
  nodeType: string,
  values: Record<string, PortValue>
): NodeExecutionInput {
  return {
    nodeId: "node_1",
    nodeType,
    values,
    context: {
      orgId: "org_1",
      userId: "user_1",
      workflowId: "wf_1",
      runId: "run_1",
    },
  }
}

function makeFakeProcessor(
  handler: (req: MediaRequest) => Promise<MediaResult> | MediaResult
): { processor: MediaProcessor; requests: MediaRequest[] } {
  const requests: MediaRequest[] = []
  return {
    requests,
    processor: {
      async process(request) {
        requests.push(request)
        return handler(request)
      },
    },
  }
}

describe("createMediaExecutor", () => {
  it("converts image.crop values into MediaOperation and returns asset output and costUsdMicros", async () => {
    const sourceAsset = makeAsset("source_1")
    const derivedAsset = makeAsset("derived_crop")
    const { processor, requests } = makeFakeProcessor(() => ({
      asset: derivedAsset,
      costUsdMicros: 0,
      provider: "sharp",
    }))

    const executor = createMediaExecutor("image.crop", toCropOperation, {
      processor,
    })

    const output = await executor.execute(
      makeInput("image.crop", {
        image: sourceAsset,
        x: 10,
        y: 20,
        width: 200,
        height: 150,
      })
    )

    expect(requests).toHaveLength(1)
    expect(requests[0]).toEqual({
      asset: sourceAsset,
      operation: {
        kind: "image.crop",
        x: 10,
        y: 20,
        width: 200,
        height: 150,
      },
      context: {
        orgId: "org_1",
        userId: "user_1",
        workflowId: "wf_1",
        runId: "run_1",
      },
    })
    expect(output.outputs).toEqual({
      [MEDIA_IMAGE_OUTPUT_PORT_ID]: derivedAsset,
    })
    expect(output.costUsdMicros).toBe(0)
    expect(output.costUsd).toBe(0)
  })

  it("converts image.upscale string scale into numeric MediaOperation and preserves costUsdMicros", async () => {
    const sourceAsset = makeAsset("source_up")
    const upscaledAsset = makeAsset("upscaled_1")
    const { processor, requests } = makeFakeProcessor(() => ({
      asset: upscaledAsset,
      costUsdMicros: 2500,
      provider: "transloadit",
    }))

    const executor = createMediaExecutor("image.upscale", toUpscaleOperation, {
      processor,
    })

    const output = await executor.execute(
      makeInput("image.upscale", {
        image: sourceAsset,
        scale: "4",
      })
    )

    expect(requests[0]?.operation).toEqual({
      kind: "image.upscale",
      scale: 4,
    })
    expect(output.outputs).toEqual({
      [MEDIA_IMAGE_OUTPUT_PORT_ID]: upscaledAsset,
    })
    expect(output.costUsdMicros).toBe(2500)
    expect(output.costUsd).toBeCloseTo(0.0025)
  })

  it("maps image.face_detect JSON detections onto the faces output port", async () => {
    const sourceAsset = makeAsset("source_face")
    const facesPayload = {
      faces: [{ x1: 10, y1: 20, x2: 50, y2: 60, confidence: 92 }],
    }
    const { processor, requests } = makeFakeProcessor(() => ({
      data: facesPayload,
      costUsdMicros: 1200,
      provider: "transloadit",
    }))

    const executor = createMediaExecutor(
      "image.face_detect",
      toFaceDetectOperation,
      { processor }
    )

    const output = await executor.execute(
      makeInput("image.face_detect", {
        image: sourceAsset,
        min_confidence: 80,
      })
    )

    expect(requests[0]?.operation).toEqual({
      kind: "image.face_detect",
      minConfidence: 80,
    })
    expect(output.outputs).toEqual({
      [MEDIA_FACES_OUTPUT_PORT_ID]: facesPayload,
    })
    expect(output.costUsdMicros).toBe(1200)
  })

  it("throws PermanentExecutorError when input.values.image is missing or not an AssetRef", async () => {
    const { processor, requests } = makeFakeProcessor(() => ({
      asset: makeAsset("unused"),
      costUsdMicros: 0,
      provider: "sharp",
    }))

    const executor = createMediaExecutor(
      "image.bg_remove",
      toBgRemoveOperation,
      { processor }
    )

    await expect(
      executor.execute(makeInput("image.bg_remove", {}))
    ).rejects.toBeInstanceOf(PermanentExecutorError)

    await expect(
      executor.execute(
        makeInput("image.bg_remove", { image: "https://not-an-asset-ref" })
      )
    ).rejects.toBeInstanceOf(PermanentExecutorError)

    expect(requests).toHaveLength(0)
  })

  it("maps non-retryable MediaError to PermanentExecutorError and rethrows retryable MediaError unchanged", async () => {
    const nonRetryable = new MediaError("invalid_input", "Crop out of bounds", {
      retryable: false,
    })
    const nonRetryableFake = makeFakeProcessor(() => {
      throw nonRetryable
    })
    const nonRetryableExecutor = createMediaExecutor(
      "image.crop",
      () => ({ kind: "image.crop", x: 0, y: 0, width: 100, height: 100 }),
      { processor: nonRetryableFake.processor }
    )

    const err1 = await nonRetryableExecutor
      .execute(makeInput("image.crop", { image: makeAsset() }))
      .catch((error: unknown) => error)

    expect(err1).toBeInstanceOf(PermanentExecutorError)
    expect((err1 as PermanentExecutorError).nodeType).toBe("image.crop")
    expect((err1 as PermanentExecutorError).message).toBe("Crop out of bounds")

    const retryable = new MediaError(
      "provider_unavailable",
      "Transloadit 503",
      { retryable: true }
    )
    const retryableFake = makeFakeProcessor(() => {
      throw retryable
    })
    const retryableExecutor = createMediaExecutor(
      "image.enhance",
      () => ({ kind: "image.enhance" }),
      { processor: retryableFake.processor }
    )

    const err2 = await retryableExecutor
      .execute(makeInput("image.enhance", { image: makeAsset() }))
      .catch((error: unknown) => error)

    expect(err2).toBe(retryable)
    expect(err2).not.toBeInstanceOf(PermanentExecutorError)
  })

  it("maps image.enhance settings and rejects invalid crop/upscale parameters", async () => {
    const enhancedAsset = makeAsset("enhanced_1")
    const { processor, requests } = makeFakeProcessor(() => ({
      asset: enhancedAsset,
      costUsdMicros: 500,
      provider: "transloadit",
    }))

    const enhanceExecutor = createMediaExecutor(
      "image.enhance",
      toEnhanceOperation,
      { processor }
    )
    const result = await enhanceExecutor.execute(
      makeInput("image.enhance", {
        image: makeAsset("src_enhance"),
        preset: "vivid",
        brightness: 1.1,
        contrast: 1.05,
        saturation: 0.95,
      })
    )

    expect(requests[0]?.operation).toEqual({
      kind: "image.enhance",
      preset: "vivid",
      brightness: 1.1,
      contrast: 1.05,
      saturation: 0.95,
    })
    expect(result.outputs).toEqual({
      [MEDIA_IMAGE_OUTPUT_PORT_ID]: enhancedAsset,
    })

    const cropExecutor = createMediaExecutor("image.crop", toCropOperation, {
      processor,
    })
    await expect(
      cropExecutor.execute(
        makeInput("image.crop", {
          image: makeAsset(),
          x: -1,
          y: 0,
          width: 100,
          height: 100,
        })
      )
    ).rejects.toBeInstanceOf(PermanentExecutorError)

    const upscaleExecutor = createMediaExecutor(
      "image.upscale",
      toUpscaleOperation,
      { processor }
    )
    await expect(
      upscaleExecutor.execute(
        makeInput("image.upscale", {
          image: makeAsset(),
          scale: "3",
        })
      )
    ).rejects.toBeInstanceOf(PermanentExecutorError)
  })

  it("forwards valid format on image.crop and rejects invalid format", async () => {
    const croppedAsset = makeAsset("cropped_webp")
    const { processor, requests } = makeFakeProcessor(() => ({
      asset: croppedAsset,
      costUsdMicros: 0,
      provider: "sharp",
    }))

    const cropExecutor = createMediaExecutor("image.crop", toCropOperation, {
      processor,
    })

    await cropExecutor.execute(
      makeInput("image.crop", {
        image: makeAsset("src_crop"),
        x: 0,
        y: 0,
        width: 120,
        height: 80,
        format: "webp",
      })
    )

    expect(requests[0]?.operation).toEqual({
      kind: "image.crop",
      x: 0,
      y: 0,
      width: 120,
      height: 80,
      format: "webp",
    })

    await expect(
      cropExecutor.execute(
        makeInput("image.crop", {
          image: makeAsset("src_crop"),
          x: 0,
          y: 0,
          width: 120,
          height: 80,
          format: "gif",
        })
      )
    ).rejects.toBeInstanceOf(PermanentExecutorError)
  })
})

describe("media node definitions, executors & planExecution", () => {
  it("registers all 5 media definitions and executors", () => {
    const types = [
      "image.crop",
      "image.enhance",
      "image.upscale",
      "image.bg_remove",
      "image.face_detect",
    ]
    for (const type of types) {
      expect(nodeRegistry.get(type)).toBeDefined()
      expect(executorFor(type)).toBeDefined()
    }
  })

  it("validates a chained request -> image.crop -> image.enhance -> llm.chat -> response graph", () => {
    const reqData = createNodeInstance(requestNode)
    reqData.dynamicPorts = [
      {
        id: "field_1",
        policyId: "field",
        type: "image",
        label: "photo",
        order: 0,
      },
      {
        id: "field_2",
        policyId: "field",
        type: "text",
        label: "prompt",
        order: 1,
      },
    ]

    const cropData: NodeInstanceData = {
      ...createNodeInstance(imageCropNode),
      values: {
        ...createNodeInstance(imageCropNode).values,
        width: 256,
        height: 256,
      },
    }

    const enhanceData = createNodeInstance(imageEnhanceNode)
    const llmData = createNodeInstance(llmChatNode)
    const resData: NodeInstanceData = {
      ...createNodeInstance(responseNode),
      dynamicPorts: [
        {
          id: "result_1",
          policyId: "result",
          type: "text",
          label: "answer",
          order: 0,
        },
      ],
    }

    const plan = planExecution({
      nodes: [
        { id: "req", type: requestNode.type, data: reqData },
        { id: "crop", type: imageCropNode.type, data: cropData },
        { id: "enhance", type: imageEnhanceNode.type, data: enhanceData },
        { id: "llm", type: llmChatNode.type, data: llmData },
        { id: "res", type: responseNode.type, data: resData },
      ],
      edges: [
        {
          id: "e1",
          source: "req",
          sourceHandle: "field_1",
          target: "crop",
          targetHandle: "image",
        },
        {
          id: "e2",
          source: "crop",
          sourceHandle: MEDIA_IMAGE_OUTPUT_PORT_ID,
          target: "enhance",
          targetHandle: "image",
        },
        {
          id: "e3",
          source: "enhance",
          sourceHandle: MEDIA_IMAGE_OUTPUT_PORT_ID,
          target: "llm",
          targetHandle: "images",
        },
        {
          id: "e4",
          source: "req",
          sourceHandle: "field_2",
          target: "llm",
          targetHandle: "prompt",
        },
        {
          id: "e5",
          source: "llm",
          sourceHandle: "response",
          target: "res",
          targetHandle: "result_1",
        },
      ],
    })

    expect(plan.issues.filter((i) => i.severity === "error")).toEqual([])
    expect(plan.runnable).toBe(true)
    expect(plan.levels).toEqual([
      ["req"],
      ["crop"],
      ["enhance"],
      ["llm"],
      ["res"],
    ])

    const plannedCrop = plan.nodes.find((n) => n.id === "crop")!
    expect(plannedCrop.execution).toMatchObject({
      runtime: "task",
      taskId: "node.media.image",
      deterministic: true,
      cacheable: true,
      concurrency: { scope: "org", limit: 20 },
    })

    const plannedEnhance = plan.nodes.find((n) => n.id === "enhance")!
    expect(plannedEnhance.execution).toMatchObject({
      runtime: "task",
      taskId: "node.media.ai",
      provider: "transloadit",
      deterministic: false,
      cacheable: true,
      concurrency: { scope: "provider", limit: 10, bucket: "transloadit" },
    })

    expect(imageUpscaleNode.execution.taskId).toBe("node.media.ai")
    expect(imageBgRemoveNode.execution.taskId).toBe("node.media.ai")
    expect(imageFaceDetectNode.execution.taskId).toBe("node.media.ai")
  })
})

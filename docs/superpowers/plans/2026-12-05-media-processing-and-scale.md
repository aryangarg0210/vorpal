# Swappable Media Processing & Asset Scale Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add swappable media utility nodes (`image.crop`, `image.resize`, `image.enhance`, `image.upscale`, `image.bg_remove`, `image.face_detect`) backed by Cloudflare R2, Transloadit, and local `sharp`, plus 1M-user asset lifecycle maintenance.

**Architecture:** All media utility nodes cross one deep module seam (`processMedia`) rather than calling provider SDKs directly. `processMedia` hides routing, Transloadit `/http/import` + streaming R2 copy-back (with config-flag switch to `/cloudflare/store` on paid plans), `wait.forToken` webhook pauses for long jobs, and fallback/local `sharp` execution behind injected adapters so tests run without module mocking or live network calls.

**Tech Stack:** TypeScript 5, Next.js 16 (App Router), Trigger.dev v4 (`task`, `schedules.task`, `wait.createToken` / `wait.forToken` / `wait.completeToken`), Drizzle ORM on Neon Postgres, Cloudflare R2 (`@aws-sdk/client-s3` + `@aws-sdk/lib-storage`), `@transloadit/node`, `sharp`, Vitest.

**Spec:** Phase 1 R2 storage baseline is already shipped (`lib/storage/`, `assets` table in `lib/db/schema.ts`, `/api/assets/*`, `UploadControl`, `WorkflowThumbnailPicker`, and run-time URL hydration in `trigger/workflow-run.ts`). This plan covers Phases 2–4.

---

## Global Constraints

- **Module depth & DI (`codebase-design`):** Callers cross one interface (`processMedia`). Inject `ObjectStoragePort`, `AssetStore`, and `MediaAdapter` dependencies into functions/factories rather than instantiating singletons inside business logic or using `vi.mock` in new tests.
- **Bundle isolation:** Node definitions under `features/flows/nodes/definitions/` must remain pure serializable data with zero imports from `lib/media/`, `lib/storage/`, `@transloadit/node`, `sharp`, or `@aws-sdk/*`.
- **No-comment rule (`AGENTS.md`):** Default to no comments; add one-line comments only for a non-obvious *why* (e.g. a library quirk or security invariant).
- **Schema discipline (`AGENTS.md`):** Edit `lib/db/schema.ts`, run `pnpm db:generate`, inspect SQL, and apply with `pnpm db:migrate`. Never use `drizzle-kit push`.
- **Tenant & SSRF boundary:** Every derived asset produced by a utility node must be recorded in `assets` scoped to `orgId` with `source: "derived"` and returned as a fresh `AssetRef` (`id` + signed R2 URL).
- **Verification before completion:** Every task passes `pnpm test`, `pnpm typecheck`, and `pnpm lint` before moving on; no PR exceeds 1.5K LOC.

---

## Domain Glossary (Delta for `lib/media/`)

- **Stored Asset:** An immutable byte object in R2 tracked by a row in `assets` (`id`, `orgId`, `bucketKey`, `status`).
- **AssetRef:** The serializable workflow port reference (`id`, `url`, `mimeType`, `bytes`, `width`, `height`, `durationMs`, `thumbnailUrl`).
- **Media Operation:** A discriminated union describing one stateless transform or analysis (`image.crop`, `image.enhance`, `image.upscale`, `image.bg_remove`, `image.face_detect`, `video.trim`, `video.thumbnail`, `audio.transcribe`).
- **Media Adapter:** An interchangeable implementation behind the `MediaProcessor` seam (`transloadit`, `sharp`, or future providers like Replicate/fal.ai).
- **Result Ingestor:** The streaming bridge that copies a provider's temporary output URL into `ObjectStoragePort` and records a durable `ready` row in `assets`.

---

## Review Focus

1. **Failed streaming copy-back leaves orphan R2 bytes or fake `ready` asset:** Test that when `ResultIngestor` throws mid-stream, `ObjectStoragePort.deleteObjects` cleans up any partial key and `assets` never transitions to `ready`.
2. **Forged or replayed Transloadit `notify_url` webhook:** Test that `/api/webhooks/transloadit` rejects invalid/missing HMAC-SHA256 signatures with `401` and handles duplicate `ASSEMBLY_COMPLETED` callbacks idempotently.
3. **Large video output buffered in worker heap:** Test that `ResultIngestor` passes the `Response.body` stream straight to `ObjectStoragePort.putStream` without calling `.arrayBuffer()` / buffering in RAM.
4. **Provider 4xx / quota-exhausted vs transient 429/5xx:** Test that invalid media inputs or free-tier quota limits throw a permanent `MediaError` (mapped to `PermanentExecutorError` so Trigger.dev aborts retries), whereas 429/5xx throw a retryable error—and when configured, `CompositeRouter` falls back to the secondary adapter on quota/availability errors.
5. **Orphan `pending` uploads & expired derived assets at 1M-user scale:** Test that `purgeExpiredAssets` deletes R2 objects in batches before deleting/updating DB rows and continues past single-item R2 failures without halting the batch.

---

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `configs/config.ts` | modify | Add `config.transloadit` (`key`, `secret`, `exportCredentials`, `webhookSecret`) and `config.media` route overrides |
| `lib/media/types.ts` | create | `MediaOperation`, `MediaRequest`, `MediaResult`, `MediaAdapter`, `MediaError` |
| `lib/media/ingest.ts` | create | `ingestExternalMedia` — streams external output URLs into `ObjectStoragePort` and registers `derived` `AssetRef`s |
| `lib/media/router.ts` | create | `processMedia` deep module — routes operations by config, enforces abort/error classification, supports fallback |
| `lib/media/adapters/transloadit.ts` | create | `TransloaditAdapter` — `/http/import` assembly builder, step registry, free-tier copy-back vs paid `/cloudflare/store`, HMAC verification |
| `lib/media/adapters/sharp.ts` | create | `SharpAdapter` — deterministic local `image.crop` and `image.resize` streaming into R2 |
| `lib/media/index.ts` | create | Lazy singleton wiring (`getMediaProcessor`) from `configs/config.ts` + `getObjectStorage()` |
| `lib/media/media.test.ts` | create | Seam-level unit tests with injected in-memory adapters & `ObjectStoragePort` fakes |
| `app/api/webhooks/transloadit/route.ts` | create | HMAC-verified webhook handler calling Trigger.dev `wait.completeToken` |
| `trigger/nodes/media.ts` | create | Trigger.dev tasks (`media.image`, `media.ai`) via `defineNodeTask` with `queueFor` concurrency |
| `features/flows/nodes/definitions/image-*.ts` | create | Pure definitions for `image.crop`, `image.enhance`, `image.upscale`, `image.bg_remove`, `image.face_detect` |
| `features/flows/nodes/definitions/index.ts` | modify | Register the new utility node definitions |
| `features/flows/execution/executors/media.ts` | create | Provider-agnostic node executors calling `processMedia` |
| `features/flows/execution/executors/index.ts` | modify | Register media executors |
| `lib/storage/asset-repository.ts` | modify | Add `listStalePendingAssets`, `listDeletedOrExpiredAssets`, `hardDeleteAssetsByIds`, and `insertDerivedAsset` |
| `trigger/maintenance/purge-assets.ts` | create | Daily Trigger.dev schedule sweeping abandoned `pending`, expired `derived`, and soft-deleted assets |

---

## Pre-Agreed Test Seams (Confirm Before Phase 2 Coding)

| Task | Seam Under Test | Catches | Misses |
|---|---|---|---|
| Task 1 | `ingestExternalMedia(input, deps)` | Streaming `putStream` wiring, MIME/size checks, `assets` row creation, partial-upload cleanup | Live R2 network TLS / CORS behavior |
| Task 2 | `processMedia(request, deps)` | Operation-to-adapter routing, `PermanentExecutorError` mapping, quota fallback | Concrete adapter SDK payloads |
| Task 3 | `createTransloaditAdapter(deps)` | `/http/import` step generation, HMAC signature check, free-tier copy-back vs `/cloudflare/store` branch | Live Transloadit API schema changes |
| Task 4 | `createSharpAdapter(deps)` | Pixel-accurate `image.crop` / `image.resize` bounds, format output, invalid coordinate errors | Large-memory OOM under extreme pixel counts |
| Task 5 | `handleTransloaditWebhook(req, deps)` | HMAC-SHA256 verification, `401` on tamper, idempotent `completeToken` dispatch | Trigger.dev live HTTP transport |
| Task 6 | `mediaExecutors` (`execute(input, deps)`) | Port value validation, `MediaOperation` construction, `AssetRef` & `costUsdMicros` emission | React Flow canvas rendering |
| Task 7 | `purgeStaleAssets(deps)` | Batch R2 `deleteObjects` ordering, per-item failure isolation, `pending` vs `deleted` grace windows | Neon Postgres SQL syntax (checked via Drizzle/migrate) |

---

### Task 1: Result Ingestor (`ingestExternalMedia`)

**Files:**
- Create: `lib/media/types.ts`
- Create: `lib/media/ingest.ts`
- Modify: `lib/storage/asset-repository.ts`
- Test: `lib/media/media.test.ts`

**Interfaces:**
- Consumes: `ObjectStoragePort` (`putStream`, `createPresignedReadUrl`, `deleteObjects`), `buildDerivedKey`
- Produces: `ingestExternalMedia(input: IngestMediaInput, deps: IngestDeps): Promise<AssetRef>` and `MediaOperation`, `MediaRequest`, `MediaResult`, `MediaAdapter`, `MediaError`

- [ ] **Step 1: Write the failing test**

In `lib/media/media.test.ts`, test `ingestExternalMedia` with a fake `fetch` returning a `ReadableStream`, an in-memory `ObjectStoragePort` recording `putStream` / `deleteObjects`, and an injected `insertDerivedAsset` callback:
- Assert `putStream` receives the stream directly (never calling `.arrayBuffer()`), and the returned `AssetRef` has `id`, `url` (signed), `mimeType`, and `bytes`.
- Assert that if `insertDerivedAsset` throws, `storage.deleteObjects([key])` is called cleanly (Review Focus #1 & #3).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test lib/media/media.test.ts`
Expected: FAIL (`Cannot find module './ingest'`).

- [ ] **Step 3: Implement `lib/media/types.ts`, `insertDerivedAsset` in `lib/storage/asset-repository.ts`, and `lib/media/ingest.ts`**

Define `MediaError` (`code: "invalid_input" | "quota_exceeded" | "provider_unavailable" | "upstream"` + `retryable: boolean`), `MediaOperation`, `MediaAdapter`, and `ingestExternalMedia` (validating HTTP 2xx, `normalizeMimeType`, `Content-Length <= MAX_UPLOAD_BYTES`, streaming `response.body` to `storage.putStream`, inserting `ready` `assets` row, and deleting the R2 key in `catch` if DB write fails).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test lib/media/media.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/media/types.ts lib/media/ingest.ts lib/storage/asset-repository.ts lib/media/media.test.ts
git commit -m "feat(media): add domain contracts and streaming R2 result ingestor"
```

---

### Task 2: Deep Module Router (`processMedia`)

**Files:**
- Create: `lib/media/router.ts`
- Modify: `configs/config.ts`
- Test: `lib/media/media.test.ts`

**Interfaces:**
- Consumes: `MediaOperation`, `MediaAdapter`, `MediaError` (`lib/media/types.ts`)
- Produces: `processMedia(request: MediaRequest, deps: MediaRouterDeps): Promise<MediaResult>`

- [ ] **Step 1: Write the failing test**

In `lib/media/media.test.ts`, test `processMedia` with two stub `MediaAdapter`s (`primary`, `fallback`):
- Routes an operation to the configured primary adapter by `operation.kind`.
- When primary fails with `MediaError("quota_exceeded", { retryable: false })` and `fallback.supports(op.kind)` is true, delegates to `fallback` (Review Focus #4).
- When an adapter fails with non-retryable `invalid_input` (and no fallback applies), throws non-retryable `MediaError` without invoking fallback.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test lib/media/media.test.ts`
Expected: FAIL (`Cannot find module './router'`).

- [ ] **Step 3: Implement `lib/media/router.ts` and `config.transloadit` / `config.media` in `configs/config.ts`**

Keep `processMedia` small and dependency-injected: resolve ordered adapters from `deps.routes[request.operation.kind] ?? deps.defaultOrder`, invoke first supporting adapter, and retry on fallback only for `quota_exceeded` or `provider_unavailable`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test lib/media/media.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add configs/config.ts lib/media/router.ts lib/media/media.test.ts
git commit -m "feat(media): add swappable media processor router"
```

---

### Task 3: Transloadit Adapter (`/http/import` + Copy-Back / `/cloudflare/store`)

**Files:**
- Create: `lib/media/adapters/transloadit.ts`
- Test: `lib/media/media.test.ts`
- Deps: `pnpm add @transloadit/node` (and `@transloadit/utils` if needed for webhook HMAC)

**Interfaces:**
- Consumes: `MediaAdapter`, `ingestExternalMedia`, `ObjectStoragePort`
- Produces: `createTransloaditAdapter(deps: TransloaditAdapterDeps): MediaAdapter` and `verifyTransloaditSignature(body: string, signatureHeader: string, secret: string): boolean`

- [ ] **Step 1: Write the failing test**

Test `createTransloaditAdapter` with an injected fake Transloadit client (`createAssembly`):
- Generates `/http/import` step pointing at a short-lived signed R2 URL (`url` from `request.asset.url`) + robot step for `image.enhance`, `image.upscale`, `image.bg_remove`, `image.face_detect`.
- In free-tier mode (`exportCredentials` unset), passes `assembly.results[step][0].ssl_url` to `ingest` and returns the durable `AssetRef` (or JSON detections for `image.face_detect`).
- In paid mode (`exportCredentials` set), appends `/cloudflare/store` step and skips `ingest` copy-back.
- Maps Transloadit 4xx / `INVALID_FILE_META_DATA` / quota error to non-retryable `MediaError`, and 429/5xx to retryable `MediaError`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test lib/media/media.test.ts`
Expected: FAIL (`Cannot find module './adapters/transloadit'`).

- [ ] **Step 3: Install `@transloadit/node` and implement `lib/media/adapters/transloadit.ts`**

Use the installed `docs-transloadit-robots` skill (`npx -y @transloadit/node docs robots get ... -j`) to verify every robot name and parameter key (`/http/import`, `/image/resize`, `/image/enhance`, `/image/upscale`, `/image/bgremove`, `/image/facedetect`, `/cloudflare/store`) before writing step builders.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test lib/media/media.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml lib/media/adapters/transloadit.ts lib/media/media.test.ts
git commit -m "feat(media): add Transloadit adapter with R2 bridge and /cloudflare/store toggle"
```

---

### Task 4: Local `sharp` Adapter (`image.crop`, `image.resize`)

**Files:**
- Create: `lib/media/adapters/sharp.ts`
- Create: `lib/media/index.ts`
- Test: `lib/media/media.test.ts`
- Deps: `pnpm add sharp`

**Interfaces:**
- Consumes: `MediaAdapter`, `ObjectStoragePort`, `insertDerivedAsset`
- Produces: `createSharpAdapter(deps): MediaAdapter` and `getMediaProcessor(): { process(req): Promise<MediaResult> }`

- [ ] **Step 1: Write the failing test**

Using a real 4x4 PNG generated in memory via `sharp`, test `createSharpAdapter`:
- Crops a `2x2` region at `(1, 1)` and asserts `storage.putStream` receives a valid PNG of dimensions `2x2` with `costUsdMicros: 0` (no watermark, zero Transloadit quota).
- Rejects out-of-bounds crop rectangles with non-retryable `MediaError("invalid_input", ...)`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test lib/media/media.test.ts`
Expected: FAIL (`Cannot find module './adapters/sharp'`).

- [ ] **Step 3: Install `sharp`, implement `lib/media/adapters/sharp.ts` and `lib/media/index.ts`**

Stream input from `fetch(request.asset.url)` into `sharp()` pipeline and stream output to `storage.putStream`, recording the derived `assets` row.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test lib/media/media.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml lib/media/adapters/sharp.ts lib/media/index.ts lib/media/media.test.ts
git commit -m "feat(media): add local sharp adapter for watermark-free crop and resize"
```

---

### Task 5: Webhook Handler for Long Jobs (`wait.forToken`)

**Files:**
- Create: `app/api/webhooks/transloadit/route.ts`
- Modify: `lib/media/adapters/transloadit.ts` (optional `waitForToken` hook for async video/audio assemblies)
- Test: `lib/media/media.test.ts`

**Interfaces:**
- Consumes: `verifyTransloaditSignature`, Trigger.dev `wait.completeToken`
- Produces: `handleTransloaditWebhook(request: Request, deps)` + Next.js `POST /api/webhooks/transloadit`

- [ ] **Step 1: Write the failing test**

Test `handleTransloaditWebhook` (Review Focus #2):
- Missing or invalid `signature` returns `401` and never calls `completeToken`.
- Valid HMAC-SHA256 signature on form-encoded `transloadit` + `signature` payload calls `completeToken(tokenId, assemblyPayload)` once and returns `200`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test lib/media/media.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `handleTransloaditWebhook` and `app/api/webhooks/transloadit/route.ts`**

Validate HMAC with `crypto.timingSafeEqual` against `config.transloadit.secret`, verify `tokenId` query param format, and call `wait.completeToken(tokenId, payload)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test lib/media/media.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/api/webhooks/transloadit/route.ts lib/media/adapters/transloadit.ts lib/media/media.test.ts
git commit -m "feat(media): add signed Transloadit webhook route for wait.forToken"
```

---

### Task 6: Media Node Definitions, Executors & Trigger Tasks

**Files:**
- Create: `features/flows/nodes/definitions/image-crop.ts`
- Create: `features/flows/nodes/definitions/image-enhance.ts`
- Create: `features/flows/nodes/definitions/image-upscale.ts`
- Create: `features/flows/nodes/definitions/image-bg-remove.ts`
- Create: `features/flows/nodes/definitions/image-face-detect.ts`
- Modify: `features/flows/nodes/definitions/index.ts`
- Create: `features/flows/execution/executors/media.ts`
- Modify: `features/flows/execution/executors/index.ts`
- Create: `trigger/nodes/media.ts`
- Modify: `trigger/workflow-run.ts` (import `./nodes/media` if needed for type/bundle registration)
- Test: `features/flows/execution/media-executor.test.ts`

**Interfaces:**
- Consumes: `defineNode`, `registerExecutor`, `defineNodeTask`, `getMediaProcessor`
- Produces: 5 utility node definitions + `mediaImageTask` / `mediaAiTask` Trigger.dev tasks + `media` executors

- [ ] **Step 1: Write the failing test**

In `features/flows/execution/media-executor.test.ts`, test the executor factory (`createMediaExecutor`) with an injected fake processor:
- Converts `NodeExecutionInput` values (`image`, `x`, `y`, `width`, `height`, `scale`, etc.) into `MediaOperation` + returns `{ outputs: { image: AssetRef }, costUsdMicros }`.
- Maps non-retryable `MediaError` into `PermanentExecutorError` and rethrows retryable `MediaError` unchanged.
- Verify `planExecution` validates graphs chaining `request` → `image.crop` → `image.enhance` → `llm.chat` → `response`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test features/flows/execution/media-executor.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement pure node definitions, `features/flows/execution/executors/media.ts`, and `trigger/nodes/media.ts`**

Keep definitions purely declarative (`execution.taskId: "node.media.image"` or `"node.media.ai"`, `concurrency` scoped by `org` / `provider: "transloadit"`). Register definitions and executors.

- [ ] **Step 4: Run test + full verification**

Run: `pnpm test && pnpm typecheck && pnpm lint`
Expected: All test suites PASS, 0 TS errors, 0 ESLint errors.

- [ ] **Step 5: Commit**

```bash
git add features/flows/nodes/definitions/ features/flows/execution/executors/ trigger/nodes/media.ts trigger/workflow-run.ts
git commit -m "feat(nodes): add image crop, enhance, upscale, bg-remove, and face-detect nodes"
```

---

### Task 7: Asset Purge & Scale Maintenance Schedule

**Files:**
- Modify: `lib/storage/asset-repository.ts`
- Create: `lib/storage/purge.ts`
- Create: `trigger/maintenance/purge-assets.ts`
- Test: `lib/storage/storage.test.ts`

**Interfaces:**
- Consumes: `ObjectStoragePort.deleteObjects`, `assets` table
- Produces: `purgeStaleAssets(deps): Promise<{ deletedCount: number; failedCount: number }>` + `maintenance.purge-assets` daily cron (`15 4 * * *`)

- [ ] **Step 1: Write the failing test**

In `lib/storage/storage.test.ts`, test `purgeStaleAssets` (Review Focus #5):
- Deletes R2 keys in batches BEFORE deleting DB rows.
- If `storage.deleteObjects` throws for a chunk, falls back or isolates the failure and does NOT delete those DB rows while still purging unaffected assets.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test lib/storage/storage.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement repository queries, `lib/storage/purge.ts`, and `trigger/maintenance/purge-assets.ts`**

Query `status = 'pending'` older than 24h, `expiresAt < now`, and `deletedAt < now - 24h` in batches of 500 using partial indexes already added in `0006_assets_storage.sql`.

- [ ] **Step 4: Run full verification**

Run: `pnpm test && pnpm typecheck && pnpm lint`
Expected: PASS across entire repository.

- [ ] **Step 5: Commit**

```bash
git add lib/storage/asset-repository.ts lib/storage/purge.ts trigger/maintenance/purge-assets.ts lib/storage/storage.test.ts
git commit -m "chore(storage): add daily purge schedule for pending and expired assets"
```

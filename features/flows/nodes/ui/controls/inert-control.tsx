"use client"

import { memo, type FC } from "react"

import type { ControlProps } from "./types"

/**
 * Renders nothing.
 *
 * An `any` port is a wiring target, not something a person fills in, so it
 * resolves to `{ kind: "custom", id: "none" }`. Having a real component for
 * that keeps the dispatch map total — every kind has a renderer — instead of
 * making every call site handle a missing one.
 */
// Typed via `FC<ControlProps>` rather than a named parameter so it still
// satisfies the dispatch map without binding props it does not read.
const InertControlImpl: FC<ControlProps> = () => null

export const InertControl = memo(InertControlImpl)

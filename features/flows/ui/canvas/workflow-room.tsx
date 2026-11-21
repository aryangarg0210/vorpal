"use client"

import type { ReactNode } from "react"
import { LiveblocksProvider, RoomProvider } from "@liveblocks/react/suspense"

// Every Liveblocks surface on this route — the canvas cursors and the toolbar's
// avatar stack — is rendered somewhere below this component, so the stylesheets
// live here. Importing them once, in a single module, is also what fixes their
// order: the dark theme only overrides correctly when it follows the base sheet.
import "@liveblocks/react-ui/styles.css"
import "@liveblocks/react-flow/styles.css"
// The attributes build rather than the media-query one: next-themes toggles a
// `dark` class, so following the OS would ignore an explicit theme choice.
import "@liveblocks/react-ui/styles/dark/attributes.css"

import { RoomConnectionListener } from "./room-connection-listener"

/**
 * Only set when `liveblocks dev` launched the app, and inlined at build time
 * like every `NEXT_PUBLIC_` value. Left undefined it points at the hosted
 * service, which is what production wants.
 */
const baseUrl = process.env.NEXT_PUBLIC_LIVEBLOCKS_BASE_URL

/**
 * A tab hidden this long drops its connection and rejoins when shown again.
 * An idle background tab otherwise holds a seat in the room and a connection
 * against the plan's limits indefinitely.
 */
const BACKGROUND_KEEP_ALIVE_MS = 5 * 60 * 1000

/**
 * Turns the user ids Liveblocks reports for a room into names and avatars.
 * Liveblocks batches the ids it needs and expects one entry back per id, in the
 * order asked — the route preserves that, including nulls for ids it cannot
 * resolve.
 */
async function resolveUsers({ userIds }: { userIds: readonly string[] }) {
  const response = await fetch("/api/liveblocks-users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userIds }),
  })

  if (!response.ok) {
    // Returning nothing degrades to anonymous cursors rather than breaking the
    // canvas, which is the right trade for a decorative lookup.
    return undefined
  }

  const { users } = (await response.json()) as {
    users: (Liveblocks["UserMeta"]["info"] | null)[]
  }

  return users.map((user) => user ?? undefined)
}

type WorkflowRoomProps = {
  roomId: string
  children: ReactNode
}

/**
 * Connects a workflow route to its Liveblocks room.
 *
 * Authentication goes through `/api/liveblocks-auth`, never a public API key —
 * the browser gets a token minted from the Clerk session, so the room it may
 * join is decided on the server and cannot be widened from here.
 *
 * This deliberately provides context only, with no loading boundary of its own.
 * It wraps the whole route so that chrome outside the canvas — the toolbar's
 * avatar stack today — can read presence; putting a boundary here would make
 * the page chrome wait on the canvas's storage before any of it could paint.
 * Each consumer brings its own `ClientSideSuspense` instead.
 */

export function WorkflowRoom({ roomId, children }: WorkflowRoomProps) {
  return (
    <LiveblocksProvider
      authEndpoint="/api/liveblocks-auth"
      baseUrl={baseUrl}
      resolveUsers={resolveUsers}
      backgroundKeepAliveTimeout={BACKGROUND_KEEP_ALIVE_MS}
      // Warns before a tab closes with edits the server has not confirmed.
      preventUnsavedChanges
    >
      {/* A person joins with no pointer on the canvas until they move it, so
          this is the honest starting value rather than a placeholder. Storage
          needs no counterpart: `useLiveblocksFlow` creates the `flow` object
          itself when the room is first written to. */}
      <RoomProvider id={roomId} initialPresence={{ cursor: null }}>
        <RoomConnectionListener />
        {children}
      </RoomProvider>
    </LiveblocksProvider>
  )
}

import type { LiveblocksFlow } from "@liveblocks/react-flow"
import type { Edge, Node } from "@xyflow/react"

/**
 * Global Liveblocks types. Declaring them here types every hook in the app at
 * once — `useStorage`, `useOthers`, `useSelf` and the React Flow bindings all
 * read from this interface, so there is nothing to pass around at the call site.
 *
 * https://liveblocks.io/docs/api-reference/liveblocks-react#Typing-your-data
 */
declare global {
  interface Liveblocks {
    // Per-user, ephemeral, and dropped the moment someone disconnects.
    Presence: {
      // Written by `<Cursors />` from `@liveblocks/react-flow`, which stores
      // canvas-space coordinates under this exact key and sets it to `null`
      // when the pointer leaves the canvas.
      cursor: { x: number; y: number } | null
    }

    // The room's durable, conflict-free document.
    Storage: {
      // `useLiveblocksFlow`'s default `storageKey`. The generic is widened to
      // React Flow's base `Node`/`Edge` rather than the `BuiltInNode` default
      // so custom node types registered in `node-types.ts` type-check here
      // without this declaration having to name each one.
      //
      // Optional because the hook creates this itself the first time a room is
      // written to. Declaring it required would oblige every `RoomProvider` to
      // pass an `initialStorage` that then races the hook for ownership of the
      // same key.
      flow?: LiveblocksFlow<Node, Edge>
    }

    // Set server-side in the auth endpoint from the signed-in Clerk user. The
    // client can never spoof these, which is the point of resolving them there.
    UserMeta: {
      id: string
      info: {
        name: string
        avatar?: string
        // Used to tint each collaborator's cursor.
        color: string
      }
    }
  }
}

// `declare global` only applies from inside a module.
export {}

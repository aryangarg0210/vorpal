"use client"

import { ClientSideSuspense } from "@liveblocks/react/suspense"
import { AvatarStack } from "@liveblocks/react-ui"

/**
 * Avatars of everyone currently in this workflow's room, for the canvas
 * toolbar.
 *
 * The stack is presence-backed, so it needs no storage and updates the moment
 * somebody joins or leaves. Names and images come from `resolveUsers` in
 * `WorkflowRoom`, which resolves Clerk users scoped to the active org.
 */
export function WorkflowAvatarStack() {
  return (
    // `null` rather than a skeleton: this is ambient chrome, and a placeholder
    // flashing in the toolbar for the length of a websocket handshake draws
    // more attention than the avatars themselves.
    <ClientSideSuspense fallback={null}>
      {/* Four before collapsing into a +N — enough to show the whole room at
          this instance's five-seat cap without crowding the Run button. */}
      <AvatarStack max={4} size={24} />
    </ClientSideSuspense>
  )
}

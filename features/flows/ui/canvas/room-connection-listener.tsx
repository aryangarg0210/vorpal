"use client"

import {
  useErrorListener,
  useLostConnectionListener,
} from "@liveblocks/react/suspense"

import { toast } from "@/components/ui/toast"

/**
 * Tells the person when the room connection is in trouble.
 *
 * Without it a refused or dropped connection is silent: the canvas keeps
 * accepting edits that are going nowhere. Renders nothing; it only listens,
 * and must sit inside `RoomProvider`: `useErrorListener` only needs the
 * client, but `useLostConnectionListener` reads the room and throws without
 * one.
 */
export function RoomConnectionListener() {
  useErrorListener((error) => {
    if (error.context.type !== "ROOM_CONNECTION_ERROR") return

    // -1 = authentication failed, 4001 = no access, 4005 = room full,
    // 4006 = room id changed. Each leaves the canvas read-only in effect.
    const description =
      error.context.code === 4005
        ? "This workflow has too many people in it right now."
        : error.context.code === 4001 || error.context.code === -1
          ? "You no longer have access to this workflow. Try reloading."
          : "Reload the page to reconnect."

    toast.add({
      title: "Couldn't connect to this workflow",
      description,
      type: "error",
    })
  })

  useLostConnectionListener((event) => {
    if (event === "lost") {
      toast.add({
        title: "Reconnecting…",
        description: "Changes you make now will sync once you're back online.",
        type: "warning",
      })
    } else if (event === "restored") {
      toast.add({ title: "Reconnected", type: "success" })
    } else {
      toast.add({
        title: "Connection lost",
        description: "Reload the page to keep editing.",
        type: "error",
      })
    }
  })

  return null
}

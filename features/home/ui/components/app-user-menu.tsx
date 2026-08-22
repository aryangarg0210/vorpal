"use client"

import { useUser, UserButton } from "@clerk/nextjs"

export function AppUserMenu() {
  const { user } = useUser()

  return (
    <div className="flex items-center gap-2 px-2 py-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
      <UserButton />
      <span className="truncate text-sm font-medium group-data-[collapsible=icon]:hidden">
        {user?.fullName}
      </span>
    </div>
  )
}

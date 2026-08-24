"use client"

import { OrganizationSwitcher } from "@clerk/nextjs"

/**
 * Active-organization switcher for the sidebar footer.
 *
 * Everything in this app is scoped to the active org — workflows, and the
 * Liveblocks rooms behind them — so switching org changes what the whole UI is
 * looking at, which is why this sits with the account controls rather than in
 * the nav.
 */
export function AppOrgSwitcher() {
  return (
    <OrganizationSwitcher
      // This Clerk instance runs with `force_organization_selection`, so there
      // is no personal account to fall back to. Stating it here keeps the menu
      // honest rather than relying on the instance setting to hide the entry.
      hidePersonal
      // Deliberately not `/flows/:slug/...`: this instance has org slugs
      // disabled, so `orgSlug` is always null and the `:slug` token would
      // resolve to nothing. Routing to the list — rather than staying put — is
      // also what a switch means here, since the workflow currently open
      // belongs to the org being switched away from and would 404.
      afterCreateOrganizationUrl="/flows"
      afterSelectOrganizationUrl="/flows"
      appearance={{
        elements: {
          rootBox: "w-full",
          // Matches the padding `AppUserMenu` uses, so the two footer rows line
          // up on the same left edge.
          organizationSwitcherTrigger: "w-full justify-start gap-2 px-2 py-1",
        },
      }}
    />
  )
}

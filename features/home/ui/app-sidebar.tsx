import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarSeparator,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"

import { AppOrgSwitcher } from "./components/app-org-switcher"
import { AppSidebarNav } from "./components/app-sidebar-nav"
import { AppUserMenu } from "./components/app-user-menu"

const SIDEBAR_TOOLTIP_DELAY = 300

export function AppSidebar() {
  return (
    <TooltipProvider delay={SIDEBAR_TOOLTIP_DELAY}>
      <Sidebar collapsible="icon" variant="floating">
        <SidebarHeader>
          <div className="flex items-center justify-between px-2 py-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
            <span className="text-lg font-semibold tracking-tight group-data-[collapsible=icon]:hidden">
              Vorpal
            </span>
            <SidebarTrigger />
          </div>
        </SidebarHeader>
        <SidebarContent>
          <AppSidebarNav />
        </SidebarContent>
        <SidebarFooter>
          {/* Dropped entirely on the icon rail rather than shrunk to its
              avatar: Clerk owns the trigger's internals, and at ~48px wide it
              spilled past the rail. The switcher is reachable again one click
              away, by expanding the sidebar. */}
          <div className="flex flex-col gap-2 group-data-[collapsible=icon]:hidden">
            <AppOrgSwitcher />
            <SidebarSeparator className="mx-0" />
          </div>
          <AppUserMenu />
        </SidebarFooter>
      </Sidebar>
    </TooltipProvider>
  )
}

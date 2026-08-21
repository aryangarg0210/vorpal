import { unstable_cache } from "next/cache"

import type { Workflow } from "./types"

// Backend not implemented yet — these stand in for real fetchers.
// Wrapped in unstable_cache now so, once wired to a real source, reads
// are served from cache instead of hitting the backend on every request.

const getSystemWorkflowsUncached = async (): Promise<Workflow[]> => {
  return [];
}

export const getSystemWorkflows = unstable_cache(
  getSystemWorkflowsUncached,
  ["system-workflows"],
  { tags: ["system-workflows"], revalidate: 3600 }
)

const getYourWorkflowsUncached = async (userId: string): Promise<Workflow[]> => {
  void userId
  return []
}

export const getYourWorkflows = unstable_cache(
  getYourWorkflowsUncached,
  ["your-workflows"],
  { tags: ["your-workflows"], revalidate: 60 }
)

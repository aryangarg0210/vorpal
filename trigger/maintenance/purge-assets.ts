import { logger, schedules } from "@trigger.dev/sdk"

import { purgeStaleAssets } from "@/lib/storage/purge"

export const purgeAssetsTask = schedules.task({
  id: "maintenance.purge-assets",
  cron: { pattern: "15 4 * * *" },
  machine: "micro",
  maxDuration: 600,

  run: async () => {
    const result = await purgeStaleAssets()
    logger.log("Asset purge complete", result)
    return result
  },
})

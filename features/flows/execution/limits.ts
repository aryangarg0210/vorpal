/**
 * How large one run is allowed to be.
 *
 * Every number here bounds work a single click can buy. The graph arrives from
 * a browser, and a fan-out's width is decided by data at run time, so without
 * a ceiling one run could queue thousands of paid model calls, exhaust the
 * free plan's shared queue for every other tenant, and write a trace larger
 * than the database it lives in. Values are deliberately modest for the free
 * tier and are the only place to raise them.
 */

/** Nodes in one graph. The planner rejects larger graphs before parsing them. */
export const MAX_GRAPH_NODES = 200

/** Edges in one graph. */
export const MAX_GRAPH_EDGES = 1_000

/** Items one node may fan out over. */
export const MAX_FAN_OUT_ITEMS = 100

/** Node runs one workflow run may dispatch across all of its levels. */
export const MAX_RUN_DISPATCHES = 500

/**
 * Runs one org may have queued or running at once.
 *
 * The free plan runs ten tasks at a time across every tenant. Without a
 * per-org ceiling one org pressing Run repeatedly owns all ten, and everyone
 * else's runs wait behind it.
 */
export const MAX_LIVE_RUNS_PER_ORG = 3

/** Runs one org may start in a rolling 24 hours. */
export const MAX_DAILY_RUNS_PER_ORG = 100

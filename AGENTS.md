<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->
# Code comments

- Default to no comments. Names and types should explain the code.
- Only add a comment for a non-obvious *why*: a workaround, a library quirk, or a constraint the code can't show. Keep it to one line where possible.
- No doc blocks that restate what a component or function does, no section-divider banners, no comments narrating the next line, and no "placeholder"/"for now" notes.

<!-- BEGIN:neon-drizzle-agent-rules -->
# Database: Neon Postgres + Drizzle ORM

- Schema lives in `lib/db/schema.ts`; the query client is `lib/db/index.ts` (`db`, using the `neon-http` driver against pooled `DATABASE_URL`).
- Never edit the database schema by hand. Change `lib/db/schema.ts`, then run `pnpm db:generate` to create a migration and `pnpm db:migrate` to apply it.
- Never use `drizzle-kit push` (there is deliberately no `db:push` script). Push bypasses migration history and drifts the database away from `drizzle/`: it cannot express hand-edited SQL such as the partitioned `workflow_node_runs` or the pg_partman setup, and a branch built with it fails its next `db:migrate`. Commit every generated migration in the same PR as the schema change. For DDL drizzle cannot generate, use `pnpm drizzle-kit generate --custom --name=<name>`.
- `drizzle.config.ts` runs migrations against `DATABASE_URL_UNPOOLED` (direct connection) — required for Neon; migrations over the pooled connection can fail.
- The Neon workspace is linked via `.neon` (gitignored). Use `neon checkout <branch>` to switch/create branches, which also pulls that branch's env into `.env.local`.
- Local dev is pinned to the `dev-drizzle-setup` branch, not `production`.
<!-- END:neon-drizzle-agent-rules -->

<!-- TRIGGER.DEV SKILLS START -->
## Trigger.dev agent skills

Trigger.dev's APIs move fast and change often — do NOT rely on training data or vague/general knowledge of Trigger.dev for this project; it will be wrong or outdated. This project has Trigger.dev agent skills installed in `.agents/skills/` (symlinked into `.claude/skills/`). Before writing or changing any Trigger.dev code (background tasks, scheduled tasks, realtime, or chat.agent AI agents), load the most relevant skill: `trigger-authoring-chat-agent`, `trigger-authoring-tasks`, `trigger-tasks`, `trigger-chat-agent-advanced`, `trigger-cost-savings`, `trigger-getting-started`, `trigger-setup`, `trigger-realtime`, `trigger-realtime-and-frontend`.
<!-- TRIGGER.DEV SKILLS END -->

import { neon } from "@neondatabase/serverless"
import { drizzle } from "drizzle-orm/neon-http"

import { config } from "@/configs/config"

import * as schema from "./schema"

const sql = neon(config.database.url)

export const db = drizzle(sql, { schema })

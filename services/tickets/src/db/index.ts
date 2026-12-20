import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { Env } from "../config/env.config.js";
import * as schema from "./schema.js";

export const pool = new Pool({
  connectionString: Env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  ssl: Env.IS_PROD ? { rejectUnauthorized: false } : false,
});

export const db = drizzle({ client: pool, schema });

export const checkDatabaseHealth = async (): Promise<boolean> => {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
};

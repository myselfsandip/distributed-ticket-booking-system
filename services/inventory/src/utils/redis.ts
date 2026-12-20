import { Redis } from "ioredis";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";

/**
 * Atomic Redis Lua admission gate script (Layer 1 stock control).
 * KEYS[1] = tier stock key ("stock:tier:<tierId>")
 * ARGV[1] = requested qty
 * Returns:
 *   -2 if key is not initialized in Redis (caller falls back to Postgres truth & seeds)
 *   -1 if insufficient stock in Redis gate
 *   >= 0 remaining stock after atomic decrement
 */
const DECREMENT_STOCK_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then
  return -2
end
local avail = tonumber(current)
local qty = tonumber(ARGV[1])
if avail < qty then
  return -1
end
return redis.call('DECRBY', KEYS[1], qty)
`;

const INCREMENT_STOCK_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then
  return -1
end
return redis.call('INCRBY', KEYS[1], tonumber(ARGV[1]))
`;

const stockKey = (tierId: string) => `stock:tier:${tierId}`;

let client: Redis | null = null;
let ready = false;

export const initRedis = (): void => {
  if (!Env.REDIS_ENABLED) {
    logger.info("Redis admission gate disabled (REDIS_ENABLED=false) — using Postgres-only mode");
    return;
  }

  client = new Redis(Env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: false,
    retryStrategy: (times: number) => Math.min(times * 250, 3000),
  });

  client.on("ready", () => {
    ready = true;
    logger.info("Redis admission gate connected");
  });

  client.on("error", (err: Error) => {
    ready = false;
    logger.warn("Redis connection error", { error: err.message });
  });

  client.on("close", () => {
    ready = false;
  });
};

export const isRedisReady = (): boolean => ready && client !== null;

export const redisHealthStatus = (): "connected" | "disabled" | "disconnected" => {
  if (!Env.REDIS_ENABLED) return "disabled";
  return ready ? "connected" : "disconnected";
};

export const tryRedisReserve = async (
  tierId: string,
  qty: number
): Promise<"ok" | "sold_out" | "bypass"> => {
  if (!isRedisReady() || !client) return "bypass";
  try {
    const res = Number(await client.eval(DECREMENT_STOCK_LUA, 1, stockKey(tierId), String(qty)));
    if (res === -2) return "bypass";
    if (res === -1) return "sold_out";
    return "ok";
  } catch (err) {
    logger.warn("Redis Lua reserve failed, bypassing to Postgres truth", {
      tierId,
      error: err instanceof Error ? err.message : String(err),
    });
    return "bypass";
  }
};

export const compensateRedisStock = async (tierId: string, qty: number): Promise<void> => {
  if (!isRedisReady() || !client) return;
  try {
    await client.eval(INCREMENT_STOCK_LUA, 1, stockKey(tierId), String(qty));
  } catch (err) {
    logger.warn("Failed to compensate Redis counter", {
      tierId,
      qty,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export const setRedisStockCounter = async (tierId: string, available: number): Promise<void> => {
  if (!isRedisReady() || !client) return;
  try {
    await client.set(stockKey(tierId), String(Math.max(0, available)));
  } catch (err) {
    logger.warn("Failed to set Redis stock counter", {
      tierId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export const closeRedis = async (): Promise<void> => {
  if (client) {
    await client.quit().catch(() => {});
    client = null;
    ready = false;
  }
};

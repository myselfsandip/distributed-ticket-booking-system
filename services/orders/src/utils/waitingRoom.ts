import crypto from "node:crypto";
import { Redis } from "ioredis";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";

const queueKey = (eventId: string) => `queue:event:${eventId}`;

let client: Redis | null = null;
let ready = false;

// In-memory fallback sorted map when Redis is disabled (local dev)
const memoryQueues = new Map<string, Map<string, number>>();

export const initRedis = (): void => {
  if (!Env.REDIS_ENABLED) {
    logger.info("Waiting room using in-memory fallback (REDIS_ENABLED=false)");
    return;
  }

  client = new Redis(Env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    retryStrategy: (times: number) => Math.min(times * 250, 3000),
  });

  client.on("ready", () => {
    ready = true;
    logger.info("Redis waiting room connected");
  });
  client.on("error", (err: Error) => {
    ready = false;
    logger.warn("Redis waiting room error", { error: err.message });
  });
  client.on("close", () => {
    ready = false;
  });
};

export const redisHealthStatus = (): "connected" | "disabled" | "disconnected" => {
  if (!Env.REDIS_ENABLED) return "disabled";
  return ready ? "connected" : "disconnected";
};

export const closeRedis = async (): Promise<void> => {
  if (client) {
    await client.quit().catch(() => {});
    client = null;
    ready = false;
  }
};

export const joinQueue = async (
  eventId: string,
  userId: string
): Promise<{ position: number; totalWaiting: number; etaSeconds: number }> => {
  const score = Date.now();

  if (ready && client) {
    // NX ensures re-joining preserves original FIFO timestamp
    await client.zadd(queueKey(eventId), "NX", score, userId);
    const rank = await client.zrank(queueKey(eventId), userId);
    const total = await client.zcard(queueKey(eventId));
    const position = (rank ?? 0) + 1;
    return {
      position,
      totalWaiting: total,
      etaSeconds: Math.max(0, Math.ceil(position / Env.QUEUE_ADMIT_PER_SECOND)),
    };
  }

  let map = memoryQueues.get(eventId);
  if (!map) {
    map = new Map<string, number>();
    memoryQueues.set(eventId, map);
  }
  if (!map.has(userId)) {
    map.set(userId, score);
  }
  const sorted = Array.from(map.entries()).sort((a, b) => a[1] - b[1]);
  const idx = sorted.findIndex(([uid]) => uid === userId);
  const position = idx >= 0 ? idx + 1 : sorted.length;
  return {
    position,
    totalWaiting: sorted.length,
    etaSeconds: Math.max(0, Math.ceil(position / Env.QUEUE_ADMIT_PER_SECOND)),
  };
};

export const getQueuePosition = async (eventId: string, userId: string): Promise<number> => {
  if (ready && client) {
    const rank = await client.zrank(queueKey(eventId), userId);
    if (rank === null) return 0;
    return rank + 1;
  }

  const map = memoryQueues.get(eventId);
  if (!map || !map.has(userId)) return 0;
  const sorted = Array.from(map.entries()).sort((a, b) => a[1] - b[1]);
  const idx = sorted.findIndex(([uid]) => uid === userId);
  return idx >= 0 ? idx + 1 : 0;
};

export const removeFromQueue = async (eventId: string, userId: string): Promise<void> => {
  if (ready && client) {
    await client.zrem(queueKey(eventId), userId).catch(() => {});
    return;
  }
  memoryQueues.get(eventId)?.delete(userId);
};

export const signQueueToken = (eventId: string, userId: string): string => {
  const exp = Math.floor(Date.now() / 1000) + Env.QUEUE_TOKEN_TTL_SECONDS;
  const payload = Buffer.from(JSON.stringify({ eid: eventId, uid: userId, exp }))
    .toString("base64url");
  const sig = crypto
    .createHmac("sha256", Env.QUEUE_TOKEN_SECRET)
    .update(payload)
    .digest("base64url");
  return `qt_${payload}.${sig}`;
};

export const verifyQueueToken = (
  token: string,
  expectedEventId: string,
  expectedUserId: string
): boolean => {
  if (!token.startsWith("qt_")) return false;
  const body = token.slice(3);
  const parts = body.split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;

  const expectedSig = crypto
    .createHmac("sha256", Env.QUEUE_TOKEN_SECRET)
    .update(payload)
    .digest("base64url");

  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      eid: string;
      uid: string;
      exp: number;
    };
    if (parsed.exp < Math.floor(Date.now() / 1000)) return false;
    return parsed.eid === expectedEventId && parsed.uid === expectedUserId;
  } catch {
    return false;
  }
};

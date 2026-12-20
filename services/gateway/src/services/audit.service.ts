import { db } from "../db/index.js";
import { auditLogs } from "../db/schema.js";
import { logger } from "../config/logger.js";

interface AuditEntry {
  userId?: string | null;
  action: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  correlationId?: string | null;
  metadata?: Record<string, unknown>;
}

export const recordAuditLog = async (entry: AuditEntry): Promise<void> => {
  try {
    await db.insert(auditLogs).values({
      userId: entry.userId ?? null,
      action: entry.action,
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent ?? null,
      correlationId: entry.correlationId ?? null,
      metadata: entry.metadata ?? null,
    });
  } catch (err) {
    logger.warn("Failed to persist audit log", {
      action: entry.action,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

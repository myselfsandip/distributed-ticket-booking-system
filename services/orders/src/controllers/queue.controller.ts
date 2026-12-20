import type { Request, Response } from "express";
import { asyncHandler } from "../config/asyncHandler.js";
import { Env } from "../config/env.config.js";
import { HTTPSTATUS } from "../config/http.config.js";
import { BadRequestException } from "../utils/app-error.js";
import {
  getQueuePosition,
  joinQueue,
  removeFromQueue,
  signQueueToken,
} from "../utils/waitingRoom.js";
import { joinQueueSchema } from "../validators/orders.validator.js";

export const joinQueueController = asyncHandler(async (req: Request, res: Response) => {
  const input = joinQueueSchema.parse(req.body);
  const status = await joinQueue(input.eventId, req.user!.id);
  res.status(HTTPSTATUS.OK).json({
    message: "Joined waiting room",
    data: {
      eventId: input.eventId,
      ...status,
    },
  });
});

/**
 * Server-Sent Events stream for waiting room queue position.
 * Sends position updates every second until user is admitted, then emits a signed queue token.
 */
export const queueStatusSseController = asyncHandler(async (req: Request, res: Response) => {
  const eventId = typeof req.query.eventId === "string" ? req.query.eventId.trim() : "";
  if (!eventId) {
    throw new BadRequestException("Query parameter 'eventId' is required");
  }

  const userId = req.user!.id;

  // Ensure user is registered in the queue before streaming
  let pos = await getQueuePosition(eventId, userId);
  if (pos === 0) {
    const joined = await joinQueue(eventId, userId);
    pos = joined.position;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  sendEvent({
    status: "WAITING",
    eventId,
    position: pos,
    etaSeconds: Math.max(0, Math.ceil(pos / Env.QUEUE_ADMIT_PER_SECOND)),
  });

  const interval = setInterval(async () => {
    pos = Math.max(0, pos - Env.QUEUE_ADMIT_PER_SECOND);
    if (pos === 0) {
      clearInterval(interval);
      await removeFromQueue(eventId, userId);
      const queueToken = signQueueToken(eventId, userId);
      sendEvent({
        status: "ADMITTED",
        eventId,
        position: 0,
        queueToken,
        expiresInSeconds: Env.QUEUE_TOKEN_TTL_SECONDS,
      });
      res.end();
      return;
    }

    sendEvent({
      status: "WAITING",
      eventId,
      position: pos,
      etaSeconds: Math.max(0, Math.ceil(pos / Env.QUEUE_ADMIT_PER_SECOND)),
    });
  }, 1000);

  req.on("close", () => {
    clearInterval(interval);
  });
});

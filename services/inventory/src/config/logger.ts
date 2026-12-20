import winston from "winston";
import { Env } from "./env.config.js";

export const logger = winston.createLogger({
  level: Env.LOG_LEVEL,
  defaultMeta: { service: "inventory" },
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    Env.IS_PROD
      ? winston.format.json()
      : winston.format.combine(
          winston.format.colorize(),
          winston.format.printf(({ timestamp, level, message, correlationId, ...meta }) => {
            const cid = correlationId ? ` [${correlationId}]` : "";
            const rest = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : "";
            return `${timestamp} ${level}${cid}: ${message}${rest}`;
          })
        )
  ),
  transports: [new winston.transports.Console()],
});

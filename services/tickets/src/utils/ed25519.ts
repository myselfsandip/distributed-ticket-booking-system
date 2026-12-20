import crypto from "node:crypto";
import { Env } from "../config/env.config.js";
import { logger } from "../config/logger.js";

export interface QrTicketPayload {
  tid: string;
  eid: string;
  tier: string;
  v: number;
  iat: number;
}

let privateKey: crypto.KeyObject;
let publicKey: crypto.KeyObject;
let publicKeyPem: string;

if (Env.ED25519_PRIVATE_KEY_PEM && Env.ED25519_PUBLIC_KEY_PEM) {
  privateKey = crypto.createPrivateKey(Env.ED25519_PRIVATE_KEY_PEM.replace(/\\n/g, "\n"));
  publicKey = crypto.createPublicKey(Env.ED25519_PUBLIC_KEY_PEM.replace(/\\n/g, "\n"));
  publicKeyPem = Env.ED25519_PUBLIC_KEY_PEM.replace(/\\n/g, "\n");
  logger.info("Loaded Ed25519 signing keypair from environment");
} else {
  const generated = crypto.generateKeyPairSync("ed25519");
  privateKey = generated.privateKey;
  publicKey = generated.publicKey;
  publicKeyPem = generated.publicKey.export({ type: "spki", format: "pem" }).toString();
  logger.warn("Using ephemeral Ed25519 keypair (set ED25519_PRIVATE_KEY_PEM / PUBLIC_KEY_PEM in production)");
}

export const getPublicKeyPem = (): string => publicKeyPem;

export const signQrTicket = (input: {
  ticketId: string;
  eventId: string;
  tierName: string;
  version: number;
}): { signedPayload: string; qrSignature: string } => {
  const payloadObj: QrTicketPayload = {
    tid: input.ticketId,
    eid: input.eventId,
    tier: input.tierName,
    v: input.version,
    iat: Math.floor(Date.now() / 1000),
  };

  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sigBuffer = crypto.sign(null, Buffer.from(payloadB64), privateKey);
  const qrSignature = sigBuffer.toString("base64url");

  return {
    signedPayload: `${payloadB64}.${qrSignature}`,
    qrSignature,
  };
};

export const verifyQrTicket = (
  raw: string
): { valid: true; payload: QrTicketPayload } | { valid: false; reason: string } => {
  const parts = raw.trim().split(".");
  if (parts.length !== 2) {
    return { valid: false, reason: "Malformed QR payload format" };
  }
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) {
    return { valid: false, reason: "Missing QR payload or signature" };
  }

  try {
    const sigBuf = Buffer.from(sigB64, "base64url");
    const isOk = crypto.verify(null, Buffer.from(payloadB64), publicKey, sigBuf);
    if (!isOk) {
      return { valid: false, reason: "Invalid Ed25519 signature" };
    }
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as QrTicketPayload;
    if (!payload.tid || !payload.eid || typeof payload.v !== "number") {
      return { valid: false, reason: "Incomplete signed payload fields" };
    }
    return { valid: true, payload };
  } catch {
    return { valid: false, reason: "Failed to verify Ed25519 signature" };
  }
};

import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  KAFKA_TOPICS,
  createEnvelope,
  dlqTopicFor,
  messageEnvelopeSchema,
  reserveStockPayloadSchema,
} from "../packages/contracts/src/index.js";

describe("Kafka Contracts & Envelope Validation", () => {
  it("validates a complete MessageEnvelope and derives DLQ topic names", () => {
    const envelope = createEnvelope({
      messageId: "msg_001",
      correlationId: "ord_12345",
      type: "ReserveStock",
      payload: {
        orderId: "ord_12345",
        eventId: "evt_solstice",
        items: [{ tierId: "tier_ga", qty: 2 }],
      },
    });

    const parsed = messageEnvelopeSchema.parse(envelope);
    expect(parsed.messageId).toBe("msg_001");
    expect(parsed.version).toBe(1);
    expect(reserveStockPayloadSchema.parse(parsed.payload).items[0].qty).toBe(2);
    expect(dlqTopicFor(KAFKA_TOPICS.INVENTORY_COMMANDS)).toBe("inventory.commands.dlq");
  });

  it("rejects malformed envelopes missing correlationId", () => {
    expect(() =>
      messageEnvelopeSchema.parse({
        messageId: "msg_bad",
        type: "ReserveStock",
        occurredAt: new Date().toISOString(),
        payload: {},
      })
    ).toThrow();
  });
});

describe("Ed25519 QR Ticket Signing & Tamper Detection", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");

  const signTicket = (payload: Record<string, unknown>) => {
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const sig = crypto.sign(null, Buffer.from(body), privateKey).toString("base64url");
    return `${body}.${sig}`;
  };

  const verifyTicket = (token: string) => {
    const [body, sig] = token.split(".");
    if (!body || !sig) return false;
    return crypto.verify(null, Buffer.from(body), publicKey, Buffer.from(sig, "base64url"));
  };

  it("verifies an authentic signed QR payload", () => {
    const qr = signTicket({ tid: "tkt_ABC", eid: "evt_1", tier: "VIP", v: 1, iat: 1700000000 });
    expect(verifyTicket(qr)).toBe(true);
  });

  it("rejects a tampered QR payload or forged signature", () => {
    const qr = signTicket({ tid: "tkt_ABC", eid: "evt_1", tier: "GA", v: 1, iat: 1700000000 });
    const [, sig] = qr.split(".");
    const forgedBody = Buffer.from(
      JSON.stringify({ tid: "tkt_ABC", eid: "evt_1", tier: "VIP", v: 1, iat: 1700000000 })
    ).toString("base64url");
    expect(verifyTicket(`${forgedBody}.${sig}`)).toBe(false);
  });
});

describe("Razorpay Webhook HMAC-SHA256 Verification", () => {
  it("verifies exact raw bytes using timingSafeEqual and catches re-serialization changes", () => {
    const secret = "test-webhook-secret";
    const rawBody = Buffer.from('{"event":"payment.captured","payload":{"amount":249900}}');
    const sig = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

    const verify = (buf: Buffer, headerSig: string) => {
      const expected = crypto.createHmac("sha256", secret).update(buf).digest("hex");
      const a = Buffer.from(headerSig);
      const b = Buffer.from(expected);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    };

    expect(verify(rawBody, sig)).toBe(true);
    expect(verify(Buffer.from('{"event": "payment.captured", "payload": {"amount": 249900}}'), sig)).toBe(false);
  });
});

describe("Zero-Oversell Concurrent Reservation Invariant", () => {
  it("allows exactly 50 successes out of 500 simultaneous reservation attempts", async () => {
    const total = 50;
    let available = total;
    let reserved = 0;

    // Simulates atomic conditional update: WHERE available >= qty
    const tryAtomicReserve = async (qty: number): Promise<boolean> => {
      // Micro-yield to interleave async callers
      await Promise.resolve();
      if (available >= qty) {
        available -= qty;
        reserved += qty;
        return true;
      }
      return false;
    };

    const results = await Promise.all(Array.from({ length: 500 }, () => tryAtomicReserve(1)));
    const successes = results.filter(Boolean).length;

    expect(successes).toBe(50);
    expect(available).toBe(0);
    expect(reserved).toBe(50);
    expect(available + reserved).toBe(total);
  });
});

describe("Single-Use Admission Invariant", () => {
  it("admits exactly one scanner when two gates scan the same ticket simultaneously", async () => {
    const admissions = new Map<string, string>();

    const admitAtomic = async (ticketId: string, gateId: string) => {
      await Promise.resolve();
      if (admissions.has(ticketId)) {
        return { result: "ALREADY_USED", admittedBy: admissions.get(ticketId) };
      }
      admissions.set(ticketId, gateId);
      return { result: "ADMITTED", admittedBy: gateId };
    };

    const [gateA, gateB] = await Promise.all([
      admitAtomic("tkt_SAME_01", "Gate A"),
      admitAtomic("tkt_SAME_01", "Gate B"),
    ]);

    const admitted = [gateA, gateB].filter((r) => r.result === "ADMITTED");
    const rejected = [gateA, gateB].filter((r) => r.result === "ALREADY_USED");

    expect(admitted).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });
});

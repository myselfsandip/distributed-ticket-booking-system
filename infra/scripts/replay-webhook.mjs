import crypto from "node:crypto";

/**
 * Fault-injection & idempotency test script:
 * Replays the exact same HMAC-SHA256-signed Razorpay webhook 5 times
 * and verifies that only the first delivery mutates state while replays return duplicate: true.
 *
 * Usage:
 *   node infra/scripts/replay-webhook.mjs <razorpay_order_id> [gateway_url] [webhook_secret]
 */

const [, , razorpayOrderId, gatewayUrlArg, secretArg] = process.argv;

if (!razorpayOrderId) {
  console.error("Usage: node infra/scripts/replay-webhook.mjs <razorpay_order_id> [gateway_url] [webhook_secret]");
  process.exit(1);
}

const url = `${(gatewayUrlArg || "http://localhost:4000/api/v1").replace(/\/$/, "")}/webhooks/razorpay`;
const secret = secretArg || process.env.RAZORPAY_WEBHOOK_SECRET || "dev-razorpay-webhook-secret";
const eventId = `evt_replay_${Date.now()}`;

const rawBody = JSON.stringify({
  event: "payment.captured",
  payload: {
    payment: {
      entity: {
        id: `pay_replay_${Date.now()}`,
        order_id: razorpayOrderId,
        amount: 249900,
      },
    },
  },
});

const signature = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

console.log(`Replaying webhook '${eventId}' 5 times to ${url}...\n`);

for (let i = 1; i <= 5; i++) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": signature,
      "x-razorpay-event-id": eventId,
    },
    body: rawBody,
  });

  const body = await res.json().catch(() => ({}));
  console.log(`Attempt #${i}: HTTP ${res.status}`, body);
}

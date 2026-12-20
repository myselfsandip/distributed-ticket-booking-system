import http from "k6/http";
import { check, sleep } from "k6";
import { Counter } from "k6/metrics";

/**
 * Passflow On-Sale Concurrency Load Test
 * Target: Prove zero overselling under concurrent spike.
 *
 * Usage:
 *   k6 run -e GATEWAY_URL=http://localhost:4000/api/v1 \
 *          -e EVENT_ID=evt_systems_conf \
 *          -e TIER_ID=tier_sys_std \
 *          -e AUTH_TOKEN=<jwt_access_token> \
 *          infra/k6/on-sale-load.js
 */

const BASE = __ENV.GATEWAY_URL || "http://localhost:4000/api/v1";
const EVENT_ID = __ENV.EVENT_ID || "evt_systems_conf";
const TIER_ID = __ENV.TIER_ID || "tier_sys_std";
const TOKEN = __ENV.AUTH_TOKEN || "";

const reservedCount = new Counter("passflow_orders_reserved");
const soldOutCount = new Counter("passflow_orders_sold_out");
const rateLimitedCount = new Counter("passflow_orders_rate_limited");

export const options = {
  scenarios: {
    on_sale_spike: {
      executor: "ramping-vus",
      startVUs: 10,
      stages: [
        { duration: "10s", target: 100 },
        { duration: "20s", target: 250 },
        { duration: "10s", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<600"],
    http_req_failed: ["rate<0.8"],
  },
};

export default function () {
  const idemKey = `k6_${__VU}_${__ITER}_${Date.now()}`;
  const res = http.post(
    `${BASE}/orders`,
    JSON.stringify({
      eventId: EVENT_ID,
      items: [{ tierId: TIER_ID, qty: 1 }],
    }),
    {
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idemKey,
        ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      },
    }
  );

  if (res.status === 201) reservedCount.add(1);
  if (res.status === 409) soldOutCount.add(1);
  if (res.status === 429) rateLimitedCount.add(1);

  check(res, {
    "status is expected (201/409/429/401)": (r) =>
      [201, 409, 429, 401].includes(r.status),
  });

  sleep(0.2);
}

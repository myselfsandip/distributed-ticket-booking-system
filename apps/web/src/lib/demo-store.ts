import type {
  EventItem,
  Order,
  SagaStep,
  ScanEvent,
  Ticket,
  User,
} from "./types";
import { generateIdempotencyKey } from "./utils";

const STORAGE_KEY = "passflow_demo_state_v1";

interface DemoState {
  events: EventItem[];
  orders: Order[];
  tickets: Ticket[];
  scanEvents: ScanEvent[];
  admissions: Record<string, { gateId: string; deviceId: string; admittedAt: string }>;
}

const daysFromNow = (days: number, hour = 19) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

const SEED_EVENTS: EventItem[] = [
  {
    id: "evt_solstice_mumbai",
    organizerId: "usr_org_1",
    organizerName: "Horizon Live India",
    title: "Solstice Electronic Nights",
    subtitle: "An open-air audiovisual showcase with Ben Böhmer & curated local selectors.",
    description:
      "Three stages of melodic house, modular live sets, and architectural projection mapping overlooking the harbour. Strict capacity limits enforced via two-layer Redis + PostgreSQL inventory control with instant Ed25519-signed QR passes.",
    category: "Music",
    venue: "Jio World Garden, BKC",
    city: "Mumbai",
    startsAt: daysFromNow(14, 18),
    doorsOpenAt: daysFromNow(14, 16),
    onSaleAt: daysFromNow(-1, 12),
    status: "QUEUE_LIVE",
    waitingRoomEnabled: true,
    coverImage:
      "https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?auto=format&fit=crop&w=1400&q=85",
    gates: ["Gate A · Main Lawn", "Gate B · VIP Lounge", "Gate C · Backstage"],
    tiers: [
      {
        id: "tier_sol_ga",
        eventId: "evt_solstice_mumbai",
        name: "General Admission",
        description: "Standing lawn access across all 3 stages.",
        pricePaise: 249900,
        total: 500,
        available: 84,
        reserved: 22,
        sold: 394,
        perks: ["All 3 stages", "Signed QR pass", "Re-entry before 8 PM"],
      },
      {
        id: "tier_sol_fanpit",
        eventId: "evt_solstice_mumbai",
        name: "Front Fanpit",
        description: "Dedicated viewing zone directly in front of the main stage.",
        pricePaise: 499900,
        total: 180,
        available: 19,
        reserved: 8,
        sold: 153,
        perks: ["Front stage zone", "Express Gate B lane", "Complimentary drink"],
      },
      {
        id: "tier_sol_vip",
        eventId: "evt_solstice_mumbai",
        name: "Elevated Deck VIP",
        description: "Shaded viewing platform with private bar and lounge seating.",
        pricePaise: 899900,
        total: 60,
        available: 7,
        reserved: 2,
        sold: 51,
        perks: ["Elevated deck", "Private bar & restrooms", "Dedicated concierge"],
      },
    ],
  },
  {
    id: "evt_systems_conf",
    organizerId: "usr_org_2",
    organizerName: "ScaleCraft Collective",
    title: "Distributed Systems Summit '27",
    subtitle: "Deep-dive talks on consensus, storage engines, event-driven sagas, and Postgres.",
    description:
      "Two full days with principal engineers building globally replicated databases, Kafka-compatible brokers, and resilient payment pipelines. Includes live failure-injection workshops.",
    category: "Tech",
    venue: "NIMHANS Convention Centre",
    city: "Bengaluru",
    startsAt: daysFromNow(28, 9),
    doorsOpenAt: daysFromNow(28, 8),
    onSaleAt: daysFromNow(-3, 10),
    status: "ON_SALE",
    waitingRoomEnabled: false,
    coverImage:
      "https://images.unsplash.com/photo-1540575467063-178a50c2df87?auto=format&fit=crop&w=1400&q=85",
    gates: ["Gate A · Main Auditorium", "Gate B · Workshop Hall"],
    tiers: [
      {
        id: "tier_sys_std",
        eventId: "evt_systems_conf",
        name: "Builder Pass",
        description: "Full access to both keynote tracks and expo hall.",
        pricePaise: 349900,
        total: 400,
        available: 162,
        reserved: 14,
        sold: 224,
        perks: ["All keynote talks", "Lunch & coffee", "Recorded sessions"],
      },
      {
        id: "tier_sys_ws",
        eventId: "evt_systems_conf",
        name: "Hands-on Workshop",
        description: "Includes Builder Pass plus a 4-hour Chaos Engineering lab.",
        pricePaise: 649900,
        total: 80,
        available: 23,
        reserved: 4,
        sold: 53,
        perks: ["Builder Pass included", "Toxiproxy & k6 lab", "Certificate"],
      },
    ],
  },
  {
    id: "evt_standup_delhi",
    organizerId: "usr_org_3",
    organizerName: "Quiet Riot Comedy",
    title: "Late Night Tape Recording",
    subtitle: "An intimate one-night-only special filming in a restored heritage theatre.",
    description:
      "No phones, pure live energy. Help record a brand-new 75-minute stand-up hour with two surprise opening sets.",
    category: "Comedy",
    venue: "Stein Auditorium, IHC",
    city: "New Delhi",
    startsAt: daysFromNow(9, 20),
    doorsOpenAt: daysFromNow(9, 19),
    onSaleAt: daysFromNow(-2, 18),
    status: "ON_SALE",
    waitingRoomEnabled: false,
    coverImage:
      "https://images.unsplash.com/photo-1585699324551-f6c309eedeca?auto=format&fit=crop&w=1400&q=85",
    gates: ["Gate A · Orchestra", "Gate B · Balcony"],
    tiers: [
      {
        id: "tier_com_balc",
        eventId: "evt_standup_delhi",
        name: "Balcony Seating",
        description: "Clear elevated sightline across the full auditorium.",
        pricePaise: 99900,
        total: 220,
        available: 64,
        reserved: 6,
        sold: 150,
        perks: ["Reserved tier seating", "Digital keepsake"],
      },
      {
        id: "tier_com_orch",
        eventId: "evt_standup_delhi",
        name: "Orchestra Rows",
        description: "Close-up seating right beside the live cameras.",
        pricePaise: 179900,
        total: 120,
        available: 11,
        reserved: 3,
        sold: 106,
        perks: ["Front section", "Early door access"],
      },
    ],
  },
  {
    id: "evt_type_design",
    organizerId: "usr_org_2",
    organizerName: "Form & Grid Studio",
    title: "Design Systems & Craft Day",
    subtitle: "Single-track gathering on interfaces, typography, motion, and accessible tokens.",
    description:
      "A calm, focused Saturday celebrating timeless interface engineering. Talks from designers and frontend leads across India and Europe.",
    category: "Design",
    venue: "G5A Foundation, Mahalaxmi",
    city: "Mumbai",
    startsAt: daysFromNow(21, 10),
    doorsOpenAt: daysFromNow(21, 9),
    onSaleAt: daysFromNow(-1, 9),
    status: "ON_SALE",
    waitingRoomEnabled: false,
    coverImage:
      "https://images.unsplash.com/photo-1511578314322-379afb476865?auto=format&fit=crop&w=1400&q=85",
    gates: ["Gate A · Black Box"],
    tiers: [
      {
        id: "tier_des_day",
        eventId: "evt_type_design",
        name: "Full Day Pass",
        description: "All talks, zine swap, and courtyard networking.",
        pricePaise: 199900,
        total: 160,
        available: 48,
        reserved: 4,
        sold: 108,
        perks: ["Printed field guide", "Artisanal coffee", "Evening mixer"],
      },
    ],
  },
  {
    id: "evt_midnight_run",
    organizerId: "usr_org_4",
    organizerName: "Stride Club Pune",
    title: "Monsoon Midnight Half Marathon",
    subtitle: "Floodlit 21K and 10K city loop with chipped timing and live pacers.",
    description:
      "Experience empty boulevards under warm streetlamps. Race kit pickup uses instant single-use QR verification across four gates.",
    category: "Sports",
    venue: "Balewadi Stadium Plaza",
    city: "Pune",
    startsAt: daysFromNow(36, 22),
    doorsOpenAt: daysFromNow(36, 20),
    onSaleAt: daysFromNow(5, 10),
    status: "UPCOMING",
    waitingRoomEnabled: true,
    coverImage:
      "https://images.unsplash.com/photo-1552674605-db6ffd4facb5?auto=format&fit=crop&w=1400&q=85",
    gates: ["Gate A · 21K Corral", "Gate B · 10K Corral"],
    tiers: [
      {
        id: "tier_run_10k",
        eventId: "evt_midnight_run",
        name: "10K Timed Run",
        description: "Includes bib, RFID chip, finisher medal, and breakfast.",
        pricePaise: 129900,
        total: 600,
        available: 600,
        reserved: 0,
        sold: 0,
        perks: ["Timed chip bib", "Finisher medal", "Hydration zones"],
      },
      {
        id: "tier_run_21k",
        eventId: "evt_midnight_run",
        name: "21K Half Marathon",
        description: "Official half marathon entry with pacer waves.",
        pricePaise: 189900,
        total: 400,
        available: 400,
        reserved: 0,
        sold: 0,
        perks: ["Official timing", "Dry-fit tee", "Recovery lounge"],
      },
    ],
  },
  {
    id: "evt_indie_rooftop",
    organizerId: "usr_org_1",
    organizerName: "Subtle Frequencies",
    title: "Vinyl & Rooftop Sunset Session",
    subtitle: "Sold-out intimate listening session featuring rare funk and ambient pressings.",
    description:
      "Strictly limited to 120 guests on a warm terracotta terrace. All passes are currently claimed.",
    category: "Music",
    venue: "The Quarter Terrace",
    city: "Bengaluru",
    startsAt: daysFromNow(4, 17),
    doorsOpenAt: daysFromNow(4, 16),
    onSaleAt: daysFromNow(-10, 12),
    status: "SOLD_OUT",
    waitingRoomEnabled: false,
    coverImage:
      "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1400&q=85",
    gates: ["Gate A · Terrace"],
    tiers: [
      {
        id: "tier_vin_std",
        eventId: "evt_indie_rooftop",
        name: "Terrace Entry",
        description: "General rooftop listening pass.",
        pricePaise: 149900,
        total: 120,
        available: 0,
        reserved: 0,
        sold: 120,
        perks: ["Sunset vinyl set", "Welcome spritz"],
      },
    ],
  },
];

const makeQrSignature = (ticketId: string, version: number): string => {
  const seed = `${ticketId}:v${version}:ed25519`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const part = Math.abs(hash).toString(36).padStart(8, "a");
  return `ed25519_${part}_${version}x9K3mPqR2vL7wN4`;
};

const makeSignedPayload = (
  ticketId: string,
  eventId: string,
  tierName: string,
  version: number
) => {
  const payload = btoa(
    JSON.stringify({
      tid: ticketId,
      eid: eventId,
      tier: tierName,
      v: version,
      iat: Math.floor(Date.now() / 1000),
    })
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const sig = makeQrSignature(ticketId, version);
  return { payload: `${payload}.${sig}`, signature: sig };
};

const createSeedState = (): DemoState => {
  const t1 = makeSignedPayload("tkt_9F2A8C", "evt_solstice_mumbai", "Front Fanpit", 1);
  const t2 = makeSignedPayload("tkt_4B7D1E", "evt_systems_conf", "Builder Pass", 2);
  const t3 = makeSignedPayload("tkt_7E1C5A", "evt_standup_delhi", "Orchestra Rows", 1);

  return {
    events: SEED_EVENTS,
    orders: [
      {
        id: "ord_8M3K2P9X",
        userId: "demo_customer",
        eventId: "evt_solstice_mumbai",
        eventTitle: "Solstice Electronic Nights",
        eventVenue: "Jio World Garden, BKC · Mumbai",
        eventStartsAt: daysFromNow(14, 18),
        status: "CONFIRMED",
        sagaStep: "CONFIRMED",
        totalPaise: 499900,
        idempotencyKey: "idem_a84f91e02b3c4d5e",
        queueToken: "qt_sol_99182",
        reservationExpiresAt: new Date(Date.now() - 3600_000).toISOString(),
        razorpayOrderId: "order_RzP98kL102",
        razorpayPaymentId: "pay_RzP44nM881",
        items: [
          {
            id: "oi_1",
            tierId: "tier_sol_fanpit",
            tierName: "Front Fanpit",
            qty: 1,
            unitPricePaise: 499900,
          },
        ],
        timeline: [
          { step: "CREATED", label: "Order created", detail: "Idempotency key verified", timestamp: new Date(Date.now() - 7200_000).toISOString() },
          { step: "RESERVED", label: "Stock reserved", detail: "Redis Lua gate + Postgres UPDATE succeeded", timestamp: new Date(Date.now() - 7198_000).toISOString() },
          { step: "PAID", label: "Payment captured", detail: "Razorpay webhook HMAC verified", timestamp: new Date(Date.now() - 7160_000).toISOString() },
          { step: "ISSUING_TICKETS", label: "Issuing QR passes", detail: "Ed25519 signature generated", timestamp: new Date(Date.now() - 7156_000).toISOString() },
          { step: "CONFIRMED", label: "Order confirmed", detail: "1 ticket issued to wallet", timestamp: new Date(Date.now() - 7154_000).toISOString() },
        ],
        createdAt: new Date(Date.now() - 7200_000).toISOString(),
        updatedAt: new Date(Date.now() - 7154_000).toISOString(),
      },
      {
        id: "ord_3Q7R1T4V",
        userId: "demo_customer",
        eventId: "evt_systems_conf",
        eventTitle: "Distributed Systems Summit '27",
        eventVenue: "NIMHANS Convention Centre · Bengaluru",
        eventStartsAt: daysFromNow(28, 9),
        status: "CONFIRMED",
        sagaStep: "CONFIRMED",
        totalPaise: 349900,
        idempotencyKey: "idem_c29a17b84f01d3e2",
        reservationExpiresAt: new Date(Date.now() - 86400_000).toISOString(),
        razorpayOrderId: "order_RzP55wQ201",
        razorpayPaymentId: "pay_RzP77zX904",
        items: [
          {
            id: "oi_2",
            tierId: "tier_sys_std",
            tierName: "Builder Pass",
            qty: 1,
            unitPricePaise: 349900,
          },
        ],
        timeline: [
          { step: "CREATED", label: "Order created", detail: "Idempotency key verified", timestamp: new Date(Date.now() - 86400_000).toISOString() },
          { step: "RESERVED", label: "Stock reserved", detail: "1 Builder Pass held for 10 min", timestamp: new Date(Date.now() - 86398_000).toISOString() },
          { step: "PAID", label: "Payment captured", detail: "Razorpay webhook verified", timestamp: new Date(Date.now() - 86360_000).toISOString() },
          { step: "CONFIRMED", label: "Order confirmed", detail: "Ticket issued & version v2 active", timestamp: new Date(Date.now() - 86355_000).toISOString() },
        ],
        createdAt: new Date(Date.now() - 86400_000).toISOString(),
        updatedAt: new Date(Date.now() - 86355_000).toISOString(),
      },
    ],
    tickets: [
      {
        id: "tkt_9F2A8C",
        orderId: "ord_8M3K2P9X",
        eventId: "evt_solstice_mumbai",
        eventTitle: "Solstice Electronic Nights",
        eventVenue: "Jio World Garden, BKC",
        eventCity: "Mumbai",
        eventStartsAt: daysFromNow(14, 18),
        tierId: "tier_sol_fanpit",
        tierName: "Front Fanpit",
        ownerUserId: "demo_customer",
        ownerEmail: "customer@passflow.dev",
        status: "VALID",
        version: 1,
        signedPayload: t1.payload,
        qrSignature: t1.signature,
        createdAt: new Date(Date.now() - 7154_000).toISOString(),
      },
      {
        id: "tkt_4B7D1E",
        orderId: "ord_3Q7R1T4V",
        eventId: "evt_systems_conf",
        eventTitle: "Distributed Systems Summit '27",
        eventVenue: "NIMHANS Convention Centre",
        eventCity: "Bengaluru",
        eventStartsAt: daysFromNow(28, 9),
        tierId: "tier_sys_std",
        tierName: "Builder Pass",
        ownerUserId: "demo_customer",
        ownerEmail: "customer@passflow.dev",
        status: "VALID",
        version: 2,
        signedPayload: t2.payload,
        qrSignature: t2.signature,
        createdAt: new Date(Date.now() - 86355_000).toISOString(),
      },
      {
        id: "tkt_7E1C5A",
        orderId: "ord_2K5N8W1L",
        eventId: "evt_standup_delhi",
        eventTitle: "Late Night Tape Recording",
        eventVenue: "Stein Auditorium, IHC",
        eventCity: "New Delhi",
        eventStartsAt: daysFromNow(9, 20),
        tierId: "tier_com_orch",
        tierName: "Orchestra Rows",
        ownerUserId: "demo_customer",
        ownerEmail: "customer@passflow.dev",
        status: "ADMITTED",
        version: 1,
        signedPayload: t3.payload,
        qrSignature: t3.signature,
        admittedAt: new Date(Date.now() - 2400_000).toISOString(),
        admittedGate: "Gate A · Orchestra",
        createdAt: new Date(Date.now() - 172800_000).toISOString(),
      },
    ],
    admissions: {
      tkt_7E1C5A: {
        gateId: "Gate A · Orchestra",
        deviceId: "dev_gate_a_01",
        admittedAt: new Date(Date.now() - 2400_000).toISOString(),
      },
    },
    scanEvents: [
      {
        id: "scn_001",
        ticketId: "tkt_7E1C5A",
        eventId: "evt_standup_delhi",
        eventTitle: "Late Night Tape Recording",
        tierName: "Orchestra Rows",
        gateId: "Gate A · Orchestra",
        deviceId: "dev_gate_a_01",
        scannedAtDevice: new Date(Date.now() - 2400_000).toISOString(),
        receivedAt: new Date(Date.now() - 2399_000).toISOString(),
        result: "ADMITTED",
        note: "Ed25519 signature verified online",
        synced: true,
      },
      {
        id: "scn_002",
        ticketId: "tkt_7E1C5A",
        eventId: "evt_standup_delhi",
        eventTitle: "Late Night Tape Recording",
        tierName: "Orchestra Rows",
        gateId: "Gate B · Balcony",
        deviceId: "dev_gate_b_02",
        scannedAtDevice: new Date(Date.now() - 1800_000).toISOString(),
        receivedAt: new Date(Date.now() - 1798_000).toISOString(),
        result: "ALREADY_USED",
        note: "Already admitted at Gate A · Orchestra",
        synced: true,
      },
      {
        id: "scn_003",
        ticketId: "tkt_5C8Z9Q",
        eventId: "evt_solstice_mumbai",
        eventTitle: "Solstice Electronic Nights",
        tierName: "General Admission",
        gateId: "Gate B · VIP Lounge",
        deviceId: "dev_gate_b_04",
        scannedAtDevice: new Date(Date.now() - 900_000).toISOString(),
        receivedAt: new Date(Date.now() - 600_000).toISOString(),
        result: "DUPLICATE_ADMISSION",
        note: "Offline conflict: earlier scan from Gate A won after clock-offset sync",
        offline: true,
        synced: true,
      },
    ],
  };
};

function readState(): DemoState {
  if (typeof window === "undefined") return createSeedState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as DemoState;
    }
  } catch {
    // ignore corrupt local state
  }
  const seed = createSeedState();
  writeState(seed);
  return seed;
}

function writeState(state: DemoState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export const demoStore = {
  getEvents(): EventItem[] {
    return readState().events;
  },

  getEvent(id: string): EventItem | undefined {
    return readState().events.find((e) => e.id === id);
  },

  createEvent(input: {
    title: string;
    subtitle: string;
    description: string;
    category: EventItem["category"];
    venue: string;
    city: string;
    startsAt: string;
    waitingRoomEnabled: boolean;
    tierName: string;
    pricePaise: number;
    total: number;
    organizerName: string;
  }): EventItem {
    const state = readState();
    const id = `evt_${Math.random().toString(36).slice(2, 10)}`;
    const newEvent: EventItem = {
      id,
      organizerId: "usr_org_live",
      organizerName: input.organizerName,
      title: input.title,
      subtitle: input.subtitle,
      description: input.description,
      category: input.category,
      venue: input.venue,
      city: input.city,
      startsAt: input.startsAt,
      doorsOpenAt: new Date(new Date(input.startsAt).getTime() - 3600_000).toISOString(),
      onSaleAt: new Date().toISOString(),
      status: input.waitingRoomEnabled ? "QUEUE_LIVE" : "ON_SALE",
      waitingRoomEnabled: input.waitingRoomEnabled,
      coverImage:
        "https://images.unsplash.com/photo-1501281668745-f7f57925c3b4?auto=format&fit=crop&w=1400&q=85",
      gates: ["Gate A · Main Entry", "Gate B · Fast Lane"],
      tiers: [
        {
          id: `tier_${Math.random().toString(36).slice(2, 8)}`,
          eventId: id,
          name: input.tierName,
          description: "Standard event access tier.",
          pricePaise: input.pricePaise,
          total: input.total,
          available: input.total,
          reserved: 0,
          sold: 0,
          perks: ["Ed25519 signed QR", "Instant gate check-in"],
        },
      ],
    };
    state.events.unshift(newEvent);
    writeState(state);
    return newEvent;
  },

  createReservationOrder(input: {
    eventId: string;
    selections: Array<{ tierId: string; qty: number }>;
    user: User | null;
    queueToken?: string;
  }): Order {
    const state = readState();
    const event = state.events.find((e) => e.id === input.eventId);
    if (!event) throw new Error("Event not found");

    const items = input.selections
      .filter((s) => s.qty > 0)
      .map((s) => {
        const tier = event.tiers.find((t) => t.id === s.tierId);
        if (!tier) throw new Error("Tier not found");
        if (tier.available < s.qty) {
          throw new Error(`Only ${tier.available} left in ${tier.name}`);
        }
        // Two-layer stock decrement simulation
        tier.available -= s.qty;
        tier.reserved += s.qty;
        return {
          id: `oi_${Math.random().toString(36).slice(2, 8)}`,
          tierId: tier.id,
          tierName: tier.name,
          qty: s.qty,
          unitPricePaise: tier.pricePaise,
        };
      });

    if (items.length === 0) throw new Error("Select at least one ticket");

    const totalPaise = items.reduce((sum, i) => sum + i.unitPricePaise * i.qty, 0);
    const now = new Date();
    const orderId = `ord_${Math.random().toString(36).slice(2, 10).toUpperCase()}`;

    const order: Order = {
      id: orderId,
      userId: input.user?.id ?? "demo_customer",
      eventId: event.id,
      eventTitle: event.title,
      eventVenue: `${event.venue} · ${event.city}`,
      eventStartsAt: event.startsAt,
      status: "PENDING",
      sagaStep: "PAYMENT_PENDING",
      totalPaise,
      idempotencyKey: generateIdempotencyKey(),
      queueToken: input.queueToken,
      reservationExpiresAt: new Date(now.getTime() + 10 * 60 * 1000).toISOString(),
      razorpayOrderId: `order_RzP${Math.random().toString(36).slice(2, 9)}`,
      items,
      timeline: [
        {
          step: "CREATED",
          label: "Order created",
          detail: "Idempotency key stored in Postgres",
          timestamp: now.toISOString(),
        },
        {
          step: "RESERVING",
          label: "ReserveStock command",
          detail: "Redis Lua admission gate decremented",
          timestamp: new Date(now.getTime() + 120).toISOString(),
        },
        {
          step: "RESERVED",
          label: "StockReserved event",
          detail: "Postgres row locked & held for 10 minutes",
          timestamp: new Date(now.getTime() + 260).toISOString(),
        },
        {
          step: "PAYMENT_PENDING",
          label: "Awaiting Razorpay payment",
          detail: "CreatePaymentOrder command completed",
          timestamp: new Date(now.getTime() + 450).toISOString(),
        },
      ],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    state.orders.unshift(order);
    writeState(state);
    return order;
  },

  getOrders(): Order[] {
    return readState().orders;
  },

  getOrder(id: string): Order | undefined {
    return readState().orders.find((o) => o.id === id);
  },

  completeOrderSaga(
    orderId: string,
    outcome: "SUCCESS" | "FAIL" | "EXPIRE" | "REFUND_RACE",
    user: User | null
  ): { order: Order; issuedTickets: Ticket[] } {
    const state = readState();
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) throw new Error("Order not found");
    const event = state.events.find((e) => e.id === order.eventId);

    const push = (step: SagaStep, label: string, detail: string) => {
      order.sagaStep = step;
      order.timeline.push({
        step,
        label,
        detail,
        timestamp: new Date().toISOString(),
      });
    };

    const issuedTickets: Ticket[] = [];

    if (outcome === "SUCCESS") {
      order.razorpayPaymentId = `pay_RzP${Math.random().toString(36).slice(2, 10)}`;
      push("PAID", "PaymentCaptured webhook", `HMAC verified (${order.razorpayPaymentId})`);
      push("COMMITTING", "CommitStock command", "Moving held inventory to sold");
      push("ISSUING_TICKETS", "IssueTickets command", "Signing QR payloads with Ed25519 key");

      if (event) {
        for (const item of order.items) {
          const tier = event.tiers.find((t) => t.id === item.tierId);
          if (tier) {
            tier.reserved = Math.max(0, tier.reserved - item.qty);
            tier.sold += item.qty;
          }
          for (let q = 0; q < item.qty; q++) {
            const ticketId = `tkt_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
            const { payload, signature } = makeSignedPayload(
              ticketId,
              event.id,
              item.tierName,
              1
            );
            const ticket: Ticket = {
              id: ticketId,
              orderId: order.id,
              eventId: event.id,
              eventTitle: event.title,
              eventVenue: event.venue,
              eventCity: event.city,
              eventStartsAt: event.startsAt,
              tierId: item.tierId,
              tierName: item.tierName,
              ownerUserId: user?.id ?? "demo_customer",
              ownerEmail: user?.email ?? "customer@passflow.dev",
              status: "VALID",
              version: 1,
              signedPayload: payload,
              qrSignature: signature,
              createdAt: new Date().toISOString(),
            };
            state.tickets.unshift(ticket);
            issuedTickets.push(ticket);
          }
        }
      }

      order.status = "CONFIRMED";
      push("CONFIRMED", "Order confirmed", `${issuedTickets.length} signed ticket(s) added to wallet`);
    } else if (outcome === "FAIL" || outcome === "EXPIRE") {
      push(
        "RELEASING",
        outcome === "FAIL" ? "Payment failed — releasing stock" : "Reservation expired",
        "ReleaseStock command emitted via transactional outbox"
      );
      if (event) {
        for (const item of order.items) {
          const tier = event.tiers.find((t) => t.id === item.tierId);
          if (tier) {
            tier.reserved = Math.max(0, tier.reserved - item.qty);
            tier.available += item.qty;
          }
        }
      }
      order.status = "EXPIRED";
      push("EXPIRED", "Stock released", "Inventory returned to Postgres + Redis counter");
    } else if (outcome === "REFUND_RACE") {
      order.razorpayPaymentId = `pay_RzP${Math.random().toString(36).slice(2, 10)}`;
      push(
        "PAID",
        "Late webhook received",
        "Payment captured after reservation expiry"
      );
      push(
        "REFUNDING",
        "Compensation: RefundPayment",
        "Re-reserve failed — triggering automatic Razorpay refund"
      );
      if (event) {
        for (const item of order.items) {
          const tier = event.tiers.find((t) => t.id === item.tierId);
          if (tier) {
            tier.reserved = Math.max(0, tier.reserved - item.qty);
            tier.available += item.qty;
          }
        }
      }
      order.status = "REFUNDED";
      push("REFUNDED", "Order refunded", "Zero oversell invariant preserved; buyer refunded");
    }

    order.updatedAt = new Date().toISOString();
    writeState(state);
    return { order, issuedTickets };
  },

  getTickets(): Ticket[] {
    return readState().tickets;
  },

  transferTicket(ticketId: string, recipientEmail: string): Ticket {
    const state = readState();
    const ticket = state.tickets.find((t) => t.id === ticketId);
    if (!ticket) throw new Error("Ticket not found");
    if (ticket.status !== "VALID") {
      throw new Error("Only unused valid tickets can be transferred");
    }
    ticket.version += 1;
    ticket.ownerEmail = recipientEmail;
    const nextQr = makeSignedPayload(
      ticket.id,
      ticket.eventId,
      ticket.tierName,
      ticket.version
    );
    ticket.signedPayload = nextQr.payload;
    ticket.qrSignature = nextQr.signature;
    writeState(state);
    return ticket;
  },

  verifyScan(input: {
    rawCode: string;
    gateId: string;
    deviceId: string;
    offline: boolean;
  }): ScanEvent {
    const state = readState();
    const cleaned = input.rawCode.trim();
    const now = new Date().toISOString();

    // Accept either a ticket ID directly or a signed payload "base64.signature"
    let ticketId = cleaned;
    let scannedVersion: number | null = null;
    if (cleaned.includes(".")) {
      try {
        const [body] = cleaned.split(".");
        const json = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")));
        ticketId = json.tid;
        scannedVersion = typeof json.v === "number" ? json.v : null;
      } catch {
        const evt: ScanEvent = {
          id: `scn_${Math.random().toString(36).slice(2, 8)}`,
          ticketId: cleaned.slice(0, 14),
          eventId: "unknown",
          eventTitle: "Unknown Event",
          tierName: "—",
          gateId: input.gateId,
          deviceId: input.deviceId,
          scannedAtDevice: now,
          receivedAt: now,
          result: "INVALID_SIGNATURE",
          note: "Malformed QR payload or invalid Ed25519 signature",
          offline: input.offline,
          synced: !input.offline,
        };
        state.scanEvents.unshift(evt);
        writeState(state);
        return evt;
      }
    }

    const ticket = state.tickets.find((t) => t.id.toLowerCase() === ticketId.toLowerCase());
    if (!ticket) {
      const evt: ScanEvent = {
        id: `scn_${Math.random().toString(36).slice(2, 8)}`,
        ticketId: ticketId.slice(0, 18),
        eventId: "unknown",
        eventTitle: "Unrecognized Pass",
        tierName: "—",
        gateId: input.gateId,
        deviceId: input.deviceId,
        scannedAtDevice: now,
        receivedAt: now,
        result: "INVALID_SIGNATURE",
        note: "Ticket ID not found in signed manifest",
        offline: input.offline,
        synced: !input.offline,
      };
      state.scanEvents.unshift(evt);
      writeState(state);
      return evt;
    }

    if (scannedVersion !== null && scannedVersion !== ticket.version) {
      const evt: ScanEvent = {
        id: `scn_${Math.random().toString(36).slice(2, 8)}`,
        ticketId: ticket.id,
        eventId: ticket.eventId,
        eventTitle: ticket.eventTitle,
        tierName: ticket.tierName,
        gateId: input.gateId,
        deviceId: input.deviceId,
        scannedAtDevice: now,
        receivedAt: now,
        result: "VERSION_MISMATCH",
        note: `Presented v${scannedVersion}, but active pass is v${ticket.version} (transferred)`,
        offline: input.offline,
        synced: !input.offline,
      };
      state.scanEvents.unshift(evt);
      writeState(state);
      return evt;
    }

    if (input.offline) {
      // Queue locally — server conflict detection runs on sync!
      const evt: ScanEvent = {
        id: `scn_${Math.random().toString(36).slice(2, 8)}`,
        ticketId: ticket.id,
        eventId: ticket.eventId,
        eventTitle: ticket.eventTitle,
        tierName: ticket.tierName,
        gateId: input.gateId,
        deviceId: input.deviceId,
        scannedAtDevice: now,
        receivedAt: now,
        result: "QUEUED_OFFLINE",
        note: "Verified locally via cached manifest & Ed25519 public key",
        offline: true,
        synced: false,
      };
      state.scanEvents.unshift(evt);
      writeState(state);
      return evt;
    }

    // Online atomic admission check: INSERT ... ON CONFLICT (ticket_id) DO NOTHING
    const existing = state.admissions[ticket.id];
    if (existing) {
      const evt: ScanEvent = {
        id: `scn_${Math.random().toString(36).slice(2, 8)}`,
        ticketId: ticket.id,
        eventId: ticket.eventId,
        eventTitle: ticket.eventTitle,
        tierName: ticket.tierName,
        gateId: input.gateId,
        deviceId: input.deviceId,
        scannedAtDevice: now,
        receivedAt: now,
        result: "ALREADY_USED",
        note: `Already admitted at ${existing.gateId} (${new Date(existing.admittedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })})`,
        offline: false,
        synced: true,
      };
      state.scanEvents.unshift(evt);
      writeState(state);
      return evt;
    }

    state.admissions[ticket.id] = {
      gateId: input.gateId,
      deviceId: input.deviceId,
      admittedAt: now,
    };
    ticket.status = "ADMITTED";
    ticket.admittedAt = now;
    ticket.admittedGate = input.gateId;

    const evt: ScanEvent = {
      id: `scn_${Math.random().toString(36).slice(2, 8)}`,
      ticketId: ticket.id,
      eventId: ticket.eventId,
      eventTitle: ticket.eventTitle,
      tierName: ticket.tierName,
      gateId: input.gateId,
      deviceId: input.deviceId,
      scannedAtDevice: now,
      receivedAt: now,
      result: "ADMITTED",
      note: "Atomic admission inserted (ON CONFLICT DO NOTHING)",
      offline: false,
      synced: true,
    };
    state.scanEvents.unshift(evt);
    writeState(state);
    return evt;
  },

  syncOfflineQueue(): { syncedCount: number; duplicatesFlagged: number } {
    const state = readState();
    const pending = state.scanEvents
      .filter((s) => !s.synced)
      .sort((a, b) => new Date(a.scannedAtDevice).getTime() - new Date(b.scannedAtDevice).getTime());

    let duplicatesFlagged = 0;

    for (const scan of pending) {
      scan.synced = true;
      scan.receivedAt = new Date().toISOString();
      const existing = state.admissions[scan.ticketId];
      if (existing) {
        scan.result = "DUPLICATE_ADMISSION";
        scan.note = `Conflict flagged on sync: earliest scan at ${existing.gateId} won`;
        duplicatesFlagged += 1;
      } else {
        state.admissions[scan.ticketId] = {
          gateId: scan.gateId,
          deviceId: scan.deviceId,
          admittedAt: scan.scannedAtDevice,
        };
        const ticket = state.tickets.find((t) => t.id === scan.ticketId);
        if (ticket) {
          ticket.status = "ADMITTED";
          ticket.admittedAt = scan.scannedAtDevice;
          ticket.admittedGate = scan.gateId;
        }
        scan.result = "ADMITTED";
        scan.note = "Synced from offline queue — admission recorded";
      }
    }

    writeState(state);
    return { syncedCount: pending.length, duplicatesFlagged };
  },

  getScanEvents(): ScanEvent[] {
    return readState().scanEvents;
  },

  resetAll(): void {
    writeState(createSeedState());
  },
};

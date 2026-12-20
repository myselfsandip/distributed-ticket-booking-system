import "dotenv/config";
import { eq } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import { events, ticketTiers } from "../db/schema.js";

const daysFromNow = (days: number, hour = 19) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d;
};

const SEED_EVENTS = [
  {
    id: "evt_solstice_mumbai",
    organizerId: "usr_org_1",
    organizerName: "Horizon Live India",
    title: "Solstice Electronic Nights",
    subtitle: "An open-air audiovisual showcase with Ben Böhmer & curated local selectors.",
    description:
      "Three stages of melodic house, modular live sets, and architectural projection mapping overlooking the harbour. Strict capacity limits enforced via two-layer Redis + PostgreSQL inventory control.",
    category: "Music" as const,
    venue: "Jio World Garden, BKC",
    city: "Mumbai",
    startsAt: daysFromNow(14, 18),
    doorsOpenAt: daysFromNow(14, 16),
    onSaleAt: daysFromNow(-1, 12),
    status: "QUEUE_LIVE" as const,
    waitingRoomEnabled: true,
    coverImage:
      "https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?auto=format&fit=crop&w=1400&q=85",
    gates: ["Gate A · Main Lawn", "Gate B · VIP Lounge", "Gate C · Backstage"],
    tiers: [
      {
        id: "tier_sol_ga",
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
      "Two full days with principal engineers building globally replicated databases, Kafka-compatible brokers, and resilient payment pipelines.",
    category: "Tech" as const,
    venue: "NIMHANS Convention Centre",
    city: "Bengaluru",
    startsAt: daysFromNow(28, 9),
    doorsOpenAt: daysFromNow(28, 8),
    onSaleAt: daysFromNow(-3, 10),
    status: "ON_SALE" as const,
    waitingRoomEnabled: false,
    coverImage:
      "https://images.unsplash.com/photo-1540575467063-178a50c2df87?auto=format&fit=crop&w=1400&q=85",
    gates: ["Gate A · Main Auditorium", "Gate B · Workshop Hall"],
    tiers: [
      {
        id: "tier_sys_std",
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
    category: "Comedy" as const,
    venue: "Stein Auditorium, IHC",
    city: "New Delhi",
    startsAt: daysFromNow(9, 20),
    doorsOpenAt: daysFromNow(9, 19),
    onSaleAt: daysFromNow(-2, 18),
    status: "ON_SALE" as const,
    waitingRoomEnabled: false,
    coverImage:
      "https://images.unsplash.com/photo-1585699324551-f6c309eedeca?auto=format&fit=crop&w=1400&q=85",
    gates: ["Gate A · Orchestra", "Gate B · Balcony"],
    tiers: [
      {
        id: "tier_com_balc",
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
];

async function seed() {
  console.log("Seeding inventory events & tiers...");

  for (const evt of SEED_EVENTS) {
    const [existing] = await db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, evt.id))
      .limit(1);

    if (existing) {
      console.log(`  • ${evt.id} already exists`);
      continue;
    }

    const { tiers, ...eventFields } = evt;
    await db.insert(events).values(eventFields);
    await db.insert(ticketTiers).values(
      tiers.map((t) => ({
        ...t,
        eventId: evt.id,
      }))
    );
    console.log(`  ✓ seeded ${evt.id} (${tiers.length} tiers)`);
  }

  console.log("\nInventory seed complete.");
}

seed()
  .catch((err) => {
    console.error("Inventory seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });

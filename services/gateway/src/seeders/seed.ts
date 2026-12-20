import "dotenv/config";
import { eq } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import { users, type UserRole } from "../db/schema.js";
import { hashPassword } from "../utils/password.js";

const DEMO_USERS: Array<{
  name: string;
  email: string;
  password: string;
  role: UserRole;
}> = [
  {
    name: "Aarav Mehta",
    email: "customer@passflow.dev",
    password: "Password@123",
    role: "customer",
  },
  {
    name: "Priya Sharma",
    email: "organizer@passflow.dev",
    password: "Password@123",
    role: "organizer",
  },
  {
    name: "Rohan Verma",
    email: "gate@passflow.dev",
    password: "Password@123",
    role: "gate_staff",
  },
  {
    name: "System Admin",
    email: "admin@passflow.dev",
    password: "Password@123",
    role: "admin",
  },
];

async function seed() {
  console.log("Seeding gateway demo accounts...");

  for (const demo of DEMO_USERS) {
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, demo.email))
      .limit(1);

    if (existing) {
      console.log(`  • ${demo.email} (${demo.role}) already exists`);
      continue;
    }

    const passwordHash = await hashPassword(demo.password);
    await db.insert(users).values({
      name: demo.name,
      email: demo.email,
      passwordHash,
      role: demo.role,
    });
    console.log(`  ✓ created ${demo.email} (${demo.role})`);
  }

  console.log("\nDone! Password for all demo accounts: Password@123");
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });

import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: false,
    connectionTimeoutMillis: 10000,
});

const db = drizzle(pool);

async function main() {
    console.log('Starting migrate...');
    await migrate(db, { migrationsFolder: './drizzle' });
    console.log('Migrations finished');
    await pool.end();
}

main().catch((err) => {
    console.error('MIGRATION FAILED:', err);
    process.exit(1);
});
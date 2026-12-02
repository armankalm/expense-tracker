import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { env } from '../env.js';
import * as schema from './schema.js';
import { DEFAULT_CATEGORIES } from './seed.js';

const client = postgres(env.DATABASE_URL, { max: 10 });
export const db = drizzle(client, { schema, casing: 'snake_case' });
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function prepareDb() {
  await migrate(db, { migrationsFolder: env.MIGRATIONS_DIR });
  // Системные категории: добавляем недостающие, существующие не трогаем
  await db.insert(schema.categories).values(DEFAULT_CATEGORIES).onConflictDoNothing({ target: schema.categories.slug });
}

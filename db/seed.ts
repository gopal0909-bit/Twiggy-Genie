import { readFile } from "node:fs/promises";

// The one method we need, so the same code works with a hosted Postgres
// (pg) and the small in-memory Postgres used by the tests (PGlite).
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

const dataFile = (name: string) =>
  readFile(new URL(`../data/twiggy_genie_v1/${name}`, import.meta.url), "utf8");

export const readSchema = () =>
  readFile(new URL("./schema.sql", import.meta.url), "utf8");

// Loads the contest data. Ids are kept as they are, because the tests use them.
// Postgres unpacks the JSON itself, so each table needs only one query.
export async function seed(db: Db) {
  await db.query(
    `INSERT INTO restaurants
       (id, name, description, city, cuisine, rating, lat, lng,
        opens_at, closes_at, is_open, price_band)
     SELECT id, name, description, city, cuisine, rating, lat, lng,
            split_part(open_hours, '-', 1)::time,
            split_part(open_hours, '-', 2)::time,
            is_open, price_band
     FROM jsonb_to_recordset($1::jsonb) AS r(
       id text, name text, description text, city text, cuisine text,
       rating numeric, lat float8, lng float8, open_hours text,
       is_open boolean, price_band smallint)`,
    [await dataFile("restaurants.json")],
  );
  await db.query(
    `INSERT INTO dishes
       (id, restaurant_id, name, price, veg_type, jain_friendly,
        spice_level, allergens, prep_minutes, rating)
     SELECT id, restaurant_id, name, price, veg_type, jain_friendly,
            spice_level, allergens, prep_minutes, rating
     FROM jsonb_to_recordset($1::jsonb) AS d(
       id text, restaurant_id text, name text, price integer,
       veg_type dish_diet, jain_friendly boolean, spice_level smallint,
       allergens text[], prep_minutes integer, rating numeric)`,
    [await dataFile("dishes.json")],
  );
}

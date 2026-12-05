import type Database from "better-sqlite3";

/**
 * A Map-backed stand-in for the kv table, covering only what db.ts's
 * getJson/setJson use. The tests run without better-sqlite3's native addon,
 * which does not build on every Node.
 */
export function memoryDb() {
  const kv = new Map<string, string>();
  const db = {
    prepare(sql: string) {
      if (sql.startsWith("SELECT value")) {
        return { get: (key: string) => (kv.has(key) ? { value: kv.get(key)! } : undefined) };
      }
      if (sql.includes("INSERT INTO kv")) {
        return { run: (key: string, value: string) => void kv.set(key, value) };
      }
      throw new Error(`memoryDb does not support: ${sql}`);
    },
  } as unknown as Database.Database;
  return { db, snapshot: () => Object.fromEntries([...kv].sort()) };
}

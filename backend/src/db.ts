import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export type SqliteDatabase = Database.Database;

export function openDatabase(databasePath: string): SqliteDatabase {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }

  const db = new Database(databasePath);
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("journal_mode = WAL");
  return db;
}

export function initializeDatabase(
  db: SqliteDatabase,
  migrationsDirectory = path.resolve(process.cwd(), "migrations"),
): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      filename TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  const files = fs
    .readdirSync(migrationsDirectory)
    .filter((file) => file.endsWith(".sql"))
    .map((filename) => {
      const match = /^(\d+)_.*\.sql$/.exec(filename);
      if (!match) {
        throw new Error(`Migration filename must start with a numeric version: ${filename}`);
      }

      const version = Number(match[1]);
      if (!Number.isSafeInteger(version) || version < 1) {
        throw new Error(`Migration version must be a positive safe integer: ${filename}`);
      }
      return { filename, version };
    })
    .sort((left, right) => left.version - right.version);
  const applied = db
    .prepare("SELECT version, filename FROM schema_migrations")
    .all() as { version: number; filename: string }[];
  const appliedMigrations = new Map(applied.map(({ version, filename }) => [version, filename]));
  const migrationVersions = new Set<number>();
  const recordMigration = db.prepare(
    "INSERT INTO schema_migrations (version, filename) VALUES (?, ?)",
  );

  for (const { filename, version } of files) {
    if (migrationVersions.has(version)) {
      throw new Error(`Duplicate migration version ${version}.`);
    }
    migrationVersions.add(version);

    const appliedFilename = appliedMigrations.get(version);
    if (appliedFilename) {
      if (appliedFilename !== filename) {
        throw new Error(`Applied migration ${version} has changed its filename.`);
      }
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationsDirectory, filename), "utf8");
    db.transaction(() => {
      db.exec(sql);
      recordMigration.run(version, filename);
    })();
  }
}

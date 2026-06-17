import Database from '@tauri-apps/plugin-sql';

export async function initDB() {
  try {
    const db = await Database.load('sqlite:attendance.db');

    await db.execute(`
      CREATE TABLE IF NOT EXISTS students (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_id TEXT UNIQUE NOT NULL,
        first_name TEXT NOT NULL,
        last_name TEXT NOT NULL,
        section TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    try {
      await db.execute('ALTER TABLE students ADD COLUMN section TEXT DEFAULT "Unassigned"');
    } catch (e) {
      // column already exists, safe to ignore
    }

    try {
      await db.execute('ALTER TABLE students ADD COLUMN suffix TEXT');
    } catch (e) {
      // column already exists, safe to ignore
    }

    await db.execute(`
      CREATE TABLE IF NOT EXISTS attendance_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_id TEXT NOT NULL,
        time_in TEXT NOT NULL,
        date TEXT NOT NULL,
        FOREIGN KEY (student_id) REFERENCES students (student_id)
      )
    `);

    // BAGO: status column - "Present" o "Late"
    try {
      await db.execute('ALTER TABLE attendance_logs ADD COLUMN status TEXT DEFAULT "Present"');
    } catch (e) {
      // column already exists, safe to ignore
    }

    // BAGO: sections table - master list ng sections + cutoff time per section
    await db.execute(`
      CREATE TABLE IF NOT EXISTS sections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        cutoff_time TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // MIGRATION: kunin yung mga existing section text mula sa students table
    // at i-backfill sa sections table (para hindi mawala yung lumang sections mo)
    try {
      await db.execute(`
        INSERT OR IGNORE INTO sections (name)
        SELECT DISTINCT section FROM students WHERE section IS NOT NULL AND section != ''
      `);
    } catch (e) {
      console.error("Section backfill skipped:", e);
    }

    console.log("Database & Tables Initialized Successfully!");
    return db;
  } catch (error) {
    console.error("Database initialization error:", error);
    throw error;
  }
}
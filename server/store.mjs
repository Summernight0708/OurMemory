import { DatabaseSync } from 'node:sqlite'
import { randomInt } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export const schemaVersion = 2
export const unreadTables = ['memories_unread', 'memos_unread']

const schema = `
  CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id = 1), start_date TEXT, message TEXT NOT NULL, cover_id TEXT, version INTEGER NOT NULL);
  INSERT OR IGNORE INTO settings VALUES (1, NULL, '', NULL, 1);
  CREATE TABLE IF NOT EXISTS memories (id TEXT PRIMARY KEY, owner TEXT NOT NULL, payload TEXT NOT NULL, occurred TEXT NOT NULL, visibility TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS memories_order ON memories (created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS memories_calendar ON memories (occurred);
  CREATE TABLE IF NOT EXISTS tags (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, fixed INTEGER NOT NULL DEFAULT 0);
  INSERT OR IGNORE INTO tags VALUES ('anniversary', '纪念日', 1), ('travel', '旅游', 1), ('daily', '日常', 1), ('holiday', '节日', 1), ('date', '约会', 1);
  CREATE TABLE IF NOT EXISTS memory_tags (memory_id TEXT REFERENCES memories(id) ON DELETE CASCADE, tag_id TEXT REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY(memory_id, tag_id));
  CREATE TABLE IF NOT EXISTS memos (id TEXT PRIMARY KEY, owner TEXT NOT NULL, payload TEXT NOT NULL, due TEXT, visibility TEXT NOT NULL, starred INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, version INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS memos_due ON memos (deleted_at, due);
  CREATE TABLE IF NOT EXISTS drafts (owner TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, version INTEGER NOT NULL, PRIMARY KEY(owner, kind));
  CREATE TABLE IF NOT EXISTS draft_revisions (owner TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, PRIMARY KEY(owner, kind));
  CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, original BLOB NOT NULL, thumb BLOB NOT NULL, preview BLOB, mime TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, owner TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS memory_photos (memory_id TEXT REFERENCES memories(id) ON DELETE CASCADE, photo_id TEXT REFERENCES photos(id) ON DELETE CASCADE UNIQUE, position INTEGER NOT NULL, PRIMARY KEY(memory_id, position));
  PRAGMA user_version = 1;
`

function migrate(db) {
  const { user_version: version } = db.prepare('PRAGMA user_version').get()
  if (version === schemaVersion) return
  if (version !== 1) throw new Error('Unsupported database version')
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS draft_revisions (owner TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, PRIMARY KEY(owner, kind));
    ${unreadTables.map(table => `CREATE TABLE ${table} (
      record_id TEXT NOT NULL REFERENCES ${table.replace('_unread', '')}(id) ON DELETE CASCADE,
      viewer TEXT NOT NULL CHECK(viewer IN ('a', 'b')),
      PRIMARY KEY(record_id, viewer)
    );`).join('\n')}
    PRAGMA user_version = ${schemaVersion};
    COMMIT;
  `)
}

export function openStore(dataDir) {
  mkdirSync(dataDir, { recursive: true })
  const path = join(dataDir, 'our-memory.sqlite')
  const previous = path + '.previous'
  const incoming = path + '.incoming'
  if (!existsSync(path) && existsSync(previous)) renameSync(previous, path)
  const connect = () => {
    const db = new DatabaseSync(path)
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000')
    return db
  }
  let db = connect()
  if (db.prepare('PRAGMA user_version').get().user_version === 0) db.exec(schema)
  migrate(db)
  let queue = Promise.resolve()
  const newEpoch = () => randomInt(1, 2 ** 32) * 2 ** 20
  let epoch = newEpoch()

  function withMaintenance(callback) {
    const task = queue.then(callback)
    queue = task.then(() => {}, () => {})
    return task
  }

  function replaceDatabase(stagedPath) {
    copyFileSync(stagedPath, incoming)
    db.close()
    let moved = false
    let installed = false
    try {
      rmSync(previous, { force: true })
      renameSync(path, previous)
      moved = true
      renameSync(incoming, path)
      installed = true
      db = connect()
      const result = db.prepare('PRAGMA quick_check').get()
      if (!result || Object.values(result)[0] !== 'ok') throw new Error('数据库校验失败。')
      migrate(db)
    } catch (error) {
      if (installed) {
        try { db.close() } catch {}
        rmSync(path, { force: true })
      }
      if (moved) renameSync(previous, path)
      db = connect()
      throw error
    } finally {
      rmSync(incoming, { force: true })
    }
    rmSync(previous, { force: true })
    epoch = newEpoch()
  }

  return {
    get db() { return db },
    revision(version) { return version === 0 ? 0 : epoch + version },
    withMaintenance,
    replaceDatabase,
    close() { db.close() },
    transaction(callback) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const value = callback()
        db.exec('COMMIT')
        return value
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}

import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from 'sql.js';
import type {
  AppSettings,
  DashboardData,
  Post,
  ReportData,
  ReportSummary,
} from '../shared/types';

const DEFAULT_SETTINGS: AppSettings = {
  pollMinutes: 5,
  targetTags: [],
  minReplies: 5,
  minLikes: 3,
  autoStart: true,
  autoOpenReports: true,
};

interface PostRow {
  pid: number;
  text: string;
  timestamp: number;
  reply: number;
  likenum: number;
  praise: number;
  is_follow: number;
  tag: string;
  label_id: number | null;
  kind: number | null;
  type: string | null;
  first_seen_at: number;
  last_seen_at: number;
}

interface SnapshotRow {
  pid: number;
  captured_at: number;
  reply: number;
  likenum: number;
  praise: number;
}

function toPost(row: PostRow): Post {
  return {
    pid: Number(row.pid),
    text: String(row.text),
    timestamp: Number(row.timestamp),
    reply: Number(row.reply),
    likenum: Number(row.likenum),
    praise: Number(row.praise),
    isFollow: Number(row.is_follow),
    tag: String(row.tag || ''),
    labelId: row.label_id == null ? undefined : Number(row.label_id),
    kind: row.kind == null ? undefined : Number(row.kind),
    type: row.type == null ? undefined : String(row.type),
    firstSeenAt: Number(row.first_seen_at),
    lastSeenAt: Number(row.last_seen_at),
  };
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export class LocalDatabase {
  private db: Database;
  private dbPath: string;
  private saveTimer: NodeJS.Timeout | null = null;

  private constructor(db: Database, dbPath: string) {
    this.db = db;
    this.dbPath = dbPath;
    this.migrate();
  }

  static async open(dbPath: string, wasmPath: string): Promise<LocalDatabase> {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const SQL: SqlJsStatic = await initSqlJs({ locateFile: () => wasmPath });
    const backupPath = `${dbPath}.bak`;
    const load = (): LocalDatabase => {
      const data = fs.existsSync(dbPath) ? new Uint8Array(fs.readFileSync(dbPath)) : undefined;
      return new LocalDatabase(new SQL.Database(data), dbPath);
    };
    try {
      return load();
    } catch (error) {
      if (!fs.existsSync(backupPath)) throw error;
      fs.copyFileSync(backupPath, dbPath);
      return load();
    }
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS posts (
        pid INTEGER PRIMARY KEY,
        text TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        reply INTEGER NOT NULL DEFAULT 0,
        likenum INTEGER NOT NULL DEFAULT 0,
        praise INTEGER NOT NULL DEFAULT 0,
        is_follow INTEGER NOT NULL DEFAULT 0,
        tag TEXT NOT NULL DEFAULT '',
        label_id INTEGER,
        kind INTEGER,
        type TEXT,
        first_seen_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_posts_timestamp ON posts(timestamp);
      CREATE INDEX IF NOT EXISTS idx_posts_last_seen ON posts(last_seen_at);
      CREATE TABLE IF NOT EXISTS snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pid INTEGER NOT NULL,
        captured_at INTEGER NOT NULL,
        reply INTEGER NOT NULL,
        likenum INTEGER NOT NULL,
        praise INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_snapshots_pid_time ON snapshots(pid, captured_at);
      CREATE INDEX IF NOT EXISTS idx_snapshots_time ON snapshots(captured_at);
      CREATE TABLE IF NOT EXISTS reports (
        key TEXT PRIMARY KEY,
        scheduled_at INTEGER NOT NULL,
        generated_at INTEGER NOT NULL,
        complete INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
    `);
    this.flush();
  }

  private all<T = Record<string, SqlValue>>(sql: string, params: SqlValue[] = []): T[] {
    const statement = this.db.prepare(sql);
    try {
      statement.bind(params);
      const rows: T[] = [];
      while (statement.step()) {
        rows.push(statement.getAsObject() as T);
      }
      return rows;
    } finally {
      statement.free();
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 500);
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const temporaryPath = `${this.dbPath}.tmp`;
    const backupPath = `${this.dbPath}.bak`;
    fs.writeFileSync(temporaryPath, Buffer.from(this.db.export()));
    if (fs.existsSync(this.dbPath)) fs.copyFileSync(this.dbPath, backupPath);
    try {
      fs.renameSync(temporaryPath, this.dbPath);
    } catch {
      fs.copyFileSync(temporaryPath, this.dbPath);
      fs.unlinkSync(temporaryPath);
    }
  }

  close(): void {
    this.flush();
    this.db.close();
  }

  getSettings(): AppSettings {
    const rows = this.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['settings']);
    if (!rows.length) return { ...DEFAULT_SETTINGS, targetTags: [] };
    try {
      const stored = JSON.parse(rows[0].value) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...stored,
        targetTags: Array.isArray(stored.targetTags) ? stored.targetTags.map(String) : [],
      };
    } catch {
      return { ...DEFAULT_SETTINGS, targetTags: [] };
    }
  }

  saveSettings(settings: AppSettings): void {
    this.db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
      'settings',
      JSON.stringify(settings),
    ]);
    this.scheduleSave();
  }

  getMeta(key: string): string | null {
    const rows = this.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
    return rows[0]?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value]);
    this.scheduleSave();
  }

  upsertPosts(posts: Post[], capturedAt: number): number {
    let changed = 0;
    this.db.run('BEGIN');
    try {
      for (const post of posts) {
        const existing = this.all<PostRow>('SELECT * FROM posts WHERE pid = ?', [post.pid])[0];
        const metricsChanged =
          !existing ||
          existing.reply !== post.reply ||
          existing.likenum !== post.likenum ||
          existing.praise !== post.praise;
        const contentChanged =
          !existing || existing.text !== post.text || existing.tag !== post.tag;

        if (!existing) {
          this.db.run(
            `INSERT INTO posts
              (pid, text, timestamp, reply, likenum, praise, is_follow, tag, label_id, kind, type, first_seen_at, last_seen_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              post.pid,
              post.text,
              post.timestamp,
              post.reply,
              post.likenum,
              post.praise,
              post.isFollow,
              post.tag,
              post.labelId ?? null,
              post.kind ?? null,
              post.type ?? null,
              capturedAt,
              capturedAt,
            ],
          );
          changed += 1;
        } else {
          this.db.run(
            `UPDATE posts SET
              text = ?, timestamp = ?, reply = ?, likenum = ?, praise = ?, is_follow = ?,
              tag = ?, label_id = ?, kind = ?, type = ?, last_seen_at = ?
             WHERE pid = ?`,
            [
              post.text,
              post.timestamp,
              post.reply,
              post.likenum,
              post.praise,
              post.isFollow,
              post.tag,
              post.labelId ?? null,
              post.kind ?? null,
              post.type ?? null,
              capturedAt,
              post.pid,
            ],
          );
          if (metricsChanged || contentChanged) changed += 1;
        }

        if (!existing || metricsChanged) {
          this.db.run(
            'INSERT INTO snapshots (pid, captured_at, reply, likenum, praise) VALUES (?, ?, ?, ?, ?)',
            [post.pid, capturedAt, post.reply, post.likenum, post.praise],
          );
        }
      }
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.scheduleSave();
    return changed;
  }

  getPostCount(): number {
    return Number(this.all<{ count: number }>('SELECT COUNT(*) AS count FROM posts')[0]?.count || 0);
  }

  hasDataBetween(start: number, end: number): boolean {
    const rows = this.all<{ found: number }>(
      `SELECT 1 AS found FROM snapshots WHERE captured_at >= ? AND captured_at <= ?
       UNION ALL
       SELECT 1 AS found FROM posts WHERE first_seen_at >= ? AND first_seen_at <= ?
       UNION ALL
       SELECT 1 AS found FROM posts WHERE timestamp >= ? AND timestamp <= ?
       LIMIT 1`,
      [start, end, start, end, start, end],
    );
    return rows.length > 0;
  }

  getPostsForRange(start: number, end: number): Post[] {
    return this.all<PostRow>(
      `SELECT * FROM posts
       WHERE (last_seen_at >= ? AND last_seen_at <= ?) OR (timestamp >= ? AND timestamp <= ?)
       ORDER BY timestamp DESC`,
      [start, end, start, end],
    ).map(toPost);
  }

  getSnapshotsBetween(start: number, end: number): SnapshotRow[] {
    return this.all<SnapshotRow>(
      'SELECT pid, captured_at, reply, likenum, praise FROM snapshots WHERE captured_at >= ? AND captured_at <= ? ORDER BY captured_at ASC',
      [start, end],
    );
  }

  getBaselineSnapshots(start: number): SnapshotRow[] {
    return this.all<SnapshotRow>(
      `SELECT pid, captured_at, reply, likenum, praise FROM snapshots
       WHERE id IN (SELECT MAX(id) FROM snapshots WHERE captured_at < ? GROUP BY pid)`,
      [start],
    );
  }

  getDashboard(settings: AppSettings, now: number): DashboardData {
    return this.getDashboardBetween(settings, startOfDay(now), now);
  }

  getDashboardBetween(settings: AppSettings, start: number, end: number): DashboardData {
    const posts = this.getPostsForRange(start, end);
    const snapshots = this.getSnapshotsBetween(start, end);
    const baselineByPost = new Map(this.getBaselineSnapshots(start).map((snapshot) => [snapshot.pid, snapshot]));
    const snapshotByPost = new Map<number, SnapshotRow[]>();
    for (const snapshot of snapshots) {
      const list = snapshotByPost.get(snapshot.pid) || [];
      list.push(snapshot);
      snapshotByPost.set(snapshot.pid, list);
    }

    const activeAll = posts
      .filter((post) => {
        const history = snapshotByPost.get(post.pid);
        if (!history || history.length === 0) return false;
        const first = history[0];
        const last = history[history.length - 1];
        const baseline = baselineByPost.get(post.pid);
        return (
          last.reply > first.reply ||
          last.praise > first.praise ||
          (baseline !== undefined && (last.reply > baseline.reply || last.praise > baseline.praise))
        );
      })
      .sort((a, b) => b.reply - a.reply || b.praise - a.praise || b.likenum - a.likenum);
    const activePosts = activeAll.slice(0, 50);

    const newPosts = posts
      .filter((post) => post.timestamp >= start && post.timestamp <= end)
      .sort((a, b) => b.reply - a.reply || b.likenum - a.likenum || b.timestamp - a.timestamp)
      .slice(0, 50);

    const normalizedTags = settings.targetTags.map((tag) => tag.trim().toLowerCase()).filter(Boolean);
    const targetAll = posts
      .filter((post) => {
        const tag = post.tag.toLowerCase();
        const matched = normalizedTags.some((target) => tag.includes(target));
        const quality = post.reply >= settings.minReplies || post.praise >= settings.minLikes;
        return matched && quality;
      })
      .sort((a, b) => b.reply - a.reply || b.praise - a.praise || b.likenum - a.likenum);
    const targetPosts = targetAll.slice(0, 50);

    const lastSyncRaw = this.getMeta('lastSyncAt');
    const lastSyncAt = lastSyncRaw ? Number(lastSyncRaw) : null;

    return {
      posts: posts.slice(0, 200),
      newPosts,
      activePosts,
      targetPosts,
      stats: {
        todayNew: posts.filter((post) => post.timestamp >= start && post.timestamp <= end).length,
        active: activeAll.length,
        target: targetAll.length,
        total: this.getPostCount(),
        captured: posts.length,
      },
      lastSyncAt,
    };
  }

  saveReport(report: ReportData): void {
    this.db.run(
      `INSERT OR REPLACE INTO reports (key, scheduled_at, generated_at, complete, payload)
       VALUES (?, ?, ?, ?, ?)`,
      [report.key, report.scheduledAt, report.generatedAt, report.complete ? 1 : 0, JSON.stringify(report)],
    );
    this.scheduleSave();
  }

  hasReport(key: string): boolean {
    return this.all<{ key: string }>('SELECT key FROM reports WHERE key = ?', [key]).length > 0;
  }

  getReports(): ReportSummary[] {
    const rows = this.all<{
      key: string;
      scheduled_at: number;
      generated_at: number;
      complete: number;
      payload: string;
    }>('SELECT * FROM reports ORDER BY scheduled_at DESC LIMIT 30');
    return rows.map((row) => {
      const payload = JSON.parse(row.payload) as ReportData;
      return {
        key: row.key,
        scheduledAt: Number(row.scheduled_at),
        generatedAt: Number(row.generated_at),
        complete: Number(row.complete) === 1,
        todayNew: payload.stats.todayNew,
        active: payload.stats.active,
        target: payload.stats.target,
      };
    });
  }

  getReport(key: string): ReportData | null {
    const rows = this.all<{ payload: string }>('SELECT payload FROM reports WHERE key = ?', [key]);
    return rows[0] ? (JSON.parse(rows[0].payload) as ReportData) : null;
  }

  cleanup(now: number): void {
    const reportCutoff = now - 7 * 24 * 60 * 60 * 1000;
    const dataCutoff = now - 8 * 24 * 60 * 60 * 1000;
    this.db.run('DELETE FROM reports WHERE scheduled_at < ?', [reportCutoff]);
    this.db.run('DELETE FROM snapshots WHERE captured_at < ?', [dataCutoff]);
    this.db.run('DELETE FROM posts WHERE last_seen_at < ?', [dataCutoff]);
    this.reclaimSpace();
    this.scheduleSave();
  }

  // 删除只是把页放进空闲列表，文件不会变小；空闲页占比高时重写一次，让占用真正回落。
  private reclaimSpace(): void {
    const pageCount = Number(this.all<{ page_count: number }>('PRAGMA page_count')[0]?.page_count ?? 0);
    const freePages = Number(this.all<{ freelist_count: number }>('PRAGMA freelist_count')[0]?.freelist_count ?? 0);
    if (freePages < 256 || freePages / pageCount < 0.2) return;
    this.db.run('VACUUM');
  }
}

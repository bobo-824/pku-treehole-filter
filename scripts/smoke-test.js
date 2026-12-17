const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { LocalDatabase } = require('../dist/main/main/db.js');
const { buildReport, dueReportTimes, nextReportAt, reportKey } = require('../dist/main/main/report-service.js');

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'treehole-filter-test-'));
  const dbPath = path.join(tempDir, 'test.db');
  const wasmPath = path.join(path.dirname(require.resolve('sql.js')), 'sql-wasm.wasm');
  const SQL = await initSqlJs({ locateFile: () => wasmPath });
  assert.ok(SQL);
  const db = await LocalDatabase.open(dbPath, wasmPath);
  const now = Date.now();
  const settings = {
    pollMinutes: 5,
    targetTags: ['科研'],
    minReplies: 5,
    minLikes: 3,
    autoStart: false,
    autoOpenReports: false,
  };
  const post = {
    pid: 12345,
    text: '测试帖子',
    timestamp: now - 60_000,
    reply: 2,
    likenum: 1,
    praise: 0,
    isFollow: 0,
    tag: '科研',
    firstSeenAt: now - 60_000,
    lastSeenAt: now - 60_000,
  };
  db.upsertPosts([post], now - 60_000);
  db.upsertPosts([{ ...post, reply: 8, likenum: 4, praise: 6 }], now);
  const dashboard = db.getDashboard(settings, now);
  assert.equal(dashboard.newPosts.length, 1);
  assert.equal(dashboard.activePosts.length, 1);
  assert.equal(dashboard.targetPosts.length, 1);
  assert.equal(dashboard.newPosts[0].reply, 8);

  const scheduledAt = now - 60_000;
  const report = buildReport(db, settings, scheduledAt, true);
  assert.equal(report.key, reportKey(scheduledAt));
  assert.equal(report.newPosts.length, 1);
  db.saveReport(report);
  assert.equal(db.getReports().length, 1);
  assert.equal(db.getReport(report.key).newPosts[0].pid, 12345);
  assert.ok(nextReportAt(now) > now);

  const manyTargets = Array.from({ length: 60 }, (_, index) => ({
    ...post,
    pid: 20000 + index,
    timestamp: now,
    firstSeenAt: now,
    lastSeenAt: now,
    reply: 5,
    praise: 3,
  }));
  db.upsertPosts(manyTargets, now);
  const targetDashboard = db.getDashboardBetween(settings, now - 1000, now + 1000);
  assert.equal(targetDashboard.targetPosts.length, 50);
  assert.equal(targetDashboard.stats.target, 61);

  const starOnlyPost = {
    ...post,
    pid: 30000,
    timestamp: now - 2 * 60 * 60 * 1000,
    firstSeenAt: now - 2 * 60 * 60 * 1000,
    lastSeenAt: now - 2 * 60 * 60 * 1000,
    reply: 0,
    likenum: 0,
    praise: 0,
  };
  db.upsertPosts([starOnlyPost], now - 2 * 60 * 60 * 1000);
  db.upsertPosts([{ ...starOnlyPost, likenum: 9 }], now);
  assert.equal(db.getDashboard(settings, now).activePosts.some((item) => item.pid === 30000), false);

  const boundaryPost = {
    ...post,
    pid: 31000,
    timestamp: now - 2 * 24 * 60 * 60 * 1000,
    firstSeenAt: now - 2 * 24 * 60 * 60 * 1000,
    lastSeenAt: now - 2 * 24 * 60 * 60 * 1000,
    reply: 0,
    likenum: 0,
    praise: 0,
  };
  db.upsertPosts([boundaryPost], now - 2 * 24 * 60 * 60 * 1000);
  db.upsertPosts([{ ...boundaryPost, reply: 1 }], now);
  assert.equal(db.getDashboard(settings, now).activePosts.some((item) => item.pid === 31000), true);

  const reference = new Date(now);
  reference.setHours(23, 0, 0, 0);
  const dueTimes = dueReportTimes(reference.getTime());
  assert.equal(dueTimes.length, 14);
  assert.ok(dueTimes.every((time, index) => time <= reference.getTime() && (index === 0 || time > dueTimes[index - 1])));
  assert.ok(dueTimes[0] >= reference.getTime() - 7 * 24 * 60 * 60 * 1000);

  const missedAt = new Date(now);
  missedAt.setDate(missedAt.getDate() - 3);
  missedAt.setHours(12, 0, 0, 0);
  const missedPost = {
    ...post,
    pid: 40000,
    timestamp: missedAt.getTime(),
    firstSeenAt: now,
    lastSeenAt: now,
  };
  db.upsertPosts([missedPost], now);
  const missedStart = new Date(missedAt);
  missedStart.setHours(0, 0, 0, 0);
  const missedEnd = missedStart.getTime() + 24 * 60 * 60 * 1000 - 1;
  assert.equal(db.hasDataBetween(missedStart.getTime(), missedEnd), true);
  assert.equal(
    db.getDashboardBetween(settings, missedStart.getTime(), missedEnd).newPosts.some((item) => item.pid === 40000),
    true,
  );

  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
  console.log('Database and report smoke test passed.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

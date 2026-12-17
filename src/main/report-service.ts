import type { LocalDatabase } from './db';
import type { AppSettings, ReportData } from '../shared/types';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function reportKey(scheduledAt: number): string {
  const date = new Date(scheduledAt);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}`;
}

export function nextReportAt(now: number): number {
  const noon = new Date(now);
  noon.setHours(12, 0, 0, 0);
  if (now < noon.getTime()) return noon.getTime();

  const evening = new Date(now);
  evening.setHours(22, 0, 0, 0);
  if (now < evening.getTime()) return evening.getTime();

  const tomorrowNoon = new Date(now);
  tomorrowNoon.setDate(tomorrowNoon.getDate() + 1);
  tomorrowNoon.setHours(12, 0, 0, 0);
  return tomorrowNoon.getTime();
}

export function dueReportTimes(now: number): number[] {
  const times: number[] = [];
  const cutoff = now - 7 * 24 * 60 * 60 * 1000;
  for (let dayOffset = 0; dayOffset < 8; dayOffset += 1) {
    for (const hour of [12, 22]) {
      const date = new Date(now);
      date.setDate(date.getDate() - dayOffset);
      date.setHours(hour, 0, 0, 0);
      const timestamp = date.getTime();
      if (timestamp <= now && timestamp >= cutoff) times.push(timestamp);
    }
  }
  return times.sort((a, b) => a - b);
}

export function buildReport(
  db: LocalDatabase,
  settings: AppSettings,
  scheduledAt: number,
  complete: boolean,
): ReportData {
  const now = Date.now();
  const start = new Date(scheduledAt);
  start.setHours(0, 0, 0, 0);
  const startAt = start.getTime();
  const sameDay = new Date(now).toDateString() === new Date(scheduledAt).toDateString();
  const endAt = sameDay ? Math.min(now, scheduledAt + 5 * 60 * 1000) : startAt + 24 * 60 * 60 * 1000 - 1;
  const dashboard = db.getDashboardBetween(settings, startAt, endAt);
  return {
    key: reportKey(scheduledAt),
    scheduledAt,
    generatedAt: now,
    complete,
    newPosts: dashboard.newPosts,
    activePosts: dashboard.activePosts,
    targetPosts: dashboard.targetPosts,
    stats: {
      ...dashboard.stats,
    },
  };
}

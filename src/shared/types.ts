export interface Post {
  pid: number;
  text: string;
  timestamp: number;
  reply: number;
  likenum: number;
  praise: number;
  isFollow: number;
  tag: string;
  labelId?: number;
  kind?: number;
  type?: string;
  firstSeenAt: number;
  lastSeenAt: number;
}

export interface DashboardStats {
  todayNew: number;
  active: number;
  target: number;
  total: number;
  captured: number;
}

export interface DashboardData {
  posts: Post[];
  newPosts: Post[];
  activePosts: Post[];
  targetPosts: Post[];
  stats: DashboardStats;
  lastSyncAt: number | null;
}

export type ReportStats = DashboardStats;

export interface ReportData {
  key: string;
  scheduledAt: number;
  generatedAt: number;
  complete: boolean;
  newPosts: Post[];
  activePosts: Post[];
  targetPosts: Post[];
  stats: ReportStats;
}

export interface ReportSummary {
  key: string;
  scheduledAt: number;
  generatedAt: number;
  complete: boolean;
  todayNew: number;
  active: number;
  target: number;
}

export interface AppSettings {
  pollMinutes: number;
  targetTags: string[];
  minReplies: number;
  minLikes: number;
  autoStart: boolean;
  autoOpenReports: boolean;
}

export interface AppStatus {
  loggedIn: boolean;
  isSyncing: boolean;
  lastSyncAt: number | null;
  lastError: string | null;
  postCount: number;
  nextReportAt: number | null;
}

export interface TreeholeApi {
  getStatus(): Promise<AppStatus>;
  openLogin(): Promise<void>;
  updateNow(): Promise<{ ok: boolean; error?: string }>;
  getDashboard(): Promise<DashboardData>;
  getReports(): Promise<ReportSummary[]>;
  getReport(key: string): Promise<ReportData | null>;
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
  openPost(pid: number): Promise<void>;
  onReportCreated(callback: (key: string) => void): () => void;
  onStatusChanged(callback: (status: AppStatus) => void): () => void;
}

declare global {
  interface Window {
    treehole?: TreeholeApi;
  }
}

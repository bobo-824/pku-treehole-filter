import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  Tray,
} from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalDatabase } from './main/db';
import { AuthExpiredError, TreeholeClient } from './main/treehole-client';
import { buildReport, dueReportTimes, nextReportAt, reportKey } from './main/report-service';
import type { AppSettings, AppStatus } from './shared/types';

const OFFICIAL_ORIGIN = 'https://treehole.pku.edu.cn';
const OFFICIAL_APP_URL = `${OFFICIAL_ORIGIN}/ch/web/`;
const MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

let mainWindow: BrowserWindow | null = null;
let loginWindow: BrowserWindow | null = null;
let loginPollTimer: NodeJS.Timeout | null = null;
let tray: Tray | null = null;
let db: LocalDatabase;
let client: TreeholeClient;
let settings: AppSettings;
let isSyncing = false;
let isCheckingReports = false;
let lastError: string | null = null;
let pollTimer: NodeJS.Timeout | null = null;
let reportTimer: NodeJS.Timeout | null = null;
let quitting = false;
let authExpiryNotified = false;
const reportRetryAt = new Map<string, number>();
const reportRetryAttempts = new Map<string, number>();

function iconPath(): string {
  return path.join(__dirname, '..', '..', 'assets', 'icon.png');
}

function windowIcon(): Electron.NativeImage {
  return nativeImage.createFromPath(iconPath());
}

function trayIcon(): Electron.NativeImage {
  const image = windowIcon();
  return image.isEmpty() ? image : image.resize({ width: 32, height: 32, quality: 'best' });
}

function rendererUrl(): string {
  return app.isPackaged
    ? path.join(__dirname, '..', 'renderer', 'index.html')
    : 'http://127.0.0.1:5173';
}

function isAllowedRendererUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === 'file:') {
      if (!app.isPackaged) return false;
      return path.resolve(fileURLToPath(url)) === path.resolve(rendererUrl());
    }
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port === '5173';
  } catch {
    return false;
  }
}

function isAllowedOfficialUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return (
      url.protocol === 'https:' &&
      (url.hostname === 'treehole.pku.edu.cn' || url.hostname.endsWith('.pku.edu.cn'))
    );
  } catch {
    return false;
  }
}

function assertTrustedSender(event: Electron.IpcMainInvokeEvent): void {
  if (!mainWindow || event.sender !== mainWindow.webContents || !event.senderFrame) {
    throw new Error('不受信任的界面请求。');
  }
  if (!isAllowedRendererUrl(event.senderFrame.url)) {
    throw new Error('不受信任的界面来源。');
  }
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 980,
    minHeight: 640,
    show: false,
    backgroundColor: '#f6f3ee',
    autoHideMenuBar: true,
    icon: windowIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  window.once('ready-to-show', () => window.show());
  window.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      window.hide();
    }
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedRendererUrl(url)) event.preventDefault();
  });
  void window.loadURL(rendererUrl());
  return window;
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createMainWindow();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function createTray(): void {
  tray = new Tray(trayIcon());
  tray.setToolTip('树洞筛选器');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开主界面', click: showMainWindow },
      { label: '立即更新', click: () => void syncFeed(false) },
      { label: '登录 / 重新登录', click: () => void openLoginWindow() },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on('double-click', showMainWindow);
}

function applyAutoStart(enabled: boolean): void {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({
    openAtLogin: enabled,
    path: process.execPath,
    args: [],
  });
}

async function getStatus(): Promise<AppStatus> {
  const lastSyncRaw = db.getMeta('lastSyncAt');
  return {
    loggedIn: await client.hasToken(),
    isSyncing,
    lastSyncAt: lastSyncRaw ? Number(lastSyncRaw) : null,
    lastError,
    postCount: db.getPostCount(),
    nextReportAt: nextReportAt(Date.now()),
  };
}

async function broadcastStatus(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('treehole:status', await getStatus());
}

async function openLoginWindow(): Promise<void> {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.show();
    loginWindow.focus();
    return;
  }

  const initialToken = await client.getToken();
  const window = new BrowserWindow({
    width: 960,
    height: 760,
    minWidth: 640,
    minHeight: 620,
    show: true,
    autoHideMenuBar: true,
    icon: windowIcon(),
    webPreferences: {
      partition: 'persist:treehole',
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  loginWindow = window;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== 'about:blank' && !isAllowedOfficialUrl(url)) event.preventDefault();
  });
  void window.loadURL(OFFICIAL_APP_URL);

  let finished = false;
  const finishLogin = async (): Promise<void> => {
    if (finished) return;
    finished = true;
    if (loginPollTimer) clearInterval(loginPollTimer);
    loginPollTimer = null;
    lastError = null;
    authExpiryNotified = false;
    reportRetryAt.clear();
    reportRetryAttempts.clear();
    await broadcastStatus();
    if (!window.isDestroyed()) window.close();
    showMainWindow();
    void syncFeed(false);
  };

  loginPollTimer = setInterval(() => {
    void client.getToken().then((token) => {
      if (token && token !== initialToken) void finishLogin();
    });
  }, 2000);

  window.on('closed', () => {
    if (loginPollTimer) clearInterval(loginPollTimer);
    loginPollTimer = null;
    if (loginWindow === window) loginWindow = null;
    void client.getToken().then((token) => {
      if (token && token !== initialToken) {
        authExpiryNotified = false;
        reportRetryAt.clear();
        reportRetryAttempts.clear();
        void syncFeed(false);
      }
    });
  });
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function openPostWindow(pid: number): Promise<void> {
  const window = new BrowserWindow({
    width: 440,
    height: 900,
    minWidth: 360,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    icon: windowIcon(),
    webPreferences: {
      partition: 'persist:treehole',
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  window.webContents.setAudioMuted(true);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== 'about:blank' && !isAllowedOfficialUrl(url)) event.preventDefault();
  });
  window.webContents.setUserAgent(MOBILE_USER_AGENT);
  window.once('ready-to-show', () => window.show());

  await window.loadURL('about:blank');
  // 官方站点按 UA 和屏幕方向区分手机版与电脑版，电脑版没有帖子直达链接，只能模拟手机竖屏打开。
  const cdp = window.webContents.debugger;
  try {
    cdp.attach('1.3');
    await cdp.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 0,
      height: 0,
      deviceScaleFactor: 0,
      mobile: true,
      screenOrientation: { type: 'portraitPrimary', angle: 0 },
    });
  } catch (error) {
    window.destroy();
    throw error;
  }
  await window.loadURL(`${OFFICIAL_ORIGIN}/ch/web/pages/postDetail?pid=${pid}`);
}

async function syncFeed(
  deep: boolean,
  since?: number,
): Promise<{ ok: boolean; error?: string; complete?: boolean; oldest?: number }> {
  if (isSyncing) return { ok: false, error: '正在更新，请稍候。' };
  isSyncing = true;
  lastError = null;
  try {
    await broadcastStatus();
    if (!(await client.hasToken())) {
      lastError = '请先在树洞官方页面完成登录。';
      return { ok: false, error: lastError };
    }
    const maxPages = deep ? 80 : 4;
    let unchangedPages = 0;
    let completed = false;
    let oldest = Number.MAX_SAFE_INTEGER;
    for (let page = 1; page <= maxPages; page += 1) {
      const result = await client.fetchFeedPage(page, 50);
      if (!result.posts.length) {
        completed = true;
        break;
      }
      const lastPost = result.posts[result.posts.length - 1];
      if (lastPost.timestamp > 0 && lastPost.timestamp < oldest) oldest = lastPost.timestamp;
      const pageChanged = db.upsertPosts(result.posts, Date.now());
      unchangedPages = pageChanged === 0 ? unchangedPages + 1 : 0;
      if (!deep && unchangedPages >= 2 && page >= 3) {
        completed = true;
        break;
      }
      if (result.lastPage && page >= result.lastPage) {
        completed = true;
        break;
      }
      if (deep && since !== undefined && result.posts.every((post) => post.timestamp <= 0 || post.timestamp < since)) {
        completed = true;
        break;
      }
      await delay(250);
    }
    if (deep && !completed) {
      const next = await client.fetchFeedPage(maxPages + 1, 50);
      completed = !next.posts.length || Boolean(next.lastPage && maxPages + 1 >= next.lastPage);
      const lastPost = next.posts[next.posts.length - 1];
      if (lastPost && lastPost.timestamp > 0 && lastPost.timestamp < oldest) oldest = lastPost.timestamp;
    }
    db.setMeta('lastSyncAt', String(Date.now()));
    db.flush();
    lastError = null;
    authExpiryNotified = false;
    return { ok: true, complete: completed, oldest };
  } catch (error) {
    if (error instanceof AuthExpiredError) {
      lastError = error.message;
      if (!authExpiryNotified) {
        authExpiryNotified = true;
        if (Notification.isSupported()) {
          new Notification({
            title: '树洞登录已失效',
            body: '请打开树洞筛选器，重新登录后再继续更新。',
          }).show();
        }
      }
    } else {
      lastError = error instanceof Error ? error.message : '更新失败，请稍后重试。';
    }
    return { ok: false, error: lastError };
  } finally {
    isSyncing = false;
    await broadcastStatus();
  }
}

function restartPollTimer(): void {
  if (pollTimer) clearInterval(pollTimer);
  const milliseconds = Math.max(1, settings.pollMinutes) * 60 * 1000;
  pollTimer = setInterval(() => {
    void client.hasToken().then((loggedIn) => {
      if (loggedIn) void syncFeed(false);
    });
  }, milliseconds);
}

function scheduleReportRetry(key: string): void {
  const attempts = (reportRetryAttempts.get(key) ?? 0) + 1;
  const retryMinutes = [5, 15, 60][Math.min(attempts - 1, 2)];
  reportRetryAttempts.set(key, attempts);
  reportRetryAt.set(key, Date.now() + retryMinutes * 60 * 1000);
}

async function checkReports(): Promise<void> {
  if (isCheckingReports || isSyncing) return;
  isCheckingReports = true;
  try {
    const now = Date.now();
    if (db.getPostCount() === 0 && !db.getMeta('lastSyncAt')) return;
    const today = new Date(now).toDateString();
    const isToday = (scheduledAt: number): boolean => new Date(scheduledAt).toDateString() === today;
    const candidates = dueReportTimes(now).filter((scheduledAt) => {
      const key = reportKey(scheduledAt);
      const existing = db.getReport(key);
      if (existing?.complete) return false;
      // 迟到的报告已经拿不到当时的数据，重试只会反复拉取整站帖子。
      if (existing && !isToday(scheduledAt)) return false;
      const attempts = reportRetryAttempts.get(key) ?? 0;
      return attempts < 3 && now >= (reportRetryAt.get(key) ?? 0);
    });
    // 只有当天或本地已有数据的那天才能出报告；深度同步回溯不到更早的缺口。
    const eligible = candidates.filter((scheduledAt) => {
      if (isToday(scheduledAt)) return true;
      const start = new Date(scheduledAt);
      start.setHours(0, 0, 0, 0);
      return db.hasDataBetween(start.getTime(), start.getTime() + 24 * 60 * 60 * 1000 - 1);
    });
    if (!eligible.length) {
      db.cleanup(now);
      return;
    }

    const earliest = new Date(Math.min(...eligible));
    earliest.setHours(0, 0, 0, 0);
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);

    let coveredToday = false;
    if (eligible.some(isToday) && (await client.hasToken())) {
      if (isSyncing) return;
      const result = await syncFeed(true, earliest.getTime());
      coveredToday =
        result.ok && (result.complete === true || (result.oldest ?? Number.MAX_SAFE_INTEGER) < startOfToday.getTime());
    }

    let createdKey: string | null = null;
    for (const scheduledAt of eligible) {
      const key = reportKey(scheduledAt);
      const previous = db.getReport(key);
      const late = Date.now() - scheduledAt > 5 * 60 * 1000;
      const report = buildReport(db, settings, scheduledAt, coveredToday && (!late || isToday(scheduledAt)));
      db.saveReport(report);
      if (report.complete) {
        reportRetryAt.delete(key);
        reportRetryAttempts.delete(key);
      } else {
        scheduleReportRetry(key);
      }
      if (!previous || report.complete) createdKey = key;
    }
    db.flush();
    db.cleanup(now);

    if (createdKey) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('treehole:report-created', createdKey);
      }
      if (settings.autoOpenReports) showMainWindow();
      await broadcastStatus();
    }
  } finally {
    isCheckingReports = false;
  }
}

function restartReportTimer(): void {
  if (reportTimer) clearInterval(reportTimer);
  reportTimer = setInterval(() => void checkReports(), 30_000);
}

function registerIpc(): void {
  ipcMain.handle('treehole:get-status', (event) => {
    assertTrustedSender(event);
    return getStatus();
  });
  ipcMain.handle('treehole:open-login', (event) => {
    assertTrustedSender(event);
    return openLoginWindow();
  });
  ipcMain.handle('treehole:update-now', (event) => {
    assertTrustedSender(event);
    return syncFeed(false);
  });
  ipcMain.handle('treehole:get-dashboard', (event) => {
    assertTrustedSender(event);
    return db.getDashboard(settings, Date.now());
  });
  ipcMain.handle('treehole:get-reports', (event) => {
    assertTrustedSender(event);
    return db.getReports();
  });
  ipcMain.handle('treehole:get-report', (event, key: string) => {
    assertTrustedSender(event);
    return db.getReport(String(key));
  });
  ipcMain.handle('treehole:get-settings', (event) => {
    assertTrustedSender(event);
    return settings;
  });
  ipcMain.handle('treehole:save-settings', (event, next: AppSettings) => {
    assertTrustedSender(event);
    settings = {
      pollMinutes: Math.min(60, Math.max(1, Number(next.pollMinutes) || 5)),
      targetTags: Array.isArray(next.targetTags)
        ? next.targetTags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 100)
        : [],
      minReplies: Math.max(0, Number(next.minReplies) || 0),
      minLikes: Math.max(0, Number(next.minLikes) || 0),
      autoStart: Boolean(next.autoStart),
      autoOpenReports: Boolean(next.autoOpenReports),
    };
    db.saveSettings(settings);
    applyAutoStart(settings.autoStart);
    restartPollTimer();
    void broadcastStatus();
  });
  ipcMain.handle('treehole:open-post', (event, pid: number) => {
    assertTrustedSender(event);
    const safePid = Math.trunc(Number(pid));
    if (!Number.isSafeInteger(safePid) || safePid <= 0) throw new Error('无效的洞号。');
    return openPostWindow(safePid);
  });
}

async function initialize(): Promise<void> {
  const wasmPath = app.isPackaged
    ? path.join(process.resourcesPath, 'sql-wasm.wasm')
    : path.join(path.dirname(require.resolve('sql.js')), 'sql-wasm.wasm');
  db = await LocalDatabase.open(path.join(app.getPath('userData'), 'treehole-filter.db'), wasmPath);
  client = new TreeholeClient();
  settings = db.getSettings();
  applyAutoStart(settings.autoStart);
  registerIpc();
  createTray();
  mainWindow = createMainWindow();
  restartPollTimer();
  restartReportTimer();
  await broadcastStatus();

  if (await client.hasToken()) await syncFeed(false);
  void checkReports();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMainWindow);
  app.whenReady().then(() => {
    void initialize().catch((error: unknown) => {
      dialog.showErrorBox(
        '树洞筛选器启动失败',
        error instanceof Error ? error.message : '未知错误，请重新启动应用。',
      );
      app.quit();
    });
  });
}

app.on('window-all-closed', () => {
  if (!tray) app.quit();
});

app.on('before-quit', () => {
  quitting = true;
  if (pollTimer) clearInterval(pollTimer);
  if (reportTimer) clearInterval(reportTimer);
  if (loginPollTimer) clearInterval(loginPollTimer);
  client?.close();
  db?.close();
  tray?.destroy();
});

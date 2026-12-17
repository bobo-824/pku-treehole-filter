import { BrowserWindow, session } from 'electron';
import type { Post } from '../shared/types';

const OFFICIAL_ORIGIN = 'https://treehole.pku.edu.cn';
const OFFICIAL_APP_URL = `${OFFICIAL_ORIGIN}/ch/web/`;
const SESSION_PARTITION = 'persist:treehole';

interface RawHole {
  pid?: number | string;
  text?: string;
  type?: number | string;
  kind?: number | string;
  timestamp?: number | string;
  reply?: number | string;
  likenum?: number | string;
  praise_num?: number | string;
  praise_num_show?: number | string;
  is_follow?: number | string;
  label_info?: { id?: number | string; tag_name?: string };
  tags_list?: Array<{ id?: number | string; tag_name?: string }>;
  tag?: string;
}

interface FeedPage {
  posts: Post[];
  lastPage?: number;
}

export class AuthExpiredError extends Error {
  constructor(message = '登录状态已失效，请重新登录树洞。') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

function numeric(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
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

function normalizeHole(raw: RawHole): Post {
  const rawTimestamp = numeric(raw.timestamp);
  const timestamp = rawTimestamp > 0 && rawTimestamp < 1_000_000_000_000 ? rawTimestamp * 1000 : rawTimestamp;
  const capturedAt = Date.now();
  const tagList = Array.isArray(raw.tags_list) ? raw.tags_list : [];
  const tagNames = [raw.label_info?.tag_name, raw.tag, ...tagList.map((tag) => tag.tag_name)]
    .map((tag) => String(tag || '').trim())
    .filter(Boolean);
  const labelId = raw.label_info?.id ?? tagList[0]?.id;
  return {
    pid: numeric(raw.pid),
    text: String(raw.text || ''),
    timestamp,
    reply: numeric(raw.reply),
    likenum: numeric(raw.likenum),
    praise: numeric(raw.praise_num_show ?? raw.praise_num),
    isFollow: numeric(raw.is_follow),
    tag: [...new Set(tagNames)].join('|'),
    labelId: labelId == null ? undefined : numeric(labelId),
    kind: raw.kind == null ? undefined : numeric(raw.kind),
    type: raw.type == null ? undefined : String(raw.type),
    firstSeenAt: capturedAt,
    lastSeenAt: capturedAt,
  };
}

export class TreeholeClient {
  private page: BrowserWindow | null = null;
  private loadingPage: Promise<BrowserWindow> | null = null;

  async getToken(): Promise<string> {
    const cookies = await session.fromPartition(SESSION_PARTITION).cookies.get({
      url: OFFICIAL_ORIGIN,
      name: 'pku_token',
    });
    return cookies[0]?.value ?? '';
  }

  async hasToken(): Promise<boolean> {
    return (await this.getToken()).length > 0;
  }

  private async ensurePage(): Promise<BrowserWindow> {
    if (this.page && !this.page.isDestroyed()) return this.page;
    if (this.loadingPage) return this.loadingPage;

    this.loadingPage = (async () => {
      const page = new BrowserWindow({
        show: false,
        width: 1100,
        height: 800,
        webPreferences: {
          partition: SESSION_PARTITION,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
        },
      });
      page.webContents.setAudioMuted(true);
      page.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      page.webContents.on('will-navigate', (event, url) => {
        if (url !== 'about:blank' && !isAllowedOfficialUrl(url)) event.preventDefault();
      });
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const timeout = setTimeout(() => {
          if (settled) return;
          settled = true;
          page.destroy();
          reject(new Error('树洞页面加载超时，请检查网络后重试。'));
        }, 20_000);
        const onFinished = (): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          page.webContents.removeListener('did-fail-load', onFailed);
          resolve();
        };
        const onFailed = (_event: Electron.Event, errorCode: number, errorDescription: string): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          page.webContents.removeListener('did-finish-load', onFinished);
          page.destroy();
          reject(new Error(`树洞页面加载失败（${errorCode}）：${errorDescription}`));
        };
        page.webContents.once('did-finish-load', onFinished);
        page.webContents.once('did-fail-load', onFailed);
        page.loadURL(OFFICIAL_APP_URL).catch((error: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          page.destroy();
          reject(error);
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 800));
      this.page = page;
      page.on('closed', () => {
        if (this.page === page) this.page = null;
      });
      return page;
    })();

    try {
      return await this.loadingPage;
    } finally {
      this.loadingPage = null;
    }
  }

  private async request(path: string): Promise<unknown> {
    const page = await this.ensurePage();
    const result = (await page.webContents.executeJavaScript(`
      (async () => {
        const readCookie = (name) => {
          const prefix = encodeURIComponent(name) + '=';
          for (const part of document.cookie.split(';')) {
            const trimmed = part.trim();
            if (trimmed.startsWith(prefix)) {
              return decodeURIComponent(trimmed.slice(prefix.length));
            }
          }
          return '';
        };
        const token = readCookie('pku_token');
        if (!token) return { authenticated: false, status: 401, data: { code: 401, message: '未登录' } };
        let uuid = localStorage.getItem('pku-uuid');
        if (!uuid) {
          uuid = 'Web_PKUHOLE_2.0.0_WEB_UUID_' + crypto.randomUUID();
          localStorage.setItem('pku-uuid', uuid);
        }
        const xsrf = readCookie('XSRF-TOKEN');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        let response;
        let text;
        try {
          response = await fetch('/chapi' + ${JSON.stringify(path)}, {
            method: 'GET',
            credentials: 'same-origin',
            signal: controller.signal,
            headers: {
              'Authorization': 'Bearer ' + token,
              'Uuid': uuid,
              'X-XSRF-TOKEN': xsrf,
              'userAgent': 'pku_web'
            }
          });
          text = await response.text();
        } catch {
          return { authenticated: true, status: 408, data: { code: 408, message: '请求超时' } };
        } finally {
          clearTimeout(timeout);
        }
        let data;
        try { data = JSON.parse(text); } catch { data = { code: -1, message: text.slice(0, 300) }; }
        return { authenticated: true, status: response.status, data };
      })()
    `)) as { authenticated: boolean; status: number; data: Record<string, unknown> };

    if (!result.authenticated || result.status === 401 || result.status === 403) {
      throw new AuthExpiredError();
    }
    if (result.status === 429) {
      throw new Error('树洞请求过于频繁，已暂停本次更新；下次会自动重试。');
    }
    const payload =
      result.data && typeof result.data === 'object' ? result.data : ({ message: '空响应' } as Record<string, unknown>);
    const code = numeric(payload.code);
    const message = String(payload.message || '');
    if ([401, 403, 41001].includes(code) || /登录|登陆/.test(message)) {
      throw new AuthExpiredError(message || undefined);
    }
    if (result.status >= 500) {
      throw new Error(`树洞服务暂时不可用（${result.status}），请稍后重试。`);
    }
    const succeeded = code === 0 || code === 200 || code === 20000 || payload.success === true;
    if (!succeeded) {
      const detail = message && message.toLowerCase() !== 'success' ? message : '';
      throw new Error(detail || `树洞接口返回异常（${code}）。`);
    }
    return payload;
  }

  async fetchFeedPage(page: number, limit = 50): Promise<FeedPage> {
    const query = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      comment_limit: '0',
      comment_stream: '1',
    });
    const data = (await this.request(`/api/v3/hole/list_comments?${query.toString()}`)) as {
      list?: RawHole[];
      holes?: RawHole[];
      data?: { list?: RawHole[] } | RawHole[];
      lastPage?: number;
      last_page?: number;
      total?: number;
    };
    const nestedList = Array.isArray(data.data) ? data.data : data.data?.list;
    const list = data.list || data.holes || nestedList || [];
    const posts = list.map(normalizeHole).filter((post) => post.pid > 0);
    const lastPage = numeric(data.lastPage ?? data.last_page) || undefined;
    return { posts, lastPage };
  }

  close(): void {
    if (this.page && !this.page.isDestroyed()) this.page.destroy();
    this.page = null;
  }
}

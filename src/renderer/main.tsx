import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import type {
  AppSettings,
  AppStatus,
  DashboardData,
  Post,
  ReportData,
  ReportSummary,
} from '../shared/types';
import { BrandMark, Icon } from './icons';
import type { IconName } from './icons';
import { browserMockApi } from './mock';
import './styles.css';

type View = 'overview' | 'targets' | 'reports' | 'settings';
type ToastTone = 'success' | 'error' | 'info';

interface ToastMessage {
  message: string;
  tone: ToastTone;
}

const api = window.treehole ?? browserMockApi;
const isBrowserPreview = !window.treehole;

const viewItems: Array<{ id: View; label: string; icon: IconName }> = [
  { id: 'overview', label: '概览', icon: 'overview' },
  { id: 'targets', label: '目标内容', icon: 'target' },
  { id: 'reports', label: '报告', icon: 'report' },
  { id: 'settings', label: '设置', icon: 'settings' },
];

const numberFormatter = new Intl.NumberFormat('zh-CN');

function toMillis(timestamp: number): number {
  return timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
}

function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

function formatDateTime(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(toMillis(timestamp)));
}

function formatFullDate(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  }).format(new Date(toMillis(timestamp)));
}

function formatReportDay(timestamp: number): string {
  const date = new Date(toMillis(timestamp));
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const day = date.toDateString();
  const time = new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
  if (day === today.toDateString()) return `今天 ${time}`;
  if (day === yesterday.toDateString()) return `昨天 ${time}`;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

function formatRelativeTime(timestamp: number | null): string {
  if (!timestamp) return '尚未同步';
  const diff = Math.max(0, Date.now() - toMillis(timestamp));
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return formatDateTime(timestamp);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '操作未完成，请稍后重试。';
}

function Metric({ icon, value, label }: { icon: IconName; value: number; label: string }) {
  return (
    <span className="metric" title={label} aria-label={`${label} ${value}`}>
      <Icon name={icon} size={14} />
      <span>{formatNumber(value)}</span>
    </span>
  );
}

function EmptyState({
  icon = 'inbox',
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon name={icon} size={25} /></span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

function LoadingState({ label = '正在加载' }: { label?: string }) {
  return (
    <div className="loading-state" role="status" aria-live="polite">
      <span className="loading-mark"><BrandMark size={30} /></span>
      <span>{label}<span className="loading-dots">...</span></span>
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="error-state" role="alert">
      <span className="error-icon"><Icon name="alert" size={23} /></span>
      <div>
        <h3>暂时无法加载</h3>
        <p>{message}</p>
      </div>
      <button className="button button-secondary" type="button" onClick={onRetry}>重试</button>
    </div>
  );
}

function LoginCard({ onLogin, busy }: { onLogin: () => void; busy: boolean }) {
  return (
    <section className="login-card" aria-labelledby="login-title">
      <div className="login-illustration" aria-hidden="true">
        <span className="login-ring login-ring-one" />
        <span className="login-ring login-ring-two" />
        <BrandMark size={58} />
      </div>
      <div className="login-copy">
        <span className="eyebrow">连接官方树洞</span>
        <h2 id="login-title">登录后，开始安静地筛选内容</h2>
        <p>
          点击「登录」后，应用会打开内嵌的官方树洞页面。请在那个页面里手动完成登录，
          应用不会代填或保存你的账号密码，登录凭据不会离开这台机器。
        </p>
        <button className="button button-primary" type="button" onClick={onLogin} disabled={busy}>
          <Icon name="login" size={17} />
          {busy ? '正在打开…' : '打开官方登录页'}
        </button>
      </div>
      <div className="login-assurance">
        <Icon name="shield" size={18} />
        <span>本地优先 · 无第三方上传</span>
      </div>
    </section>
  );
}

function SummaryCards({ dashboard }: { dashboard: DashboardData }) {
  const cards: Array<{
    label: string;
    value: number;
    note: string;
    icon: IconName;
    tone: string;
  }> = [
    { label: '今日新帖', value: dashboard.stats.todayNew, note: '今天发布并首次收录', icon: 'calendar', tone: 'red' },
    { label: '活跃帖', value: dashboard.stats.active, note: '今天有过新动态的帖子', icon: 'reply', tone: 'ochre' },
    { label: '目标命中', value: dashboard.stats.target, note: '符合当前标签与阈值', icon: 'target', tone: 'green' },
  ];

  return (
    <section className="summary-grid" aria-label="今日数据摘要">
      {cards.map((card) => (
        <article className={`summary-card summary-${card.tone}`} key={card.label}>
          <div className="summary-topline">
            <span>{card.label}</span>
            <span className="summary-icon"><Icon name={card.icon} size={19} /></span>
          </div>
          <strong>{formatNumber(card.value)}</strong>
          <p>{card.note}</p>
        </article>
      ))}
    </section>
  );
}

function PostTable({
  posts,
  onOpenPost,
  emptyTitle = '这里还没有帖子',
  emptyDescription = '新的内容会在下次更新后出现在这里。',
  showRank = true,
  compact = false,
}: {
  posts: Post[];
  onOpenPost: (pid: number) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  showRank?: boolean;
  compact?: boolean;
}) {
  const sortedPosts = useMemo(() => [...posts].sort((a, b) => b.reply - a.reply), [posts]);

  if (sortedPosts.length === 0) {
    return <EmptyState icon="reply" title={emptyTitle} description={emptyDescription} />;
  }

  const onRowKeyDown = (event: KeyboardEvent<HTMLDivElement>, pid: number) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpenPost(pid);
    }
  };

  return (
    <div className={`post-table${compact ? ' post-table-compact' : ''}`} role="table" aria-label="帖子回复排行">
      <div className="post-table-head" role="row">
        {showRank && <span role="columnheader">排名</span>}
        <span role="columnheader">内容</span>
        <span role="columnheader">标签</span>
        <span className="time-cell" role="columnheader">时间</span>
        <span role="columnheader">回复</span>
        <span role="columnheader">关注</span>
        <span className="praise-cell" role="columnheader">点赞</span>
        <span role="columnheader">操作</span>
      </div>
      {sortedPosts.map((post, index) => (
        <div
          className="post-row"
          role="row"
          tabIndex={0}
          key={post.pid}
          onClick={() => onOpenPost(post.pid)}
          onKeyDown={(event) => onRowKeyDown(event, post.pid)}
          aria-label={`打开原帖：${post.text.slice(0, 40)}`}
        >
          {showRank && (
            <span className={`rank-cell${index < 3 ? ' rank-top' : ''}`} role="cell">
              {String(index + 1).padStart(2, '0')}
            </span>
          )}
          <div className="post-excerpt-cell" role="cell">
            <p>{post.text}</p>
            <span className="mobile-post-meta">
              <span className="tag tag-mobile">{post.tag || '未分类'}</span>
              <span>{formatDateTime(post.timestamp)}</span>
            </span>
          </div>
          <span className="tag-cell" role="cell"><span className="tag">{post.tag || '未分类'}</span></span>
          <span className="time-cell" role="cell">{formatDateTime(post.timestamp)}</span>
          <div className="post-metrics" role="cell">
            <span className="number-cell reply-cell"><Metric icon="reply" value={post.reply} label="回复" /></span>
            <span className="number-cell likenum-cell"><Metric icon="star" value={post.likenum} label="关注" /></span>
            <span className="number-cell praise-cell"><Metric icon="heart" value={post.praise} label="点赞" /></span>
          </div>
          <span className="action-cell" role="cell">
            <button
              type="button"
              className="text-action"
              onClick={(event) => {
                event.stopPropagation();
                onOpenPost(post.pid);
              }}
            >
              打开原帖 <Icon name="external" size={13} />
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}

function OverviewView({
  dashboard,
  status,
  loginBusy,
  onOpenPost,
  onLogin,
  onOpenTargets,
}: {
  dashboard: DashboardData;
  status: AppStatus | null;
  loginBusy: boolean;
  onOpenPost: (pid: number) => void;
  onLogin: () => void;
  onOpenTargets: () => void;
}) {
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <span className="eyebrow">本地数据概览</span>
          <h1>今天的树洞</h1>
          <p>把值得关注的内容留在眼前，其余的交给时间。</p>
        </div>
        <span className="heading-note"><Icon name="clock" size={15} /> {formatRelativeTime(dashboard.lastSyncAt)}更新</span>
      </div>

      {status && !status.loggedIn && <LoginCard onLogin={onLogin} busy={loginBusy} />}

      <SummaryCards dashboard={dashboard} />

      <section className="panel ranking-panel" aria-labelledby="ranking-title">
        <div className="panel-heading">
          <div>
            <span className="section-kicker">REPLY RANKING</span>
            <h2 id="ranking-title">回复排行</h2>
            <p>按回复数排序，优先看到正在发生的讨论。</p>
          </div>
          <button className="button button-quiet" type="button" onClick={onOpenTargets}>
            查看目标内容 <Icon name="arrow" size={15} />
          </button>
        </div>
        <PostTable
          posts={dashboard.newPosts.slice(0, 15)}
          onOpenPost={onOpenPost}
          emptyTitle="今天还没有新帖"
          emptyDescription="完成一次更新后，今天发布且回复较多的帖子会在这里排行。"
        />
      </section>

      <div className="data-footnote">
        <Icon name="shield" size={15} />
        <span>共收录 {formatNumber(dashboard.stats.total)} 个帖子。内容仅在本机整理，不会上传正文或报告。</span>
      </div>
    </div>
  );
}

function TargetPostCard({ post, onOpenPost }: { post: Post; onOpenPost: (pid: number) => void }) {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, pid: number) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpenPost(pid);
    }
  };

  return (
    <article
      className="target-post-card"
      tabIndex={0}
      role="button"
      onClick={() => onOpenPost(post.pid)}
      onKeyDown={(event) => onKeyDown(event, post.pid)}
      aria-label={`打开目标原帖：${post.text.slice(0, 40)}`}
    >
      <div className="target-card-top">
        <span className="tag tag-target"><Icon name="target" size={12} /> {post.tag || '未分类'}</span>
        <span className="target-time">{formatDateTime(post.timestamp)}</span>
      </div>
      <p className="target-excerpt">{post.text}</p>
      <div className="target-card-bottom">
        <div className="target-metrics">
          <Metric icon="reply" value={post.reply} label="回复" />
          <Metric icon="star" value={post.likenum} label="关注" />
          <Metric icon="heart" value={post.praise} label="点赞" />
        </div>
        <button
          type="button"
          className="text-action"
          onClick={(event) => {
            event.stopPropagation();
            onOpenPost(post.pid);
          }}
        >
          打开原帖 <Icon name="external" size={13} />
        </button>
      </div>
    </article>
  );
}

function TargetsView({
  dashboard,
  settings,
  onOpenPost,
  onOpenSettings,
}: {
  dashboard: DashboardData;
  settings: AppSettings;
  onOpenPost: (pid: number) => void;
  onOpenSettings: () => void;
}) {
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <span className="eyebrow">你的关注范围</span>
          <h1>目标内容</h1>
          <p>只呈现命中目标标签，并且达到互动阈值的内容。</p>
        </div>
        <button className="button button-secondary" type="button" onClick={onOpenSettings}>
          <Icon name="settings" size={16} /> 调整筛选条件
        </button>
      </div>

      <section className="filter-summary" aria-label="当前筛选条件">
        <div className="filter-summary-main">
          <span className="filter-label">目标标签</span>
          <div className="tag-list">
            {settings.targetTags.length > 0
              ? settings.targetTags.map((tag) => <span className="tag" key={tag}>{tag}</span>)
              : <span className="muted">尚未设置目标标签</span>}
          </div>
        </div>
        <div className="filter-thresholds">
          <span>回复 ≥ <strong>{settings.minReplies}</strong></span>
          <span>点赞 ≥ <strong>{settings.minLikes}</strong></span>
        </div>
      </section>

      {dashboard.targetPosts.length > 0 ? (
        <section className="target-grid" aria-label="目标标签内容">
          {dashboard.targetPosts.map((post) => (
            <TargetPostCard post={post} onOpenPost={onOpenPost} key={post.pid} />
          ))}
        </section>
      ) : (
        <section className="panel">
          <EmptyState
            icon="target"
            title="暂时没有命中的内容"
            description="可以尝试增加目标标签，或降低回复与点赞阈值。筛选条件修改后，下次更新会使用新规则。"
            action={<button className="button button-secondary" type="button" onClick={onOpenSettings}>前往设置</button>}
          />
        </section>
      )}
    </div>
  );
}

function ReportListItem({
  report,
  selected,
  onSelect,
}: {
  report: ReportSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`report-list-item${selected ? ' selected' : ''}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <span className="report-list-top">
        <strong>{formatReportDay(report.scheduledAt)}</strong>
        <span className={`status-badge ${report.complete ? 'status-complete' : 'status-incomplete'}`}>
          {report.complete ? '完整' : '未完整'}
        </span>
      </span>
      <span className="report-list-counts">
        <span>新帖 {report.todayNew}</span>
        <span>活跃 {report.active}</span>
        <span>命中 {report.target}</span>
      </span>
      <span className="report-list-footer">
        <span>生成于 {formatDateTime(report.generatedAt)}</span>
        <Icon name="chevron" size={14} />
      </span>
    </button>
  );
}

function ReportSection({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description: string;
  icon: IconName;
  children: ReactNode;
}) {
  return (
    <section className="report-section" aria-label={title}>
      <div className="report-section-heading">
        <span className="report-section-icon"><Icon name={icon} size={18} /></span>
        <div>
          <h3>{title}</h3>
          <p>{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function ReportDetail({
  report,
  loading,
  error,
  onRetry,
  onOpenPost,
}: {
  report: ReportData | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenPost: (pid: number) => void;
}) {
  if (loading) return <LoadingState label="正在打开报告" />;
  if (error) return <ErrorState message={error} onRetry={onRetry} />;
  if (!report) {
    return (
      <EmptyState
        icon="report"
        title="选择一份报告"
        description="从左侧选择日期，即可查看当天的新帖、活跃讨论和目标内容。"
      />
    );
  }

  return (
    <article className="report-detail">
      <header className="report-detail-header">
        <div>
          <span className="eyebrow">DAILY REPORT</span>
          <h2>{formatFullDate(report.scheduledAt)}</h2>
          <p>生成于 {formatDateTime(report.generatedAt)} · 本地报告</p>
        </div>
        <span className={`status-badge ${report.complete ? 'status-complete' : 'status-incomplete'}`}>
          <Icon name={report.complete ? 'check' : 'alert'} size={13} />
          {report.complete ? '完整报告' : '未完整'}
        </span>
      </header>

      {!report.complete && (
        <div className="incomplete-banner" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <strong>这份报告未完整生成</strong>
            <p>仅包含已成功抓取的数据，可能缺少部分新帖或互动指标。请勿将其视为当天的完整记录。</p>
          </div>
        </div>
      )}

      <div className="report-stat-strip" aria-label="报告统计">
        <div><span>当天新帖</span><strong>{report.stats.todayNew}</strong></div>
        <div><span>活跃帖子</span><strong>{report.stats.active}</strong></div>
        <div><span>目标命中</span><strong>{report.stats.target}</strong></div>
        <div><span>已抓取记录</span><strong>{report.stats.captured}</strong></div>
      </div>

      <ReportSection
        title="当天新帖回复榜"
        description="当天首次收录的帖子，按回复数排序。"
        icon="reply"
      >
        <PostTable
          posts={report.newPosts}
          onOpenPost={onOpenPost}
          compact
          emptyTitle="当天没有新帖"
          emptyDescription="这份报告没有收录到当天的新帖子。"
        />
      </ReportSection>

      <ReportSection
        title="当天活跃帖"
        description="当天出现新回复、关注或点赞的帖子。"
        icon="spark"
      >
        <PostTable
          posts={report.activePosts}
          onOpenPost={onOpenPost}
          compact
          emptyTitle="当天没有活跃帖"
          emptyDescription="这份报告没有收录到当天的活跃讨论。"
        />
      </ReportSection>

      <ReportSection
        title="目标标签内容"
        description="命中当时目标标签的帖子，保留完整互动指标。"
        icon="target"
      >
        {report.targetPosts.length > 0 ? (
          <div className="report-target-list">
            {report.targetPosts.map((post) => (
              <TargetPostCard post={post} onOpenPost={onOpenPost} key={post.pid} />
            ))}
          </div>
        ) : (
          <EmptyState icon="target" title="没有目标内容" description="这份报告没有命中目标标签的帖子。" />
        )}
      </ReportSection>
    </article>
  );
}

function ReportsView({
  reports,
  selectedKey,
  report,
  loading,
  error,
  onSelect,
  onRetry,
  onOpenPost,
}: {
  reports: ReportSummary[];
  selectedKey: string | null;
  report: ReportData | null;
  loading: boolean;
  error: string | null;
  onSelect: (key: string) => void;
  onRetry: () => void;
  onOpenPost: (pid: number) => void;
}) {
  return (
    <div className="page-stack reports-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">每日归档</span>
          <h1>报告</h1>
          <p>回看每天的收录与讨论，所有报告都只保存在本机。</p>
        </div>
        <span className="heading-note"><Icon name="report" size={15} /> 共 {reports.length} 份报告</span>
      </div>

      <div className="reports-layout">
        <aside className="report-sidebar panel" aria-label="可用报告">
          <div className="report-sidebar-heading">
            <h2>历史报告</h2>
            <span>按日期排序</span>
          </div>
          {reports.length > 0 ? (
            <div className="report-list">
              {reports.map((item) => (
                <ReportListItem
                  report={item}
                  selected={item.key === selectedKey}
                  onSelect={() => onSelect(item.key)}
                  key={item.key}
                />
              ))}
            </div>
          ) : (
            <EmptyState icon="report" title="还没有报告" description="每日报告生成后会自动出现在这里。" />
          )}
        </aside>
        <section className="panel report-content" aria-label="报告详情">
          <ReportDetail
            report={report}
            loading={loading}
            error={error}
            onRetry={onRetry}
            onOpenPost={onOpenPost}
          />
        </section>
      </div>
    </div>
  );
}

function SettingNumber({
  id,
  label,
  description,
  value,
  min,
  max,
  suffix,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  value: number;
  min: number;
  max: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="field" htmlFor={id}>
      <span className="field-label">{label}</span>
      <span className="number-input-wrap">
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={1}
          value={Number.isNaN(value) ? '' : value}
          onChange={(event) => onChange(event.target.value === '' ? Number.NaN : Number(event.target.value))}
        />
        {suffix && <span className="input-suffix">{suffix}</span>}
      </span>
      <span className="field-help">{description}</span>
    </label>
  );
}

function ToggleSetting({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="toggle-row">
      <div>
        <strong>{label}</strong>
        <p>{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`switch${checked ? ' is-on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span />
      </button>
    </div>
  );
}

function SettingsView({
  settings,
  onSaved,
  notify,
}: {
  settings: AppSettings;
  onSaved: (settings: AppSettings) => void;
  notify: (message: string, tone?: ToastTone) => void;
}) {
  const [draft, setDraft] = useState<AppSettings>(() => ({ ...settings, targetTags: [...settings.targetTags] }));
  const [tagsText, setTagsText] = useState(settings.targetTags.join('\n'));
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft({ ...settings, targetTags: [...settings.targetTags] });
    setTagsText(settings.targetTags.join('\n'));
  }, [settings]);

  const parsedTags = useMemo(
    () => Array.from(new Set(tagsText.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean))),
    [tagsText],
  );
  const isDirty = tagsText !== settings.targetTags.join('\n') || JSON.stringify(draft) !== JSON.stringify(settings);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);
    if (!Number.isInteger(draft.pollMinutes) || draft.pollMinutes < 1 || draft.pollMinutes > 1440) {
      setValidationError('轮询间隔应为 1 到 1440 之间的整数分钟。');
      return;
    }
    if (!Number.isInteger(draft.minReplies) || draft.minReplies < 0) {
      setValidationError('最少回复数应为大于或等于 0 的整数。');
      return;
    }
    if (!Number.isInteger(draft.minLikes) || draft.minLikes < 0) {
      setValidationError('最少点赞数应为大于或等于 0 的整数。');
      return;
    }

    const nextSettings: AppSettings = { ...draft, targetTags: parsedTags };
    setSaving(true);
    try {
      await api.saveSettings(nextSettings);
      onSaved(nextSettings);
      setTagsText(nextSettings.targetTags.join('\n'));
      notify('设置已保存，将在下次更新时生效。');
    } catch (error) {
      notify(errorMessage(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="settings-form" onSubmit={handleSubmit} noValidate>
      <div className="page-heading settings-heading">
        <div>
          <span className="eyebrow">按你的方式使用</span>
          <h1>设置</h1>
          <p>调整关注范围与更新节奏。所有修改仅应用于这台电脑。</p>
        </div>
        <button className="button button-primary" type="submit" disabled={!isDirty || saving}>
          <Icon name="check" size={16} />
          {saving ? '正在保存…' : '保存设置'}
        </button>
      </div>

      <div className="settings-layout">
        <div className="settings-main">
          <section className="panel settings-panel" aria-labelledby="filter-settings-title">
            <div className="settings-section-heading">
              <span className="settings-section-icon"><Icon name="target" size={20} /></span>
              <div>
                <h2 id="filter-settings-title">内容筛选</h2>
                <p>决定哪些帖子进入「目标内容」视图。</p>
              </div>
            </div>

            <label className="field" htmlFor="target-tags">
              <span className="field-label">目标标签</span>
              <textarea
                id="target-tags"
                value={tagsText}
                onChange={(event) => setTagsText(event.target.value)}
                placeholder={'例如：科研\n实习, 课程\n升学'}
                rows={5}
                spellCheck={false}
              />
              <span className="field-help">使用逗号或换行分隔。当前识别到 {parsedTags.length} 个标签。</span>
            </label>

            <div className="field-grid">
              <SettingNumber
                id="min-replies"
                label="最少回复数"
                description="低于此回复数的内容不会命中。"
                value={draft.minReplies}
                min={0}
                max={1_000_000}
                onChange={(value) => setDraft((current) => ({ ...current, minReplies: value }))}
              />
              <SettingNumber
                id="min-likes"
                label="最少点赞数"
                description="对应帖子点赞数，低于此值不命中。"
                value={draft.minLikes}
                min={0}
                max={1_000_000}
                onChange={(value) => setDraft((current) => ({ ...current, minLikes: value }))}
              />
            </div>
          </section>

          <section className="panel settings-panel" aria-labelledby="runtime-settings-title">
            <div className="settings-section-heading">
              <span className="settings-section-icon"><Icon name="clock" size={20} /></span>
              <div>
                <h2 id="runtime-settings-title">更新与报告</h2>
                <p>控制应用在后台检查新内容的频率。</p>
              </div>
            </div>

            <SettingNumber
              id="poll-minutes"
              label="轮询间隔"
              description="默认 5 分钟；遇到限流时可适当调大。"
              value={draft.pollMinutes}
              min={1}
              max={1440}
              suffix="分钟"
              onChange={(value) => setDraft((current) => ({ ...current, pollMinutes: value }))}
            />

            <div className="toggle-group">
              <ToggleSetting
                label="开机自动启动"
                description="登录 Windows 后自动运行树洞筛选器。"
                checked={draft.autoStart}
                onChange={(checked) => setDraft((current) => ({ ...current, autoStart: checked }))}
              />
              <ToggleSetting
                label="自动打开新报告"
                description="每日报告生成完成后，自动切换到报告视图。"
                checked={draft.autoOpenReports}
                onChange={(checked) => setDraft((current) => ({ ...current, autoOpenReports: checked }))}
              />
            </div>
          </section>

          {validationError && <div className="form-error" role="alert"><Icon name="alert" size={17} /> {validationError}</div>}
        </div>

        <aside className="settings-aside">
          <section className="privacy-card" aria-labelledby="privacy-title">
            <span className="privacy-icon"><Icon name="shield" size={27} /></span>
            <span className="eyebrow">隐私承诺</span>
            <h2 id="privacy-title">你的数据，只属于你</h2>
            <p className="privacy-lead">所有数据仅保存在本机，不上传正文、报告、账号或登录状态，不调用外部 AI。</p>
            <ul>
              <li><Icon name="check" size={15} /> 登录在官方页面内手动完成</li>
              <li><Icon name="check" size={15} /> 不保存账号密码或登录凭据</li>
              <li><Icon name="check" size={15} /> 报告与筛选结果留在本机</li>
            </ul>
          </section>

          <section className="settings-tip">
            <Icon name="spark" size={18} />
            <div>
              <strong>小提示</strong>
              <p>标签不必一次设置太多。先从最关心的方向开始，之后可以随时调整。</p>
            </div>
          </section>
        </aside>
      </div>
    </form>
  );
}

function Sidebar({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  return (
    <aside className="sidebar">
      <nav className="main-nav" aria-label="主导航">
        <span className="nav-label">工作台</span>
        {viewItems.map((item) => (
          <button
            type="button"
            className={`nav-item${view === item.id ? ' active' : ''}`}
            onClick={() => onChange(item.id)}
            aria-current={view === item.id ? 'page' : undefined}
            key={item.id}
          >
            <Icon name={item.icon} size={19} />
            <span>{item.label}</span>
            {view === item.id && <span className="nav-active-mark" />}
          </button>
        ))}
      </nav>
      <div className="sidebar-footer">
        <span className="local-indicator"><span /> 本地运行</span>
        <p>数据不会离开<br />这台电脑</p>
      </div>
    </aside>
  );
}

function Topbar({
  status,
  updating,
  loginBusy,
  onUpdate,
  onLogin,
}: {
  status: AppStatus | null;
  updating: boolean;
  loginBusy: boolean;
  onUpdate: () => void;
  onLogin: () => void;
}) {
  return (
    <header className="topbar">
      <div className="brand">
        <BrandMark size={37} />
        <div>
          <strong>树洞筛选器</strong>
          <span>PKU TREEHOLE · LOCAL</span>
        </div>
      </div>

      <div className="topbar-status" aria-label="应用状态">
        <span className={`login-status${status?.loggedIn ? ' is-logged-in' : ''}`}>
          <span className="status-dot" />
          {status ? (status.loggedIn ? '已登录' : '未登录') : '连接中'}
        </span>
        <span className="status-divider" />
        <span className="sync-status">
          <Icon name="clock" size={14} />
          <span>上次同步 {formatRelativeTime(status?.lastSyncAt ?? null)}</span>
        </span>
        {isBrowserPreview && <span className="preview-badge">浏览器预览</span>}
      </div>

      <div className="topbar-actions">
        <button className="button button-secondary" type="button" onClick={onUpdate} disabled={updating || status?.isSyncing}>
          <Icon name="refresh" size={16} className={updating || status?.isSyncing ? 'is-spinning' : ''} />
          {updating || status?.isSyncing ? '更新中…' : '立即更新'}
        </button>
        <button className="button button-primary" type="button" onClick={onLogin} disabled={loginBusy}>
          <Icon name="login" size={16} />
          {loginBusy ? '正在打开…' : status?.loggedIn ? '重新登录' : '登录'}
        </button>
      </div>
    </header>
  );
}

function Toast({ toast, onClose }: { toast: ToastMessage; onClose: () => void }) {
  return (
    <div className={`toast toast-${toast.tone}`} role="status" aria-live="polite">
      <span className="toast-icon">
        <Icon name={toast.tone === 'error' ? 'alert' : toast.tone === 'success' ? 'check' : 'clock'} size={17} />
      </span>
      <span>{toast.message}</span>
      <button type="button" onClick={onClose} aria-label="关闭提示"><Icon name="close" size={15} /></button>
    </div>
  );
}

export default function App() {
  const [view, setView] = useState<View>('overview');
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [selectedReportKey, setSelectedReportKey] = useState<string | null>(null);
  const [report, setReport] = useState<ReportData | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const notify = useCallback((message: string, tone: ToastTone = 'success') => {
    setToast({ message, tone });
  }, []);

  const loadReport = useCallback(async (key: string) => {
    setSelectedReportKey(key);
    setReportLoading(true);
    setReportError(null);
    try {
      const nextReport = await api.getReport(key);
      setReport(nextReport);
      if (!nextReport) setReportError('没有找到这份报告，它可能已被删除。');
    } catch (error) {
      setReportError(errorMessage(error));
    } finally {
      setReportLoading(false);
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    setInitialLoading(true);
    setLoadError(null);
    try {
      if (!window.treehole && window.location.protocol === 'file:') {
        throw new Error('桌面连接初始化失败，请完全退出并重新启动应用。');
      }
      const [nextStatus, nextDashboard, nextReports, nextSettings] = await Promise.all([
        api.getStatus(),
        api.getDashboard(),
        api.getReports(),
        api.getSettings(),
      ]);
      setStatus(nextStatus);
      setDashboard(nextDashboard);
      setReports(nextReports);
      setSettings(nextSettings);
      if (nextReports.length > 0) {
        await loadReport(nextReports[0].key);
      } else {
        setReport(null);
      }
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setInitialLoading(false);
    }
  }, [loadReport]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  useEffect(() => api.onStatusChanged(setStatus), [api]);

  useEffect(() => {
    return api.onReportCreated((key) => {
      setView('reports');
      notify('新的本地报告已生成。', 'info');
      void (async () => {
        try {
          const nextReports = await api.getReports();
          setReports(nextReports);
          await loadReport(key);
        } catch (error) {
          notify(errorMessage(error), 'error');
        }
      })();
    });
  }, [api, loadReport, notify]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const handleUpdate = async () => {
    if (updating || status?.isSyncing) return;
    setUpdating(true);
    try {
      const result = await api.updateNow();
      if (!result.ok) throw new Error(result.error ?? '更新失败，请稍后重试。');
      const [nextStatus, nextDashboard, nextReports] = await Promise.all([
        api.getStatus(),
        api.getDashboard(),
        api.getReports(),
      ]);
      setStatus(nextStatus);
      setDashboard(nextDashboard);
      setReports(nextReports);
      if (selectedReportKey && nextReports.some((item) => item.key === selectedReportKey)) {
        await loadReport(selectedReportKey);
      }
      notify('更新完成，已同步最新的本地数据。');
    } catch (error) {
      notify(errorMessage(error), 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleLogin = async () => {
    setLoginBusy(true);
    try {
      await api.openLogin();
      notify('已打开官方登录页，请在页面内手动完成登录。', 'info');
      const [nextStatus, nextDashboard] = await Promise.all([api.getStatus(), api.getDashboard()]);
      setStatus(nextStatus);
      setDashboard(nextDashboard);
    } catch (error) {
      notify(errorMessage(error), 'error');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleOpenPost = async (pid: number) => {
    try {
      await api.openPost(pid);
    } catch (error) {
      notify(errorMessage(error), 'error');
    }
  };

  const handleSettingsSaved = (nextSettings: AppSettings) => {
    setSettings(nextSettings);
    void (async () => {
      try {
        const nextDashboard = await api.getDashboard();
        setDashboard(nextDashboard);
      } catch (error) {
        notify(errorMessage(error), 'error');
      }
    })();
  };

  const activeView = viewItems.find((item) => item.id === view) ?? viewItems[0];

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <Topbar status={status} updating={updating} loginBusy={loginBusy} onUpdate={() => void handleUpdate()} onLogin={() => void handleLogin()} />
      <div className="app-body">
        <Sidebar view={view} onChange={setView} />
        <main className="main-content" id="main-content">
          <div className="mobile-view-title">
            <span>{activeView.label}</span>
            <span className="mobile-local"><span /> 本地模式</span>
          </div>

          {status?.lastError && (
            <div className="global-error-banner" role="alert">
              <Icon name="alert" size={18} />
              <span>{status.lastError}</span>
              <button type="button" onClick={() => void handleLogin()}>处理</button>
            </div>
          )}

          {initialLoading ? (
            <LoadingState label="正在整理本地数据" />
          ) : loadError ? (
            <ErrorState message={loadError} onRetry={() => void loadInitialData()} />
          ) : !dashboard || !settings ? (
            <ErrorState message="本地数据不完整，请重新加载。" onRetry={() => void loadInitialData()} />
          ) : (
            <>
              {view === 'overview' && (
                <OverviewView
                  dashboard={dashboard}
                  status={status}
                  loginBusy={loginBusy}
                  onOpenPost={(pid) => void handleOpenPost(pid)}
                  onLogin={() => void handleLogin()}
                  onOpenTargets={() => setView('targets')}
                />
              )}
              {view === 'targets' && (
                <TargetsView
                  dashboard={dashboard}
                  settings={settings}
                  onOpenPost={(pid) => void handleOpenPost(pid)}
                  onOpenSettings={() => setView('settings')}
                />
              )}
              {view === 'reports' && (
                <ReportsView
                  reports={reports}
                  selectedKey={selectedReportKey}
                  report={report}
                  loading={reportLoading}
                  error={reportError}
                  onSelect={(key) => void loadReport(key)}
                  onRetry={() => selectedReportKey && void loadReport(selectedReportKey)}
                  onOpenPost={(pid) => void handleOpenPost(pid)}
                />
              )}
              {view === 'settings' && (
                <SettingsView settings={settings} onSaved={handleSettingsSaved} notify={notify} />
              )}
            </>
          )}
        </main>
      </div>
      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}
    </div>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Renderer root element was not found.');
createRoot(rootElement).render(<App />);

import type {
  AppSettings,
  AppStatus,
  DashboardData,
  Post,
  ReportData,
  ReportSummary,
  TreeholeApi,
} from '../shared/types';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function makePost(
  pid: number,
  text: string,
  tag: string,
  hoursAgo: number,
  reply: number,
  likenum: number,
  praise: number,
  isFollow = 0,
): Post {
  const timestamp = Date.now() - hoursAgo * HOUR;
  return {
    pid,
    text,
    tag,
    timestamp,
    reply,
    likenum,
    praise,
    isFollow,
    firstSeenAt: timestamp,
    lastSeenAt: Date.now() - Math.max(0, hoursAgo - 1) * HOUR,
  };
}

const todayPosts: Post[] = [
  makePost(10482, '想请教一下，大家觉得本科直接进组做科研，和先暑研再申请哪个节奏更好？目前对方向很感兴趣，但不确定应该投入多少时间。', '科研', 1.2, 86, 34, 126, 1),
  makePost(10479, '实习面试复盘：除了刷题，项目介绍怎么讲才能在几分钟里让面试官抓住重点？求一些真实的表达建议。', '实习', 2.5, 64, 28, 98),
  makePost(10476, '这学期选课有点纠结，想听听上过这门课的同学对作业量、给分和收获的真实评价，不想只看课程介绍。', '课程', 3.8, 52, 19, 74),
  makePost(10471, '图书馆三楼靠窗的位置下午光线很好，但好像没有插座。有人知道附近哪里适合安静看一下午书吗？', '日常', 5.1, 31, 12, 43),
  makePost(10468, '社团文化周筹备中，想收集一些既轻松又能让新同学参与的活动点子，预算不多，希望别太 formally。', '社团', 6.4, 27, 16, 51),
  makePost(10463, '出闲置：一盏可调光台灯和一套考研数学笔记，东西都在燕园校区，可当面查看。', '二手', 8.2, 18, 9, 22),
  makePost(10458, '分享一个最近的感悟：把大任务拆成很小的一步之后，拖延好像真的会少一点。大家有什么对抗拖延的方法？', '日常', 10.5, 43, 25, 81),
  makePost(10451, '关于保研信息整理，有没有靠谱的时间线模板？想把材料、联系老师和面试准备分开记录，减少焦虑。', '升学', 13.3, 37, 21, 67, 1),
];

const olderPosts: Post[] = [
  makePost(10437, '实验室每天通勤真的有点远，想听听大家对实习、科研和课程之间时间安排的经验。', '科研', 28, 71, 32, 104),
  makePost(10429, '第一次参加小组展示，感觉准备了很多但现场还是很慌。有没有自然的表达技巧可以练习？', '日常', 34, 58, 20, 72),
  makePost(10418, '想做一个面向新生的校园指南，目前只整理了食堂和自习空间，还缺哪些真正有用的内容？', '社团', 41, 46, 23, 88, 1),
  makePost(10406, '实习第一周总结：记录任务、主动确认预期、每天留一点复盘时间，比闷头做事帮助大很多。', '实习', 52, 35, 17, 61),
];

const allPosts = [...todayPosts, ...olderPosts];

function getTargetPosts(posts: Post[], tags: string[]): Post[] {
  const seen = new Set<number>();
  return posts.filter((post) => {
    if (!tags.includes(post.tag) || seen.has(post.pid)) return false;
    seen.add(post.pid);
    return true;
  });
}

function makeReport(dayOffset: number, complete: boolean): ReportData {
  const scheduledAt = Date.now() - dayOffset * DAY;
  const generatedAt = scheduledAt + 2 * HOUR;
  const newPosts = dayOffset === 0 ? todayPosts.slice(0, 5) : dayOffset === 1 ? olderPosts.slice(0, 3) : olderPosts.slice(2);
  const activePosts = dayOffset === 0 ? [...todayPosts].sort((a, b) => b.reply - a.reply).slice(0, 6) : [...olderPosts].sort((a, b) => b.reply - a.reply);
  const targetPosts = getTargetPosts([...newPosts, ...activePosts], ['科研', '实习', '课程', '升学']);
  return {
    key: `report-${new Date(scheduledAt).toISOString().slice(0, 10)}`,
    scheduledAt,
    generatedAt,
    complete,
    newPosts,
    activePosts,
    targetPosts,
    stats: {
      todayNew: newPosts.length,
      active: activePosts.length,
      target: targetPosts.length,
      total: allPosts.length,
      captured: newPosts.length + activePosts.length,
    },
  };
}

export function createMockApi(): TreeholeApi {
  let settings: AppSettings = {
    pollMinutes: 30,
    targetTags: ['科研', '实习', '课程', '升学'],
    minReplies: 5,
    minLikes: 3,
    autoStart: true,
    autoOpenReports: false,
  };
  let status: AppStatus = {
    loggedIn: true,
    isSyncing: false,
    lastSyncAt: Date.now() - 12 * 60 * 1000,
    lastError: null,
    postCount: allPosts.length,
    nextReportAt: Date.now() + 18 * HOUR,
  };
  let reports: ReportData[] = [makeReport(0, true), makeReport(1, false), makeReport(2, true)];
  const statusListeners = new Set<(next: AppStatus) => void>();
  const reportListeners = new Set<(key: string) => void>();

  const emitStatus = () => {
    statusListeners.forEach((listener) => listener({ ...status }));
  };

  const getDashboard = (): DashboardData => {
    const activePosts = [...allPosts].sort((a, b) => b.reply - a.reply);
    const targetPosts = getTargetPosts(allPosts, settings.targetTags).filter(
      (post) => post.reply >= settings.minReplies || post.praise >= settings.minLikes,
    );
    return {
      posts: allPosts,
      newPosts: todayPosts,
      activePosts,
      targetPosts,
      stats: {
        todayNew: todayPosts.length,
        active: activePosts.filter((post) => post.lastSeenAt >= Date.now() - DAY).length,
        target: targetPosts.length,
        total: allPosts.length,
        captured: allPosts.length,
      },
      lastSyncAt: status.lastSyncAt,
    };
  };

  return {
    async getStatus() {
      return { ...status };
    },
    async openLogin() {
      status = { ...status, loggedIn: true, lastError: null };
      emitStatus();
    },
    async updateNow() {
      status = { ...status, isSyncing: true, lastError: null };
      emitStatus();
      await new Promise((resolve) => window.setTimeout(resolve, 700));
      status = {
        ...status,
        isSyncing: false,
        lastSyncAt: Date.now(),
        nextReportAt: Date.now() + settings.pollMinutes * 60 * 1000,
      };
      emitStatus();
      return { ok: true };
    },
    async getDashboard() {
      return getDashboard();
    },
    async getReports(): Promise<ReportSummary[]> {
      return [...reports]
        .sort((a, b) => b.scheduledAt - a.scheduledAt)
        .map((report) => ({
          key: report.key,
          scheduledAt: report.scheduledAt,
          generatedAt: report.generatedAt,
          complete: report.complete,
          todayNew: report.stats.todayNew,
          active: report.stats.active,
          target: report.stats.target,
        }));
    },
    async getReport(key: string) {
      return reports.find((report) => report.key === key) ?? null;
    },
    async getSettings() {
      return { ...settings, targetTags: [...settings.targetTags] };
    },
    async saveSettings(nextSettings) {
      settings = { ...nextSettings, targetTags: [...nextSettings.targetTags] };
    },
    async openPost(pid: number) {
      window.open(`https://treehole.pku.edu.cn/ch/web/pages/postDetail?pid=${pid}`, '_blank', 'noopener,noreferrer');
    },
    onReportCreated(callback) {
      reportListeners.add(callback);
      return () => reportListeners.delete(callback);
    },
    onStatusChanged(callback) {
      statusListeners.add(callback);
      return () => statusListeners.delete(callback);
    },
  };
}

export const browserMockApi = createMockApi();

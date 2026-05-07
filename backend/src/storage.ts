/**
 * SBTI Workers 数据存储层
 * 使用 Cloudflare Workers KV
 */

export interface TestSession {
  id: number;
  session_id: string;
  mbti_result: string | null;
  persona_label: string | null;
  persona_category: string | null;
  answers: any | null;
  ip_address: string;
  user_agent: string;
  created_at: string;
}

export interface ClickEvent {
  session_id: number;
  event_type: string;
  created_at: string;
}

export interface PageView {
  view_date: string;
  start_page_views: number;
  quiz_page_views: number;
  result_page_views: number;
  completed_tests: number;
}

export interface DailyClickStat {
  stat_date: string;
  event_type: string;
  click_count: number;
}

export interface StorageData {
  sessions: TestSession[];
  clickEvents: ClickEvent[];
  pageViews: PageView[];
  dailyClickStats: DailyClickStat[];
}

// 获取所有数据
export async function getAllData(kv: KVNamespace): Promise<StorageData> {
  const data = await kv.get('sbti_data', 'json') as StorageData | null;
  return data || {
    sessions: [],
    clickEvents: [],
    pageViews: [],
    dailyClickStats: []
  };
}

// 保存所有数据
export async function saveAllData(kv: KVNamespace, data: StorageData): Promise<void> {
  await kv.put('sbti_data', JSON.stringify(data));
}

// 生成唯一 ID
export function getNextId(arr: any[]): number {
  return arr.length > 0 ? Math.max(...arr.map(x => x.id)) + 1 : 1;
}

// 获取客户端 IP
export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('cf-connecting-ip') || '0.0.0.0';
}

// 获取今日日期
export function getToday(): string {
  return new Date().toISOString().split('T')[0];
}

// 更新页面浏览
export function updatePageView(data: StorageData, pageType: string): void {
  const today = getToday();
  let pv = data.pageViews.find(v => v.view_date === today);
  
  if (!pv) {
    pv = {
      view_date: today,
      start_page_views: 0,
      quiz_page_views: 0,
      result_page_views: 0,
      completed_tests: 0
    };
    data.pageViews.push(pv);
  }
  
  if (pageType === 'start') pv.start_page_views++;
  else if (pageType === 'quiz') pv.quiz_page_views++;
  else if (pageType === 'result') pv.result_page_views++;
  else if (pageType === 'complete') pv.completed_tests++;
}

// 记录点击事件
export function recordClick(data: StorageData, sessionId: string, eventType: string): void {
  const session = data.sessions.find(s => s.session_id === sessionId);
  if (!session) return;
  
  data.clickEvents.push({
    session_id: session.id,
    event_type: eventType,
    created_at: new Date().toISOString().replace('T', ' ').substring(0, 19)
  });
  
  const today = getToday();
  let stat = data.dailyClickStats.find(s => s.stat_date === today && s.event_type === eventType);
  if (stat) {
    stat.click_count++;
  } else {
    data.dailyClickStats.push({ stat_date: today, event_type: eventType, click_count: 1 });
  }
}

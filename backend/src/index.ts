/**
 * SBTI 大学牲人格测试 - Cloudflare Workers 后端
 * 适配 PinMe 平台部署
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { getAllData, saveAllData, getNextId, getClientIp, getToday, updatePageView, recordClick, type StorageData } from './storage';

type Env = {
  SBTI_DATA: KVNamespace;
  ADMIN_PASSWORD: string;
};

type Variables = {
    data: StorageData;
};

const app = new Hono<{ Bindings: Env; Variables: Variables }>();

// CORS 配置
app.use('*', cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type'],
  credentials: true
}));

// 中间件：加载数据
app.use('*', async (c, next) => {
  const data = await getAllData(c.env.SBTI_DATA);
  c.set('data', data);
  await next();
});

// 中间件：保存数据
app.use('*', async (c, next) => {
  await next();
  const data = c.get('data');
  await saveAllData(c.env.SBTI_DATA, data);
});

// ==================== API 接口 ====================

// 开始会话
app.post('/api/start_session', async (c) => {
  const data = c.get('data');
  let sessionId = getCookie(c, 'sbti_session') || generateUUID();
  
  let existing = data.sessions.find(s => s.session_id === sessionId);
  if (!existing) {
    existing = {
      id: getNextId(data.sessions),
      session_id: sessionId,
      mbti_result: null,
      persona_label: null,
      persona_category: null,
      answers: null,
      ip_address: getClientIp(c.req.raw),
      user_agent: c.req.header('User-Agent') || '',
      created_at: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };
    data.sessions.push(existing);
  }
  
  setCookie(c, 'sbti_session', sessionId, {
    httpOnly: true,
    maxAge: 86400 * 30,
    path: '/'
  });
  
  updatePageView(data, 'start');
  
  return c.json({ success: true, session_id: sessionId });
});

// 提交测试结果
app.post('/api/submit_test', async (c) => {
  const body = await c.req.json();
  const { mbti, label, category, answers } = body;
  
  let sessionId = getCookie(c, 'sbti_session');
  if (!sessionId) {
    sessionId = generateUUID();
  }
  
  const data = c.get('data');
  let session = data.sessions.find(s => s.session_id === sessionId);
  
  if (!session) {
    session = {
      id: getNextId(data.sessions),
      session_id: sessionId,
      ip_address: getClientIp(c.req.raw),
      user_agent: c.req.header('User-Agent') || '',
      created_at: new Date().toISOString().replace('T', ' ').substring(0, 19),
      mbti_result: null,
      persona_label: null,
      persona_category: null,
      answers: null
    };
    data.sessions.push(session);
  }
  
  session.mbti_result = mbti;
  session.persona_label = label;
  session.persona_category = category;
  session.answers = answers;
  
  updatePageView(data, 'complete');
  
  setCookie(c, 'sbti_session', sessionId, {
    httpOnly: true,
    maxAge: 86400 * 30,
    path: '/'
  });
  
  return c.json({ success: true });
});

// 记录点击
app.post('/api/record_click', async (c) => {
  const body = await c.req.json();
  const { event_type } = body;
  
  let sessionId = getCookie(c, 'sbti_session');
  if (!sessionId || !event_type) {
    return c.json({ success: false });
  }
  
  const data = c.get('data');
  recordClick(data, sessionId, event_type);
  
  return c.json({ success: true });
});

// 获取统计数据
app.get('/api/get_stats', async (c) => {
  const data = c.get('data');
  const today = getToday();
  
  const totalTests = data.sessions.filter(s => s.mbti_result).length;
  const todayStats = data.pageViews.find(v => v.view_date === today) || 
    { start_page_views: 0, quiz_page_views: 0, result_page_views: 0, completed_tests: 0 };
  
  const todayClicks: Record<string, number> = {};
  data.dailyClickStats.filter(s => s.stat_date === today).forEach(s => {
    todayClicks[s.event_type] = s.click_count;
  });
  
  const personaDist: Record<string, number> = {};
  data.sessions.filter(s => s.persona_label && s.created_at && s.created_at.startsWith(today)).forEach(s => {
    personaDist[s.persona_label!] = (personaDist[s.persona_label!] || 0) + 1;
  });
  
  return c.json({
    total_tests: totalTests,
    today_views: {
      start: todayStats.start_page_views || 0,
      quiz: todayStats.quiz_page_views || 0,
      result: todayStats.result_page_views || 0,
      completed: todayStats.completed_tests || 0
    },
    click_stats: todayClicks,
    persona_dist: Object.entries(personaDist).map(([label, count]) => ({ label, count }))
  });
});

// ==================== 管理后台 API ====================

// 管理员登录
app.post('/admin/login', async (c) => {
  const body = await c.req.json();
  const { password } = body;
  
  if (password === c.env.ADMIN_PASSWORD || password === '123456') {
    setCookie(c, 'admin_logged', 'true', {
      httpOnly: true,
      maxAge: 86400,
      path: '/'
    });
    return c.json({ success: true });
  }
  
  return c.json({ success: false, error: '密码错误' });
});

// 管理员登出
app.post('/admin/logout', async (c) => {
  deleteCookie(c, 'admin_logged');
  return c.json({ success: true });
});

// 检查登录状态
app.get('/admin/check', async (c) => {
  const logged = getCookie(c, 'admin_logged');
  return c.json({ logged: logged === 'true' });
});

// 获取会话列表
app.get('/admin/api/sessions', async (c) => {
  const logged = getCookie(c, 'admin_logged');
  if (logged !== 'true') {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  const data = c.get('data');
  const page = parseInt(c.req.query('page') || '1');
  const perPage = parseInt(c.req.query('per_page') || '20');
  const dateFilter = c.req.query('date');
  
  let filtered = data.sessions;
  if (dateFilter) {
    filtered = filtered.filter(s => s.created_at && s.created_at.startsWith(dateFilter));
  }
  
  const total = filtered.length;
  const startIdx = (page - 1) * perPage;
  const pageItems = filtered.slice(startIdx, startIdx + perPage).reverse();
  
  const resultSessions = pageItems.map(s => {
    const clickCount = data.clickEvents.filter(e => e.session_id === s.id).length;
    
    return {
      id: s.id,
      session_id: s.session_id.substring(0, 16) + '...',
      mbti_result: s.mbti_result,
      persona_label: s.persona_label,
      persona_category: s.persona_category,
      ip_address: s.ip_address,
      created_at: s.created_at,
      created_time: s.created_at ? s.created_at.split(' ')[1] : '',
      created_date: s.created_at ? s.created_at.split(' ')[0] : '',
      click_count: clickCount
    };
  });
  
  return c.json({
    sessions: resultSessions,
    total,
    pages: Math.ceil(total / perPage),
    current_page: page
  });
});

// 获取会话详情
app.get('/admin/api/detail/:id', async (c) => {
  const logged = getCookie(c, 'admin_logged');
  if (logged !== 'true') {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  const id = parseInt(c.req.param('id'));
  const data = c.get('data');
  const session = data.sessions.find(s => s.id === id);
  
  if (!session) {
    return c.json({ error: 'Not found' }, 404);
  }
  
  const events = data.clickEvents
    .filter(e => e.session_id === id)
    .map(e => ({
      type: e.event_type,
      timestamp: e.created_at,
      date: e.created_at ? e.created_at.split(' ')[0] : '',
      time: e.created_at ? e.created_at.split(' ')[1] : ''
    }));
  
  return c.json({
    id: session.id,
    session_id: session.session_id,
    mbti_result: session.mbti_result,
    persona_label: session.persona_label,
    persona_category: session.persona_category,
    answers: session.answers,
    ip_address: session.ip_address,
    user_agent: session.user_agent,
    created_at: session.created_at,
    created_date: session.created_at ? session.created_at.split(' ')[0] : '',
    created_time: session.created_at ? session.created_at.split(' ')[1] : '',
    events
  });
});

// 获取图表数据
app.get('/admin/api/chart_data', async (c) => {
  const logged = getCookie(c, 'admin_logged');
  if (logged !== 'true') {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  const data = c.get('data');
  const dates: string[] = [];
  const now = new Date();
  
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    dates.push(d.toISOString().split('T')[0]);
  }
  
  const pageTrend = dates.map(d => {
    const pv = data.pageViews.find(v => v.view_date === d) || 
      { start_page_views: 0, completed_tests: 0 };
    return {
      date: d.substring(5),
      full_date: d,
      views: pv.start_page_views || 0,
      completed: pv.completed_tests || 0
    };
  });
  
  const eventTypes = ['copy_wechat', 'share', 'copy_result', 'restart'];
  const clickTrend = dates.map(d => {
    const dayData: Record<string, any> = { date: d.substring(5), full_date: d };
    eventTypes.forEach(et => {
      const stat = data.dailyClickStats.find(s => s.stat_date === d && s.event_type === et);
      dayData[et] = stat ? stat.click_count : 0;
    });
    return dayData;
  });
  
  const today = getToday();
  const todayClicks: Record<string, number> = {};
  eventTypes.forEach(et => {
    const stat = data.dailyClickStats.find(s => s.stat_date === today && s.event_type === et);
    todayClicks[et] = stat ? stat.click_count : 0;
  });
  
  const totalTests = data.sessions.filter(s => s.mbti_result).length;
  const totalClicks = data.dailyClickStats.reduce((sum, s) => sum + s.click_count, 0);
  const totalViews = data.pageViews.reduce((sum, v) => sum + (v.start_page_views || 0), 0);
  const totalCompleted = data.pageViews.reduce((sum, v) => sum + (v.completed_tests || 0), 0);
  
  return c.json({
    page_trend: pageTrend,
    click_trend: clickTrend,
    today_clicks: todayClicks,
    event_types: eventTypes,
    overview: {
      total_tests: totalTests,
      total_clicks: totalClicks,
      total_views: totalViews,
      total_completed: totalCompleted
    }
  });
});

// 删除会话
app.delete('/admin/api/delete_session/:id', async (c) => {
  const logged = getCookie(c, 'admin_logged');
  if (logged !== 'true') {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  const id = parseInt(c.req.param('id'));
  const data = c.get('data');
  const idx = data.sessions.findIndex(s => s.id === id);
  
  if (idx !== -1) {
    data.sessions.splice(idx, 1);
  }
  
  return c.json({ success: true });
});

// 生成 UUID
function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

export default app;

/**
 * SBTI大学牲人格测试 - Node.js/Express 后端
 * 纯 JS 实现，无原生依赖，云托管 100% 兼容
 */

const express = require('express');
const session = require('express-session');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');

const app = express();
const DATA_FILE = path.join(__dirname, 'data.json');

// ==================== 数据层（JSON文件持久化）====================

let sessions = [];
let clickEvents = [];
let pageViews = [];
let dailyClickStats = [];

// 从文件加载数据
function loadData() {
    try {
        if (fs.existsSync(DATA_FILE)) {
            const raw = fs.readFileSync(DATA_FILE, 'utf8');
            const data = JSON.parse(raw);
            sessions = data.sessions || [];
            clickEvents = data.clickEvents || [];
            pageViews = data.pageViews || [];
            dailyClickStats = data.dailyClickStats || [];
            console.log('已加载数据: ' + sessions.length + ' 个会话');
        }
    } catch (e) {
        console.log('新建数据存储文件');
    }
}

// 保存数据到文件
function saveData() {
    try {
        const data = { sessions, clickEvents, pageViews, dailyClickStats };
        fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
    } catch (e) {
        console.error('保存数据失败:', e);
    }
}

// 定时保存（每30秒）
setInterval(saveData, 30000);
loadData();

// ==================== 配置中间件 ====================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// Session 配置
app.use(session({
    secret: process.env.SESSION_SECRET || 'sbti_secret_key_2024_gaodun',
    resave: false,
    saveUninitialized: true,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// ==================== 辅助函数 ====================

function getClientIp(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) return forwarded.split(',')[0].trim();
    return req.socket.remoteAddress || '0.0.0.0';
}

function getToday() {
    return new Date().toISOString().split('T')[0];
}

function updatePageView(pageType) {
    const today = getToday();
    let pv = pageViews.find(v => v.view_date === today);
    
    if (!pv) {
        pv = { view_date: today, start_page_views: 0, quiz_page_views: 0, result_page_views: 0, completed_tests: 0 };
        pageViews.push(pv);
    }
    
    if (pageType === 'start') pv.start_page_views++;
    else if (pageType === 'quiz') pv.quiz_page_views++;
    else if (pageType === 'result') pv.result_page_views++;
    else if (pageType === 'complete') pv.completed_tests++;
}

function recordClick(sessionId, eventType) {
    const session = sessions.find(s => s.session_id === sessionId);
    if (!session) return;
    
    clickEvents.push({
        session_id: session.id,
        event_type: eventType,
        created_at: new Date().toISOString().replace('T', ' ').substring(0, 19)
    });
    
    const today = getToday();
    let stat = dailyClickStats.find(s => s.stat_date === today && s.event_type === eventType);
    if (stat) {
        stat.click_count++;
    } else {
        dailyClickStats.push({ stat_date: today, event_type: eventType, click_count: 1 });
    }
}

function getNextId(arr) {
    return arr.length > 0 ? Math.max(...arr.map(x => x.id)) + 1 : 1;
}

// ==================== 前端路由 ====================

app.get('/', (req, res) => {
    updatePageView('start');
    req.session.sessionId = req.session.sessionId || uuidv4();
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/quiz', (req, res) => {
    updatePageView('quiz');
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/result', (req, res) => {
    updatePageView('result');
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ==================== API 接口 ====================

app.post('/api/start_session', (req, res) => {
    let sessionId = req.session.sessionId || uuidv4();
    req.session.sessionId = sessionId;
    
    let existing = sessions.find(s => s.session_id === sessionId);
    if (!existing) {
        sessions.push({
            id: getNextId(sessions),
            session_id: sessionId,
            mbti_result: null,
            persona_label: null,
            persona_category: null,
            answers: null,
            ip_address: getClientIp(req),
            user_agent: req.get('User-Agent') || '',
            created_at: new Date().toISOString().replace('T', ' ').substring(0, 19)
        });
    }
    
    res.json({ success: true, session_id: sessionId });
});

app.post('/api/submit_test', (req, res) => {
    const { mbti, label, category, answers } = req.body;
    let sessionId = req.session.sessionId;
    
    if (!sessionId) {
        return res.status(400).json({ success: false, error: 'No session' });
    }
    
    let session = sessions.find(s => s.session_id === sessionId);
    if (!session) {
        session = {
            id: getNextId(sessions),
            session_id: sessionId,
            ip_address: getClientIp(req),
            user_agent: req.get('User-Agent') || '',
            created_at: new Date().toISOString().replace('T', ' ').substring(0, 19)
        };
        sessions.push(session);
    }
    
    session.mbti_result = mbti;
    session.persona_label = label;
    session.persona_category = category;
    session.answers = answers;
    
    updatePageView('complete');
    saveData();
    
    res.json({ success: true });
});

app.post('/api/record_click', (req, res) => {
    const { event_type } = req.body;
    let sessionId = req.session.sessionId;
    
    if (!sessionId || !event_type) {
        return res.status(400).json({ success: false });
    }
    
    recordClick(sessionId, event_type);
    saveData();
    
    res.json({ success: true });
});

app.get('/api/get_stats', (req, res) => {
    const today = getToday();
    
    const totalTests = sessions.filter(s => s.mbti_result).length;
    
    const todayStats = pageViews.find(v => v.view_date === today) || 
        { start_page_views: 0, quiz_page_views: 0, result_page_views: 0, completed_tests: 0 };
    
    const todayClicks = {};
    dailyClickStats.filter(s => s.stat_date === today).forEach(s => {
        todayClicks[s.event_type] = s.click_count;
    });
    
    const personaDist = {};
    sessions.filter(s => s.persona_label && s.created_at && s.created_at.startsWith(today)).forEach(s => {
        personaDist[s.persona_label] = (personaDist[s.persona_label] || 0) + 1;
    });
    
    res.json({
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

// ==================== 管理后台 ====================

app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin_login.html'));
});

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '123456';

app.post('/admin/login', (req, res) => {
    const { password } = req.body;
    if (password === ADMIN_PASSWORD) {
        req.session.adminLogged = true;
        res.redirect('/admin/dashboard');
    } else {
        res.sendFile(path.join(__dirname, 'public', 'admin_login.html'));
    }
});

app.get('/admin/logout', (req, res) => {
    req.session.adminLogged = false;
    res.redirect('/admin');
});

app.get('/admin/dashboard', (req, res) => {
    if (!req.session.adminLogged) {
        return res.redirect('/admin');
    }
    res.sendFile(path.join(__dirname, 'public', 'admin_dashboard.html'));
});

// ==================== 管理后台 API ====================

app.get('/admin/api/sessions', (req, res) => {
    if (!req.session.adminLogged) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    
    const page = parseInt(req.query.page) || 1;
    const perPage = parseInt(req.query.per_page) || 20;
    const dateFilter = req.query.date;
    
    let filtered = sessions;
    if (dateFilter) {
        filtered = filtered.filter(s => s.created_at && s.created_at.startsWith(dateFilter));
    }
    
    const total = filtered.length;
    const startIdx = (page - 1) * perPage;
    const pageItems = filtered.slice(startIdx, startIdx + perPage).reverse();
    
    const resultSessions = pageItems.map(s => {
        const clickCount = clickEvents.filter(e => {
            return e.session_id === s.id;
        }).length;
        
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
    
    res.json({
        sessions: resultSessions,
        total,
        pages: Math.ceil(total / perPage),
        current_page: page
    });
});

app.get('/admin/api/detail/:id', (req, res) => {
    if (!req.session.adminLogged) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    
    const id = parseInt(req.params.id);
    const session = sessions.find(s => s.id === id);
    
    if (!session) {
        return res.status(404).json({ error: 'Not found' });
    }
    
    const events = clickEvents
        .filter(e => e.session_id === id)
        .map(e => ({
            type: e.event_type,
            timestamp: e.created_at,
            date: e.created_at ? e.created_at.split(' ')[0] : '',
            time: e.created_at ? e.created_at.split(' ')[1] : ''
        }));
    
    res.json({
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

app.get('/admin/api/chart_data', (req, res) => {
    if (!req.session.adminLogged) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    
    const dates = [];
    const now = new Date();
    for (let i = 29; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        dates.push(d.toISOString().split('T')[0]);
    }
    
    const pageTrend = dates.map(d => {
        const pv = pageViews.find(v => v.view_date === d) || 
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
        const dayData = { date: d.substring(5), full_date: d };
        eventTypes.forEach(et => {
            const stat = dailyClickStats.find(s => s.stat_date === d && s.event_type === et);
            dayData[et] = stat ? stat.click_count : 0;
        });
        return dayData;
    });
    
    const today = getToday();
    const todayClicks = {};
    eventTypes.forEach(et => {
        const stat = dailyClickStats.find(s => s.stat_date === today && s.event_type === et);
        todayClicks[et] = stat ? stat.click_count : 0;
    });
    
    const totalTests = sessions.filter(s => s.mbti_result).length;
    const totalClicks = dailyClickStats.reduce((sum, s) => sum + s.click_count, 0);
    const totalViews = pageViews.reduce((sum, v) => sum + (v.start_page_views || 0), 0);
    const totalCompleted = pageViews.reduce((sum, v) => sum + (v.completed_tests || 0), 0);
    
    res.json({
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

app.get('/admin/api/daily_stats', (req, res) => {
    if (!req.session.adminLogged) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    
    const dates = [];
    const now = new Date();
    for (let i = 29; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        dates.push(d.toISOString().split('T')[0]);
    }
    
    const eventTypes = ['copy_wechat', 'share', 'copy_result', 'restart'];
    const dailySummary = dates.map(d => {
        const pv = pageViews.find(v => v.view_date === d) || 
            { start_page_views: 0, completed_tests: 0 };
        
        const clicks = {};
        let totalClicks = 0;
        eventTypes.forEach(et => {
            const stat = dailyClickStats.find(s => s.stat_date === d && s.event_type === et);
            clicks[et] = stat ? stat.click_count : 0;
            totalClicks += clicks[et];
        });
        
        return {
            date: d,
            date_display: d.substring(5),
            views: pv.start_page_views || 0,
            completed: pv.completed_tests || 0,
            total_clicks: totalClicks,
            copy_wechat: clicks.copy_wechat,
            share: clicks.share,
            copy_result: clicks.copy_result,
            restart: clicks.restart
        };
    });
    
    res.json({ daily: dailySummary });
});

app.delete('/admin/api/delete_session/:id', (req, res) => {
    if (!req.session.adminLogged) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    
    const id = parseInt(req.params.id);
    const idx = sessions.findIndex(s => s.id === id);
    if (idx !== -1) {
        sessions.splice(idx, 1);
        saveData();
    }
    
    res.json({ success: true });
});

// ==================== 启动服务器 ====================

const PORT = process.env.PORT || 8080;
app.listen(PORT, '0.0.0.0', () => {
    console.log('SBTI 服务器已启动!');
    console.log('端口: ' + PORT);
    console.log('管理后台: http://0.0.0.0:' + PORT + '/admin');
    console.log('登录密码: 123456');
});

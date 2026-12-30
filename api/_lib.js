// Umumiy yordamchilar: baza, Telegram imzosi, sozlamalar, vaqt.
const crypto = require('crypto');

const DEFAULTS = {
  title: 'Cando Barbershop',
  barber: 'Sirojiddin',
  about: '',
  phone: '',
  address: "Jarqo'rg'on tumani, Nurli Diyor mahallasi",
  mapUrl: '',
  // Dushanbadan yakshanbagacha: [ochilish, yopilish] daqiqada, dam olish kuni null
  hours: Array.from({ length: 7 }, () => [480, 1440]),
  // Bir martalik dam olish kunlari: ['2026-12-31', ...]
  daysOff: [],
  // Oxirgi tashrifdan necha kun keyin mijoz qayta chaqiriladi (0: o'chiq)
  remindDays: 20,
  services: [
    { id: 's1', name: 'Soch olish', price: 60000, dur: 30 },
    { id: 's2', name: 'Fade / skin fade', price: 80000, dur: 40 },
    { id: 's3', name: 'Soqol tekislash', price: 35000, dur: 15 },
    { id: 's4', name: 'Soch + soqol', price: 90000, dur: 45 },
    { id: 's5', name: 'Bolalar soch olishi', price: 45000, dur: 20 },
    { id: 's6', name: 'Yuz parvarishi', price: 50000, dur: 20 },
    { id: 's7', name: "Dreadlocks o'rash", price: 300000, dur: 180 },
  ],
};
const DAYS_AHEAD = 14;
const STEP = 30;

let override = null, ready = null;
const useSql = (s) => { override = s; ready = null; };

async function schema(sql) {
  await sql`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v JSONB NOT NULL)`;
  // slot: 1970 yildan beri daqiqalar (Toshkent vaqti). EXCLUDE ikki bron ustma-ust tushishiga yo'l qo'ymaydi.
  await sql`CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY,
    uid BIGINT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    service TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    day TEXT NOT NULL,
    start INTEGER NOT NULL,
    dur INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done','cancelled','block')),
    reminded BOOLEAN NOT NULL DEFAULT FALSE,
    slot INT8RANGE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT no_overlap EXCLUDE USING gist (slot WITH &&) WHERE (status <> 'cancelled')
  )`;
  await sql`CREATE TABLE IF NOT EXISTS media (id SERIAL PRIMARY KEY, url TEXT UNIQUE NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('image','video')), created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE IF NOT EXISTS nudges (uid BIGINT PRIMARY KEY, last_day TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0, off BOOLEAN NOT NULL DEFAULT FALSE)`;
  await sql`CREATE INDEX IF NOT EXISTS bookings_day ON bookings(day)`;
  await sql`CREATE INDEX IF NOT EXISTS bookings_uid ON bookings(uid)`;
}

function db() {
  if (!ready) {
    ready = (async () => {
      let sql = override;
      if (!sql) {
        const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
        if (!url) throw err(503, "Baza hali ulanmagan.");
        sql = require('@neondatabase/serverless').neon(url);
      }
      await schema(sql);
      return sql;
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

function err(status, message) { const e = new Error(message); e.status = status; return e; }

async function getKv(sql, k) {
  const r = await sql`SELECT v FROM kv WHERE k = ${k}`;
  return r.length ? r[0].v : null;
}
async function setKv(sql, k, v) {
  await sql`INSERT INTO kv (k, v) VALUES (${k}, ${JSON.stringify(v)}::jsonb) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`;
}
const config = async (sql) => ({ ...DEFAULTS, ...((await getKv(sql, 'config')) || {}) });
async function ownerId(sql) {
  if (process.env.OWNER_ID) return Number(process.env.OWNER_ID);
  return (await getKv(sql, 'owner')) || 0;
}

// Ustalar: egasi va u havola bilan qo'shgan odamlar
async function admins(sql) {
  const o = await ownerId(sql);
  return [...new Set([o, ...((await getKv(sql, 'admins')) || []).map((a) => a.id)])].filter(Boolean);
}
// Usta bo'limi paroli: bazada faqat tuzlangan xesh turadi. Kirgan odamga 12 soatlik imzolangan kalit beriladi.
const MAX_ADMINS = 2;
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const makePw = (pw) => { const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: hashPw(pw, salt) }; };
const checkPw = (pw, rec) => same(hashPw(pw, rec.salt), rec.hash);
const signSession = (uid, exp, rec) => crypto.createHmac('sha256', 'admin:' + (process.env.BOT_TOKEN || '')).update([uid, exp, rec.hash].join('|')).digest('hex');
const makeSession = (uid, rec) => { const exp = Date.now() + 12 * 3600e3; return exp + '.' + signSession(uid, exp, rec); };
// { listed: ruxsat berilganmi, authed: parol bilan kirganmi, pw: parol yozuvi }
async function access(sql, user, session) {
  if (!user || !(await admins(sql)).includes(user.id)) return { listed: false, authed: false, pw: null };
  const pw = await getKv(sql, 'adminpw');
  const [exp, mac] = String(session || '').split('.');
  const authed = !!pw && Number(exp) > Date.now() && same(String(mac || ''), signSession(user.id, exp, pw));
  return { listed: true, authed, pw };
}
const sayAdmins = async (sql, text, button, call) => Promise.all((await admins(sql)).map((id) => say(id, text, button, '', call)));

// Telegram Mini App imzosini tekshirish
function verifyInit(initData) {
  const token = process.env.BOT_TOKEN;
  if (!token || !initData) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get('hash') || '';
  p.delete('hash');
  const check = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const key = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const want = crypto.createHmac('sha256', key).update(check).digest('hex');
  if (hash.length !== want.length || !crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(want))) return null;
  if (Date.now() / 1000 - Number(p.get('auth_date')) > 86400) return null;
  try { return JSON.parse(p.get('user')); } catch { return null; }
}
const hookSecret = () => crypto.createHmac('sha256', 'webhook').update(process.env.BOT_TOKEN || '').digest('hex');

async function tg(method, payload) {
  if (!process.env.BOT_TOKEN) return { ok: false };
  try {
    const r = await fetch('https://api.telegram.org/bot' + process.env.BOT_TOKEN + '/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    return await r.json();
  } catch { return { ok: false }; }
}
const appUrl = () => 'https://' + (process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || 'localhost');
// Manzildagi v raqami telefon eski nusxani ochib qo'ymasligi uchun: ilova yangilanganda oshiriladi
const VERSION = 10;
const pageUrl = (path) => appUrl() + '/?v=' + VERSION + (path || '');
const callUrl = (phone) => appUrl() + '/call.html#' + String(phone).replace(/\D/g, '');
// call: { text, phone } berilsa, xabar tagida qo'ng'iroq tugmasi ham chiqadi
const say = (chat, text, button, path = '', call) => {
  if (!chat) return null;
  const rows = [];
  if (call && call.phone) rows.push([{ text: '📞 ' + call.text, url: callUrl(call.phone) }]);
  if (button) rows.push([{ text: button, web_app: { url: pageUrl(path) } }]);
  return tg('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', ...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {}) });
};

// Toshkent vaqti (UTC+5, yozgi vaqt yo'q)
function now() {
  const d = new Date(Date.now() + 5 * 3600e3);
  return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const validDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')) && addDays(d, 0) === d;
const dow = (day) => (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
const abs = (day, start) => Date.parse(day + 'T00:00:00Z') / 60000 + start;
const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const OY = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const human = (day) => Number(day.slice(8)) + '-' + OY[Number(day.slice(5, 7)) - 1];
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const money = (n) => !n ? 'narxi kelishiladi' : String(n).replace(/\B(?=(\d{3})+$)/g, ' ') + " so'm";

const handler = (fn) => async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { res.status(200).json((await fn(req, res)) || { ok: true }); }
  catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Serverda xatolik yuz berdi.', ...(e.code2 ? { code: e.code2 } : {}) });
  }
};

module.exports = { DEFAULTS, DAYS_AHEAD, STEP, useSql, db, err, getKv, setKv, config, ownerId, admins, sayAdmins, MAX_ADMINS, makePw, checkPw, makeSession, access, verifyInit, hookSecret, tg, say, appUrl, pageUrl, now, addDays, validDay, dow, abs, hm, human, esc, str, money, handler };

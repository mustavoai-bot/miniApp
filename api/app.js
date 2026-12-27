// Ilovaning barcha so'rovlari: POST { op, ... }, X-Init-Data sarlavhasi bilan.
const L = require('./_lib');

function phoneOf(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 9) d = '998' + d;
  if (!/^998\d{9}$/.test(d)) throw L.err(400, "Telefon raqamini to'liq yozing: +998 90 123 45 67");
  return '+' + d;
}
const int = (v, lo, hi, what) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw L.err(400, what + " noto'g'ri.");
  return n;
};

async function insert(sql, b) {
  const a = L.abs(b.day, b.start);
  try {
    const r = await sql`INSERT INTO bookings (uid, name, phone, service, price, day, start, dur, status, slot)
      VALUES (${b.uid}, ${b.name}, ${b.phone}, ${b.service}, ${b.price}, ${b.day}, ${b.start}, ${b.dur}, ${b.status}, int8range(${a}::int8, ${a + b.dur}::int8))
      RETURNING id`;
    return r[0].id;
  } catch (e) {
    if (e.code === '23P01') throw L.err(409, "Bu vaqt band. Boshqa vaqtni tanlang.");
    throw e;
  }
}

function cleanConfig(c, old) {
  const services = (Array.isArray(c.services) ? c.services : old.services).slice(0, 40).map((s, i) => {
    const name = L.str(s.name, 60);
    if (!name) throw L.err(400, 'Xizmat nomi bo\'sh.');
    return { id: L.str(s.id, 20) || 's' + Date.now() + i, name, price: int(s.price, 0, 100000000, name + ': narx'), dur: int(s.dur, 5, 600, name + ': davomiylik') };
  });
  if (!services.length) throw L.err(400, 'Kamida bitta xizmat kerak.');
  const hours = Array.from({ length: 7 }, (_, i) => {
    const h = (c.hours || old.hours)[i];
    if (!h) return null;
    const o = int(h[0], 0, 1439, 'Ochilish vaqti'), z = int(h[1], 1, 1440, 'Yopilish vaqti');
    if (z <= o) throw L.err(400, "Yopilish vaqti ochilishdan keyin bo'lishi kerak.");
    return [o, z];
  });
  const t = (k, n) => L.str(c[k] === undefined ? old[k] : c[k], n);
  const mapUrl = t('mapUrl', 300);
  if (mapUrl && !/^https:\/\//.test(mapUrl)) throw L.err(400, 'Xarita havolasi https:// bilan boshlanishi kerak.');
  const phone = t('phone', 30);
  return { title: t('title', 60) || old.title, barber: t('barber', 60) || old.barber, about: t('about', 300), phone: phone ? phoneOf(phone) : '', address: t('address', 200), mapUrl, hours, services };
}

module.exports = L.handler(async (req) => {
  if (req.method !== 'POST') throw L.err(405, 'POST kerak.');
  const b = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body) || {};
  const user = L.verifyInit(req.headers['x-init-data']);
  const sql = await L.db();
  const cfg = await L.config(sql);
  const now = L.now();
  const last = L.addDays(now.day, L.DAYS_AHEAD - 1);

  if (b.op === 'state') {
    const owner = await L.ownerId(sql);
    const busy = await sql`SELECT day, start, dur FROM bookings WHERE status <> 'cancelled' AND day BETWEEN ${now.day} AND ${last}`;
    const mine = user ? await sql`SELECT id, service, price, day, start, dur, status, phone FROM bookings WHERE uid = ${user.id} ORDER BY day DESC, start DESC LIMIT 30` : [];
    return { cfg, now, days: L.DAYS_AHEAD, step: L.STEP, busy, mine, admin: !!user && user.id === owner, user: user ? { name: [user.first_name, user.last_name].filter(Boolean).join(' ') } : null };
  }

  if (!user) throw L.err(401, 'Ilovani Telegram ichidagi bot orqali oching.');
  const owner = await L.ownerId(sql);
  const admin = user.id === owner;
  const needAdmin = () => { if (!admin) throw L.err(403, 'Bu bo\'lim faqat usta uchun.'); };

  if (b.op === 'book') {
    const s = cfg.services.find((x) => x.id === b.service);
    if (!s) throw L.err(400, 'Xizmatni tanlang.');
    const name = L.str(b.name, 60);
    if (!name) throw L.err(400, 'Ismingizni yozing.');
    const manual = !!b.manual && admin;
    const phone = manual && !b.phone ? '' : phoneOf(b.phone);
    const day = String(b.day), start = int(b.start, 0, 1439, 'Vaqt');
    if (!L.validDay(day) || day < now.day || day > last || (day === now.day && start <= now.min)) throw L.err(400, "Bu vaqt o'tib ketgan yoki hali ochilmagan.");
    const h = cfg.hours[L.dow(day)];
    if (!h || start < h[0] || start + s.dur > h[1] || (start - h[0]) % L.STEP) throw L.err(400, 'Bu vaqt ish vaqtiga kirmaydi.');
    if (!manual) {
      const [{ n }] = await sql`SELECT count(*)::int AS n FROM bookings WHERE uid = ${user.id} AND status = 'new' AND (day > ${now.day} OR (day = ${now.day} AND start > ${now.min}))`;
      if (n >= 3) throw L.err(400, 'Sizda 3 ta faol bron bor. Avval bittasini bekor qiling.');
    }
    const id = await insert(sql, { uid: manual ? null : user.id, name, phone, service: s.name, price: s.price, day, start, dur: s.dur, status: 'new' });
    const line = `<b>${L.esc(s.name)}</b>\n📅 ${L.human(day)}, soat ${L.hm(start)}\n💵 ${L.money(s.price)}`;
    if (!manual) await Promise.all([
      L.say(user.id, `✅ Bron tasdiqlandi\n\n${line}${cfg.address ? '\n📍 ' + L.esc(cfg.address) : ''}`, 'Bronimni ko\'rish'),
      L.say(owner, `🔔 Yangi bron\n\n${line}\n👤 ${L.esc(name)}\n📞 ${phone}`, 'Jadvalni ochish'),
    ]);
    return { ok: true, id };
  }

  if (b.op === 'cancel') {
    const id = int(b.id, 1, 2147483647, 'Bron');
    const r = admin
      ? await sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${id} AND status IN ('new','block') RETURNING uid, name, service, day, start, phone`
      : await sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${id} AND uid = ${user.id} AND status = 'new' AND (day > ${now.day} OR (day = ${now.day} AND start > ${now.min})) RETURNING uid, name, service, day, start, phone`;
    if (!r.length) throw L.err(404, 'Faol bron topilmadi.');
    const x = r[0], when = `${L.esc(x.service)}, ${L.human(x.day)}, soat ${L.hm(x.start)}`;
    const uid = Number(x.uid);
    if (admin && uid && uid !== owner) await L.say(uid, `❌ Usta broningizni bekor qildi:\n${when}\n\nBoshqa vaqt tanlashingiz mumkin.`, 'Qayta yozilish');
    if (!admin) await L.say(owner, `❌ Mijoz bekor qildi:\n${when}\n👤 ${L.esc(x.name)} ${x.phone}`);
    return { ok: true };
  }

  if (b.op === 'day') {
    needAdmin();
    if (!L.validDay(String(b.day))) throw L.err(400, 'Kun noto\'g\'ri.');
    const rows = await sql`SELECT id, name, phone, service, price, start, dur, status FROM bookings WHERE day = ${b.day} AND status <> 'cancelled' ORDER BY start`;
    const month = now.day.slice(0, 7);
    const [m] = await sql`SELECT count(*)::int AS n, coalesce(sum(price),0)::int AS sum FROM bookings WHERE status = 'done' AND day LIKE ${month + '%'}`;
    return { rows, month: m };
  }
  if (b.op === 'done') {
    needAdmin();
    const r = await sql`UPDATE bookings SET status = 'done' WHERE id = ${int(b.id, 1, 2147483647, 'Bron')} AND status = 'new' RETURNING id`;
    if (!r.length) throw L.err(404, 'Bron topilmadi.');
    return { ok: true };
  }
  if (b.op === 'block') {
    needAdmin();
    const start = int(b.start, 0, 1439, 'Vaqt'), end = int(b.end, 1, 1440, 'Vaqt');
    if (!L.validDay(String(b.day)) || end <= start) throw L.err(400, "Vaqt oralig'i noto'g'ri.");
    await insert(sql, { uid: null, name: 'Band', phone: '', service: L.str(b.note, 60) || 'Tanaffus', price: 0, day: b.day, start, dur: end - start, status: 'block' });
    return { ok: true };
  }
  if (b.op === 'config') {
    needAdmin();
    const c = cleanConfig(b.cfg || {}, cfg);
    await L.setKv(sql, 'config', c);
    return { cfg: c };
  }
  throw L.err(400, 'Noma\'lum amal.');
});

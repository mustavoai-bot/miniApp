// Ilovaning barcha so'rovlari: POST { op, ... }, X-Init-Data sarlavhasi bilan.
const crypto = require('crypto');
const L = require('./_lib');

// Ikkinchi admin o'rni bo'sh va parol qo'yilgan bo'lsa, boshqa Telegram hisobi parol bilan qo'shila oladi
async function joinable(sql) {
  return !!(await L.getKv(sql, 'adminpw')) && ((await L.getKv(sql, 'admins')) || []).length < L.MAX_ADMINS - 1;
}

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
  const remindDays = Number(c.remindDays === undefined ? old.remindDays : c.remindDays);
  if (![0, 20, 25].includes(remindDays)) throw L.err(400, "Eslatma 20 yoki 25 kun bo'lishi mumkin.");
  return { title: t('title', 60) || old.title, barber: t('barber', 60) || old.barber, about: t('about', 300), phone: phone ? phoneOf(phone) : '', address: t('address', 200), mapUrl, hours, services, daysOff: old.daysOff, remindDays };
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
    const acc = await L.access(sql, user, req.headers['x-admin']);
    const media = await sql`SELECT id, url, kind FROM media ORDER BY id DESC LIMIT 60`;
    const busy = await sql`SELECT day, start, dur FROM bookings WHERE status <> 'cancelled' AND day BETWEEN ${now.day} AND ${last}`;
    const mine = user ? await sql`SELECT id, service, price, day, start, dur, status, phone, to_char(created_at AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD HH24:MI') AS made FROM bookings WHERE uid = ${user.id} ORDER BY day DESC, start DESC LIMIT 100` : [];
    const [stats] = user ? await sql`SELECT count(*)::int AS total, (count(*) FILTER (WHERE status = 'cancelled'))::int AS cancelled,
      (count(*) FILTER (WHERE status = 'done' OR (status = 'new' AND (day < ${now.day} OR (day = ${now.day} AND start + dur <= ${now.min})))))::int AS visited FROM bookings WHERE uid = ${user.id}` : [null];
    return { cfg, now, days: L.DAYS_AHEAD, step: L.STEP, busy, mine, stats, media, admin: acc.listed, authed: acc.authed, pwSet: !!acc.pw, canJoin: !!user && !acc.listed && (await joinable(sql)), owner: !!user && user.id === owner, user: user ? { name: [user.first_name, user.last_name].filter(Boolean).join(' ') } : null };
  }

  if (!user) throw L.err(401, 'Ilovani Telegram ichidagi bot orqali oching.');
  const owner = await L.ownerId(sql);
  const acc = await L.access(sql, user, req.headers['x-admin']);
  const admin = acc.authed;
  const needAdmin = () => {
    if (!acc.listed) throw L.err(403, 'Bu bo\'lim faqat usta uchun.');
    if (!acc.authed) { const e = L.err(401, 'Parolni kiriting.'); e.code2 = 'pw'; throw e; }
  };

  if (b.op === 'login' || b.op === 'setPw') {
    const joining = !acc.listed && b.op === 'login' && !!b.join;
    if (!acc.listed && !joining) throw L.err(403, 'Bu bo\'lim faqat usta uchun.');
    if (joining) {
      if (!(await joinable(sql))) throw L.err(403, "Ikkinchi admin o'rni band. Uni ilova egasi bo'shatadi.");
      acc.pw = await L.getKv(sql, 'adminpw');
    }
    const pw = String(b.pw || '');
    // Parolni taxmin qilib topishga qarshi: 15 daqiqada 5 ta urinish
    const hit = async (k, max) => {
      const t = Date.now();
      const r = await sql`INSERT INTO kv (k, v) VALUES (${k}, ${JSON.stringify({ n: 1, t })}::jsonb) ON CONFLICT (k) DO UPDATE
        SET v = CASE WHEN (kv.v->>'t')::bigint < ${t - 9e5}::bigint THEN EXCLUDED.v ELSE jsonb_set(kv.v, '{n}', to_jsonb((kv.v->>'n')::int + 1)) END RETURNING v`;
      if (r[0].v.n > max) throw L.err(429, "Ko'p marta xato kiritildi. 15 daqiqadan keyin urinib ko'ring.");
    };
    const guard = async (value) => {
      const k = 'pwtry:' + user.id;
      await hit(k, 5);
      // Ko'p hisobdan birga urinishga qarshi umumiy chegara
      if (joining) await hit('pwtry:join', 20);
      if (value.length > 100 || !L.checkPw(value, acc.pw)) throw L.err(400, "Parol noto'g'ri.");
      await sql`DELETE FROM kv WHERE k = ${k}`;
    };
    if (b.op === 'login') {
      if (!acc.pw) throw L.err(400, "Ilova egasi hali parol qo'ymagan.");
      await guard(pw);
      if (joining) {
        const me = [{ id: user.id, name: L.str([user.first_name, user.last_name].filter(Boolean).join(' '), 60) }];
        const r = await sql`INSERT INTO kv (k, v) VALUES ('admins', ${JSON.stringify(me)}::jsonb) ON CONFLICT (k) DO UPDATE
          SET v = kv.v || EXCLUDED.v WHERE jsonb_array_length(kv.v) < ${L.MAX_ADMINS - 1}::int RETURNING k`;
        if (!r.length) throw L.err(403, "Ikkinchi admin o'rni band.");
        await L.say(owner, `✅ Ikkinchi admin parol bilan kirdi: <b>${L.esc(me[0].name)}</b>${user.username ? ' (@' + L.esc(user.username) + ')' : ''}\n\nTanimasangiz, darhol Usta → Sozlamalar → Ustalar bo'limida o'chiring va parolni almashtiring.`);
      }
      return { session: L.makeSession(user.id, acc.pw) };
    }
    if (user.id !== owner) throw L.err(403, "Parolni faqat ilova egasi qo'yadi.");
    if (pw.length < 6 || pw.length > 100) throw L.err(400, "Parol kamida 6 ta belgidan iborat bo'lsin.");
    if (acc.pw) { needAdmin(); await guard(String(b.old || '')); }
    const rec = L.makePw(pw);
    if (acc.pw) await L.setKv(sql, 'adminpw', rec);
    else {
      const r = await sql`INSERT INTO kv (k, v) VALUES ('adminpw', ${JSON.stringify(rec)}::jsonb) ON CONFLICT (k) DO NOTHING RETURNING k`;
      if (!r.length) throw L.err(409, "Parol allaqachon qo'yilgan.");
    }
    return { session: L.makeSession(user.id, rec) };
  }

  if (b.op === 'book') {
    const s = cfg.services.find((x) => x.id === b.service);
    if (!s) throw L.err(400, 'Xizmatni tanlang.');
    const name = L.str(b.name, 60);
    if (!name) throw L.err(400, 'Ismingizni yozing.');
    if (b.manual) needAdmin();
    const manual = !!b.manual;
    const phone = manual && !b.phone ? '' : phoneOf(b.phone);
    const day = String(b.day), start = int(b.start, 0, 1439, 'Vaqt');
    if (!L.validDay(day) || day < now.day || day > last || (day === now.day && start <= now.min)) throw L.err(400, "Bu vaqt o'tib ketgan yoki hali ochilmagan.");
    const h = cfg.hours[L.dow(day)];
    if (cfg.daysOff.includes(day)) throw L.err(400, 'Bu kun dam olish kuni.');
    if (!h || start < h[0] || start + s.dur > h[1] || (start - h[0]) % L.STEP) throw L.err(400, 'Bu vaqt ish vaqtiga kirmaydi.');
    if (!manual) {
      const [{ n }] = await sql`SELECT count(*)::int AS n FROM bookings WHERE uid = ${user.id} AND status = 'new' AND (day > ${now.day} OR (day = ${now.day} AND start > ${now.min}))`;
      if (n >= 3) throw L.err(400, 'Sizda 3 ta faol bron bor. Avval bittasini bekor qiling.');
    }
    const id = await insert(sql, { uid: manual ? null : user.id, name, phone, service: s.name, price: s.price, day, start, dur: s.dur, status: 'new' });
    const line = `<b>${L.esc(s.name)}</b>\n📅 ${L.human(day)}, soat ${L.hm(start)}\n💵 ${L.money(s.price)}`;
    if (!manual) await Promise.all([
      L.say(user.id, `✅ Bron tasdiqlandi\n\n${line}${cfg.address ? '\n📍 ' + L.esc(cfg.address) : ''}${cfg.phone ? '\n📞 Usta: ' + cfg.phone : ''}`, 'Bronimni ko\'rish', '', { text: "Ustaga qo'ng'iroq", phone: cfg.phone }),
      L.sayAdmins(sql, `🔔 Yangi bron\n\n${line}\n👤 ${L.esc(name)}\n📞 ${phone}`, 'Jadvalni ochish', { text: "Mijozga qo'ng'iroq", phone }),
    ]);
    return { ok: true, id };
  }

  if (b.op === 'cancel') {
    const id = int(b.id, 1, 2147483647, 'Bron');
    const r = admin
      ? await sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${id} AND status <> 'cancelled' RETURNING uid, name, service, day, start, phone`
      : await sql`UPDATE bookings SET status = 'cancelled' WHERE id = ${id} AND uid = ${user.id} AND status = 'new' AND (day > ${now.day} OR (day = ${now.day} AND start > ${now.min})) RETURNING uid, name, service, day, start, phone`;
    if (!r.length) throw L.err(404, 'Faol bron topilmadi.');
    const x = r[0], when = `${L.esc(x.service)}, ${L.human(x.day)}, soat ${L.hm(x.start)}`;
    const uid = Number(x.uid);
    // O'tib ketgan bronni «Kelmadi» deb belgilaganda mijozga xabar yuborilmaydi
    const past = x.day < now.day || (x.day === now.day && x.start <= now.min);
    if (admin && uid && uid !== user.id && !past) await L.say(uid, `❌ Usta broningizni bekor qildi:\n${when}\n\nBoshqa vaqt tanlashingiz mumkin.`, 'Qayta yozilish');
    if (!admin) await L.sayAdmins(sql, `❌ Mijoz bekor qildi:\n${when}\n👤 ${L.esc(x.name)} ${x.phone}`);
    return { ok: true };
  }

  // Raqamni bot chatiga yuboradi: Telegram xabaridagi raqamni bossa, telefon qo'ng'iroq qiladi
  if (b.op === 'sendPhone') {
    let name, phone;
    if (b.id) {
      needAdmin();
      const r = await sql`SELECT name, phone FROM bookings WHERE id = ${int(b.id, 1, 2147483647, 'Bron')}`;
      if (r.length) ({ name, phone } = r[0]);
    } else { name = cfg.barber; phone = cfg.phone; }
    if (!phone) throw L.err(404, 'Telefon raqami yozilmagan.');
    const m = await L.say(user.id, `📞 <b>${L.esc(name)}</b>\n${phone}\n\nRaqamni yoki pastdagi tugmani bosing.`, null, '', { text: "Qo'ng'iroq qilish", phone });
    if (!m || !m.ok) throw L.err(502, "Bot xabar yubora olmadi. Avval botga /start deb yozing.");
    return { ok: true };
  }

  if (b.op === 'day') {
    needAdmin();
    if (!L.validDay(String(b.day))) throw L.err(400, 'Kun noto\'g\'ri.');
    const rows = await sql`SELECT id, name, phone, service, price, start, dur, status FROM bookings WHERE day = ${b.day} AND status <> 'cancelled' ORDER BY start`;
    const month = now.day.slice(0, 7);
    // Vaqti o'tgan bron, bekor qilinmagan bo'lsa, bajarilgan hisoblanadi
    const [m] = await sql`SELECT count(*)::int AS n, coalesce(sum(price),0)::int AS sum FROM bookings WHERE day LIKE ${month + '%'}
      AND (status = 'done' OR (status = 'new' AND (day < ${now.day} OR (day = ${now.day} AND start + dur <= ${now.min}))))`;
    return { rows, month: m };
  }
  if (b.op === 'history') {
    needAdmin();
    const month = b.month ? String(b.month) : '';
    if (month && !/^\d{4}-\d{2}$/.test(month)) throw L.err(400, "Oy noto'g'ri.");
    const like = month + '%';
    // nth: shu mijozning nechanchi broni, all_n: jami nechta bron qilgani
    const rows = await sql`SELECT * FROM (
        SELECT id, name, phone, service, price, day, start, dur, status, to_char(created_at AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM-DD HH24:MI') AS made,
          (count(*) OVER (PARTITION BY coalesce(uid::text, nullif(phone, ''), 'id' || id)))::int AS all_n,
          CASE WHEN status = 'cancelled' THEN 'cancelled' WHEN status = 'done' OR day < ${now.day} OR (day = ${now.day} AND start + dur <= ${now.min}) THEN 'visited' ELSE 'wait' END AS state
        FROM bookings WHERE status <> 'block') q
      WHERE day LIKE ${like} ORDER BY day DESC, start DESC LIMIT 300`;
    const [stats] = await sql`SELECT count(*)::int AS total, (count(*) FILTER (WHERE status = 'cancelled'))::int AS cancelled,
        (count(*) FILTER (WHERE v))::int AS visited, coalesce(sum(price) FILTER (WHERE v), 0)::int AS sum
      FROM (SELECT status, price, (status = 'done' OR (status = 'new' AND (day < ${now.day} OR (day = ${now.day} AND start + dur <= ${now.min})))) AS v
        FROM bookings WHERE status <> 'block' AND day LIKE ${like}) q`;
    const months = (await sql`SELECT DISTINCT substr(day, 1, 7) AS m FROM bookings WHERE status <> 'block' ORDER BY m DESC LIMIT 24`).map((x) => x.m);
    return { rows, stats, months };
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
  if (b.op === 'dayoff') {
    needAdmin();
    const day = String(b.day);
    if (!L.validDay(day)) throw L.err(400, "Kun noto'g'ri.");
    const daysOff = cfg.daysOff.filter((d) => d !== day && d >= now.day);
    if (b.on) daysOff.push(day);
    const c = { ...cfg, daysOff: daysOff.sort() };
    await L.setKv(sql, 'config', c);
    return { cfg: c };
  }
  if (b.op === 'mediaAdd') {
    needAdmin();
    let u; try { u = new URL(b.url); } catch { throw L.err(400, "Fayl manzili noto'g'ri."); }
    if (u.protocol !== 'https:' || !u.hostname.endsWith('.public.blob.vercel-storage.com') || !u.pathname.startsWith('/galereya/')) throw L.err(400, "Fayl manzili noto'g'ri.");
    await sql`INSERT INTO media (url, kind) VALUES (${u.href}, ${b.kind === 'video' ? 'video' : 'image'}) ON CONFLICT (url) DO NOTHING`;
    return { ok: true };
  }
  if (b.op === 'mediaDel') {
    needAdmin();
    const r = await sql`DELETE FROM media WHERE id = ${int(b.id, 1, 2147483647, 'Fayl')} RETURNING url`;
    if (r.length) await require('@vercel/blob').del(r[0].url).catch((e) => console.error(e));
    return { ok: true };
  }
  const needOwner = () => { needAdmin(); if (user.id !== owner) throw L.err(403, "Ustalarni faqat ilova egasi boshqaradi."); };
  if (b.op === 'team') {
    needOwner();
    return { team: (await L.getKv(sql, 'admins')) || [] };
  }
  if (b.op === 'invite') {
    needOwner();
    if (((await L.getKv(sql, 'admins')) || []).length >= L.MAX_ADMINS - 1) throw L.err(400, "Bo'limga ko'pi bilan 2 kishi kiradi. Avval eskisini o'chiring.");
    const code = crypto.randomBytes(12).toString('hex');
    await L.setKv(sql, 'invite', { code, until: Date.now() + 864e5 });
    const me = await L.tg('getMe', {});
    if (!me.ok) throw L.err(502, 'Telegram javob bermadi. Qayta urining.');
    return { link: `https://t.me/${me.result.username}?start=usta_${code}` };
  }
  if (b.op === 'teamDel') {
    needOwner();
    await L.setKv(sql, 'admins', ((await L.getKv(sql, 'admins')) || []).filter((a) => a.id !== Number(b.id)));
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

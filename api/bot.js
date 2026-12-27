// Telegram webhook: /start
const L = require('./_lib');
module.exports = L.handler(async (req) => {
  if (!process.env.BOT_TOKEN || req.headers['x-telegram-bot-api-secret-token'] !== L.hookSecret()) throw L.err(403, "Ruxsat yo'q.");
  const m = req.body && req.body.message;
  if (!m || !m.from || m.chat.type !== 'private') return;
  const sql = await L.db();
  let claimed = false;
  // Egasi yuborgan bir martalik havola: yangi ustani qo'shadi
  const inv = /^\/start usta_([0-9a-f]{24})$/.exec(m.text || '');
  if (inv) {
    const others = (await L.getKv(sql, 'admins')) || [];
    if (m.from.id === (await L.ownerId(sql))) { await L.say(m.chat.id, "Bu havola ikkinchi usta uchun. Uni ustaga yuboring."); return; }
    if (others.length >= L.MAX_ADMINS - 1) { await L.say(m.chat.id, "Usta bo'limida joy to'lgan."); return; }
    const r = await sql`DELETE FROM kv WHERE k = 'invite' AND v->>'code' = ${inv[1]} AND (v->>'until')::bigint > ${Date.now()} RETURNING k`;
    if (!r.length) { await L.say(m.chat.id, "Bu havola eskirgan yoki ishlatilgan. Yangisini so'rang."); return; }
    const list = ((await L.getKv(sql, 'admins')) || []).filter((a) => a.id !== m.from.id);
    list.push({ id: m.from.id, name: L.str([m.from.first_name, m.from.last_name].filter(Boolean).join(' '), 60) });
    await L.setKv(sql, 'admins', list);
    await L.say(m.chat.id, "🔑 Siz usta sifatida qo'shildingiz. Ilovada «Usta» bo'limiga kirish uchun parolni ilova egasidan so'rang. Yangi bronlar shu yerga keladi.", 'Ilovani ochish');
    await L.say(await L.ownerId(sql), `✅ Yangi usta qo'shildi: ${L.esc(list.at(-1).name)}`);
    return;
  }
  if (/^\/start/.test(m.text || '') && !process.env.OWNER_ID) {
    const r = await sql`INSERT INTO kv (k, v) VALUES ('owner', ${JSON.stringify(m.from.id)}::jsonb) ON CONFLICT (k) DO NOTHING RETURNING k`;
    claimed = r.length > 0;
  }
  if (/^\/admin\b/.test(m.text || '')) {
    if ((await L.admins(sql)).includes(m.from.id)) await L.say(m.chat.id, "🔑 Siz adminsiz. Ilovada «Usta» bo'limini ochib, parolni yozing.", 'Ilovani ochish');
    else if (((await L.getKv(sql, 'admins')) || []).length >= L.MAX_ADMINS - 1) await L.say(m.chat.id, "Admin o'rinlari band.");
    else await L.say(m.chat.id, '🔐 Admin bo\'lib kirish uchun tugmani bosib, parolni yozing.', 'Admin bo\'lib kirish', '&admin=1');
    return;
  }
  const mute = /^\/(stop|eslatma)\b/.exec(m.text || '');
  if (mute) {
    const off = mute[1] === 'stop';
    await sql`INSERT INTO nudges (uid, off) VALUES (${m.from.id}, ${off}) ON CONFLICT (uid) DO UPDATE SET off = EXCLUDED.off`;
    await L.say(m.chat.id, off ? "Soch oldirish eslatmalari o'chirildi. Bron xabarlari kelaveradi.\nQayta yoqish: /eslatma" : "🔔 Soch oldirish eslatmalari yoqildi. O'chirish: /stop");
    return;
  }
  // Parol esdan chiqsa: faqat egasi /parol yozib, uni bekor qiladi
  if (/^\/parol\b/.test(m.text || '') && m.from.id === (await L.ownerId(sql))) {
    await sql`DELETE FROM kv WHERE k = 'adminpw' OR k LIKE 'pwtry:%'`;
    await L.say(m.chat.id, "🔑 Eski parol bekor qilindi. Ilovada «Usta» bo'limini ochib, yangi parol qo'ying.", 'Ilovani ochish');
    return;
  }
  const c = await L.config(sql);
  if (/^\/telefon\b/.test(m.text || '')) {
    await L.say(m.chat.id, c.phone ? `📞 Usta: <b>${L.esc(c.barber)}</b>\n${c.phone}` : "Usta telefon raqamini hali yozmagan.", '✂️ Bron qilish', '', { text: "Ustaga qo'ng'iroq", phone: c.phone });
    return;
  }
  await L.say(m.chat.id, `Assalomu alaykum, <b>${L.esc(m.from.first_name || '')}</b>! ✂️\n\n<b>${L.esc(c.title)}</b>\nXizmat, kun va qulay vaqtni tanlang, navbatga 1 daqiqada yozilasiz.${c.phone ? `\n\n📞 Usta ${L.esc(c.barber)}: ${c.phone}` : ''}` + (claimed ? "\n\n🔑 Siz ilova egasi sifatida yozildingiz: ilovada «Usta» bo'limini ochib, parol qo'ying." : ''), '✂️ Bron qilish', '', { text: "Ustaga qo'ng'iroq", phone: c.phone });
});

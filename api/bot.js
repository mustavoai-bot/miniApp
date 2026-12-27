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
    const r = await sql`DELETE FROM kv WHERE k = 'invite' AND v->>'code' = ${inv[1]} AND (v->>'until')::bigint > ${Date.now()} RETURNING k`;
    if (!r.length) { await L.say(m.chat.id, "Bu havola eskirgan yoki ishlatilgan. Yangisini so'rang."); return; }
    const list = ((await L.getKv(sql, 'admins')) || []).filter((a) => a.id !== m.from.id);
    list.push({ id: m.from.id, name: L.str([m.from.first_name, m.from.last_name].filter(Boolean).join(' '), 60) });
    await L.setKv(sql, 'admins', list);
    await L.say(m.chat.id, "🔑 Siz usta sifatida qo'shildingiz. Ilovada «Usta» bo'limi ochiladi, yangi bronlar shu yerga keladi.", 'Ilovani ochish');
    await L.say(await L.ownerId(sql), `✅ Yangi usta qo'shildi: ${L.esc(list.at(-1).name)}`);
    return;
  }
  if (/^\/start/.test(m.text || '') && !process.env.OWNER_ID) {
    const r = await sql`INSERT INTO kv (k, v) VALUES ('owner', ${JSON.stringify(m.from.id)}::jsonb) ON CONFLICT (k) DO NOTHING RETURNING k`;
    claimed = r.length > 0;
  }
  const c = await L.config(sql);
  await L.say(m.chat.id, `Assalomu alaykum, <b>${L.esc(m.from.first_name || '')}</b>! ✂️\n\n<b>${L.esc(c.title)}</b>\nXizmat, kun va qulay vaqtni tanlang, navbatga 1 daqiqada yozilasiz.` + (claimed ? "\n\n🔑 Siz ilova egasi sifatida yozildingiz: ilovada «Usta» bo'limi ochiladi." : ''), '✂️ Bron qilish');
});

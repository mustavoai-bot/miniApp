// Telegram webhook: /start
const L = require('./_lib');
module.exports = L.handler(async (req) => {
  if (!process.env.BOT_TOKEN || req.headers['x-telegram-bot-api-secret-token'] !== L.hookSecret()) throw L.err(403, "Ruxsat yo'q.");
  const m = req.body && req.body.message;
  if (!m || !m.from || m.chat.type !== 'private') return;
  const sql = await L.db();
  let claimed = false;
  if (/^\/start/.test(m.text || '') && !process.env.OWNER_ID) {
    const r = await sql`INSERT INTO kv (k, v) VALUES ('owner', ${JSON.stringify(m.from.id)}::jsonb) ON CONFLICT (k) DO NOTHING RETURNING k`;
    claimed = r.length > 0;
  }
  const c = await L.config(sql);
  await L.say(m.chat.id, `Assalomu alaykum, <b>${L.esc(m.from.first_name || '')}</b>! ✂️\n\n<b>${L.esc(c.title)}</b>\nXizmat, kun va qulay vaqtni tanlang, navbatga 1 daqiqada yozilasiz.` + (claimed ? "\n\n🔑 Siz ilova egasi sifatida yozildingiz: ilovada «Usta» bo'limi ochiladi." : ''), '✂️ Bron qilish');
});

// Har kuni ertalab (Toshkent 08:00 atrofida) bugungi mijozlarga eslatma va ustaga kun jadvali.
const L = require('./_lib');

// Oxirgi tashrifidan 20 yoki 25 kun o'tgan mijozlarni qayta chaqirish. Kelmasa, shu oraliqda takrorlanadi, ko'pi bilan 3 marta.
async function callBack(sql, today) {
  const cfg = await L.config(sql);
  if (!cfg.remindDays) return 0;
  const due = L.addDays(today, -cfg.remindDays);
  const list = await sql`
    SELECT b.uid, max(b.day) AS visit, (array_agg(b.name ORDER BY b.day DESC, b.start DESC))[1] AS name
    FROM bookings b LEFT JOIN nudges x ON x.uid = b.uid
    WHERE b.uid IS NOT NULL AND b.status IN ('new','done') AND NOT coalesce(x.off, FALSE)
    GROUP BY b.uid, x.last_day, x.n
    HAVING max(b.day) <= ${due} AND coalesce(x.last_day, '') <= ${due} AND (coalesce(x.n, 0) < 3 OR max(b.day) > x.last_day)
    ORDER BY max(b.day) DESC LIMIT 200`;
  let sent = 0;
  for (let i = 0; i < list.length; i += 20) {
    const res = await Promise.all(list.slice(i, i + 20).map(async (c) => {
      // Avval belgilanadi, keyin yuboriladi: cron ikki marta ishlasa ham xabar bitta boradi
      const r = await sql`INSERT INTO nudges (uid, last_day, n) VALUES (${c.uid}, ${today}, 1) ON CONFLICT (uid) DO UPDATE
        SET n = CASE WHEN ${c.visit} > nudges.last_day THEN 1 ELSE nudges.n + 1 END, last_day = EXCLUDED.last_day
        WHERE nudges.last_day < EXCLUDED.last_day AND NOT nudges.off RETURNING uid`;
      if (!r.length) return false;
      const days = Math.round((Date.parse(today) - Date.parse(c.visit)) / 864e5);
      const m = await L.say(Number(c.uid), `✂️ Assalomu alaykum, <b>${L.esc(c.name)}</b>!\n\nOxirgi marta kelganingizga ${days} kun bo'ldi. Sochingizni yangilash vaqti keldi, qulay vaqtni tanlab yoziling.\n\n<i>Bunday eslatma kerak bo'lmasa: /stop</i>`, '✂️ Bron qilish', '', { text: "Ustaga qo'ng'iroq", phone: cfg.phone });
      return !!(m && m.ok);
    }));
    sent += res.filter(Boolean).length;
    if (i + 20 < list.length) await new Promise((z) => setTimeout(z, 1000));
  }
  return sent;
}

module.exports = L.handler(async () => {
  const n = L.now();
  if (n.min < 420 || n.min > 660) return { skipped: true };
  const sql = await L.db();
  const rows = await sql`UPDATE bookings SET reminded = TRUE WHERE day = ${n.day} AND status = 'new' AND NOT reminded AND start > ${n.min} RETURNING uid, name, service, start`;
  rows.sort((a, b) => a.start - b.start);
  for (const r of rows) if (r.uid) await L.say(Number(r.uid), `⏰ Eslatma: bugun soat <b>${L.hm(r.start)}</b> da broningiz bor.\n${L.esc(r.service)}`, "Bronimni ko'rish");
  if (rows.length) await L.sayAdmins(sql, '📋 Bugungi jadval\n\n' + rows.map((r) => `${L.hm(r.start)}  ${L.esc(r.name)}, ${L.esc(r.service)}`).join('\n'), 'Jadvalni ochish');
  return { sent: rows.length, called: await callBack(sql, n.day) };
});

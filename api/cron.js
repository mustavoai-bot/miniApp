// Har kuni ertalab (Toshkent 08:00 atrofida) bugungi mijozlarga eslatma va ustaga kun jadvali.
const L = require('./_lib');
module.exports = L.handler(async () => {
  const n = L.now();
  if (n.min < 420 || n.min > 660) return { skipped: true };
  const sql = await L.db();
  const rows = await sql`UPDATE bookings SET reminded = TRUE WHERE day = ${n.day} AND status = 'new' AND NOT reminded AND start > ${n.min} RETURNING uid, name, service, start`;
  rows.sort((a, b) => a.start - b.start);
  for (const r of rows) if (r.uid) await L.say(Number(r.uid), `⏰ Eslatma: bugun soat <b>${L.hm(r.start)}</b> da broningiz bor.\n${L.esc(r.service)}`, "Bronimni ko'rish");
  if (rows.length) await L.say(await L.ownerId(sql), '📋 Bugungi jadval\n\n' + rows.map((r) => `${L.hm(r.start)}  ${L.esc(r.name)}, ${L.esc(r.service)}`).join('\n'), 'Jadvalni ochish');
  return { sent: rows.length };
});

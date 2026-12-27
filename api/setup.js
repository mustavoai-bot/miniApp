// Bir marta ochiladi: webhook va menyu tugmasini ulaydi. Takror ochilsa zarari yo'q, manzil doim shu loyihaniki.
const L = require('./_lib');
module.exports = L.handler(async () => {
  if (!process.env.BOT_TOKEN) throw L.err(503, 'BOT_TOKEN hali qo\'yilmagan.');
  await L.db();
  const url = L.appUrl();
  const hook = await L.tg('setWebhook', { url: url + '/api/bot', secret_token: L.hookSecret(), allowed_updates: ['message'] });
  const menu = await L.tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Bron qilish', web_app: { url: L.pageUrl() } } });
  const cmds = await L.tg('setMyCommands', { commands: [{ command: 'start', description: 'Botni boshlash' }, { command: 'telefon', description: 'Usta telefon raqami' }, { command: 'admin', description: 'Usta bo\'limiga kirish' }] });
  const about = await L.tg('setMyDescription', { description: '✂️ Sartaroshga onlayn navbat\n📅 Kun va vaqtni o\'zingiz tanlaysiz\n💵 Narxlar oldindan ma\'lum\n🔔 Tasdiq va eslatma shu botga keladi\n\nBoshlash uchun START tugmasini bosing.' });
  const me = await L.tg('getMe', {});
  return { webhook: !!hook.ok, menu: !!menu.ok, commands: !!cmds.ok, description: !!about.ok, bot: me.ok ? me.result.username : null };
});

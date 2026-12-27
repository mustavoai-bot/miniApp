# Cando Barber: bitta sartarosh uchun bron ilovasi

Telegram mini app. `index.html` ilova oynasi, `api/` server qismi (Vercel), baza Neon Postgres.

## Vercel sozlamalari (Environment Variables)
- `BOT_TOKEN`: BotFather bergan token. Hech qachon kodga yozmang.
- `DATABASE_URL`: Neon ulanganda o'zi qo'shiladi.
- `OWNER_ID` (ixtiyoriy): sartaroshning Telegram ID raqami. Berilmasa, botga birinchi /start bosgan odam egasi bo'ladi.

## Ishga tushirish
Joylangach `/api/setup` manzilini bir marta oching: bot webhook va menyu tugmasini o'zi ulaydi. Keyin egasi darhol botga /start bosadi.

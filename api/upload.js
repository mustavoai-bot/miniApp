// Galereya uchun yuklash ruxsati: faqat ustaga beriladi, fayl brauzerdan to'g'ridan-to'g'ri omborga boradi.
const L = require('./_lib');
module.exports = L.handler(async (req) => {
  if (req.method !== 'POST') throw L.err(405, 'POST kerak.');
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
  if (!body || body.type !== 'blob.generate-client-token') throw L.err(400, "Noto'g'ri so'rov.");
  const user = L.verifyInit(req.headers['x-init-data']);
  if (!(await L.access(await L.db(), user, req.headers['x-admin'])).authed) throw L.err(403, "Bu bo'lim faqat usta uchun.");
  return require('@vercel/blob/client').handleUpload({
    body, request: req,
    onBeforeGenerateToken: async (path) => {
      if (!/^galereya\/[\w.-]+$/.test(path)) throw L.err(400, "Fayl nomi noto'g'ri.");
      return { allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm'], maximumSizeInBytes: 50 * 1024 * 1024, addRandomSuffix: true };
    },
  });
});

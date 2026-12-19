// Локальный сервер: API + (в продакшен-сборке) статические файлы приложения.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import fs from 'node:fs';
import { app as api, tick } from './app.js';
import { config, integrations } from './config.js';
import { getStore } from './storeInstance.js';

const port = Number(process.env.PORT ?? 8787);
const root = new Hono();
// Те же заголовки безопасности, что задаёт vercel.json для статики
const vercelHeaders: { key: string; value: string }[] = JSON.parse(fs.readFileSync('vercel.json', 'utf8')).headers?.[0]?.headers ?? [];
root.use('*', async (c, next) => {
  await next();
  if (!c.req.path.startsWith('/api/')) for (const h of vercelHeaders) c.header(h.key, h.value);
});
root.route('/', api);
if (fs.existsSync('dist/index.html')) {
  root.use('/*', serveStatic({ root: './dist' }));
  root.get('*', serveStatic({ path: './dist/index.html' }));
}

serve({ fetch: root.fetch, port, hostname: process.env.HOST ?? '0.0.0.0' }, () => {
  console.log(`Помощник: http://localhost:${port}  (хранилище: ${getStore().kind})`);
  for (const i of integrations()) console.log(`  ${i.mode === 'live' ? '●' : '○'} ${i.label}: ${i.note}`);
  if (!config.useSupabase && !config.appPassword) console.log('  ! APP_PASSWORD не задан — локальный пароль: dev');
});

// Фоновые проверки («Поймай окошко») раз в минуту
setInterval(() => tick().catch((e) => console.error('tick:', e.message)), 60_000);

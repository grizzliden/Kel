// Vercel Function (Node.js runtime, Web-обработчики): всё /api/* обслуживает одно Hono-приложение.
import { handle } from 'hono/vercel';
import { app } from '../server/app.js';

const h = handle(app);
export const GET = h;
export const POST = h;
export const PUT = h;
export const PATCH = h;
export const DELETE = h;

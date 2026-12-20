// Сквозная проверка в Chromium (эмуляция iPhone). Запуск: node tests/e2e.mjs <baseUrl> <outDir>
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const base = process.argv[2] ?? 'http://localhost:8790';
const out = process.argv[3] ?? '.';
const log = (...a) => console.log('•', ...a);

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, locale: 'ru-RU', timezoneId: 'Asia/Jerusalem', permissions: ['microphone'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` });
const micBtn = () => page.locator('.tabbar .talk-btn');
const tab = (name) => page.locator('.tabbar').getByRole('button', { name }).click();
const assistantSay = async (text) => {
  await micBtn().click();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
  if (await page.getByLabel('Ввести текст').isVisible().catch(() => false)) await page.getByLabel('Ввести текст').click();
  await page.getByLabel('Текст команды').fill(text);
  await page.getByLabel('Отправить').click();
  await page.locator('.voice .reply').waitFor({ timeout: 15000 });
  return page.locator('.voice .reply').innerText();
};
const closeSheet = () => page.locator('.voice').getByLabel('Закрыть', { exact: true }).click();

// 1. Вход
await page.goto(base);
await page.getByLabel('Пароль').fill('test1234');
await page.getByRole('button', { name: 'Войти' }).click();
await page.getByRole('heading', { name: 'Сегодня' }).waitFor();
// знакомство при первом входе
if (await page.getByText('Давай познакомимся').waitFor({ timeout: 4000 }).then(() => true).catch(() => false)) {
  await page.getByPlaceholder('Имя').fill('Тест');
  await page.getByRole('button', { name: 'Начать' }).click();
  await page.getByText('Давай познакомимся').waitFor({ state: 'hidden' });
}
log('вход: ok');
await shot('01-today-empty');

// 2. Текстовая команда: несколько дел
let r = await assistantSay('В четверг вечером забрать машину, до пятницы оплатить счёт, ещё нужно позвонить в сервис');
log('текст →', r.replace(/\n/g, ' | '));
await shot('02-assistant-text');
await closeSheet();

// 3. Голос: запись с фейкового микрофона → /api/stt (тестовый текст) → перенос события
await micBtn().click();
await page.getByRole('button', { name: 'Остановить и отправить' }).waitFor({ timeout: 5000 });
await page.waitForTimeout(1500);
await page.getByRole('button', { name: 'Остановить и отправить' }).click();
await page.locator('.voice .reply').waitFor({ timeout: 15000 });
log('голос: распознано →', await page.locator('.voice .said').innerText().catch(() => '(в истории)'));
log('голос: ответ →', await page.locator('.voice .reply').innerText());
await shot('03-assistant-voice');
await closeSheet();

// 4. Календарь: событие перенесено на пятницу 18:00
await tab('Календарь');
const pickView = async (v) => { await page.locator('.month-selector').click(); await page.getByRole('button', { name: v, exact: true }).click(); };
await pickView('Неделя');
// пятница этой или следующей недели
let fri = page.locator('.date-button').nth(5);
await fri.click();
if (!(await page.getByText('Забрать машину').first().waitFor({ timeout: 2500 }).then(() => true).catch(() => false))) { await page.getByLabel(/^Вперёд/).click(); await page.locator('.date-button').nth(5).click(); }
await page.getByText('Забрать машину').first().waitFor();
const dayText = await page.locator('.events-stack').innerText();
log('неделя: «Забрать машину» в пятницу 18:00:', /18:00[\s\S]*?Забрать машину/.test(dayText));
await shot('04-calendar-week');
await pickView('Месяц');
await page.waitForTimeout(600);
await shot('05-calendar-month');

// 5. Ручное создание и перенос
await pickView('День');
await page.getByLabel('Новое событие').click();
await page.getByLabel('Название').fill('Ручная встреча');
await page.locator('input[type=time]').first().fill('15:00');
await page.getByRole('button', { name: 'Добавить' }).click();
await page.getByText('Ручная встреча').first().waitFor();
await page.getByText('Ручная встреча').first().click();
await page.locator('input[type=time]').first().fill('16:30');
await page.getByRole('button', { name: 'Сохранить' }).click();
await page.waitForTimeout(500);
log('ручной перенос → 16:30:', /16:30\s*17:30\s*Ручная встреча/.test(await page.locator('.events-stack').innerText()));
await shot('06-calendar-day');

// 6. Calmark: пятница после 14:00 занята → воскресенье
r = await assistantSay('Запиши меня к Гасану на пятницу после 14:00. Если всё занято, покажи воскресенье');
log('барбер →', r);
await closeSheet();
await tab(/^Дела/);
await page.getByRole('button', { name: 'Поручения', exact: true }).click();
await page.locator('.errand').first().waitFor();
await shot('07-errands-choice');
await page.getByRole('button', { name: /воскресенье.* — Gasan/ }).first().click();
await page.waitForTimeout(700);
log('после выбора:', (await page.locator('.errand').first().innerText()).split('\n').slice(0, 4).join(' | '));
await shot('08-errands-booked');

// 7. Звонок (тестовый режим)
r = await assistantSay('Позвони в сервис Fiat в Ришоне и запиши Ducato на воскресенье после 16:00');
log('звонок →', r);
await closeSheet();
await tab(/^Дела/);
await page.getByRole('button', { name: 'Поручения', exact: true }).click();
await page.getByText('Звонок: сервис Fiat в Ришоне').first().waitFor();
await shot('09-errands-call');

// 8. Вопрос о расписании
r = await assistantSay('Что у меня в воскресенье и есть ли свободное время после четырёх?');
log('расписание →', r);
await closeSheet();

await tab('Сегодня');
await page.waitForTimeout(1200);
await shot('10-today');
await tab('Ещё');
await page.getByLabel('Настройки').click();
await shot('11-settings');
await page.getByLabel('Назад').click();
await page.getByRole('button', { name: 'Оформление' }).click();
await page.getByLabel('Тёмная').click();
await tab('Сегодня');
await page.waitForTimeout(600);
await shot('12-today-dark');

log('ошибки страницы:', errors.length ? errors : 'нет');
await browser.close();

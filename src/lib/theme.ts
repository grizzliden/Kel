/** Оформление: тема, акцент, размер текста. Хранится на устройстве — это личная настройка экрана. */
export type ThemeMode = 'auto' | 'light' | 'dark';
export type Accent = 'coral' | 'ink' | 'plum' | 'indigo' | 'sky' | 'petrol' | 'clay';
export type TextSize = '100' | '125' | '150';

export const ACCENTS: { key: Accent; name: string; swatch: string; orb: string[] }[] = [
  { key: 'coral', name: 'Коралл', swatch: '#F15A35', orb: ['#FFB765', '#FF9641', '#FF512B', '#ED351A', '#BB2C26'] },
  { key: 'ink', name: 'Графит', swatch: '#303032', orb: ['#B5B4AF', '#84827D', '#484644', '#262629', '#161820'] },
  { key: 'plum', name: 'Слива', swatch: '#965981', orb: ['#FFB4B9', '#EF83AD', '#C04885', '#852456', '#67205D'] },
  { key: 'indigo', name: 'Индиго', swatch: '#7165C1', orb: ['#D0C1FF', '#AE94FF', '#6B50DA', '#5242BC', '#282086'] },
  { key: 'sky', name: 'Небо', swatch: '#5084D0', orb: ['#86DBFF', '#52B6FF', '#447EE2', '#2646B7', '#272F94'] },
  { key: 'petrol', name: 'Петроль', swatch: '#3D877C', orb: ['#9BE5B0', '#52D5B2', '#249691', '#166965', '#124654'] },
  { key: 'clay', name: 'Глина', swatch: '#BD744F', orb: ['#FFD090', '#F7AA74', '#DC7543', '#A94525', '#722B25'] },
];

export interface Look { theme: ThemeMode; accent: Accent; size: TextSize }

const KEY = 'kel:look';
export function loadLook(): Look {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      theme: ['auto', 'light', 'dark'].includes(v.theme) ? v.theme : 'auto',
      accent: ACCENTS.some((a) => a.key === v.accent) ? v.accent : 'coral',
      size: ['100', '125', '150'].includes(v.size) ? v.size : '100',
    };
  } catch { return { theme: 'auto', accent: 'coral', size: '100' }; }
}

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
export const resolvedTheme = (l: Look) => (l.theme === 'auto' ? (media?.matches ? 'dark' : 'light') : l.theme);

export function applyLook(l: Look) {
  const h = document.documentElement;
  const t = resolvedTheme(l);
  h.dataset.theme = t;
  h.dataset.accent = l.accent;
  h.dataset.size = l.size;
  h.style.colorScheme = t;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', t === 'dark' ? '#1B1B1D' : '#F8F7F4'));
}

export function saveLook(l: Look) {
  try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* приватный режим */ }
  applyLook(l);
  window.dispatchEvent(new CustomEvent('kel:look', { detail: l }));
}

export function initLook() {
  applyLook(loadLook());
  media?.addEventListener?.('change', () => applyLook(loadLook()));
}

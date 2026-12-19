// «Хочу»: что посмотреть, куда сходить, что послушать.
export type WishCategory = 'movie' | 'series' | 'restaurant' | 'place' | 'music' | 'other';
export interface WishDetails {
  year?: number | null; genre?: string | null; duration_min?: number | null; where_to_watch?: string | null;
  address?: string | null; city?: string | null; price?: string | null; cuisine?: string | null;
  artist?: string | null; link?: string | null; summary_ru?: string | null;
}
export interface Wish {
  id: string; user_id: string; category: WishCategory; title: string; subtitle: string | null; details: WishDetails;
  status: 'want' | 'done'; my_rating: number | null; notes: string | null; source: string; created_at: string; updated_at: string;
}
export type WishDraft = Pick<Wish, 'category' | 'title' | 'subtitle' | 'details' | 'notes'>;

export const CATEGORY_LABEL: Record<WishCategory, string> = {
  movie: '🎬 Фильмы', series: '📺 Сериалы', restaurant: '🍽 Рестораны', place: '📍 Места', music: '🎵 Музыка', other: '✨ Другое',
};

const enc = encodeURIComponent;
/** Ссылки «открыть»: поиск в сервисах без API-ключей. */
export function wishLinks(w: Pick<Wish, 'category' | 'title' | 'subtitle' | 'details'>): { label: string; url: string }[] {
  const q = [w.title, w.details.artist ?? (w.category === 'music' ? w.subtitle : null)].filter(Boolean).join(' ');
  const place = [w.title, w.details.address, w.details.city].filter(Boolean).join(', ');
  const links: { label: string; url: string }[] = [];
  if (w.details.link && /^https?:\/\//i.test(w.details.link)) links.push({ label: 'Ссылка', url: w.details.link });
  if (w.category === 'music') {
    links.push({ label: 'Spotify', url: `https://open.spotify.com/search/${enc(q)}` });
    links.push({ label: 'Apple Music', url: `https://music.apple.com/search?term=${enc(q)}` });
    links.push({ label: 'YouTube', url: `https://www.youtube.com/results?search_query=${enc(q)}` });
  } else if (w.category === 'movie' || w.category === 'series') {
    links.push({ label: 'Где смотреть', url: `https://www.justwatch.com/il/search?q=${enc(w.title)}` });
    links.push({ label: 'Трейлер', url: `https://www.youtube.com/results?search_query=${enc(w.title + ' трейлер')}` });
  } else if (w.category === 'restaurant' || w.category === 'place') {
    links.push({ label: 'Карта', url: `https://www.google.com/maps/search/?api=1&query=${enc(place)}` });
    links.push({ label: 'Waze', url: `https://waze.com/ul?q=${enc(place)}&navigate=yes` });
  }
  return links;
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]/gu, '');
export const sameWish = (a: Pick<Wish, 'category' | 'title'>, b: Pick<Wish, 'category' | 'title'>) =>
  a.category === b.category && norm(a.title) === norm(b.title);

/** «Что посмотреть вечером?»: до 3 вариантов, сначала подходящие по длительности, затем старые желания. */
export function pickTonight<T extends Pick<Wish, 'category' | 'status' | 'details' | 'created_at'>>(list: T[], opts: { maxMinutes?: number | null; kind?: 'movie' | 'series' | null } = {}): T[] {
  return list
    .filter((w) => w.status === 'want' && (opts.kind ? w.category === opts.kind : w.category === 'movie' || w.category === 'series'))
    .filter((w) => !opts.maxMinutes || !w.details.duration_min || w.details.duration_min <= opts.maxMinutes)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(0, 3);
}

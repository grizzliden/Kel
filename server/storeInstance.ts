import { config } from './config.js';
import { createFileStore } from './store/fileStore.js';
import { createSupabaseStore } from './store/supabaseStore.js';
import type { StoreFactory } from './store/types.js';

let store: StoreFactory | null = null;

export function getStore(): StoreFactory {
  if (!store) {
    if (process.env.VERCEL && !config.useSupabase) {
      // На Vercel файловая система только для чтения и не сохраняется между вызовами.
      throw new Error('На Vercel нужен Supabase: задайте SUPABASE_URL, SUPABASE_ANON_KEY и SUPABASE_SERVICE_ROLE_KEY');
    }
    store = config.useSupabase
      ? createSupabaseStore({ url: config.supabaseUrl, anonKey: config.supabaseAnonKey, serviceKey: config.supabaseServiceKey || undefined })
      : createFileStore(process.env.DATA_FILE === ':memory:' ? null : config.dataFile);
  }
  return store;
}

/** Для тестов: подменить хранилище. */
export function setStore(s: StoreFactory) {
  store = s;
}

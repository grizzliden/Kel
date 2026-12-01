import { config } from './config.js';
import { createFileStore } from './store/fileStore.js';
import { createSupabaseStore } from './store/supabaseStore.js';
import type { StoreFactory } from './store/types.js';

let store: StoreFactory | null = null;

export function getStore(): StoreFactory {
  if (!store) {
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

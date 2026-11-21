/**
 * Short-lived public marketing reads only. Admin reads stay uncached so an
 * editor always starts from current data. Other instances expire within 15s.
 */
export function createPricingReadCache(ttlMs = 15_000, now = Date.now) {
  const values = new Map<string, { value: unknown; expires: number }>();
  const pending = new Map<string, Promise<unknown>>();
  return {
    async read<T>(key: string, load: () => Promise<T>): Promise<T> {
      const cached = values.get(key);
      if (cached && cached.expires > now()) return cached.value as T;
      const existing = pending.get(key);
      if (existing) return existing as Promise<T>;
      const request: Promise<T> = Promise.resolve().then(load).then(value => {
        // An edit can invalidate this read while its database query is running.
        if (pending.get(key) === request) {
          values.set(key, { value, expires: now() + ttlMs });
        }
        return value;
      }).finally(() => {
        if (pending.get(key) === request) pending.delete(key);
      });
      pending.set(key, request);
      return request;
    },
    clear() {
      values.clear();
      pending.clear();
    },
  };
}

export const pricingReadCache = createPricingReadCache();

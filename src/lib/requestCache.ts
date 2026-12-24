// ============================================================================
// LIGHTWEIGHT IN-MEMORY TTL CACHE & IN-FLIGHT REQUEST DEDUPLICATOR
// Eliminates redundant Firestore reads and duplicate concurrent API requests.
// ============================================================================

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const valueCache = new Map<string, CacheEntry<unknown>>();
const inFlightCache = new Map<string, Promise<unknown>>();

export async function cachedFetch<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  options?: { forceRefresh?: boolean }
): Promise<T> {
  const now = Date.now();
  if (!options?.forceRefresh) {
    const existing = valueCache.get(key);
    if (existing && existing.expiresAt > now) {
      return existing.value as T;
    }
    const pending = inFlightCache.get(key);
    if (pending) {
      return pending as Promise<T>;
    }
  }

  const promise = fetcher()
    .then((result) => {
      valueCache.set(key, { value: result, expiresAt: Date.now() + ttlMs });
      return result;
    })
    .finally(() => {
      if (inFlightCache.get(key) === promise) {
        inFlightCache.delete(key);
      }
    });

  inFlightCache.set(key, promise);
  return promise;
}

export function invalidateCache(keyOrPrefix: string): void {
  for (const key of Array.from(valueCache.keys())) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      valueCache.delete(key);
    }
  }
}

export function invalidateAllCaches(): void {
  valueCache.clear();
  inFlightCache.clear();
}

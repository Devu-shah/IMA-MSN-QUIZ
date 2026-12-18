// ============================================================================
// SINGLE-TAB SESSION INSTANCE LOCK UTILITY
// Uses sessionStorage so same-tab refreshes preserve the active tab identity
// while a second tab or another device produces a distinct tabInstanceId.
// ============================================================================

const TAB_INSTANCE_STORAGE_KEY = 'imamsn_active_tab_instance_id';
let memoryFallbackTabId: string | null = null;

function generateTabInstanceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tab_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getOrCreateTabInstanceId(): string {
  if (typeof window !== 'undefined') {
    try {
      const existing = window.sessionStorage.getItem(TAB_INSTANCE_STORAGE_KEY);
      if (existing && existing.trim().length >= 6) {
        return existing.trim().slice(0, 80);
      }
      const created = generateTabInstanceId();
      window.sessionStorage.setItem(TAB_INSTANCE_STORAGE_KEY, created);
      return created;
    } catch {
      // Fall back to in-memory tab identifier if sessionStorage is restricted
    }
  }

  if (!memoryFallbackTabId) {
    memoryFallbackTabId = generateTabInstanceId();
  }
  return memoryFallbackTabId;
}

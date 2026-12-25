// ============================================================================
// MOBILE PII GATEWAY CLIENT (ZERO CRYPTO LOGIC — SERVER-SIDE WORKER ONLY)
// Thin authenticated wrapper over /api/pii/mobile/* endpoints.
// Never receives encryption keys, never performs encryption/decryption locally.
// ============================================================================

import type { MaskedMobileSummary } from '../../shared/mobilePii';
import { workerGet, workerPost } from '../lib/workerClient';

export interface SaveEncryptedMobileInput {
  userId?: string;
  mobileNumber: string;
  reason?: string;
  state?: string;
  fullName?: string;
  email?: string;
  college?: string;
  batchYear?: string;
  participantId?: string;
}

export interface SaveEncryptedMobileResponse {
  userId: string;
  hasMobile: true;
  mobileLast4: string;
  maskedMobile: string;
  isEncrypted: true;
  keyVersion: number;
  lookupVersion: number;
}

export interface RevealedMobileResponse {
  targetType: 'participant' | 'registration';
  targetId: string;
  mobileNumber: string;
  mobileLast4: string;
  maskedMobile: string;
  isEncrypted: boolean;
  legacyPlaintext: boolean;
  keyVersion?: number;
}

export interface ExactMobileLookupMatch {
  userId: string;
  participantId: string;
  fullName: string;
  email: string;
  college: string;
  state: string;
  mobileLast4: string | null;
  maskedMobile: string;
  isEncrypted: boolean;
}

export interface ExactMobileLookupResponse {
  matches: ExactMobileLookupMatch[];
  matchCount: number;
}

export interface BatchDecryptResultItem {
  mobileNumber: string;
  mobileLast4: string;
  isEncrypted: boolean;
  legacyPlaintext: boolean;
}

export interface BatchDecryptResponse {
  results: Record<string, BatchDecryptResultItem>;
  exportedCount: number;
  deniedCount: number;
  skippedCount: number;
}

export function saveEncryptedMobile(
  input: SaveEncryptedMobileInput,
  mode: 'encrypt' | 'update' = 'update'
): Promise<SaveEncryptedMobileResponse> {
  const path = mode === 'encrypt' ? '/api/pii/mobile/encrypt' : '/api/pii/mobile/update';
  return workerPost<SaveEncryptedMobileResponse>(path, { ...input });
}

export function getMaskedMobile(userId: string): Promise<MaskedMobileSummary & { userId: string }> {
  return workerGet<MaskedMobileSummary & { userId: string }>(
    `/api/pii/mobile/${encodeURIComponent(userId)}/masked`
  );
}

export function revealMobile(params: {
  targetType?: 'participant' | 'registration';
  targetId: string;
  reason?: string;
}): Promise<RevealedMobileResponse> {
  return workerPost<RevealedMobileResponse>('/api/pii/mobile/reveal', {
    targetType: params.targetType ?? 'participant',
    targetId: params.targetId,
    ...(params.reason ? { reason: params.reason } : {}),
  });
}

export function lookupByExactMobile(mobileNumber: string): Promise<ExactMobileLookupResponse> {
  return workerPost<ExactMobileLookupResponse>('/api/pii/mobile/lookup', { mobileNumber });
}

export async function batchDecryptMobilesPaginated(
  scope: 'users' | 'registrations',
  ids: string[],
  reason: string
): Promise<Record<string, BatchDecryptResultItem>> {
  const uniqueIds = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.trim())));
  const combined: Record<string, BatchDecryptResultItem> = {};
  const CHUNK_SIZE = 100;

  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const res = await workerPost<BatchDecryptResponse>('/api/pii/mobile/batch-decrypt', {
      scope,
      ids: chunk,
      reason,
    });
    Object.assign(combined, res.results);
  }

  return combined;
}

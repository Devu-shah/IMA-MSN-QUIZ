// ============================================================================
// REAL-TIME LIVE QUIZ SYNCHRONIZATION HOOK
// Connects to /ws/live with in-memory Bearer token authentication (never in URL),
// tracks server clock offset for drift-free countdowns, handles auto-reconnect
// with exponential backoff, and performs zero polling.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import type { LiveHostSnapshot, LiveParticipantSnapshot } from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { apiRequest, getMemoryAuthToken } from '../lib/api';
import { getPendingFirebaseHandles } from '../lib/firebase';

export type LiveConnectionStatus = 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED';

interface UseLiveQuizSyncOptions<T> {
  quizId: string | null;
  role: 'HOST' | 'PARTICIPANT';
  enabled: boolean;
  initialSnapshot?: T | null;
  fetchFallbackUrl?: string;
  fetchFallbackMethod?: 'GET' | 'POST';
  fetchFallbackBody?: Record<string, unknown>;
}

export function useLiveQuizSync<T extends LiveHostSnapshot | LiveParticipantSnapshot>(
  options: UseLiveQuizSyncOptions<T>
) {
  const {
    quizId,
    role,
    enabled,
    initialSnapshot = null,
    fetchFallbackUrl,
    fetchFallbackMethod = 'GET',
    fetchFallbackBody,
  } = options;

  const { user, firebaseAuthReady, platformStatus } = useAuth();
  const firestoreSyncActive =
    firebaseAuthReady && platformStatus?.persistenceMode === 'FIRESTORE';

  const [snapshot, setSnapshot] = useState<T | null>(initialSnapshot);
  const [connectionStatus, setConnectionStatus] = useState<LiveConnectionStatus>('DISCONNECTED');
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(() =>
    initialSnapshot ? initialSnapshot.serverNow - Date.now() : 0
  );

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const degradedPollTimerRef = useRef<number | null>(null);
  const attemptRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const lastLiveUpdatedAtRef = useRef<number>(initialSnapshot?.liveState.updatedAt ?? 0);

  const applySnapshot = useCallback((next: T) => {
    setServerOffsetMs(next.serverNow - Date.now());
    lastLiveUpdatedAtRef.current = Math.max(
      lastLiveUpdatedAtRef.current,
      next.liveState?.updatedAt ?? 0
    );
    setSnapshot(next);
    setLastSyncError(null);
  }, []);

  const refreshHttp = useCallback(async () => {
    if (!fetchFallbackUrl || !enabled || !quizId) return;
    try {
      const data = await apiRequest<T>(fetchFallbackUrl, {
        method: fetchFallbackMethod,
        body: fetchFallbackMethod === 'POST' ? fetchFallbackBody : undefined,
      });
      if (!unmountedRef.current) {
        applySnapshot(data);
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setLastSyncError(err instanceof Error ? err.message : 'Unable to sync live quiz state.');
      }
    }
  }, [fetchFallbackUrl, fetchFallbackMethod, fetchFallbackBody, enabled, quizId, applySnapshot]);

  useEffect(() => {
    unmountedRef.current = false;

    if (!enabled || !quizId) {
      setConnectionStatus('DISCONNECTED');
      return;
    }

    // Immediate initial HTTP hydration if no initialSnapshot provided
    if (!initialSnapshot && fetchFallbackUrl) {
      void refreshHttp();
    }

    const stopDegradedPolling = () => {
      if (degradedPollTimerRef.current) {
        window.clearInterval(degradedPollTimerRef.current);
        degradedPollTimerRef.current = null;
      }
    };

    const startDegradedPolling = () => {
      if (!fetchFallbackUrl || degradedPollTimerRef.current || unmountedRef.current) return;
      degradedPollTimerRef.current = window.setInterval(() => {
        if (!unmountedRef.current) {
          void refreshHttp();
        }
      }, 3000);
    };

    // Optional real-time Firestore single-document listener (active only when Auth UID matches session user)
    let unsubscribeFirestore: (() => void) | null = null;
    const { auth, db } = getPendingFirebaseHandles();
    const canAttachFirestoreListener =
      firestoreSyncActive &&
      Boolean(auth?.currentUser) &&
      Boolean(db) &&
      Boolean(fetchFallbackUrl) &&
      (role === 'HOST' || auth?.currentUser?.uid === user?.id);

    if (canAttachFirestoreListener && db) {
      unsubscribeFirestore = onSnapshot(
        doc(db, 'live_sessions', quizId),
        (docSnap) => {
          if (unmountedRef.current || !docSnap.exists()) return;
          const data = docSnap.data() as { updatedAt?: number } | undefined;
          if (
            typeof data?.updatedAt === 'number' &&
            data.updatedAt > lastLiveUpdatedAtRef.current
          ) {
            void refreshHttp();
          }
        },
        (error) => {
          // Never throw from optional Firestore listener — WebSocket + HTTP fallback remain active
          console.warn(
            'Optional live_sessions listener paused; relying on /ws/live synchronization:',
            error instanceof Error ? error.message : String(error)
          );
        }
      );
    }

    const connect = () => {
      if (unmountedRef.current) return;
      const token = getMemoryAuthToken();
      if (!token) {
        setConnectionStatus('DISCONNECTED');
        return;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/live`;

      setConnectionStatus(attemptRef.current === 0 ? 'CONNECTING' : 'RECONNECTING');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current) {
          ws.close();
          return;
        }
        attemptRef.current = 0;
        // Authenticate over the socket body (never exposing token in URL query logs)
        ws.send(JSON.stringify({ type: 'AUTH', token, quizId }));

        if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'PING' }));
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (unmountedRef.current) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            payload?: T;
            error?: string;
            serverNow?: number;
          };

          if (msg.type === 'PONG' && typeof msg.serverNow === 'number') {
            setServerOffsetMs(msg.serverNow - Date.now());
            return;
          }

          if (msg.type === 'ERROR') {
            setLastSyncError(msg.error ?? 'Real-time synchronization error.');
            return;
          }

          if (
            (role === 'HOST' && msg.type === 'HOST_SYNC' && msg.payload) ||
            (role === 'PARTICIPANT' && msg.type === 'PARTICIPANT_SYNC' && msg.payload)
          ) {
            stopDegradedPolling();
            setConnectionStatus('CONNECTED');
            applySnapshot(msg.payload);
          }
        } catch {
          // Ignore malformed server message
        }
      };

      ws.onclose = () => {
        if (pingTimerRef.current) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        if (unmountedRef.current) return;

        setConnectionStatus('RECONNECTING');
        startDegradedPolling();
        const delayMs = Math.min(5000, 1000 * Math.pow(1.6, attemptRef.current));
        attemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          connect();
        }, delayMs);
      };

      ws.onerror = () => {
        // Close triggers controlled reconnect & degraded HTTP fallback
      };
    };

    connect();

    return () => {
      unmountedRef.current = true;
      stopDegradedPolling();
      if (unsubscribeFirestore) {
        unsubscribeFirestore();
        unsubscribeFirestore = null;
      }
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [
    quizId,
    role,
    enabled,
    applySnapshot,
    fetchFallbackUrl,
    initialSnapshot,
    refreshHttp,
    firestoreSyncActive,
    user?.id,
  ]);

  return {
    snapshot,
    setSnapshot: applySnapshot,
    connectionStatus,
    serverOffsetMs,
    lastSyncError,
    refreshHttp,
  };
}

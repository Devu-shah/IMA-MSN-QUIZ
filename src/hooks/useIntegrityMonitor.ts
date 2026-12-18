// ============================================================================
// CORE QUIZ INTEGRITY MONITOR HOOK — AUTHORITATIVE WORKER TELEMETRY
// Implements technically valid browser-supported integrity signals:
//  A. Fullscreen API monitoring (fullscreenchange: enter/exit)
//  B. Browser focus monitoring (window.focus / window.blur / document.hasFocus)
//  C. Tab visibility monitoring (Page Visibility API)
//  D. Network connectivity & session lifecycle (online/offline, reload/restore)
//  E. Clipboard, cut, contextmenu & restricted shortcuts while preserving
//     full keyboard accessibility (Tab, Enter, Space, Arrow keys)
//  F. Simultaneous active-tab session conflict notices via Worker response
//
// Security Mode behavior:
//  - STANDARD: monitors connectivity + session reload/restore only; does not
//    block clipboard/contextmenu or warn on tab/focus/fullscreen.
//  - ENHANCED / STRICT: enforces full browser monitoring and configured
//    clipboard restrictions, dispatches telemetry via POST /api/integrity/events.
//
// Candidate Confidentiality: never computes or exposes numeric risk scores or
// internal risk classifications to candidates.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ExaminationSecurityMode,
  IntegrityEventType,
  IntegrityPolicyConfig,
} from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { getOrCreateTabInstanceId } from '../lib/sessionLock';
import { logParticipantIntegrityEvent } from '../services/integrityService';

interface QueuedIntegrityPayload {
  sessionId: string;
  quizId: string;
  eventType: IntegrityEventType;
  questionId?: string;
  interruptionDurationMs: number;
  metadata: Record<string, string | number | boolean | null>;
}

export interface IntegrityMonitorState {
  securityMode: ExaminationSecurityMode;
  fullscreenSupported: boolean;
  fullscreenActive: boolean;
  windowFocused: boolean;
  tabVisible: boolean;
  recordedNotices: number;
  activeWarning: string | null;
  conflictWarning: string | null;
  isOnline: boolean;
  queuedEventCount: number;
  requestFullscreen: () => Promise<boolean>;
  dismissWarning: () => void;
  dismissConflictWarning: () => void;
}

export function useIntegrityMonitor(params: {
  enabled: boolean;
  sessionId: string | null;
  quizId: string | null;
  currentQuestionId: string | undefined;
  policy: IntegrityPolicyConfig;
  securityMode?: ExaminationSecurityMode;
  initialConflictNotice?: string | null;
}): IntegrityMonitorState {
  const {
    enabled,
    sessionId,
    quizId,
    currentQuestionId,
    policy,
    securityMode: explicitSecurityMode,
    initialConflictNotice = null,
  } = params;
  const { user } = useAuth();

  const effectiveMode: ExaminationSecurityMode =
    explicitSecurityMode ?? policy.securityMode ?? 'ENHANCED';

  const fullscreenSupported =
    typeof document !== 'undefined' &&
    Boolean(document.fullscreenEnabled || document.documentElement?.requestFullscreen);

  const [fullscreenActive, setFullscreenActive] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [windowFocused, setWindowFocused] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hasFocus() : true
  );
  const [tabVisible, setTabVisible] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true
  );
  const [recordedNotices, setRecordedNotices] = useState(0);
  const [activeWarning, setActiveWarning] = useState<string | null>(null);
  const [conflictWarning, setConflictWarning] = useState<string | null>(initialConflictNotice);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queuedEventCount, setQueuedEventCount] = useState(0);

  const currentQuestionRef = useRef(currentQuestionId);
  currentQuestionRef.current = currentQuestionId;

  const focusLostAtRef = useRef<number | null>(null);
  const tabHiddenAtRef = useRef<number | null>(null);
  const offlineAtRef = useRef<number | null>(null);
  const lastClientEmitRef = useRef<Map<IntegrityEventType, number>>(new Map());
  const offlineQueueRef = useRef<QueuedIntegrityPayload[]>([]);
  const tabInstanceIdRef = useRef<string>(getOrCreateTabInstanceId());
  const baselineViewportRef = useRef<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 0,
    h: typeof window !== 'undefined' ? window.innerHeight : 0,
  });

  useEffect(() => {
    if (initialConflictNotice) {
      setConflictWarning(initialConflictNotice);
    }
  }, [initialConflictNotice]);

  const dispatchEventToWorker = useCallback(
    async (item: QueuedIntegrityPayload) => {
      if (!user) return;
      const res = await logParticipantIntegrityEvent({
        sessionId: item.sessionId,
        quizId: item.quizId,
        eventType: item.eventType,
        questionId: item.questionId,
        interruptionDurationMs: item.interruptionDurationMs,
        metadata: item.metadata,
        tabInstanceId: tabInstanceIdRef.current,
      });

      if (res.accepted) {
        setRecordedNotices((prev) => prev + 1);
      }
      if (res.conflictDetected) {
        setConflictWarning(
          'Another active browser tab or device session was detected for this attempt. Keep only this window open.'
        );
      }
    },
    [user]
  );

  const flushQueue = useCallback(async () => {
    if (!navigator.onLine || offlineQueueRef.current.length === 0 || !user) return;
    const batch = [...offlineQueueRef.current];
    offlineQueueRef.current = [];
    setQueuedEventCount(0);

    for (const item of batch) {
      try {
        await dispatchEventToWorker(item);
      } catch {
        offlineQueueRef.current.push(item);
        setQueuedEventCount(offlineQueueRef.current.length);
      }
    }
  }, [dispatchEventToWorker, user]);

  const emitEvent = useCallback(
    async (
      eventType: IntegrityEventType,
      interruptionDurationMs = 0,
      metadata: Record<string, string | number | boolean | null> = {},
      warningMessage?: string
    ) => {
      if (!enabled || !sessionId || !quizId || !user) return;

      const isStandardAllowed =
        eventType === 'NETWORK_OFFLINE' ||
        eventType === 'NETWORK_RECONNECTED' ||
        eventType === 'PAGE_RELOAD' ||
        eventType === 'SESSION_RESTORED' ||
        eventType === 'CONFLICTING_SESSION';

      if (effectiveMode === 'STANDARD' && !isStandardAllowed) {
        return;
      }

      const now = Date.now();
      // Client-side debounce for repetitive signals (never debounce restoration or network signals)
      if (
        eventType !== 'FOCUS_RESTORED' &&
        eventType !== 'TAB_VISIBLE' &&
        eventType !== 'FULLSCREEN_ENTER' &&
        eventType !== 'NETWORK_OFFLINE' &&
        eventType !== 'NETWORK_RECONNECTED'
      ) {
        const prev = lastClientEmitRef.current.get(eventType) ?? 0;
        if (now - prev < Math.min(policy.debounceWindowMs, 1200)) {
          return;
        }
        lastClientEmitRef.current.set(eventType, now);
      }

      if (warningMessage) {
        setActiveWarning(warningMessage);
      }

      const payload: QueuedIntegrityPayload = {
        sessionId,
        quizId,
        eventType,
        questionId: currentQuestionRef.current,
        interruptionDurationMs,
        metadata: {
          ...metadata,
          securityMode: effectiveMode,
          visibilityState: document.visibilityState,
          hasFocus: document.hasFocus(),
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
        },
      };

      if (!navigator.onLine) {
        offlineQueueRef.current.push(payload);
        setQueuedEventCount(offlineQueueRef.current.length);
        return;
      }

      try {
        await dispatchEventToWorker(payload);
      } catch {
        offlineQueueRef.current.push(payload);
        setQueuedEventCount(offlineQueueRef.current.length);
      }
    },
    [enabled, sessionId, quizId, user, effectiveMode, policy.debounceWindowMs, dispatchEventToWorker]
  );

  const requestFullscreen = useCallback(async (): Promise<boolean> => {
    if (!document.documentElement?.requestFullscreen) {
      return false;
    }
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      setFullscreenActive(Boolean(document.fullscreenElement));
      if (document.fullscreenElement) {
        setActiveWarning(null);
      }
      return Boolean(document.fullscreenElement);
    } catch {
      return false;
    }
  }, []);

  const dismissWarning = useCallback(() => {
    setActiveWarning(null);
  }, []);

  const dismissConflictWarning = useCallback(() => {
    setConflictWarning(null);
  }, []);

  // Log session restoration / reload once when mounting an active session
  useEffect(() => {
    if (!enabled || !sessionId || !quizId || !user) return;
    const markerKey = `imamsn_mounted_session_${sessionId}`;
    let hadMarker = false;
    try {
      hadMarker = Boolean(window.sessionStorage.getItem(markerKey));
      window.sessionStorage.setItem(markerKey, String(Date.now()));
    } catch {
      hadMarker = false;
    }

    const navEntries =
      typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function'
        ? (performance.getEntriesByType('navigation') as PerformanceNavigationTiming[])
        : [];
    const isBrowserReload = navEntries[0]?.type === 'reload';

    if (hadMarker || isBrowserReload) {
      void emitEvent(isBrowserReload ? 'PAGE_RELOAD' : 'SESSION_RESTORED', 0, {
        navigationType: navEntries[0]?.type ?? 'resume',
      });
    }
  }, [enabled, sessionId, quizId, user, emitEvent]);

  useEffect(() => {
    if (!enabled || !sessionId || !quizId) return;

    baselineViewportRef.current = {
      w: window.innerWidth,
      h: window.innerHeight,
    };

    const monitorBehaviorSignals = effectiveMode !== 'STANDARD';

    const handleFullscreenChange = () => {
      const isFs = Boolean(document.fullscreenElement);
      setFullscreenActive(isFs);
      if (!monitorBehaviorSignals) return;
      if (!isFs) {
        void emitEvent(
          'FULLSCREEN_EXIT',
          0,
          { reason: 'fullscreenchange' },
          'Fullscreen mode was exited. Please return to fullscreen immediately; this event has been logged for review.'
        );
      } else {
        setActiveWarning(null);
        void emitEvent('FULLSCREEN_ENTER', 0, { reason: 'fullscreenchange' });
      }
    };

    const handleBlur = () => {
      setWindowFocused(false);
      if (!monitorBehaviorSignals) return;
      focusLostAtRef.current = Date.now();
      void emitEvent(
        'FOCUS_LOST',
        0,
        { trigger: 'window.blur' },
        'Browser focus was lost. Window switch or system interruption recorded.'
      );
    };

    const handleFocus = () => {
      setWindowFocused(true);
      if (!monitorBehaviorSignals) return;
      const lostAt = focusLostAtRef.current;
      focusLostAtRef.current = null;
      const durationMs = lostAt ? Math.max(0, Date.now() - lostAt) : 0;
      if (durationMs > 250) {
        void emitEvent('FOCUS_RESTORED', durationMs, { trigger: 'window.focus' });
      }
    };

    const handleVisibilityChange = () => {
      const isVis = document.visibilityState === 'visible';
      setTabVisible(isVis);
      if (!monitorBehaviorSignals) return;
      if (!isVis) {
        tabHiddenAtRef.current = Date.now();
        void emitEvent(
          'TAB_HIDDEN',
          0,
          { state: document.visibilityState },
          'Examination tab became hidden. Switching tabs or applications is recorded for review.'
        );
      } else {
        const hiddenAt = tabHiddenAtRef.current;
        tabHiddenAtRef.current = null;
        const durationMs = hiddenAt ? Math.max(0, Date.now() - hiddenAt) : 0;
        void emitEvent('TAB_VISIBLE', durationMs, { state: document.visibilityState });
      }
    };

    const handlePageHide = () => {
      if (!monitorBehaviorSignals) return;
      void emitEvent('PAGE_INTERRUPTION', 0, { lifecycle: 'pagehide' });
    };

    const handleFreeze = () => {
      if (!monitorBehaviorSignals) return;
      void emitEvent('PAGE_INTERRUPTION', 0, { lifecycle: 'freeze' });
    };

    const handlePipChange = (ev: Event) => {
      if (!monitorBehaviorSignals) return;
      void emitEvent(
        'PICTURE_IN_PICTURE_CHANGE',
        0,
        { eventName: ev.type },
        'Picture-in-Picture state change detected and logged.'
      );
    };

    const handleResize = () => {
      if (!monitorBehaviorSignals) return;
      const base = baselineViewportRef.current;
      if (base.w <= 0 || base.h <= 0) return;
      const widthRatio = window.innerWidth / base.w;
      const heightRatio = window.innerHeight / base.h;
      if (!document.fullscreenElement && (widthRatio < 0.65 || heightRatio < 0.55)) {
        void emitEvent(
          'PAGE_INTERRUPTION',
          0,
          {
            indicator: 'viewport_shrink_ratio',
            widthRatio: Math.round(widthRatio * 100) / 100,
            heightRatio: Math.round(heightRatio * 100) / 100,
          },
          'Significant viewport size change detected (possible split-screen or multi-window interruption).'
        );
      }
    };

    const handleCopy = (ev: ClipboardEvent) => {
      if (!monitorBehaviorSignals) return;
      if (policy.restrictCopyPaste || effectiveMode === 'STRICT') {
        ev.preventDefault();
      }
      void emitEvent(
        'COPY_ATTEMPT',
        0,
        { blocked: policy.restrictCopyPaste || effectiveMode === 'STRICT' },
        'Copy action is restricted during the examination and has been logged.'
      );
    };

    const handleCut = (ev: ClipboardEvent) => {
      if (!monitorBehaviorSignals) return;
      if (policy.restrictCopyPaste || effectiveMode === 'STRICT') {
        ev.preventDefault();
      }
      void emitEvent(
        'CUT_ATTEMPT',
        0,
        { blocked: policy.restrictCopyPaste || effectiveMode === 'STRICT' },
        'Cut action is restricted during the examination and has been logged.'
      );
    };

    const handlePaste = (ev: ClipboardEvent) => {
      if (!monitorBehaviorSignals) return;
      if (policy.restrictCopyPaste || effectiveMode === 'STRICT') {
        ev.preventDefault();
      }
      void emitEvent(
        'PASTE_ATTEMPT',
        0,
        { blocked: policy.restrictCopyPaste || effectiveMode === 'STRICT' },
        'Paste action is restricted during the examination and has been logged.'
      );
    };

    const handleContextMenu = (ev: MouseEvent) => {
      if (!monitorBehaviorSignals) return;
      if (policy.restrictCopyPaste || effectiveMode === 'STRICT') {
        ev.preventDefault();
      }
      void emitEvent(
        'CONTEXT_MENU_ATTEMPT',
        0,
        { blocked: policy.restrictCopyPaste || effectiveMode === 'STRICT' },
        'Context menu interaction was logged during the examination.'
      );
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (!monitorBehaviorSignals) return;
      // Always preserve Tab, Enter, Space, and Arrow keys for keyboard accessibility
      if (
        ev.key === 'Tab' ||
        ev.key === 'Enter' ||
        ev.key === ' ' ||
        ev.key.startsWith('Arrow')
      ) {
        return;
      }

      const mod = ev.ctrlKey || ev.metaKey;
      const key = ev.key.toLowerCase();
      const shouldBlock = policy.restrictCopyPaste || effectiveMode === 'STRICT';
      if (mod && key === 'c') {
        if (shouldBlock) ev.preventDefault();
        void emitEvent('COPY_ATTEMPT', 0, { shortcut: `${ev.metaKey ? 'Cmd' : 'Ctrl'}+C` });
      } else if (mod && key === 'x') {
        if (shouldBlock) ev.preventDefault();
        void emitEvent('CUT_ATTEMPT', 0, { shortcut: `${ev.metaKey ? 'Cmd' : 'Ctrl'}+X` });
      } else if (mod && key === 'v') {
        if (shouldBlock) ev.preventDefault();
        void emitEvent('PASTE_ATTEMPT', 0, { shortcut: `${ev.metaKey ? 'Cmd' : 'Ctrl'}+V` });
      } else if ((mod && (key === 'p' || key === 's' || key === 'u')) || ev.key === 'F12') {
        ev.preventDefault();
        void emitEvent(
          'PAGE_INTERRUPTION',
          0,
          { shortcut: ev.key },
          'Restricted browser shortcut detected and logged.'
        );
      }
    };

    const handleBeforeUnload = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = '';
    };

    const handleOnline = () => {
      setIsOnline(true);
      const lostAt = offlineAtRef.current;
      offlineAtRef.current = null;
      const durationMs = lostAt ? Math.max(0, Date.now() - lostAt) : 0;
      void emitEvent('NETWORK_RECONNECTED', durationMs, { recoveredAt: Date.now() });
      void flushQueue();
    };

    const handleOffline = () => {
      setIsOnline(false);
      offlineAtRef.current = Date.now();
      // Queue network offline notice so it uploads immediately once reconnected
      void emitEvent('NETWORK_OFFLINE', 0, { lostAt: Date.now() });
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('freeze', handleFreeze as EventListener);
    document.addEventListener('enterpictureinpicture', handlePipChange, true);
    document.addEventListener('leavepictureinpicture', handlePipChange, true);
    window.addEventListener('resize', handleResize);
    document.addEventListener('copy', handleCopy);
    document.addEventListener('cut', handleCut);
    document.addEventListener('paste', handlePaste);
    document.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('freeze', handleFreeze as EventListener);
      document.removeEventListener('enterpictureinpicture', handlePipChange, true);
      document.removeEventListener('leavepictureinpicture', handlePipChange, true);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('cut', handleCut);
      document.removeEventListener('paste', handlePaste);
      document.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [enabled, sessionId, quizId, effectiveMode, policy.restrictCopyPaste, emitEvent, flushQueue]);

  return {
    securityMode: effectiveMode,
    fullscreenSupported,
    fullscreenActive,
    windowFocused,
    tabVisible,
    recordedNotices,
    activeWarning,
    conflictWarning,
    isOnline,
    queuedEventCount,
    requestFullscreen,
    dismissWarning,
    dismissConflictWarning,
  };
}

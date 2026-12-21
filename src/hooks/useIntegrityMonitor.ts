// ============================================================================
// CORE QUIZ INTEGRITY MONITOR HOOK — AUTHORITATIVE WORKER TELEMETRY
// Pairs complementary browser signals as a single event (no duplicate DB writes
// for FOCUS_RESTORED, TAB_VISIBLE, FULLSCREEN_ENTER, PiP leave, or network
// reconnect), correlates bursts within correlationWindowMs, tracks the
// 3-violation strike count, and drives the blocking violation/appeal modal.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  COMPLEMENTARY_RESTORE_TYPES,
  MAX_VIOLATIONS_BEFORE_KICK,
  isCountedViolationType,
} from '../../shared/integrity';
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

export interface ViolationModalData {
  title: string;
  message: string;
  eventType: IntegrityEventType;
  violationCount: number;
  maxViolations: number;
  requiresFullscreen: boolean;
}

export interface IntegrityMonitorState {
  securityMode: ExaminationSecurityMode;
  fullscreenSupported: boolean;
  fullscreenActive: boolean;
  windowFocused: boolean;
  tabVisible: boolean;
  recordedNotices: number;
  violationCount: number;
  maxViolations: number;
  kickedOut: boolean;
  kickedReason: string | null;
  violationModal: ViolationModalData | null;
  activeWarning: string | null;
  conflictWarning: string | null;
  isOnline: boolean;
  queuedEventCount: number;
  requestFullscreen: () => Promise<boolean>;
  dismissWarning: () => void;
  dismissConflictWarning: () => void;
  syncKickState: (next: {
    kickedOut: boolean;
    violationCount?: number;
    kickedReason?: string | null;
  }) => void;
}

const MODAL_TITLES: Partial<Record<IntegrityEventType, string>> = {
  FULLSCREEN_EXIT: 'Fullscreen Mode Exited',
  FOCUS_LOST: 'Window Focus Lost',
  TAB_HIDDEN: 'Tab Switched or Minimized',
  PICTURE_IN_PICTURE_CHANGE: 'Picture-in-Picture Detected',
  PAGE_INTERRUPTION: 'Exam Page Interrupted',
  COPY_ATTEMPT: 'Copy Action Blocked',
  PASTE_ATTEMPT: 'Paste Action Blocked',
  CUT_ATTEMPT: 'Cut Action Blocked',
  CONTEXT_MENU_ATTEMPT: 'Context Menu Blocked',
  PAGE_RELOAD: 'Page Reload Detected',
  CONFLICTING_SESSION: 'Multiple Active Sessions Detected',
};

export function useIntegrityMonitor(params: {
  enabled: boolean;
  sessionId: string | null;
  quizId: string | null;
  currentQuestionId: string | undefined;
  policy: IntegrityPolicyConfig;
  securityMode?: ExaminationSecurityMode;
  initialConflictNotice?: string | null;
  initialViolationCount?: number;
  initialKickedOut?: boolean;
  initialKickedReason?: string | null;
}): IntegrityMonitorState {
  const {
    enabled,
    sessionId,
    quizId,
    currentQuestionId,
    policy,
    securityMode: explicitSecurityMode,
    initialConflictNotice = null,
    initialViolationCount = 0,
    initialKickedOut = false,
    initialKickedReason = null,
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
  const [recordedNotices, setRecordedNotices] = useState(initialViolationCount);
  const [violationCount, setViolationCount] = useState(initialViolationCount);
  const [kickedOut, setKickedOut] = useState(initialKickedOut);
  const [kickedReason, setKickedReason] = useState<string | null>(initialKickedReason);
  const [violationModal, setViolationModal] = useState<ViolationModalData | null>(null);
  const [activeWarning, setActiveWarning] = useState<string | null>(null);
  const [conflictWarning, setConflictWarning] = useState<string | null>(initialConflictNotice);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queuedEventCount, setQueuedEventCount] = useState(0);

  const currentQuestionRef = useRef(currentQuestionId);
  currentQuestionRef.current = currentQuestionId;

  const kickedOutRef = useRef(initialKickedOut);
  kickedOutRef.current = kickedOut;

  const lastClientEmitRef = useRef<Map<IntegrityEventType, number>>(new Map());
  const lastViolationTriggerRef = useRef<number>(0);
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

  useEffect(() => {
    setKickedOut(initialKickedOut);
    setKickedReason(initialKickedReason);
    if (typeof initialViolationCount === 'number' && initialViolationCount >= 0) {
      setViolationCount(initialViolationCount);
      setRecordedNotices(initialViolationCount);
    }
  }, [initialKickedOut, initialKickedReason, initialViolationCount]);

  const syncKickState = useCallback(
    (next: { kickedOut: boolean; violationCount?: number; kickedReason?: string | null }) => {
      setKickedOut(next.kickedOut);
      kickedOutRef.current = next.kickedOut;
      if (typeof next.violationCount === 'number') {
        setViolationCount(next.violationCount);
        setRecordedNotices(next.violationCount);
      }
      if (next.kickedReason !== undefined) {
        setKickedReason(next.kickedReason);
      }
      if (!next.kickedOut) {
        // Cleared upon reinstatement by Quiz Master / Admin
        setViolationModal(null);
        setActiveWarning(null);
      }
    },
    []
  );

  const dispatchEventToWorker = useCallback(
    async (item: QueuedIntegrityPayload, warningMessage?: string) => {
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

      const nextCount = typeof res.violationCount === 'number' ? res.violationCount : violationCount;
      setViolationCount(nextCount);
      setRecordedNotices(nextCount);

      if (res.kickedOut) {
        kickedOutRef.current = true;
        setKickedOut(true);
        setKickedReason(
          res.kickedReason ??
            `Removed from the quiz after ${MAX_VIOLATIONS_BEFORE_KICK} rule violations.`
        );
        setViolationModal(null);
        setActiveWarning(null);
        return;
      }

      if (warningMessage && res.accepted && !res.debounced && !res.correlated) {
        setActiveWarning(warningMessage);
        setViolationModal({
          title: MODAL_TITLES[item.eventType] ?? 'Rule Violation Warning',
          message: warningMessage,
          eventType: item.eventType,
          violationCount: nextCount,
          maxViolations: res.maxViolations ?? MAX_VIOLATIONS_BEFORE_KICK,
          requiresFullscreen: item.eventType === 'FULLSCREEN_EXIT',
        });
      }

      if (res.conflictDetected) {
        setConflictWarning(
          'Another active browser tab or device session was detected for this attempt. Keep only this window open.'
        );
      }
    },
    [user, violationCount]
  );

  const flushQueue = useCallback(async () => {
    if (!navigator.onLine || offlineQueueRef.current.length === 0 || !user || kickedOutRef.current) {
      return;
    }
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
      if (!enabled || !sessionId || !quizId || !user || kickedOutRef.current) return;

      // Never send complementary restoration or connectivity events to the backend
      if (
        COMPLEMENTARY_RESTORE_TYPES.has(eventType) ||
        eventType === 'NETWORK_OFFLINE'
      ) {
        return;
      }

      const isStandardAllowed =
        eventType === 'PAGE_RELOAD' || eventType === 'CONFLICTING_SESSION';
      if (effectiveMode === 'STANDARD' && !isStandardAllowed) {
        return;
      }

      const now = Date.now();
      const prev = lastClientEmitRef.current.get(eventType) ?? 0;
      if (now - prev < Math.min(policy.debounceWindowMs, 1500)) {
        return;
      }

      // Correlate burst rule violations locally (e.g., FULLSCREEN_EXIT + FOCUS_LOST + TAB_HIDDEN
      // fired during a single app switch) so only 1 request & 1 modal popup fires per incident.
      const counted = isCountedViolationType(eventType);
      if (
        counted &&
        eventType !== 'CONFLICTING_SESSION' &&
        lastViolationTriggerRef.current > 0 &&
        now - lastViolationTriggerRef.current <= policy.correlationWindowMs
      ) {
        return;
      }

      lastClientEmitRef.current.set(eventType, now);
      if (counted) {
        lastViolationTriggerRef.current = now;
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
        if (warningMessage) {
          setActiveWarning(warningMessage);
          setViolationModal({
            title: MODAL_TITLES[eventType] ?? 'Rule Violation Warning',
            message: warningMessage,
            eventType,
            violationCount: Math.min(MAX_VIOLATIONS_BEFORE_KICK, violationCount + 1),
            maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
            requiresFullscreen: eventType === 'FULLSCREEN_EXIT',
          });
        }
        return;
      }

      try {
        await dispatchEventToWorker(payload, warningMessage);
      } catch {
        offlineQueueRef.current.push(payload);
        setQueuedEventCount(offlineQueueRef.current.length);
      }
    },
    [
      enabled,
      sessionId,
      quizId,
      user,
      effectiveMode,
      policy.debounceWindowMs,
      policy.correlationWindowMs,
      violationCount,
      dispatchEventToWorker,
    ]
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
        setViolationModal((prev) => (prev?.requiresFullscreen ? null : prev));
      }
      return Boolean(document.fullscreenElement);
    } catch {
      return false;
    }
  }, []);

  const dismissWarning = useCallback(() => {
    setActiveWarning(null);
    setViolationModal(null);
  }, []);

  const dismissConflictWarning = useCallback(() => {
    setConflictWarning(null);
  }, []);

  // Log genuine browser reload once when mounting an active session
  useEffect(() => {
    if (!enabled || !sessionId || !quizId || !user || kickedOutRef.current) return;
    const navEntries =
      typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function'
        ? (performance.getEntriesByType('navigation') as PerformanceNavigationTiming[])
        : [];
    const isBrowserReload = navEntries[0]?.type === 'reload';

    if (isBrowserReload) {
      void emitEvent(
        'PAGE_RELOAD',
        0,
        { navigationType: navEntries[0]?.type ?? 'reload' },
        'Reloading the examination page counts as a rule violation. Please remain on the quiz screen.'
      );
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
          'Fullscreen mode was exited. Returning to fullscreen immediately is required; 3 total violations will remove you from this quiz.'
        );
      } else {
        // Complementary action: exiting + re-entering counts as ONE single event.
        setActiveWarning(null);
        setViolationModal((prev) => (prev?.requiresFullscreen ? null : prev));
      }
    };

    const handleBlur = () => {
      setWindowFocused(false);
      if (!monitorBehaviorSignals) return;
      void emitEvent(
        'FOCUS_LOST',
        0,
        { trigger: 'window.blur' },
        'Browser focus was lost. Leaving the examination window counts as a rule violation (3 total violations will remove you from this quiz).'
      );
    };

    const handleFocus = () => {
      // Complementary action: focus lost + focus returned counts as ONE single event.
      setWindowFocused(true);
    };

    const handleVisibilityChange = () => {
      const isVis = document.visibilityState === 'visible';
      setTabVisible(isVis);
      if (!monitorBehaviorSignals) return;
      if (!isVis) {
        void emitEvent(
          'TAB_HIDDEN',
          0,
          { state: document.visibilityState },
          'You switched tabs or minimized the browser. Returning immediately is required (3 total violations will remove you from this quiz).'
        );
      }
      // Complementary action: tab hidden + tab visible counts as ONE single event.
    };

    const handlePageHide = () => {
      if (!monitorBehaviorSignals) return;
      void emitEvent('PAGE_INTERRUPTION', 0, { lifecycle: 'pagehide' });
    };

    const handleFreeze = () => {
      if (!monitorBehaviorSignals) return;
      void emitEvent('PAGE_INTERRUPTION', 0, { lifecycle: 'freeze' });
    };

    // Complementary action: only entering Picture-in-Picture is logged; leaving is not a second event.
    const handleEnterPip = (ev: Event) => {
      if (!monitorBehaviorSignals) return;
      void emitEvent(
        'PICTURE_IN_PICTURE_CHANGE',
        0,
        { eventName: ev.type },
        'Picture-in-Picture mode was opened. Close it immediately to continue the examination.'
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
          'Significant viewport change detected (possible split-screen or multi-window interruption).'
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
        'Copy action is restricted during the examination and has been recorded as a violation.'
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
        'Cut action is restricted during the examination and has been recorded as a violation.'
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
        'Paste action is restricted during the examination and has been recorded as a violation.'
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
        'Right-click / context menu is restricted during the examination and has been logged.'
      );
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (!monitorBehaviorSignals) return;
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
        void emitEvent(
          'COPY_ATTEMPT',
          0,
          { shortcut: `${ev.metaKey ? 'Cmd' : 'Ctrl'}+C` },
          'Copy shortcut is restricted during the examination.'
        );
      } else if (mod && key === 'x') {
        if (shouldBlock) ev.preventDefault();
        void emitEvent(
          'CUT_ATTEMPT',
          0,
          { shortcut: `${ev.metaKey ? 'Cmd' : 'Ctrl'}+X` },
          'Cut shortcut is restricted during the examination.'
        );
      } else if (mod && key === 'v') {
        if (shouldBlock) ev.preventDefault();
        void emitEvent(
          'PASTE_ATTEMPT',
          0,
          { shortcut: `${ev.metaKey ? 'Cmd' : 'Ctrl'}+V` },
          'Paste shortcut is restricted during the examination.'
        );
      } else if ((mod && (key === 'p' || key === 's' || key === 'u')) || ev.key === 'F12') {
        ev.preventDefault();
        void emitEvent(
          'PAGE_INTERRUPTION',
          0,
          { shortcut: ev.key },
          'Restricted browser shortcut detected and recorded as a violation.'
        );
      }
    };

    const handleBeforeUnload = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = '';
    };

    // Network offline/online tracked locally to avoid wasting Firestore writes or penalizing Wi-Fi drops
    const handleOnline = () => {
      setIsOnline(true);
      void flushQueue();
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('freeze', handleFreeze as EventListener);
    document.addEventListener('enterpictureinpicture', handleEnterPip, true);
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
      document.removeEventListener('enterpictureinpicture', handleEnterPip, true);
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
    violationCount,
    maxViolations: MAX_VIOLATIONS_BEFORE_KICK,
    kickedOut,
    kickedReason,
    violationModal,
    activeWarning,
    conflictWarning,
    isOnline,
    queuedEventCount,
    requestFullscreen,
    dismissWarning,
    dismissConflictWarning,
    syncKickState,
  };
}

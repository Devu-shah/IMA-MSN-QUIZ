// ============================================================================
// CORE QUIZ INTEGRITY MONITOR HOOK — FIREBASE SPARK EDITION
// Implements technically valid browser-supported integrity signals:
//  A. Fullscreen API monitoring (fullscreenchange)
//  B. Browser focus monitoring (window.focus / window.blur / document.hasFocus)
//  C. Tab visibility monitoring (Page Visibility API)
//  D. Indirect interruption indicators (pagehide, freeze, own-document PiP,
//     significant split-screen/viewport resize anomalies)
//  E. Keyboard & interaction monitoring (copy, paste, contextmenu, shortcuts,
//     accidental navigation guard) while preserving accessibility.
//
// Honest Limitation Notice: Never claims to detect OS-level screenshots,
// Android overlays/chat heads, or third-party app PiP windows.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  IntegrityEventRecord,
  IntegrityEventType,
  IntegrityPolicyConfig,
  IntegrityRiskLevel,
} from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import { logParticipantIntegrityEvent } from '../services/integrityService';

interface QueuedIntegrityPayload {
  sessionId: string;
  quizId: string;
  eventType: IntegrityEventType;
  questionId?: string;
  interruptionDurationMs: number;
  clientTimestamp: number;
  metadata: Record<string, string | number | boolean | null>;
}

export interface IntegrityMonitorState {
  fullscreenSupported: boolean;
  fullscreenActive: boolean;
  windowFocused: boolean;
  tabVisible: boolean;
  riskLevel: IntegrityRiskLevel;
  recordedInterruptions: number;
  activeWarning: string | null;
  isOnline: boolean;
  queuedEventCount: number;
  requestFullscreen: () => Promise<boolean>;
  dismissWarning: () => void;
}

export function useIntegrityMonitor(params: {
  enabled: boolean;
  sessionId: string | null;
  quizId: string | null;
  currentQuestionId: string | undefined;
  policy: IntegrityPolicyConfig;
  initialRiskLevel?: IntegrityRiskLevel;
}): IntegrityMonitorState {
  const { enabled, sessionId, quizId, currentQuestionId, policy, initialRiskLevel = 'NORMAL' } = params;
  const { user, participantProfile } = useAuth();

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
  const [riskLevel, setRiskLevel] = useState<IntegrityRiskLevel>(initialRiskLevel);
  const [recordedInterruptions, setRecordedInterruptions] = useState(0);
  const [activeWarning, setActiveWarning] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queuedEventCount, setQueuedEventCount] = useState(0);

  const currentQuestionRef = useRef(currentQuestionId);
  currentQuestionRef.current = currentQuestionId;

  const focusLostAtRef = useRef<number | null>(null);
  const tabHiddenAtRef = useRef<number | null>(null);
  const lastClientEmitRef = useRef<Map<IntegrityEventType, number>>(new Map());
  const offlineQueueRef = useRef<QueuedIntegrityPayload[]>([]);
  const existingEventsRef = useRef<IntegrityEventRecord[]>([]);
  const baselineViewportRef = useRef<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 0,
    h: typeof window !== 'undefined' ? window.innerHeight : 0,
  });

  useEffect(() => {
    setRiskLevel(initialRiskLevel);
  }, [initialRiskLevel]);

  const dispatchEventToFirestore = useCallback(
    async (item: QueuedIntegrityPayload) => {
      if (!user) return;
      const res = await logParticipantIntegrityEvent({
        sessionId: item.sessionId,
        quizId: item.quizId,
        userId: user.id,
        participantId: participantProfile?.participantId ?? user.participantId ?? user.id,
        participantName: participantProfile?.fullName ?? user.fullName,
        college: participantProfile?.college ?? user.college ?? user.organization ?? '',
        eventType: item.eventType,
        questionId: item.questionId,
        interruptionDurationMs: item.interruptionDurationMs,
        clientTimestamp: item.clientTimestamp,
        metadata: item.metadata,
        policy,
        existingEventsCache: existingEventsRef.current,
      });
      if (res.createdEvent) {
        existingEventsRef.current.push(res.createdEvent);
      }
      setRiskLevel(res.riskLevel);
      setRecordedInterruptions(res.totalEvents);
    },
    [user, participantProfile, policy]
  );

  const flushQueue = useCallback(async () => {
    if (!navigator.onLine || offlineQueueRef.current.length === 0 || !user) return;
    const batch = [...offlineQueueRef.current];
    offlineQueueRef.current = [];
    setQueuedEventCount(0);

    for (const item of batch) {
      try {
        await dispatchEventToFirestore(item);
      } catch {
        offlineQueueRef.current.push(item);
        setQueuedEventCount(offlineQueueRef.current.length);
      }
    }
  }, [dispatchEventToFirestore, user]);

  const emitEvent = useCallback(
    async (
      eventType: IntegrityEventType,
      interruptionDurationMs = 0,
      metadata: Record<string, string | number | boolean | null> = {},
      warningMessage?: string
    ) => {
      if (!enabled || !sessionId || !quizId || !user) return;

      const now = Date.now();
      // Client-side debounce for duplicate interruptive events (never debounce restoration signals)
      if (eventType !== 'FOCUS_RESTORED' && eventType !== 'TAB_VISIBLE') {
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
        clientTimestamp: now,
        metadata: {
          ...metadata,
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
        await dispatchEventToFirestore(payload);
      } catch {
        offlineQueueRef.current.push(payload);
        setQueuedEventCount(offlineQueueRef.current.length);
      }
    },
    [enabled, sessionId, quizId, user, policy.debounceWindowMs, dispatchEventToFirestore]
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

  useEffect(() => {
    if (!enabled || !sessionId || !quizId) return;

    baselineViewportRef.current = {
      w: window.innerWidth,
      h: window.innerHeight,
    };

    const handleFullscreenChange = () => {
      const isFs = Boolean(document.fullscreenElement);
      setFullscreenActive(isFs);
      if (!isFs) {
        void emitEvent(
          'FULLSCREEN_EXIT',
          0,
          { reason: 'fullscreenchange' },
          'Fullscreen mode was exited. Please return to fullscreen immediately; this event has been logged for review.'
        );
      }
    };

    const handleBlur = () => {
      setWindowFocused(false);
      focusLostAtRef.current = Date.now();
      void emitEvent(
        'FOCUS_LOST',
        0,
        { trigger: 'window.blur' },
        'Browser focus was lost. Possible window switch or system interruption recorded.'
      );
    };

    const handleFocus = () => {
      setWindowFocused(true);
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
      if (!isVis) {
        tabHiddenAtRef.current = Date.now();
        void emitEvent(
          'TAB_HIDDEN',
          0,
          { state: document.visibilityState },
          'Examination tab became hidden. Switching tabs or applications is logged as an interruption.'
        );
      } else {
        const hiddenAt = tabHiddenAtRef.current;
        tabHiddenAtRef.current = null;
        const durationMs = hiddenAt ? Math.max(0, Date.now() - hiddenAt) : 0;
        void emitEvent('TAB_VISIBLE', durationMs, { state: document.visibilityState });
      }
    };

    const handlePageHide = () => {
      void emitEvent('PAGE_INTERRUPTION', 0, { lifecycle: 'pagehide' });
    };

    const handleFreeze = () => {
      void emitEvent('PAGE_INTERRUPTION', 0, { lifecycle: 'freeze' });
    };

    const handlePipChange = (ev: Event) => {
      void emitEvent(
        'PICTURE_IN_PICTURE_CHANGE',
        0,
        { eventName: ev.type },
        'Picture-in-Picture state change detected and logged.'
      );
    };

    const handleResize = () => {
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
      if (policy.restrictCopyPaste) {
        ev.preventDefault();
      }
      void emitEvent(
        'COPY_ATTEMPT',
        0,
        { blocked: policy.restrictCopyPaste },
        'Copy action is restricted during the examination and has been logged.'
      );
    };

    const handlePaste = (ev: ClipboardEvent) => {
      if (policy.restrictCopyPaste) {
        ev.preventDefault();
      }
      void emitEvent(
        'PASTE_ATTEMPT',
        0,
        { blocked: policy.restrictCopyPaste },
        'Paste action is restricted during the examination and has been logged.'
      );
    };

    const handleContextMenu = (ev: MouseEvent) => {
      if (policy.restrictCopyPaste) {
        ev.preventDefault();
      }
      void emitEvent(
        'CONTEXT_MENU_ATTEMPT',
        0,
        { blocked: policy.restrictCopyPaste },
        'Context menu interaction was logged during the examination.'
      );
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      const mod = ev.ctrlKey || ev.metaKey;
      const key = ev.key.toLowerCase();
      if (mod && (key === 'c' || key === 'x')) {
        if (policy.restrictCopyPaste) ev.preventDefault();
        void emitEvent('COPY_ATTEMPT', 0, { shortcut: `${ev.metaKey ? 'Cmd' : 'Ctrl'}+${key.toUpperCase()}` });
      } else if (mod && key === 'v') {
        if (policy.restrictCopyPaste) ev.preventDefault();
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
    document.addEventListener('enterpictureinpicture', handlePipChange, true);
    document.addEventListener('leavepictureinpicture', handlePipChange, true);
    window.addEventListener('resize', handleResize);
    document.addEventListener('copy', handleCopy);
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
      document.removeEventListener('paste', handlePaste);
      document.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [enabled, sessionId, quizId, policy.restrictCopyPaste, emitEvent, flushQueue]);

  return {
    fullscreenSupported,
    fullscreenActive,
    windowFocused,
    tabVisible,
    riskLevel,
    recordedInterruptions,
    activeWarning,
    isOnline,
    queuedEventCount,
    requestFullscreen,
    dismissWarning,
  };
}

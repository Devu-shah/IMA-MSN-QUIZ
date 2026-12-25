import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type OAuthCredential, type User as FirebaseUser } from 'firebase/auth';
import type {
  ParticipantProfile,
  PlatformStatusResponse,
  PublicUser,
  UserRole,
} from '../../shared/types';
import { getPendingFirebaseHandles } from '../lib/firebase';
import {
  isFirebaseAuthReady,
  mapFirebaseAuthError,
  registerWithEmailPasswordFirebase,
  signInWithEmailPasswordFirebase,
  signOutFirebaseClient,
} from '../lib/firebaseAuth';
import { clearAdminCaches } from '../services/adminService';
import {
  getPublicPlatformStatus,
  syncAuthenticatedUser,
  updateDashboardTourCompletion,
  updateParticipantProfile as updateParticipantProfileService,
  type RegistrationProfileInput,
} from '../services/authService';

function isBlockedAccountError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return msg.includes('banned') || msg.includes('deactivated');
}

export type FirebaseRegistrationProfileInput = RegistrationProfileInput;

interface AuthContextValue {
  user: PublicUser | null;
  participantProfile: ParticipantProfile | null;
  needsProfileCompletion: boolean;
  platformStatus: PlatformStatusResponse | null;
  loadingStatus: boolean;
  firebaseAuthReady: boolean;
  refreshStatus: (isAdminOverride?: boolean) => Promise<void>;
  login: (params: {
    email: string;
    password: string;
    expectedRole?: UserRole;
    pendingGoogleCredential?: OAuthCredential | null;
  }) => Promise<PublicUser>;
  beginManualAuth: () => void;
  endManualAuth: () => void;
  syncFirebaseUser: (
    fbUser: FirebaseUser,
    registrationProfile?: FirebaseRegistrationProfileInput
  ) => Promise<{
    user: PublicUser;
    participantProfile: ParticipantProfile | null;
    needsProfileCompletion: boolean;
  }>;
  registerParticipant: (params: {
    fullName: string;
    email: string;
    password: string;
    mobileNumber: string;
    college: string;
    batchYear: string;
    state: string;
    studentId?: string;
  }) => Promise<{ user: PublicUser; participantProfile: ParticipantProfile }>;
  updateParticipantProfile: (params: {
    fullName: string;
    mobileNumber?: string;
    college: string;
    batchYear: string;
    state: string;
    studentId?: string;
  }) => Promise<{ user: PublicUser; participantProfile: ParticipantProfile }>;
  completeDashboardTour: (version: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [participantProfile, setParticipantProfile] = useState<ParticipantProfile | null>(null);
  const [needsProfileCompletion, setNeedsProfileCompletion] = useState(false);
  const [platformStatus, setPlatformStatus] = useState<PlatformStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);

  const manualSyncDepthRef = useRef(0);
  const pendingSignOutRef = useRef<Promise<void> | null>(null);
  const userRoleRef = useRef<UserRole | null>(null);
  userRoleRef.current = user?.role ?? null;

  const scheduleSignOut = useCallback((): Promise<void> => {
    const p = signOutFirebaseClient().finally(() => {
      if (pendingSignOutRef.current === p) {
        pendingSignOutRef.current = null;
      }
    });
    pendingSignOutRef.current = p;
    return p;
  }, []);

  const beginManualAuth = useCallback(() => {
    manualSyncDepthRef.current += 1;
  }, []);

  const endManualAuth = useCallback(() => {
    manualSyncDepthRef.current = Math.max(0, manualSyncDepthRef.current - 1);
  }, []);

  const refreshStatus = useCallback(async (isAdminOverride?: boolean) => {
    try {
      const isAdmin =
        typeof isAdminOverride === 'boolean' ? isAdminOverride : userRoleRef.current === 'ADMIN';
      const status = await getPublicPlatformStatus(isAdmin);
      setPlatformStatus(status);
    } catch {
      // Keep previous status if transiently unavailable
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    const { auth, status } = getPendingFirebaseHandles();
    if (!auth || !status.isConfigured) {
      setFirebaseAuthReady(true);
      void refreshStatus(false);
      return;
    }

    let initialHandled = false;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseAuthReady(true);
      if (manualSyncDepthRef.current > 0) {
        if (!initialHandled) {
          initialHandled = true;
          void refreshStatus();
        }
        return;
      }

      if (!fbUser) {
        setUser(null);
        setParticipantProfile(null);
        setNeedsProfileCompletion(false);
        if (!initialHandled) {
          initialHandled = true;
        }
        void refreshStatus(false);
        return;
      }

      try {
        const synced = await syncAuthenticatedUser(fbUser);
        setUser(synced.user);
        setParticipantProfile(synced.participantProfile);
        setNeedsProfileCompletion(synced.needsProfileCompletion);
        if (!initialHandled) {
          initialHandled = true;
        }
        await refreshStatus(synced.user.role === 'ADMIN');
      } catch (err) {
        if (isBlockedAccountError(err)) {
          setUser(null);
          setParticipantProfile(null);
          setNeedsProfileCompletion(false);
          clearAdminCaches();
          await scheduleSignOut();
        }
        await refreshStatus(false);
      }
    });

    return () => unsubscribe();
  }, [refreshStatus, scheduleSignOut]);

  const syncFirebaseUser = useCallback(
    async (fbUser: FirebaseUser, registrationProfile?: FirebaseRegistrationProfileInput) => {
      beginManualAuth();
      try {
        if (pendingSignOutRef.current) {
          await pendingSignOutRef.current;
        }
        const synced = await syncAuthenticatedUser(fbUser, registrationProfile, {
          forceFreshToken: true,
        });
        setUser(synced.user);
        setParticipantProfile(synced.participantProfile);
        setNeedsProfileCompletion(synced.needsProfileCompletion);
        await refreshStatus(synced.user.role === 'ADMIN');
        return synced;
      } finally {
        endManualAuth();
      }
    },
    [beginManualAuth, endManualAuth, refreshStatus]
  );

  const login = useCallback(
    async (params: {
      email: string;
      password: string;
      expectedRole?: UserRole;
      pendingGoogleCredential?: OAuthCredential | null;
    }) => {
      if (!isFirebaseAuthReady()) {
        throw new Error('Firebase Authentication is not configured in this environment.');
      }

      beginManualAuth();
      try {
        if (pendingSignOutRef.current) {
          await pendingSignOutRef.current;
        }
        let fbRes;
        try {
          fbRes = await signInWithEmailPasswordFirebase(
            params.email,
            params.password,
            params.pendingGoogleCredential
          );
        } catch (err) {
          const mapped = mapFirebaseAuthError(err);
          throw new Error(mapped.message);
        }

        const synced = await syncAuthenticatedUser(fbRes.user, undefined, {
          forceFreshToken: true,
        });
        if (params.expectedRole && synced.user.role !== params.expectedRole) {
          await scheduleSignOut();
          throw new Error(`This sign-in is restricted to ${params.expectedRole.replace('_', ' ')} accounts.`);
        }

        setUser(synced.user);
        setParticipantProfile(synced.participantProfile);
        setNeedsProfileCompletion(synced.needsProfileCompletion);
        await refreshStatus(synced.user.role === 'ADMIN');
        return synced.user;
      } catch (err) {
        if (isBlockedAccountError(err)) {
          await scheduleSignOut();
        }
        throw err;
      } finally {
        endManualAuth();
      }
    },
    [beginManualAuth, endManualAuth, refreshStatus, scheduleSignOut]
  );

  const registerParticipant = useCallback(
    async (params: {
      fullName: string;
      email: string;
      password: string;
      mobileNumber: string;
      college: string;
      batchYear: string;
      state: string;
      studentId?: string;
    }) => {
      if (!isFirebaseAuthReady()) {
        throw new Error('Firebase Authentication is not configured in this environment.');
      }

      beginManualAuth();
      try {
        if (pendingSignOutRef.current) {
          await pendingSignOutRef.current;
        }
        let fbRes;
        try {
          fbRes = await registerWithEmailPasswordFirebase(
            params.email,
            params.password,
            params.fullName
          );
        } catch (err) {
          const mapped = mapFirebaseAuthError(err);
          throw new Error(mapped.message);
        }

        const synced = await syncAuthenticatedUser(
          fbRes.user,
          {
            fullName: params.fullName,
            mobileNumber: params.mobileNumber,
            college: params.college,
            batchYear: params.batchYear,
            state: params.state,
            studentId: params.studentId,
          },
          { forceFreshToken: true }
        );

        setUser(synced.user);
        setParticipantProfile(synced.participantProfile);
        setNeedsProfileCompletion(synced.needsProfileCompletion);
        await refreshStatus(synced.user.role === 'ADMIN');
        return {
          user: synced.user,
          participantProfile: synced.participantProfile!,
        };
      } finally {
        endManualAuth();
      }
    },
    [beginManualAuth, endManualAuth, refreshStatus]
  );

  const updateParticipantProfile = useCallback(
    async (params: {
      fullName: string;
      mobileNumber?: string;
      college: string;
      batchYear: string;
      state: string;
      studentId?: string;
    }) => {
      if (!user) {
        throw new Error('You must be signed in to update your profile.');
      }
      const res = await updateParticipantProfileService(user.id, params);
      setUser(res.user);
      setParticipantProfile(res.participantProfile);
      setNeedsProfileCompletion(false);
      return res;
    },
    [user]
  );

  const completeDashboardTour = useCallback(
    async (version: string) => {
      if (!user) return;
      const now = Date.now();
      setUser((prev) =>
        prev
          ? {
              ...prev,
              dashboardTourCompletedAt: now,
              dashboardTourVersion: version,
            }
          : prev
      );
      try {
        await updateDashboardTourCompletion(user.uid ?? user.id, version);
      } catch {
        // Keep optimistic dismissal if offline/transiently unavailable
      }
    },
    [user]
  );

  const logout = useCallback(() => {
    clearAdminCaches();
    void scheduleSignOut();
    setUser(null);
    setParticipantProfile(null);
    setNeedsProfileCompletion(false);
    void refreshStatus(false);
  }, [refreshStatus, scheduleSignOut]);

  return (
    <AuthContext.Provider
      value={{
        user,
        participantProfile,
        needsProfileCompletion,
        platformStatus,
        loadingStatus,
        firebaseAuthReady,
        refreshStatus,
        login,
        beginManualAuth,
        endManualAuth,
        syncFirebaseUser,
        registerParticipant,
        updateParticipantProfile,
        completeDashboardTour,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

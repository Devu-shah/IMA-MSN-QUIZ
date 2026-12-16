import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type OAuthCredential } from 'firebase/auth';
import type {
  ParticipantProfile,
  PlatformStatusResponse,
  PublicUser,
  UserRole,
} from '../../shared/types';
import { apiRequest, setMemoryAuthToken } from '../lib/api';
import { getPendingFirebaseHandles } from '../lib/firebase';
import {
  isFirebaseAuthReady,
  mapFirebaseAuthError,
  registerWithEmailPasswordFirebase,
  signInWithEmailPasswordFirebase,
  signOutFirebaseClient,
} from '../lib/firebaseAuth';

export interface FirebaseRegistrationProfileInput {
  fullName?: string;
  mobileNumber?: string;
  college?: string;
  batchYear?: string;
  state?: string;
  studentId?: string;
}

interface AuthContextValue {
  user: PublicUser | null;
  participantProfile: ParticipantProfile | null;
  needsProfileCompletion: boolean;
  platformStatus: PlatformStatusResponse | null;
  loadingStatus: boolean;
  firebaseAuthReady: boolean;
  refreshStatus: () => Promise<void>;
  login: (params: {
    email: string;
    password: string;
    expectedRole?: UserRole;
    pendingGoogleCredential?: OAuthCredential | null;
  }) => Promise<PublicUser>;
  loginWithFirebaseIdToken: (
    idToken: string,
    registrationProfile?: FirebaseRegistrationProfileInput
  ) => Promise<{
    user: PublicUser;
    participantProfile: ParticipantProfile | null;
    needsProfileCompletion: boolean;
  }>;
  bootstrapAdmin: (params: {
    fullName: string;
    email: string;
    password: string;
    designation?: string;
    bootstrapPasscode?: string;
  }) => Promise<PublicUser>;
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
    mobileNumber: string;
    college: string;
    batchYear: string;
    state: string;
    studentId?: string;
  }) => Promise<{ user: PublicUser; participantProfile: ParticipantProfile }>;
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

  const refreshStatus = useCallback(async () => {
    try {
      const status = await apiRequest<PlatformStatusResponse>('/api/status');
      setPlatformStatus(status);
    } catch {
      // Keep previous status if transiently unavailable
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const { auth, status } = getPendingFirebaseHandles();
    if (!auth || !status.isConfigured) {
      setFirebaseAuthReady(true);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, () => {
      setFirebaseAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  const loginWithFirebaseIdToken = useCallback(
    async (
      idToken: string,
      registrationProfile?: FirebaseRegistrationProfileInput
    ) => {
      const res = await apiRequest<{
        token: string;
        user: PublicUser;
        participantProfile: ParticipantProfile | null;
        needsProfileCompletion?: boolean;
      }>('/api/auth/firebase', {
        method: 'POST',
        body: { idToken, registrationProfile },
      });
      setMemoryAuthToken(res.token);
      setUser(res.user);
      setParticipantProfile(res.participantProfile);
      setNeedsProfileCompletion(Boolean(res.needsProfileCompletion));
      await refreshStatus();
      return {
        user: res.user,
        participantProfile: res.participantProfile,
        needsProfileCompletion: Boolean(res.needsProfileCompletion),
      };
    },
    [refreshStatus]
  );

  const login = useCallback(
    async (params: {
      email: string;
      password: string;
      expectedRole?: UserRole;
      pendingGoogleCredential?: OAuthCredential | null;
    }) => {
      // Attempt Firebase Email/Password sign-in first when Firebase Client SDK is active
      if (isFirebaseAuthReady()) {
        try {
          const fbRes = await signInWithEmailPasswordFirebase(
            params.email,
            params.password,
            params.pendingGoogleCredential
          );
          const synced = await loginWithFirebaseIdToken(fbRes.idToken);
          return synced.user;
        } catch (err) {
          const mapped = mapFirebaseAuthError(err);
          const shouldFallbackToServer =
            mapped.code === 'auth/user-not-found' ||
            mapped.code === 'auth/invalid-credential' ||
            mapped.code === 'auth/wrong-password' ||
            mapped.code === 'auth/operation-not-allowed' ||
            mapped.code === 'auth/unauthorized-domain';

          if (!shouldFallbackToServer) {
            throw new Error(mapped.message);
          }
        }
      }

      // Fallback to server credential verification (supports pre-seeded & scrypt accounts)
      void signOutFirebaseClient();
      const res = await apiRequest<{
        token: string;
        user: PublicUser;
        participantProfile: ParticipantProfile | null;
      }>('/api/auth/login', {
        method: 'POST',
        body: {
          email: params.email,
          password: params.password,
          expectedRole: params.expectedRole,
        },
      });
      setMemoryAuthToken(res.token);
      setUser(res.user);
      setParticipantProfile(res.participantProfile);
      setNeedsProfileCompletion(false);
      await refreshStatus();
      return res.user;
    },
    [loginWithFirebaseIdToken, refreshStatus]
  );

  const bootstrapAdmin = useCallback(
    async (params: {
      fullName: string;
      email: string;
      password: string;
      designation?: string;
      bootstrapPasscode?: string;
    }) => {
      const res = await apiRequest<{
        token: string;
        user: PublicUser;
        participantProfile: null;
      }>('/api/auth/admin/bootstrap', {
        method: 'POST',
        body: params,
      });
      setMemoryAuthToken(res.token);
      setUser(res.user);
      setParticipantProfile(null);
      setNeedsProfileCompletion(false);
      await refreshStatus();
      return res.user;
    },
    [refreshStatus]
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
      if (isFirebaseAuthReady()) {
        try {
          const fbRes = await registerWithEmailPasswordFirebase(
            params.email,
            params.password,
            params.fullName
          );
          const synced = await loginWithFirebaseIdToken(fbRes.idToken, {
            fullName: params.fullName,
            mobileNumber: params.mobileNumber,
            college: params.college,
            batchYear: params.batchYear,
            state: params.state,
            studentId: params.studentId,
          });
          return {
            user: synced.user,
            participantProfile: synced.participantProfile!,
          };
        } catch (err) {
          const mapped = mapFirebaseAuthError(err);
          if (mapped.code !== 'auth/operation-not-allowed') {
            throw new Error(mapped.message);
          }
        }
      }

      void signOutFirebaseClient();
      const res = await apiRequest<{
        token: string;
        user: PublicUser;
        participantProfile: ParticipantProfile;
      }>('/api/auth/participant/register', {
        method: 'POST',
        body: params,
      });
      setMemoryAuthToken(res.token);
      setUser(res.user);
      setParticipantProfile(res.participantProfile);
      setNeedsProfileCompletion(false);
      await refreshStatus();
      return { user: res.user, participantProfile: res.participantProfile };
    },
    [loginWithFirebaseIdToken, refreshStatus]
  );

  const updateParticipantProfile = useCallback(
    async (params: {
      fullName: string;
      mobileNumber: string;
      college: string;
      batchYear: string;
      state: string;
      studentId?: string;
    }) => {
      const res = await apiRequest<{
        user: PublicUser;
        participantProfile: ParticipantProfile;
      }>('/api/participant/profile', {
        method: 'PUT',
        body: params,
      });
      setUser(res.user);
      setParticipantProfile(res.participantProfile);
      setNeedsProfileCompletion(false);
      return res;
    },
    []
  );

  const logout = useCallback(() => {
    void signOutFirebaseClient();
    setMemoryAuthToken(null);
    setUser(null);
    setParticipantProfile(null);
    setNeedsProfileCompletion(false);
  }, []);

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
        loginWithFirebaseIdToken,
        bootstrapAdmin,
        registerParticipant,
        updateParticipantProfile,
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

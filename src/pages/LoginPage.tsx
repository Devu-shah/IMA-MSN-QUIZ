import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { OAuthCredential } from 'firebase/auth';
import { ArrowRight, KeyRound, Mail, ShieldCheck, Trophy, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getRouteForRole, type AppRoute } from '../hooks/useRouter';
import { ApiError } from '../lib/api';
import {
  isFirebaseAuthReady,
  mapFirebaseAuthError,
  sendFirebasePasswordReset,
  signInWithGooglePopup,
} from '../lib/firebaseAuth';
import trophyImg from '../assets/images/medical_trophy_stage_1797435865986.jpg';

interface LoginPageProps {
  onNavigate: (route: AppRoute) => void;
}

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function LoginPage({ onNavigate }: LoginPageProps) {
  const { user, login, loginWithFirebaseIdToken, registerParticipant } = useAuth();
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');

  // Shared credentials state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // New Participant Registration state
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [college, setCollege] = useState('');
  const [batchYear, setBatchYear] = useState('2023');
  const [stateName, setStateName] = useState('');
  const [studentId, setStudentId] = useState('');

  // Linking & Feedback state
  const [pendingGoogleCred, setPendingGoogleCred] = useState<OAuthCredential | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const firebaseAvailable = isFirebaseAuthReady();

  // Divert immediately to the verified role workspace
  useEffect(() => {
    if (user) {
      onNavigate(getRouteForRole(user.role));
    }
  }, [user, onNavigate]);

  const handleGoogleContinue = async () => {
    setError(null);
    setNotice(null);
    if (!firebaseAvailable) {
      setError('Firebase Authentication is not configured in this environment.');
      return;
    }

    setGoogleBusy(true);
    try {
      const outcome = await signInWithGooglePopup();
      if (outcome.status === 'CANCELLED') {
        return;
      }
      if (outcome.status === 'NEEDS_LINKING') {
        setPendingGoogleCred(outcome.pendingCredential);
        setEmail(outcome.email);
        setMode('login');
        setNotice(outcome.message);
        return;
      }

      const synced = await loginWithFirebaseIdToken(outcome.idToken);
      onNavigate(getRouteForRole(synced.user.role));
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to sign in with Google.'
      );
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const authenticated = await login({
        email: email.trim(),
        password,
        pendingGoogleCredential: pendingGoogleCred,
      });
      setPendingGoogleCred(null);
      onNavigate(getRouteForRole(authenticated.role));
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to sign in. Please check your credentials.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await registerParticipant({
        fullName: fullName.trim(),
        email: email.trim(),
        password,
        mobileNumber: mobileNumber.trim(),
        college: college.trim(),
        batchYear: batchYear.trim(),
        state: stateName.trim(),
        studentId: studentId.trim() || undefined,
      });
      onNavigate(getRouteForRole(res.user.role));
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to complete registration.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError('Enter a valid email address to receive a password reset link.');
      return;
    }
    if (!firebaseAvailable) {
      setError('Firebase Authentication is not configured for password reset emails.');
      return;
    }

    setSubmitting(true);
    try {
      await sendFirebasePasswordReset(trimmed);
      setNotice(
        `If an account exists for ${trimmed}, a Firebase password reset link has been sent to your inbox.`
      );
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setError(mapped.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative flex-1 overflow-hidden bg-[#f4f7fb] py-8 sm:py-12">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-80 opacity-60"
        style={{
          background:
            'radial-gradient(ellipse 70% 60% at 20% 0%, rgba(20, 184, 166, 0.14), transparent 70%), radial-gradient(ellipse 60% 50% at 85% 0%, rgba(37, 99, 235, 0.12), transparent 65%)',
        }}
        aria-hidden="true"
      />

      <div className="relative mx-auto flex w-full max-w-5xl flex-col justify-center px-4 sm:px-6">
        <div className="grid grid-cols-1 items-stretch overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-xl shadow-slate-900/5 lg:grid-cols-12">
          {/* Left Atmospheric Arena Panel */}
          <div className="relative hidden lg:flex lg:col-span-5 flex-col justify-between overflow-hidden bg-[#06141f] p-8 text-white">
            <img
              src={trophyImg}
              alt="IMA MSN National Championship trophy on auditorium stage"
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover opacity-65"
            />
            <div
              className="absolute inset-0 bg-gradient-to-t from-[#05111a] via-[#061826]/65 to-[#082436]/55"
              aria-hidden="true"
            />

            <div className="relative z-10 flex items-center gap-2 text-xs font-bold text-amber-300">
              <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>IMA MSN National Council 2026</span>
            </div>

            <div className="relative z-10 space-y-5 mt-auto">
              <div className="space-y-2">
                <h2 className="font-display text-2xl font-extrabold leading-snug text-white">
                  Step Onto the National Medical Quiz Stage
                </h2>
                <p className="text-xs leading-relaxed text-slate-200/90">
                  Sign in once with Google or your institutional email. Your verified role
                  automatically opens your Participant Arena, Quiz Master Control Room, or Admin
                  Console.
                </p>
              </div>

              <div className="space-y-2 border-t border-white/15 pt-4 text-xs text-teal-200 font-medium">
                <p>01 · Live Host-Synchronized Rounds</p>
                <p>02 · Official IMA MSN Participant ID</p>
                <p>03 · Instant Verified Scorecards &amp; Rankings</p>
              </div>
            </div>
          </div>

          {/* Right Auth Workspace */}
          <div className="p-6 sm:p-8 lg:col-span-7">
            <div className="flex items-center gap-2 text-teal-800 lg:hidden">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="text-xs font-bold tracking-wide text-teal-800">
                IMA MSN National Council 2026 · Unified Access
              </span>
            </div>

            <h1 className="mt-2 lg:mt-0 font-display text-2xl font-extrabold tracking-tight text-slate-900">
              {mode === 'login'
                ? 'Sign In to Portal'
                : mode === 'register'
                  ? 'New Participant Registration'
                  : 'Reset Your Password'}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              {mode === 'login'
                ? 'Use Google or your email & password. Access directs automatically to your verified workspace.'
                : mode === 'register'
                  ? 'Create your student profile to claim an official IMA MSN Participant ID.'
                  : 'Enter your registered email address to receive a password reset link.'}
            </p>

            {/* Animated Mode Switcher */}
            <div className="mt-5 flex items-center gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setNotice(null);
                }}
                className={`relative flex flex-1 min-h-[42px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === 'login' || mode === 'reset'
                    ? 'text-teal-950'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {(mode === 'login' || mode === 'reset') && (
                  <motion.span
                    layoutId="auth-mode-pill"
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-0 rounded-lg bg-white shadow-xs ring-1 ring-teal-500/20"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign In
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                  setNotice(null);
                }}
                className={`relative flex flex-1 min-h-[42px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === 'register' ? 'text-teal-950' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mode === 'register' && (
                  <motion.span
                    layoutId="auth-mode-pill"
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-0 rounded-lg bg-white shadow-xs ring-1 ring-teal-500/20"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Participant
                </span>
              </button>
            </div>

            {/* Continue with Google */}
            {mode !== 'reset' && (
              <div className="mt-5 space-y-4">
                <button
                  type="button"
                  disabled={googleBusy || submitting}
                  onClick={() => void handleGoogleContinue()}
                  className="inline-flex w-full min-h-[46px] items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 shadow-2xs hover:bg-slate-50 hover:border-teal-400 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-60 transition-all"
                >
                  <GoogleIcon />
                  <span>{googleBusy ? 'Connecting to Google...' : 'Continue with Google'}</span>
                </button>

                <div className="relative flex items-center py-0.5">
                  <div className="grow border-t border-slate-200" />
                  <span className="mx-3 shrink-0 text-xs font-medium text-slate-400">
                    or continue with email &amp; password
                  </span>
                  <div className="grow border-t border-slate-200" />
                </div>
              </div>
            )}

            {error && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                role="alert"
                className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 leading-relaxed"
              >
                {error}
              </motion.div>
            )}

            {notice && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                role="status"
                className="mt-4 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-medium text-teal-900 leading-relaxed"
              >
                {notice}
              </motion.div>
            )}

            <AnimatePresence mode="wait">
              {mode === 'login' && (
                <motion.form
                  key="form-login"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  onSubmit={handleSignIn}
                  className="mt-4 space-y-4"
                >
                  <div>
                    <label htmlFor="unified-login-email" className="block text-xs font-semibold text-slate-700">
                      Email Address
                    </label>
                    <input
                      id="unified-login-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@institution.org"
                      className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="unified-login-password" className="block text-xs font-semibold text-slate-700">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('reset');
                          setError(null);
                          setNotice(null);
                        }}
                        className="text-xs font-semibold text-teal-700 hover:underline"
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <input
                      id="unified-login-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || googleBusy}
                    className="mt-1 inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-teal-600 via-emerald-600 to-cyan-600 px-4 text-sm font-bold text-white shadow-md shadow-teal-600/20 hover:brightness-105 active:scale-[0.99] disabled:opacity-60 transition-all"
                  >
                    <span>
                      {submitting
                        ? 'Verifying Account...'
                        : pendingGoogleCred
                          ? 'Sign In & Link Google Account'
                          : 'Sign In'}
                    </span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </motion.form>
              )}

              {mode === 'register' && (
                <motion.form
                  key="form-register"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  onSubmit={handleRegister}
                  className="mt-4 space-y-3.5"
                >
                  <div>
                    <label htmlFor="reg-fullname" className="block text-xs font-semibold text-slate-700">
                      Full Name *
                    </label>
                    <input
                      id="reg-fullname"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Full name as on medical college ID"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-email" className="block text-xs font-semibold text-slate-700">
                      Email Address *
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="student@medicalcollege.edu"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="reg-password" className="block text-xs font-semibold text-slate-700">
                        Password (min 8 chars) *
                      </label>
                      <input
                        id="reg-password"
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-confirm-password" className="block text-xs font-semibold text-slate-700">
                        Confirm Password *
                      </label>
                      <input
                        id="reg-confirm-password"
                        type="password"
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="reg-mobile" className="block text-xs font-semibold text-slate-700">
                        Mobile Number *
                      </label>
                      <input
                        id="reg-mobile"
                        type="tel"
                        required
                        value={mobileNumber}
                        onChange={(e) => setMobileNumber(e.target.value)}
                        placeholder="10-digit mobile number"
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-state" className="block text-xs font-semibold text-slate-700">
                        State / UT *
                      </label>
                      <input
                        id="reg-state"
                        type="text"
                        required
                        value={stateName}
                        onChange={(e) => setStateName(e.target.value)}
                        placeholder="e.g., Maharashtra"
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="reg-college" className="block text-xs font-semibold text-slate-700">
                      Medical College *
                    </label>
                    <input
                      id="reg-college"
                      type="text"
                      required
                      value={college}
                      onChange={(e) => setCollege(e.target.value)}
                      placeholder="Full Medical College Name"
                      className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="reg-batch" className="block text-xs font-semibold text-slate-700">
                        Batch Year *
                      </label>
                      <input
                        id="reg-batch"
                        type="text"
                        required
                        value={batchYear}
                        onChange={(e) => setBatchYear(e.target.value)}
                        placeholder="e.g., 2023"
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-student-id" className="block text-xs font-semibold text-slate-700">
                        Student ID (Optional)
                      </label>
                      <input
                        id="reg-student-id"
                        type="text"
                        value={studentId}
                        onChange={(e) => setStudentId(e.target.value)}
                        className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || googleBusy}
                    className="mt-2 inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-teal-600 via-emerald-600 to-cyan-600 px-4 text-sm font-bold text-white shadow-md shadow-teal-600/20 hover:brightness-105 active:scale-[0.99] disabled:opacity-60 transition-all"
                  >
                    <span>{submitting ? 'Creating Account...' : 'Create Participant Account'}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </motion.form>
              )}

              {mode === 'reset' && (
                <motion.form
                  key="form-reset"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  onSubmit={handlePasswordReset}
                  className="mt-5 space-y-4"
                >
                  <div>
                    <label htmlFor="reset-email" className="block text-xs font-semibold text-slate-700">
                      Registered Email Address
                    </label>
                    <input
                      id="reset-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@institution.org"
                      className="mt-1.5 w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none transition-all"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 px-4 text-sm font-bold text-white shadow-md shadow-teal-600/20 hover:brightness-105 active:scale-[0.99] disabled:opacity-60 transition-all"
                  >
                    <Mail className="h-4 w-4" aria-hidden="true" />
                    <span>{submitting ? 'Sending Reset Link...' : 'Send Password Reset Email'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setNotice(null);
                    }}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                  >
                    Back to Sign In
                  </button>
                </motion.form>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </main>
  );
}

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { OAuthCredential } from 'firebase/auth';
import { ArrowRight, KeyRound, Mail, ShieldCheck, Trophy, UserPlus } from 'lucide-react';
import { normalizeMobileToE164 } from '../../shared/mobilePii';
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
import { SearchableSelect } from '../components/common/SearchableSelect';
import {
  INDIAN_STATES,
  findStateForCollege,
  getCollegesForState,
} from '../data/indianMedicalColleges';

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

const INPUT_CLASS =
  'mt-2 w-full min-h-[46px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3.5 text-sm font-medium text-[#111B20] placeholder-[#5A6870] focus:border-[#0F766E] focus:outline-none transition-colors dark:border-[#75838A]/45 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:placeholder-[#93A0A6] dark:focus:border-[#66D6CB]';

const LABEL_CLASS = 'block text-sm font-semibold text-[#111B20]/90 dark:text-[#E8E8DE]/90';

export function LoginPage({ onNavigate }: LoginPageProps) {
  const { user, login, beginManualAuth, endManualAuth, syncFirebaseUser, registerParticipant } = useAuth();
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
    beginManualAuth();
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

      const synced = await syncFirebaseUser(outcome.user);
      onNavigate(getRouteForRole(synced.user.role));
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to sign in with Google.'
      );
    } finally {
      endManualAuth();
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

    if (!stateName.trim()) {
      setError('Please select your State / UT from the dropdown.');
      return;
    }
    if (!college.trim()) {
      setError('Please select your Medical College from the dropdown.');
      return;
    }
    try {
      normalizeMobileToE164(mobileNumber.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enter a valid mobile number.');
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
    <main className="relative flex-1 overflow-hidden bg-[#F4F5EF] py-8 sm:py-14 text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE]">
      <div className="arena-grid-bg pointer-events-none absolute inset-0 opacity-40" aria-hidden="true" />

      <div className="relative mx-auto flex w-full max-w-5xl flex-col justify-center px-4 sm:px-6">
        <div className="grid grid-cols-1 items-stretch rounded-sm border border-[#111B20]/15 bg-white shadow-sm lg:grid-cols-12 dark:border-[#75838A]/35 dark:bg-[#172329]">
          {/* Left Exhibition Stage Panel (photographic dark backdrop preserves high legibility) */}
          <div className="relative hidden lg:flex lg:col-span-5 flex-col justify-between overflow-hidden rounded-t-sm lg:rounded-t-none lg:rounded-l-sm bg-[#0C1317] p-8 border-r border-[#111B20]/15 dark:border-[#75838A]/25">
            <img
              src={trophyImg}
              alt="IMA MSN National Championship trophy on auditorium stage"
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover opacity-45"
            />
            <div
              className="absolute inset-0 bg-gradient-to-t from-[#0C1317] via-[#111B20]/80 to-[#0C1317]/65"
              aria-hidden="true"
            />

            <div className="relative z-10 flex items-center gap-2 text-xs font-semibold text-[#B9D96B]">
              <Trophy className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>IMA MSN National Council 2026</span>
            </div>

            <div className="relative z-10 space-y-6 mt-auto">
              <div className="space-y-3">
                <h2 className="type-section-title text-[#E8E8DE]">
                  Step onto the national quiz stage
                </h2>
                <p className="type-secondary text-[#E8E8DE]/82">
                  Sign in once with Google or your institutional email. Your verified role opens
                  your Participant Arena, Quiz Master Control Room, or Admin Console directly.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#75838A]/30 pt-4 text-xs font-medium text-[#66D6CB]">
                <p>01 · Live host-synchronized rounds</p>
                <p>02 · Official IMA MSN Participant ID</p>
                <p>03 · Instant verified scorecards &amp; rankings</p>
              </div>
            </div>
          </div>

          {/* Right Auth Workspace */}
          <div className="p-6 sm:p-8 lg:col-span-7">
            <div className="flex items-center gap-2 text-[#0F766E] dark:text-[#66D6CB] lg:hidden">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="text-xs font-semibold">
                IMA MSN National Council 2026 · Unified access
              </span>
            </div>

            <h1 className="mt-2 lg:mt-0 type-page-title text-[#111B20] dark:text-[#E8E8DE]">
              {mode === 'login'
                ? 'Sign in to portal'
                : mode === 'register'
                  ? 'New participant registration'
                  : 'Reset your password'}
            </h1>
            <p className="mt-2 type-body text-[#3E4D54] dark:text-[#E8E8DE]/78">
              {mode === 'login'
                ? 'Use Google or your email & password. Access directs automatically to your verified workspace.'
                : mode === 'register'
                  ? 'Create your student profile to claim an official IMA MSN Participant ID.'
                  : 'Enter your registered email address to receive a password reset link.'}
            </p>

            {/* Architectural Mode Switcher */}
            <div className="mt-6 flex items-center gap-1 rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-1 dark:border-[#75838A]/30 dark:bg-[#111B20]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setNotice(null);
                }}
                className={`relative flex flex-1 min-h-[42px] items-center justify-center gap-1.5 rounded-sm text-sm font-semibold transition-colors whitespace-nowrap ${
                  mode === 'login' || mode === 'reset'
                    ? 'text-[#111B20]'
                    : 'text-[#3E4D54] hover:text-[#111B20] dark:text-[#E8E8DE]/70 dark:hover:text-[#E8E8DE]'
                }`}
              >
                {(mode === 'login' || mode === 'reset') && (
                  <motion.span
                    layoutId="auth-mode-pill"
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-0 rounded-sm bg-[#B9D96B]"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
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
                className={`relative flex flex-1 min-h-[42px] items-center justify-center gap-1.5 rounded-sm text-sm font-semibold transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'text-[#111B20]'
                    : 'text-[#3E4D54] hover:text-[#111B20] dark:text-[#E8E8DE]/70 dark:hover:text-[#E8E8DE]'
                }`}
              >
                {mode === 'register' && (
                  <motion.span
                    layoutId="auth-mode-pill"
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-0 rounded-sm bg-[#B9D96B]"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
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
                  className="inline-flex w-full min-h-[46px] items-center justify-center gap-2.5 rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-bold text-[#111B20] hover:bg-[#EAECE4] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-[#0F766E] disabled:opacity-60 transition-all dark:border-[#E8E8DE]/30 dark:bg-[#E8E8DE] dark:hover:bg-white dark:focus-visible:outline-[#66D6CB]"
                >
                  <GoogleIcon />
                  <span>{googleBusy ? 'Connecting to Google...' : 'Continue with Google'}</span>
                </button>

                <div className="relative flex items-center py-0.5">
                  <div className="grow border-t border-[#111B20]/15 dark:border-[#75838A]/30" />
                  <span className="mx-3 shrink-0 text-xs font-medium text-[#5A6870] dark:text-[#93A0A6]">
                    or continue with email
                  </span>
                  <div className="grow border-t border-[#111B20]/15 dark:border-[#75838A]/30" />
                </div>
              </div>
            )}

            {error && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                role="alert"
                className="mt-4 rounded-sm border border-rose-500/40 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 leading-relaxed dark:border-rose-400/50 dark:bg-rose-950/50 dark:text-rose-200"
              >
                {error}
              </motion.div>
            )}

            {notice && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                role="status"
                className="mt-4 rounded-sm border border-[#0F766E]/40 bg-[#F4F5EF] px-4 py-3 text-xs font-medium text-[#0F766E] leading-relaxed dark:border-[#66D6CB]/50 dark:bg-[#111B20] dark:text-[#66D6CB]"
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
                    <label htmlFor="unified-login-email" className={LABEL_CLASS}>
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
                      className={INPUT_CLASS}
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label htmlFor="unified-login-password" className={LABEL_CLASS}>
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('reset');
                          setError(null);
                          setNotice(null);
                        }}
                        className="text-xs font-semibold text-[#0F766E] hover:underline dark:text-[#66D6CB]"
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
                      className={INPUT_CLASS}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || googleBusy}
                    className="mt-1 inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105 active:scale-[0.99] disabled:opacity-60 transition-all"
                  >
                    <span>
                      {submitting
                        ? 'Verifying Account...'
                        : pendingGoogleCred
                          ? 'Sign In & Link Google Account'
                          : 'Sign In to Arena'}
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
                    <label htmlFor="reg-fullname" className={LABEL_CLASS}>
                      Full Name *
                    </label>
                    <input
                      id="reg-fullname"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Full name as on medical college ID"
                      className={INPUT_CLASS}
                    />
                  </div>

                  <div>
                    <label htmlFor="reg-email" className={LABEL_CLASS}>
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
                      className={INPUT_CLASS}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="reg-password" className={LABEL_CLASS}>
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
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-confirm-password" className={LABEL_CLASS}>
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
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="reg-mobile" className={LABEL_CLASS}>
                        Mobile Number *
                      </label>
                      <input
                        id="reg-mobile"
                        type="tel"
                        required
                        value={mobileNumber}
                        onChange={(e) => setMobileNumber(e.target.value)}
                        placeholder="10-digit mobile number"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-state" className={LABEL_CLASS}>
                        State / UT *
                      </label>
                      <SearchableSelect
                        id="reg-state"
                        value={stateName}
                        options={INDIAN_STATES}
                        required
                        className="mt-2"
                        placeholder="Select State / UT"
                        searchPlaceholder="Search state or UT..."
                        emptyMessage="No matching state found."
                        onChange={(selectedState) => {
                          setStateName(selectedState);
                          if (college) {
                            const allowed = getCollegesForState(selectedState);
                            if (!allowed.includes(college)) {
                              setCollege('');
                            }
                          }
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="reg-college" className={LABEL_CLASS}>
                      Medical College *
                    </label>
                    <SearchableSelect
                      id="reg-college"
                      value={college}
                      options={getCollegesForState(stateName)}
                      required
                      className="mt-2"
                      placeholder={
                        stateName
                          ? `Select college in ${stateName}`
                          : 'Select medical college'
                      }
                      searchPlaceholder="Search medical college name..."
                      emptyMessage="No matching medical college found."
                      helperText={
                        stateName
                          ? `Showing medical colleges in ${stateName}`
                          : 'Showing all medical colleges across India. Select a State / UT above to filter.'
                      }
                      onChange={(selectedCollege) => {
                        setCollege(selectedCollege);
                        if (!stateName) {
                          const inferredState = findStateForCollege(selectedCollege);
                          if (inferredState) {
                            setStateName(inferredState);
                          }
                        }
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="reg-batch" className={LABEL_CLASS}>
                        Batch Year *
                      </label>
                      <input
                        id="reg-batch"
                        type="text"
                        required
                        value={batchYear}
                        onChange={(e) => setBatchYear(e.target.value)}
                        placeholder="e.g., 2023"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-student-id" className={LABEL_CLASS}>
                        MSN ID (Optional)
                      </label>
                      <input
                        id="reg-student-id"
                        type="text"
                        value={studentId}
                        onChange={(e) => setStudentId(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || googleBusy}
                    className="mt-2 inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105 active:scale-[0.99] disabled:opacity-60 transition-all"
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
                    <label htmlFor="reset-email" className={LABEL_CLASS}>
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
                      className={INPUT_CLASS}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-4 text-sm font-bold text-[#111B20] hover:brightness-105 active:scale-[0.99] disabled:opacity-60 transition-all"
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
                    className="w-full min-h-[42px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] transition-colors dark:border-[#75838A]/45 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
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

import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, CheckCircle2, FileText, Lock, ShieldCheck, X } from 'lucide-react';
import type { ParticipantQuizSummary } from '../../../shared/quizFeeds';
import {
  CONSENT_CHECKBOX_LABEL,
  CURRENT_INTEGRITY_POLICY_VERSION,
  INTEGRITY_DISCLOSURE_BULLETS,
  INTEGRITY_POLICY_TITLE,
  PRIVACY_AND_RETENTION_POLICY_SECTIONS,
  computePolicyContentHash,
} from '../../../shared/integrityPolicy';
import type { RegistrationConsentSubmission } from '../../services/quizCatalogService';

interface IntegrityConsentModalProps {
  quiz: ParticipantQuizSummary;
  submitting: boolean;
  errorMessage?: string | null;
  onCancel: () => void;
  onConfirm: (consent: RegistrationConsentSubmission) => Promise<void> | void;
}

export function IntegrityConsentModal({
  quiz,
  submitting,
  errorMessage,
  onCancel,
  onConfirm,
}: IntegrityConsentModalProps) {
  const [accepted, setAccepted] = useState(false);
  const [showPrivacyPanel, setShowPrivacyPanel] = useState(false);
  const [showTermsPanel, setShowTermsPanel] = useState(false);
  const [policyHash, setPolicyHash] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setAccepted(false);
    setPolicyHash(null);
    void computePolicyContentHash(quiz.termsAndConditions).then((hash) => {
      if (active) setPolicyHash(hash);
    });
    return () => {
      active = false;
    };
  }, [quiz.id, quiz.termsAndConditions]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel, submitting]);

  const securityMode =
    quiz.config?.securityMode ?? quiz.config?.integrityPolicy?.securityMode ?? 'ENHANCED';

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accepted || !policyHash || submitting) return;
    await onConfirm({
      accepted: true,
      policyVersion: CURRENT_INTEGRITY_POLICY_VERSION,
      policyContentHash: policyHash,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/70 dark:bg-[#090F12]/85 backdrop-blur-[2px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="integrity-consent-title"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="my-6 flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-white dark:bg-[#172329] text-[#111B20] dark:text-[#E8E8DE] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#111B20] px-6 py-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0F766E] dark:text-[#66D6CB]">
              <ShieldCheck className="h-4 w-4 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
              <span>Mandatory Examination Consent · Policy {CURRENT_INTEGRITY_POLICY_VERSION}</span>
            </div>
            <h2
              id="integrity-consent-title"
              className="font-display text-2xl font-extrabold uppercase text-[#111B20] dark:text-[#E8E8DE]"
            >
              {INTEGRITY_POLICY_TITLE}
            </h2>
            <p className="text-xs text-[#3E4D54] dark:text-[#E8E8DE]/75">
              Event: <strong className="text-[#111B20] dark:text-[#E8E8DE]">{quiz.title}</strong> · Security Mode:{' '}
              <span className="font-mono font-semibold text-[#3F6212] dark:text-[#B9D96B]">{securityMode}</span>
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Close integrity notice"
            className="rounded-sm p-2 text-[#5A6870] dark:text-[#75838A] hover:bg-white dark:hover:bg-[#172329] hover:text-[#111B20] dark:hover:text-[#E8E8DE] disabled:opacity-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleConfirm} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs leading-relaxed">
            <p className="text-sm text-[#3E4D54] dark:text-[#E8E8DE]/90">
              Before completing enrollment, please review and acknowledge how this examination
              enforces fair play, single-session integrity, and browser activity logging:
            </p>

            <ul className="space-y-2 rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] p-4">
              {INTEGRITY_DISCLOSURE_BULLETS.map((bullet) => (
                <li key={bullet.id} className="flex items-start gap-2.5 text-[#3E4D54] dark:text-[#E8E8DE]/90">
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0F766E] dark:text-[#66D6CB]"
                    aria-hidden="true"
                  />
                  <span>
                    <strong className="text-[#111B20] dark:text-[#E8E8DE]">{bullet.heading}:</strong> {bullet.detail}
                  </span>
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowPrivacyPanel((prev) => !prev)}
                aria-expanded={showPrivacyPanel}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-sm border border-[#0F766E]/45 dark:border-[#66D6CB]/50 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-[11px] font-semibold uppercase tracking-wider text-[#0F766E] dark:text-[#66D6CB] hover:bg-[#EAECE4] dark:hover:bg-[#111B20]/80"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {showPrivacyPanel
                    ? 'Hide Privacy & Data Retention Policy'
                    : 'View Privacy & Data Retention Policy'}
                </span>
              </button>

              {quiz.termsAndConditions?.trim() && (
                <button
                  type="button"
                  onClick={() => setShowTermsPanel((prev) => !prev)}
                  aria-expanded={showTermsPanel}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-[11px] font-semibold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE] hover:border-[#3F6212] dark:hover:border-[#B9D96B]"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {showTermsPanel ? 'Hide Event Terms' : 'Read Event Terms & Conditions'}
                  </span>
                </button>
              )}
            </div>

            {showPrivacyPanel && (
              <div className="space-y-3 rounded-sm border border-[#0F766E]/35 dark:border-[#66D6CB]/40 bg-[#F4F5EF] dark:bg-[#0C1317] p-4">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#0F766E] dark:text-[#66D6CB]">
                  Privacy &amp; Data Retention Disclosure
                </p>
                {PRIVACY_AND_RETENTION_POLICY_SECTIONS.map((sec) => (
                  <div key={sec.title} className="space-y-1">
                    <p className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">{sec.title}</p>
                    <p className="text-[#3E4D54] dark:text-[#E8E8DE]/75">{sec.body}</p>
                  </div>
                ))}
              </div>
            )}

            {showTermsPanel && quiz.termsAndConditions?.trim() && (
              <div className="space-y-1.5 rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#0C1317] p-4">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#3F6212] dark:text-[#B9D96B]">
                  Event Terms &amp; Conditions
                </p>
                <p className="whitespace-pre-line text-[#3E4D54] dark:text-[#E8E8DE]/80">
                  {quiz.termsAndConditions.trim()}
                </p>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-sm border border-rose-500/40 bg-rose-50 dark:border-rose-400/50 dark:bg-rose-950/50 p-3 text-rose-800 dark:text-rose-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}
          </div>

          <div className="space-y-4 border-t border-[#111B20]/12 dark:border-[#75838A]/25 bg-[#EAECE4] dark:bg-[#111B20] px-6 py-4">
            <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-[#111B20] dark:text-[#E8E8DE]">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
                disabled={submitting}
                className="mt-0.5 h-4 w-4 shrink-0 rounded-sm border-[#75838A] bg-white dark:bg-[#172329] accent-[#B9D96B]"
              />
              <span>{CONSENT_CHECKBOX_LABEL}</span>
            </label>

            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <p className="font-mono text-[10px] text-[#5A6870] dark:text-[#75838A]">
                {policyHash
                  ? `Integrity Proof Digest: ${policyHash.slice(0, 12)}…`
                  : 'Preparing consent verification digest...'}
              </p>
              <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onCancel}
                  className="min-h-[44px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/45 bg-white dark:bg-[#172329] px-4 text-xs font-semibold uppercase tracking-wider text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB] disabled:opacity-50"
                >
                  Cancel / Back
                </button>
                <button
                  type="submit"
                  disabled={!accepted || !policyHash || submitting}
                  className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {submitting ? 'Confirming Enrollment...' : 'Confirm Registration'}
                </button>
              </div>
            </div>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

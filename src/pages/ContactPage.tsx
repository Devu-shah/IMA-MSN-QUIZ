import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, CheckCircle2, Mail, Send, ShieldAlert } from 'lucide-react';
import { CONTACT_ISSUE_CATEGORIES, getContactCategoryLabel } from '../../shared/contact';
import type { ContactIssueCategory } from '../../shared/types';
import { useAuth } from '../context/AuthContext';
import type { AppRoute } from '../hooks/useRouter';
import { ApiError } from '../lib/api';
import { submitContactMessage } from '../services/contactService';

interface ContactPageProps {
  onNavigate: (route: AppRoute) => void;
}

export function ContactPage({ onNavigate }: ContactPageProps) {
  const { user, participantProfile } = useAuth();

  const [name, setName] = useState(user?.fullName ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [participantId, setParticipantId] = useState(
    participantProfile?.participantId ?? user?.participantId ?? ''
  );
  const [category, setCategory] = useState<ContactIssueCategory>('TECHNICAL_ISSUE');
  const [quizTitle, setQuizTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState(''); // Honeypot

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    id: string;
    category: ContactIssueCategory;
    subject: string;
  } | null>(null);

  useEffect(() => {
    if (user?.fullName && !name) setName(user.fullName);
    if (user?.email && !email) setEmail(user.email);
    const pid = participantProfile?.participantId ?? user?.participantId ?? '';
    if (pid && !participantId) setParticipantId(pid);
  }, [user, participantProfile, name, email, participantId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await submitContactMessage({
        name: name.trim(),
        email: email.trim(),
        category,
        subject: subject.trim(),
        message: message.trim(),
        quizTitle: quizTitle.trim() || undefined,
        participantId: participantId.trim() || undefined,
        website,
      });
      setConfirmation({ id: res.id, category, subject: subject.trim() });
      setSubject('');
      setMessage('');
      setQuizTitle('');
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Could not submit your inquiry right now. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'mt-1.5 w-full min-h-[44px] rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3.5 text-sm text-[#111B20] placeholder:text-[#5A6870] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/35 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:placeholder:text-[#93A0A6] dark:focus:border-[#66D6CB]';

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6 lg:px-8 space-y-10">
      {/* Header */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
        className="relative overflow-hidden rounded-sm border border-[#111B20]/15 bg-white p-6 sm:p-10 shadow-sm dark:border-[#75838A]/30 dark:bg-[#0C1317]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#0F766E] via-[#66D6CB] to-[#B9D96B]"
        />
        <div className="max-w-3xl space-y-3">
          <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
            Support &amp; Helpdesk
          </p>
          <h1 className="type-page-title text-[#111B20] dark:text-[#E8E8DE]">CONTACT US</h1>
          <p className="type-body text-[#3E4D54] dark:text-[#A6B1B6]">
            Select the category that best describes your question or issue. Every submission goes
            directly to the IMA MSN National Council 2026 Administrator Console for review.
          </p>
        </div>
      </motion.section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left column: Suggested issue categories */}
        <aside className="space-y-5 lg:col-span-5">
          <div className="space-y-2">
            <h2 className="type-card-title uppercase text-[#111B20] dark:text-[#E8E8DE]">
              SUGGESTED ISSUE CATEGORIES
            </h2>
            <p className="text-sm text-[#5A6870] dark:text-[#93A0A6]">
              Choose a category below to route your message accurately.
            </p>
          </div>

          <div className="space-y-2.5">
            {CONTACT_ISSUE_CATEGORIES.map((item) => {
              const selected = category === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setCategory(item.value)}
                  className={`w-full rounded-sm border p-4 text-left transition-colors ${
                    selected
                      ? 'border-[#0F766E] bg-[#0F766E]/8 dark:border-[#66D6CB] dark:bg-[#66D6CB]/10'
                      : 'border-[#111B20]/15 bg-white hover:border-[#0F766E]/50 dark:border-[#75838A]/30 dark:bg-[#172329] dark:hover:border-[#66D6CB]/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`text-sm font-semibold ${
                        selected
                          ? 'text-[#0F766E] dark:text-[#66D6CB]'
                          : 'text-[#111B20] dark:text-[#E8E8DE]'
                      }`}
                    >
                      {item.label}
                    </span>
                    {selected && (
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-[#0F766E] dark:text-[#66D6CB]"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#5A6870] dark:text-[#93A0A6]">
                    {item.description}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="rounded-sm border border-amber-500/35 bg-amber-50/70 p-4 text-xs leading-relaxed text-amber-950 dark:border-amber-400/30 dark:bg-amber-950/25 dark:text-amber-100">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">Removed from an active quiz for 3 violations?</p>
                <p>
                  For fastest reinstatement during a live quiz, use the Appeal button shown right on
                  your exam removal screen so the Quiz Master &amp; Admin can review it immediately.
                </p>
              </div>
            </div>
          </div>
        </aside>

        {/* Right column: Contact form */}
        <section className="lg:col-span-7">
          {confirmation ? (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-sm border border-[#3F6212]/40 bg-white p-8 shadow-sm space-y-5 dark:border-[#B9D96B]/40 dark:bg-[#172329]"
            >
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-sm bg-[#B9D96B]/25 text-[#3F6212] dark:text-[#B9D96B]">
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="space-y-2">
                <h2 className="type-card-title uppercase text-[#111B20] dark:text-[#E8E8DE]">
                  MESSAGE RECEIVED
                </h2>
                <p className="text-sm leading-relaxed text-[#3E4D54] dark:text-[#A6B1B6]">
                  Thank you for reaching out. Your inquiry regarding{' '}
                  <strong className="text-[#111B20] dark:text-[#E8E8DE]">
                    {getContactCategoryLabel(confirmation.category)}
                  </strong>{' '}
                  has been logged for review by the Administrator team.
                </p>
              </div>
              <div className="rounded-sm border border-[#111B20]/12 bg-[#F4F5EF] px-4 py-3 text-xs font-mono text-[#3E4D54] dark:border-[#75838A]/30 dark:bg-[#0C1317] dark:text-[#A6B1B6]">
                Reference ID: <strong className="text-[#111B20] dark:text-[#E8E8DE]">{confirmation.id}</strong>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => setConfirmation(null)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:bg-[#66D6CB] transition-colors"
                >
                  Send Another Message
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/')}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-[#111B20]/20 px-5 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:text-[#E8E8DE] dark:hover:border-[#66D6CB]"
                >
                  <span>Back to Home</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </motion.div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="rounded-sm border border-[#111B20]/15 bg-white p-6 sm:p-8 shadow-sm space-y-5 dark:border-[#75838A]/30 dark:bg-[#172329]"
            >
              <div className="flex items-center gap-2.5 border-b border-[#111B20]/12 pb-4 dark:border-[#75838A]/25">
                <Mail className="h-5 w-5 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                <div>
                  <h2 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                    Submit an Inquiry
                  </h2>
                  <p className="text-xs text-[#5A6870] dark:text-[#93A0A6]">
                    Fields marked with * are required.
                  </p>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-sm border border-rose-500/40 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:bg-rose-950/35 dark:text-rose-200"
                >
                  {error}
                </div>
              )}

              {/* Hidden honeypot against automated bots */}
              <div className="hidden" aria-hidden="true">
                <label htmlFor="contact-website">Website</label>
                <input
                  id="contact-website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                  Full Name *
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Dr. / Student Full Name"
                    className={inputClass}
                  />
                </label>

                <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                  Email Address *
                  <input
                    type="email"
                    required
                    maxLength={254}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className={inputClass}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                  Issue Category *
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ContactIssueCategory)}
                    className={inputClass}
                  >
                    {CONTACT_ISSUE_CATEGORIES.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                  Participant ID (optional)
                  <input
                    type="text"
                    maxLength={64}
                    value={participantId}
                    onChange={(e) => setParticipantId(e.target.value)}
                    placeholder="IMAMSN-2026-XXXXXX"
                    className={inputClass}
                  />
                </label>
              </div>

              <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                Related Quiz / Event Name (optional)
                <input
                  type="text"
                  maxLength={200}
                  value={quizTitle}
                  onChange={(e) => setQuizTitle(e.target.value)}
                  placeholder="e.g., National Council Preliminary Round"
                  className={inputClass}
                />
              </label>

              <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                Subject *
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={160}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Brief summary of your issue"
                  className={inputClass}
                />
              </label>

              <label className="block text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                Message *
                <textarea
                  required
                  minLength={10}
                  maxLength={3000}
                  rows={5}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe what happened, the device/browser you were using, and any relevant details..."
                  className={`${inputClass} py-3 min-h-[130px] resize-y`}
                />
                <span className="mt-1 block text-right font-mono text-[11px] font-normal text-[#5A6870] dark:text-[#93A0A6]">
                  {message.length}/3000
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-sm bg-[#B9D96B] px-6 text-sm font-bold text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-60 transition-colors sm:w-auto"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                {submitting ? 'Submitting...' : 'Submit Inquiry'}
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}

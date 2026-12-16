import React, { useMemo, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { parseAndValidateFlyerUrl } from '../../../shared/flyerUrl';
import type { PublicUser, QuizEvent, QuizStatus } from '../../../shared/types';
import { FlyerImage } from '../common/FlyerImage';

interface EventFormModalProps {
  initialQuiz: QuizEvent | null;
  quizMasters: PublicUser[];
  onClose: () => void;
  onSave: (payload: Record<string, unknown>, existingId?: string) => Promise<void>;
}

export function EventFormModal({
  initialQuiz,
  quizMasters,
  onClose,
  onSave,
}: EventFormModalProps) {
  const [title, setTitle] = useState(initialQuiz?.title ?? '');
  const [shortDescription, setShortDescription] = useState(initialQuiz?.shortDescription ?? '');
  const [detailedDescription, setDetailedDescription] = useState(
    initialQuiz?.detailedDescription ?? ''
  );
  const [organizingCommittee, setOrganizingCommittee] = useState(
    initialQuiz?.organizingCommittee ?? 'IMA MSN National Council 2026'
  );
  const [category, setCategory] = useState(initialQuiz?.category ?? 'Clinical Medicine');
  const [competitionScope, setCompetitionScope] = useState<QuizEvent['competitionScope']>(
    initialQuiz?.competitionScope ?? 'NATIONAL_COUNCIL'
  );
  const [eligibilityCriteria, setEligibilityCriteria] = useState(
    initialQuiz?.eligibilityCriteria ?? 'Undergraduate MBBS students from NMC-recognized colleges'
  );
  const [targetAudience, setTargetAudience] = useState(
    initialQuiz?.targetAudience ?? 'MBBS Students & Interns'
  );
  const [collegeRestrictions, setCollegeRestrictions] = useState(
    initialQuiz?.collegeRestrictions ?? 'All Indian Medical Colleges'
  );
  const [yearRestrictions, setYearRestrictions] = useState(
    initialQuiz?.yearRestrictions ?? 'All MBBS batches'
  );
  const [registrationOpensAt, setRegistrationOpensAt] = useState(
    initialQuiz?.registrationOpensAt ?? ''
  );
  const [registrationClosesAt, setRegistrationClosesAt] = useState(
    initialQuiz?.registrationClosesAt ?? ''
  );
  const [registrationOpen, setRegistrationOpen] = useState(
    initialQuiz?.registrationOpen ?? true
  );
  const [quizStartsAt, setQuizStartsAt] = useState(initialQuiz?.quizStartsAt ?? '');
  const [durationMinutes, setDurationMinutes] = useState(
    String(initialQuiz?.durationMinutes ?? 30)
  );
  const [participantCapacity, setParticipantCapacity] = useState(
    String(initialQuiz?.participantCapacity ?? 500)
  );
  const [contactName, setContactName] = useState(initialQuiz?.contactName ?? '');
  const [contactEmail, setContactEmail] = useState(initialQuiz?.contactEmail ?? '');
  const [contactPhone, setContactPhone] = useState(initialQuiz?.contactPhone ?? '');
  const [instructions, setInstructions] = useState(
    initialQuiz?.instructions ??
      'Ensure a stable internet connection. Maintain fullscreen throughout the examination and avoid switching tabs or windows.'
  );
  const [termsAndConditions, setTermsAndConditions] = useState(
    initialQuiz?.termsAndConditions ??
      'All examination scores are finalized by the IMA MSN National Council 2026 organizing committee after integrity review.'
  );
  const [flyerUrl, setFlyerUrl] = useState(initialQuiz?.flyer?.originalUrl ?? '');
  const [status, setStatus] = useState<QuizStatus>(initialQuiz?.status ?? 'DRAFT');
  const [assignedQuizMasterIds, setAssignedQuizMasterIds] = useState<string[]>(
    initialQuiz?.assignedQuizMasterIds ?? []
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedFlyer = useMemo(() => parseAndValidateFlyerUrl(flyerUrl), [flyerUrl]);

  const previewFlyerMetadata = useMemo(() => {
    if (!parsedFlyer.isValid || parsedFlyer.sourceType === 'NONE') return null;
    return {
      originalUrl: parsedFlyer.originalUrl,
      displayUrl: parsedFlyer.displayUrl,
      fallbackUrl: parsedFlyer.fallbackUrl,
      sourceType: parsedFlyer.sourceType,
      driveFileId: parsedFlyer.driveFileId,
      updatedAt: Date.now(),
      updatedBy: 'preview',
    };
  }, [parsedFlyer]);

  const toggleQuizMaster = (id: string) => {
    setAssignedQuizMasterIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent, overrideStatus?: QuizStatus) => {
    e.preventDefault();
    setError(null);

    if (title.trim().length < 3) {
      setError('Event title must be at least 3 characters.');
      return;
    }
    if (flyerUrl.trim() && !parsedFlyer.isValid) {
      setError(parsedFlyer.error ?? 'Invalid flyer URL.');
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          title,
          shortDescription,
          detailedDescription,
          organizingCommittee,
          category,
          competitionScope,
          eligibilityCriteria,
          targetAudience,
          collegeRestrictions,
          yearRestrictions,
          registrationOpensAt,
          registrationClosesAt,
          registrationOpen,
          quizStartsAt,
          durationMinutes: Number(durationMinutes) || 30,
          participantCapacity: Number(participantCapacity) || 500,
          contactName,
          contactEmail,
          contactPhone,
          instructions,
          termsAndConditions,
          flyerUrl: flyerUrl.trim(),
          removeFlyer: !flyerUrl.trim(),
          status: overrideStatus ?? status,
          assignedQuizMasterIds,
        },
        initialQuiz?.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save event.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-modal-title"
    >
      <div className="my-8 flex max-h-[90vh] w-full max-w-4xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 id="event-modal-title" className="font-display text-lg font-bold text-slate-900">
            {initialQuiz ? 'Edit Quiz Event' : 'Create Quiz Event'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close event form"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => handleSubmit(e)} className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
            >
              {error}
            </div>
          )}

          {/* Core Details */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="ev-title" className="block text-xs font-semibold text-slate-700">
                Event Title *
              </label>
              <input
                id="ev-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., IMA MSN National Council 2026 — Clinical Quiz Prelims"
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:border-teal-800 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ev-committee" className="block text-xs font-semibold text-slate-700">
                Organizing Committee
              </label>
              <input
                id="ev-committee"
                type="text"
                value={organizingCommittee}
                onChange={(e) => setOrganizingCommittee(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:border-teal-800 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ev-category" className="block text-xs font-semibold text-slate-700">
                  Category
                </label>
                <input
                  id="ev-category"
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:border-teal-800 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="ev-scope" className="block text-xs font-semibold text-slate-700">
                  Competition Level
                </label>
                <select
                  id="ev-scope"
                  value={competitionScope}
                  onChange={(e) =>
                    setCompetitionScope(e.target.value as QuizEvent['competitionScope'])
                  }
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-teal-800 focus:outline-none"
                >
                  <option value="NATIONAL_COUNCIL">National Council</option>
                  <option value="STATE_LEVEL">State Level</option>
                  <option value="INTERCOLLEGE">Intercollege</option>
                </select>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ev-short" className="block text-xs font-semibold text-slate-700">
                Short Description
              </label>
              <input
                id="ev-short"
                type="text"
                value={shortDescription}
                onChange={(e) => setShortDescription(e.target.value)}
                placeholder="One-line summary displayed on event discovery cards"
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm focus:border-teal-800 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ev-detailed" className="block text-xs font-semibold text-slate-700">
                Detailed Description
              </label>
              <textarea
                id="ev-detailed"
                rows={3}
                value={detailedDescription}
                onChange={(e) => setDetailedDescription(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm focus:border-teal-800 focus:outline-none"
              />
            </div>
          </section>

          {/* Dynamic Flyer Management */}
          <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Dynamic Event Flyer (External HTTPS or Google Drive Sharing Link)
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  Flyers remain externally hosted — never uploaded to Firebase Storage. Paste either
                  a publicly shared Google Drive URL or a direct HTTPS image URL.
                </p>
              </div>
              {flyerUrl && (
                <button
                  type="button"
                  onClick={() => setFlyerUrl('')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove Flyer
                </button>
              )}
            </div>

            <div>
              <label htmlFor="ev-flyer" className="block text-xs font-semibold text-slate-700">
                Flyer URL
              </label>
              <input
                id="ev-flyer"
                type="url"
                value={flyerUrl}
                onChange={(e) => setFlyerUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/<FILE_ID>/view?usp=sharing or https://.../flyer.jpg"
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs focus:border-teal-800 focus:outline-none"
              />
            </div>

            {flyerUrl.trim() && !parsedFlyer.isValid && (
              <p className="text-xs font-medium text-red-700">{parsedFlyer.error}</p>
            )}

            {parsedFlyer.isValid && parsedFlyer.sourceType !== 'NONE' && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 items-start">
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <FlyerImage
                    flyer={previewFlyerMetadata}
                    title={title || 'Flyer Preview'}
                    category={category}
                    className="aspect-[16/9]"
                  />
                </div>
                <div className="space-y-2 text-xs text-slate-600">
                  <p>
                    <span className="font-semibold text-slate-800">Source Type:</span>{' '}
                    {parsedFlyer.sourceType === 'GOOGLE_DRIVE'
                      ? 'Google Drive Link'
                      : 'External HTTPS Image'}
                  </p>
                  {parsedFlyer.driveFileId && (
                    <p>
                      <span className="font-semibold text-slate-800">Extracted File ID:</span>{' '}
                      <code className="font-mono text-slate-900">{parsedFlyer.driveFileId}</code>
                    </p>
                  )}
                  <p className="break-all">
                    <span className="font-semibold text-slate-800">Converted Display URL:</span>{' '}
                    <code className="font-mono text-[11px] text-slate-700">
                      {parsedFlyer.displayUrl}
                    </code>
                  </p>
                  {parsedFlyer.warnings.map((w, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-amber-900"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Eligibility, Schedule & Capacity */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ev-elig" className="block text-xs font-semibold text-slate-700">
                Eligibility Criteria
              </label>
              <input
                id="ev-elig"
                type="text"
                value={eligibilityCriteria}
                onChange={(e) => setEligibilityCriteria(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ev-audience" className="block text-xs font-semibold text-slate-700">
                Target Audience
              </label>
              <input
                id="ev-audience"
                type="text"
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ev-college-rest" className="block text-xs font-semibold text-slate-700">
                College Restrictions
              </label>
              <input
                id="ev-college-rest"
                type="text"
                value={collegeRestrictions}
                onChange={(e) => setCollegeRestrictions(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ev-year-rest" className="block text-xs font-semibold text-slate-700">
                Batch / Year Restrictions
              </label>
              <input
                id="ev-year-rest"
                type="text"
                value={yearRestrictions}
                onChange={(e) => setYearRestrictions(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ev-reg-open" className="block text-xs font-semibold text-slate-700">
                Registration Opens
              </label>
              <input
                id="ev-reg-open"
                type="datetime-local"
                value={registrationOpensAt}
                onChange={(e) => setRegistrationOpensAt(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ev-reg-close" className="block text-xs font-semibold text-slate-700">
                Registration Closes
              </label>
              <input
                id="ev-reg-close"
                type="datetime-local"
                value={registrationClosesAt}
                onChange={(e) => setRegistrationClosesAt(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ev-quiz-start" className="block text-xs font-semibold text-slate-700">
                Quiz Date &amp; Time
              </label>
              <input
                id="ev-quiz-start"
                type="datetime-local"
                value={quizStartsAt}
                onChange={(e) => setQuizStartsAt(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ev-duration" className="block text-xs font-semibold text-slate-700">
                  Duration (min)
                </label>
                <input
                  id="ev-duration"
                  type="number"
                  min={1}
                  max={360}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </div>
              <div>
                <label htmlFor="ev-capacity" className="block text-xs font-semibold text-slate-700">
                  Capacity
                </label>
                <input
                  id="ev-capacity"
                  type="number"
                  min={1}
                  max={50000}
                  value={participantCapacity}
                  onChange={(e) => setParticipantCapacity(e.target.value)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 font-mono text-sm"
                />
              </div>
            </div>
          </section>

          {/* Contact & Instructions */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="ev-cname" className="block text-xs font-semibold text-slate-700">
                Coordinator Name
              </label>
              <input
                id="ev-cname"
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ev-cemail" className="block text-xs font-semibold text-slate-700">
                Coordinator Email
              </label>
              <input
                id="ev-cemail"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ev-cphone" className="block text-xs font-semibold text-slate-700">
                Coordinator Phone
              </label>
              <input
                id="ev-cphone"
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="ev-inst" className="block text-xs font-semibold text-slate-700">
                Examination Instructions
              </label>
              <textarea
                id="ev-inst"
                rows={3}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="ev-terms" className="block text-xs font-semibold text-slate-700">
                Terms &amp; Conditions
              </label>
              <textarea
                id="ev-terms"
                rows={2}
                value={termsAndConditions}
                onChange={(e) => setTermsAndConditions(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
              />
            </div>
          </section>

          {/* Quiz Master Assignment & Registration Toggle */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-slate-200 pt-4">
            <div>
              <p className="text-xs font-semibold text-slate-700">Assign Quiz Masters</p>
              {quizMasters.length === 0 ? (
                <p className="mt-1.5 text-xs text-slate-500">
                  No Quiz Master accounts created yet. You can create and assign Quiz Masters after
                  saving this event.
                </p>
              ) : (
                <div className="mt-2 space-y-1.5 max-h-36 overflow-y-auto rounded-lg border border-slate-200 p-2.5">
                  {quizMasters.map((qm) => (
                    <label
                      key={qm.id}
                      className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer py-1"
                    >
                      <input
                        type="checkbox"
                        checked={assignedQuizMasterIds.includes(qm.id)}
                        onChange={() => toggleQuizMaster(qm.id)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-900"
                      />
                      <span className="font-medium">{qm.fullName}</span>
                      <span className="text-slate-500">({qm.email})</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="ev-status" className="block text-xs font-semibold text-slate-700">
                  Event Lifecycle Status
                </label>
                <select
                  id="ev-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as QuizStatus)}
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value="DRAFT">Draft (Hidden from participants)</option>
                  <option value="PREPARATION">Under Preparation</option>
                  <option value="PUBLISHED">Published (Visible to participants)</option>
                  <option value="READY">Ready</option>
                  <option value="ARCHIVED">Archived</option>
                </select>
              </div>
              <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={registrationOpen}
                  onChange={(e) => setRegistrationOpen(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-900"
                />
                Accepting participant registrations
              </label>
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={(e) => handleSubmit(e, 'DRAFT')}
              className="min-h-[42px] rounded-lg border border-slate-300 bg-slate-100 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-200 disabled:opacity-60"
            >
              Save as Draft
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] rounded-lg bg-teal-900 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {saving ? 'Saving...' : initialQuiz ? 'Save Changes' : 'Save Event'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

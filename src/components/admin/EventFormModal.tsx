import React, { useMemo, useState } from 'react';
import { AlertTriangle, Crop, Trash2, X } from 'lucide-react';
import { parseAndValidateFlyerUrl } from '../../../shared/flyerUrl';
import { SECURITY_MODE_PRESETS } from '../../../shared/integrity';
import { normalizePhotoCrop } from '../../../shared/photoCrop';
import type {
  ExaminationSecurityMode,
  PhotoCrop,
  PublicUser,
  QuizEvent,
  QuizStatus,
} from '../../../shared/types';
import { FlyerImage } from '../common/FlyerImage';
import { PhotoFrameCropper } from '../common/PhotoFrameCropper';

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
  const [flyerCrop, setFlyerCrop] = useState<PhotoCrop | undefined>(() =>
    normalizePhotoCrop(initialQuiz?.flyer?.crop)
  );
  const [flyerCropperOpen, setFlyerCropperOpen] = useState(false);
  const [status, setStatus] = useState<QuizStatus>(initialQuiz?.status ?? 'DRAFT');
  const [securityMode, setSecurityMode] = useState<ExaminationSecurityMode>(
    initialQuiz?.config.securityMode ?? initialQuiz?.config.integrityPolicy.securityMode ?? 'ENHANCED'
  );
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
      ...(flyerCrop ? { crop: flyerCrop } : {}),
      updatedAt: Date.now(),
      updatedBy: 'preview',
    };
  }, [parsedFlyer, flyerCrop]);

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
          flyerCrop: flyerUrl.trim() ? flyerCrop : undefined,
          removeFlyer: !flyerUrl.trim(),
          status: overrideStatus ?? status,
          securityMode,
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

  const labelClass =
    'block text-xs font-semibold text-[#5A6870] dark:text-[#A6B1B6]';
  const inputClass =
    'mt-1 w-full min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] px-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#93A0A6] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none';
  const textareaClass =
    'mt-1 w-full rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] p-3 text-sm text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#93A0A6] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/70 dark:bg-[#0C1317]/80 p-4 overflow-y-auto backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-modal-title"
    >
      <div className="my-8 flex max-h-[90vh] w-full max-w-4xl flex-col rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-white dark:bg-[#172329] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317] px-6 py-4">
          <h2
            id="event-modal-title"
            className="type-card-title text-[#111B20] dark:text-[#E8E8DE]"
          >
            {initialQuiz ? 'Edit quiz event' : 'Create quiz event'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close event form"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-sm text-[#5A6870] dark:text-[#93A0A6] hover:bg-white dark:hover:bg-[#172329] hover:text-[#111B20] dark:hover:text-[#E8E8DE]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => handleSubmit(e)} className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {error && (
            <div
              role="alert"
              className="rounded-sm border border-rose-500/40 bg-rose-50 dark:bg-rose-950/35 px-4 py-3 text-xs font-medium text-rose-800 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          {/* Core Details */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="ev-title" className={labelClass}>
                Event Title *
              </label>
              <input
                id="ev-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., IMA MSN National Council 2026 — Clinical Quiz Prelims"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="ev-committee" className={labelClass}>
                Organizing Committee
              </label>
              <input
                id="ev-committee"
                type="text"
                value={organizingCommittee}
                onChange={(e) => setOrganizingCommittee(e.target.value)}
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ev-category" className={labelClass}>
                  Category
                </label>
                <input
                  id="ev-category"
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="ev-scope" className={labelClass}>
                  Competition Level
                </label>
                <select
                  id="ev-scope"
                  value={competitionScope}
                  onChange={(e) =>
                    setCompetitionScope(e.target.value as QuizEvent['competitionScope'])
                  }
                  className={inputClass}
                >
                  <option value="NATIONAL_COUNCIL">National Council</option>
                  <option value="STATE_LEVEL">State Level</option>
                  <option value="INTERCOLLEGE">Intercollege</option>
                </select>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ev-short" className={labelClass}>
                Short Description
              </label>
              <input
                id="ev-short"
                type="text"
                value={shortDescription}
                onChange={(e) => setShortDescription(e.target.value)}
                placeholder="One-line summary displayed on event discovery cards"
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ev-detailed" className={labelClass}>
                Detailed Description
              </label>
              <textarea
                id="ev-detailed"
                rows={3}
                value={detailedDescription}
                onChange={(e) => setDetailedDescription(e.target.value)}
                className={textareaClass}
              />
            </div>
          </section>

          {/* Dynamic Flyer Management */}
          <section className="rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] p-4 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="type-sub-title text-[#111B20] dark:text-[#E8E8DE]">
                  Dynamic event flyer (External HTTPS or Google Drive link)
                </h3>
                <p className="mt-0.5 text-xs leading-relaxed text-[#5A6870] dark:text-[#93A0A6]">
                  Flyers remain externally hosted — never uploaded to Firebase Storage. Paste either
                  a publicly shared Google Drive URL or a direct HTTPS image URL.
                </p>
              </div>
              {flyerUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setFlyerUrl('');
                    setFlyerCrop(undefined);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-sm border border-rose-500/35 bg-white dark:bg-[#172329] px-3 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove flyer
                </button>
              )}
            </div>

            <div>
              <label htmlFor="ev-flyer" className={labelClass}>
                Flyer URL
              </label>
              <input
                id="ev-flyer"
                type="url"
                value={flyerUrl}
                onChange={(e) => {
                  const nextUrl = e.target.value;
                  if (nextUrl.trim() !== flyerUrl.trim()) {
                    setFlyerCrop(undefined);
                  }
                  setFlyerUrl(nextUrl);
                }}
                placeholder="https://drive.google.com/file/d/<FILE_ID>/view?usp=sharing or https://.../flyer.jpg"
                className="mt-1 w-full min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/35 bg-white dark:bg-[#172329] px-3 font-mono text-xs text-[#111B20] dark:text-[#E8E8DE] placeholder:text-[#5A6870] dark:placeholder:text-[#93A0A6] focus:border-[#0F766E] dark:focus:border-[#66D6CB] focus:outline-none"
              />
            </div>

            {flyerUrl.trim() && !parsedFlyer.isValid && (
              <p className="text-xs font-medium text-rose-700 dark:text-rose-400">{parsedFlyer.error}</p>
            )}

            {parsedFlyer.isValid && parsedFlyer.sourceType !== 'NONE' && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 items-start">
                <div className="space-y-2">
                  <div className="overflow-hidden rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#EAECE4] dark:bg-[#0C1317]">
                    <FlyerImage
                      flyer={previewFlyerMetadata}
                      title={title || 'Flyer Preview'}
                      category={category}
                      className="aspect-[16/9]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setFlyerCropperOpen(true)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-sm border border-[#0F766E]/45 bg-white px-3 text-xs font-semibold text-[#0F766E] hover:bg-[#0F766E] hover:text-white transition-colors dark:border-[#66D6CB]/45 dark:bg-[#172329] dark:text-[#66D6CB] dark:hover:bg-[#66D6CB] dark:hover:text-[#111B20]"
                  >
                    <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                    Adjust Frame / Crop (16:9)
                  </button>
                </div>
                <div className="space-y-2 text-xs text-[#3E4D54] dark:text-[#A6B1B6]">
                  <p>
                    <span className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">Source Type:</span>{' '}
                    {parsedFlyer.sourceType === 'GOOGLE_DRIVE'
                      ? 'Google Drive Link'
                      : 'External HTTPS Image'}
                  </p>
                  {parsedFlyer.driveFileId && (
                    <p>
                      <span className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">Extracted File ID:</span>{' '}
                      <code className="font-mono text-[#0F766E] dark:text-[#66D6CB]">
                        {parsedFlyer.driveFileId}
                      </code>
                    </p>
                  )}
                  <p className="break-all">
                    <span className="font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                      Converted Display URL:
                    </span>{' '}
                    <code className="font-mono text-[11px] text-[#3E4D54] dark:text-[#A6B1B6]">
                      {parsedFlyer.displayUrl}
                    </code>
                  </p>
                  {parsedFlyer.warnings.map((w, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded-sm border border-amber-500/40 bg-amber-50 dark:border-amber-400/35 dark:bg-amber-950/30 p-2.5 text-amber-900 dark:text-amber-200"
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
              <label htmlFor="ev-elig" className={labelClass}>
                Eligibility Criteria
              </label>
              <input
                id="ev-elig"
                type="text"
                value={eligibilityCriteria}
                onChange={(e) => setEligibilityCriteria(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ev-audience" className={labelClass}>
                Target Audience
              </label>
              <input
                id="ev-audience"
                type="text"
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ev-college-rest" className={labelClass}>
                College Restrictions
              </label>
              <input
                id="ev-college-rest"
                type="text"
                value={collegeRestrictions}
                onChange={(e) => setCollegeRestrictions(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ev-year-rest" className={labelClass}>
                Batch / Year Restrictions
              </label>
              <input
                id="ev-year-rest"
                type="text"
                value={yearRestrictions}
                onChange={(e) => setYearRestrictions(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ev-reg-open" className={labelClass}>
                Registration Opens
              </label>
              <input
                id="ev-reg-open"
                type="datetime-local"
                value={registrationOpensAt}
                onChange={(e) => setRegistrationOpensAt(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ev-reg-close" className={labelClass}>
                Registration Closes
              </label>
              <input
                id="ev-reg-close"
                type="datetime-local"
                value={registrationClosesAt}
                onChange={(e) => setRegistrationClosesAt(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ev-quiz-start" className={labelClass}>
                Quiz Date &amp; Time
              </label>
              <input
                id="ev-quiz-start"
                type="datetime-local"
                value={quizStartsAt}
                onChange={(e) => setQuizStartsAt(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ev-duration" className={labelClass}>
                  Duration (min)
                </label>
                <input
                  id="ev-duration"
                  type="number"
                  min={1}
                  max={360}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label htmlFor="ev-capacity" className={labelClass}>
                  Capacity
                </label>
                <input
                  id="ev-capacity"
                  type="number"
                  min={1}
                  max={50000}
                  value={participantCapacity}
                  onChange={(e) => setParticipantCapacity(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
          </section>

          {/* Contact & Instructions */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="ev-cname" className={labelClass}>
                Coordinator Name
              </label>
              <input
                id="ev-cname"
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ev-cemail" className={labelClass}>
                Coordinator Email
              </label>
              <input
                id="ev-cemail"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="ev-cphone" className={labelClass}>
                Coordinator Phone
              </label>
              <input
                id="ev-cphone"
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="ev-inst" className={labelClass}>
                Examination Instructions
              </label>
              <textarea
                id="ev-inst"
                rows={3}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                className={textareaClass}
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="ev-terms" className={labelClass}>
                Terms &amp; Conditions
              </label>
              <textarea
                id="ev-terms"
                rows={2}
                value={termsAndConditions}
                onChange={(e) => setTermsAndConditions(e.target.value)}
                className={textareaClass}
              />
            </div>
          </section>

          {/* Quiz Master Assignment & Registration Toggle */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-4">
            <div>
              <p className={labelClass}>Assign Quiz Masters</p>
              {quizMasters.length === 0 ? (
                <p className="mt-1.5 text-xs text-[#5A6870] dark:text-[#93A0A6]">
                  No Quiz Master accounts created yet. You can create and assign Quiz Masters after
                  saving this event.
                </p>
              ) : (
                <div className="mt-2 space-y-1.5 max-h-36 overflow-y-auto rounded-sm border border-[#111B20]/15 dark:border-[#75838A]/30 bg-[#F4F5EF] dark:bg-[#111B20] p-2.5">
                  {quizMasters.map((qm) => (
                    <label
                      key={qm.id}
                      className="flex items-center gap-2.5 text-xs text-[#111B20] dark:text-[#E8E8DE] cursor-pointer py-1"
                    >
                      <input
                        type="checkbox"
                        checked={assignedQuizMasterIds.includes(qm.id)}
                        onChange={() => toggleQuizMaster(qm.id)}
                        className="h-4 w-4 accent-[#B9D96B]"
                      />
                      <span className="font-medium">{qm.fullName}</span>
                      <span className="text-[#5A6870] dark:text-[#93A0A6]">({qm.email})</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="ev-status" className={labelClass}>
                  Event lifecycle status
                </label>
                <select
                  id="ev-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as QuizStatus)}
                  className={inputClass}
                >
                  <option value="DRAFT">Draft (Hidden from participants)</option>
                  <option value="PREPARATION">Under Preparation</option>
                  <option value="PUBLISHED">Published (Visible to participants)</option>
                  <option value="READY">Ready</option>
                  <option value="ARCHIVED">Archived</option>
                </select>
              </div>
              <label className="flex items-center gap-2.5 text-xs font-medium text-[#111B20] dark:text-[#E8E8DE] cursor-pointer">
                <input
                  type="checkbox"
                  checked={registrationOpen}
                  onChange={(e) => setRegistrationOpen(e.target.checked)}
                  className="h-4 w-4 accent-[#0F766E] dark:accent-[#66D6CB]"
                />
                Accepting participant registrations
              </label>

              <div>
                <p className={labelClass}>Examination security mode</p>
                <div className="mt-2 grid grid-cols-1 gap-2">
                  {(['STANDARD', 'ENHANCED', 'STRICT'] as ExaminationSecurityMode[]).map((modeKey) => {
                    const preset = SECURITY_MODE_PRESETS[modeKey];
                    const selected = securityMode === modeKey;
                    return (
                      <button
                        key={modeKey}
                        type="button"
                        onClick={() => setSecurityMode(modeKey)}
                        className={`rounded-sm border px-3 py-2 text-left transition-colors ${
                          selected
                            ? 'border-[#3F6212] dark:border-[#B9D96B] bg-[#B9D96B]/20 dark:bg-[#B9D96B]/10 text-[#111B20] dark:text-[#E8E8DE]'
                            : 'border-[#111B20]/15 dark:border-[#75838A]/35 bg-[#F4F5EF] dark:bg-[#111B20] text-[#3E4D54] dark:text-[#A6B1B6] hover:border-[#0F766E] dark:hover:border-[#66D6CB]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                            {preset.label}
                          </span>
                          {selected && (
                            <span className="text-[11px] font-semibold text-[#3F6212] dark:text-[#B9D96B]">
                              Selected
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-[#3E4D54] dark:text-[#A6B1B6]">
                          {preset.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#111B20]/12 dark:border-[#75838A]/25 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-sm font-semibold text-[#111B20] dark:text-[#E8E8DE] hover:border-[#0F766E] dark:hover:border-[#66D6CB]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={(e) => handleSubmit(e, 'DRAFT')}
              className="min-h-[42px] rounded-sm border border-[#111B20]/20 dark:border-[#75838A]/40 bg-[#F4F5EF] dark:bg-[#111B20] px-4 text-sm font-semibold text-[#3E4D54] dark:text-[#A6B1B6] hover:border-[#111B20] dark:hover:border-[#E8E8DE] hover:text-[#111B20] dark:hover:text-[#E8E8DE] disabled:opacity-60"
            >
              Save as draft
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] rounded-sm bg-[#B9D96B] px-5 text-sm font-semibold text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-60 transition-colors"
            >
              {saving ? 'Saving...' : initialQuiz ? 'Save changes' : 'Save event'}
            </button>
          </div>
        </form>
      </div>
      {flyerCropperOpen && parsedFlyer.isValid && parsedFlyer.displayUrl && (
        <PhotoFrameCropper
          imageUrl={parsedFlyer.displayUrl}
          fallbackImageUrl={parsedFlyer.fallbackUrl}
          aspectRatio={16 / 9}
          aspectLabel="16:9"
          title="Adjust Event Flyer Frame"
          subtitle="Drag and zoom to frame your flyer in the exact 16:9 card ratio used across the site."
          previewTitle={title || 'Examination Event'}
          previewSubtitle={category || 'Official Quiz'}
          initialCrop={flyerCrop}
          onApply={(nextCrop) => setFlyerCrop(nextCrop)}
          onClose={() => setFlyerCropperOpen(false)}
        />
      )}
    </div>
  );
}

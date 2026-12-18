import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, UserCheck, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';

interface ParticipantProfileModalProps {
  open: boolean;
  onClose: () => void;
}

export function ParticipantProfileModal({ open, onClose }: ParticipantProfileModalProps) {
  const { user, participantProfile, updateParticipantProfile } = useAuth();

  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [college, setCollege] = useState('');
  const [batchYear, setBatchYear] = useState('2023');
  const [stateUt, setStateUt] = useState('');
  const [studentId, setStudentId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSuccess(null);
    setFullName(participantProfile?.fullName || user?.fullName || '');
    setMobileNumber(participantProfile?.mobileNumber || '');
    setCollege(participantProfile?.college || '');
    setBatchYear(participantProfile?.batchYear || '2023');
    setStateUt(participantProfile?.state || '');
    setStudentId(participantProfile?.studentId || '');
  }, [open, participantProfile, user?.fullName]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open || !user || user.role !== 'PARTICIPANT') {
    return null;
  }

  const inputClass =
    'min-h-[44px] w-full rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-3 text-sm text-[#111B20] placeholder-[#5A6870] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/45 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:placeholder-[#75838A] dark:focus:border-[#66D6CB]';

  const labelClass =
    'block font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5A6870] dark:text-[#75838A] mb-1.5';

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      await updateParticipantProfile({
        fullName: fullName.trim(),
        mobileNumber: mobileNumber.trim(),
        college: college.trim(),
        batchYear: batchYear.trim(),
        state: stateUt.trim(),
        studentId: studentId.trim() || undefined,
      });
      setSuccess('Participant profile saved and synchronized across your session.');
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to save participant profile.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111B20]/60 dark:bg-[#090F12]/85 backdrop-blur-[2px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="participant-profile-modal-title"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="my-6 w-full max-w-xl rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] shadow-2xl dark:border-[#75838A]/45 dark:bg-[#172329] dark:text-[#E8E8DE]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#111B20]/15 bg-[#EAECE4] px-6 py-4 dark:border-[#75838A]/25 dark:bg-[#0C1317]">
          <div>
            <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#0F766E] dark:text-[#66D6CB]">
              <UserCheck className="h-3.5 w-3.5 text-[#3F6212] dark:text-[#B9D96B]" aria-hidden="true" />
              <span>Participant Verification &amp; Profile</span>
            </p>
            <h2
              id="participant-profile-modal-title"
              className="mt-1 font-display text-2xl font-extrabold uppercase text-[#111B20] dark:text-[#E8E8DE]"
            >
              Edit Participant Profile
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close participant profile modal"
            className="rounded-sm p-2 text-[#5A6870] hover:bg-[#111B20]/5 hover:text-[#111B20] dark:text-[#75838A] dark:hover:bg-[#111B20] dark:hover:text-[#E8E8DE]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-3.5 text-xs sm:grid-cols-2 dark:border-[#75838A]/30 dark:bg-[#111B20]">
            <div>
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A] block">
                Participant ID
              </span>
              <span className="font-mono font-bold text-[#0F766E] dark:text-[#66D6CB] tabular-nums">
                {participantProfile?.participantId ?? user.participantId ?? 'Pending assignment'}
              </span>
            </div>
            <div>
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#5A6870] dark:text-[#75838A] block">
                Account Email
              </span>
              <span className="font-medium text-[#111B20] dark:text-[#E8E8DE] truncate block">
                {user.email}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="profile-full-name" className={labelClass}>
                Full Name *
              </label>
              <input
                id="profile-full-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full name as on medical college ID"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="profile-mobile" className={labelClass}>
                Mobile Number *
              </label>
              <input
                id="profile-mobile"
                type="tel"
                required
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                placeholder="10-digit Mobile Number"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="profile-batch" className={labelClass}>
                Batch Year *
              </label>
              <input
                id="profile-batch"
                type="text"
                required
                value={batchYear}
                onChange={(e) => setBatchYear(e.target.value)}
                placeholder="Batch Year (e.g. 2023)"
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="profile-college" className={labelClass}>
                Medical College *
              </label>
              <input
                id="profile-college"
                type="text"
                required
                value={college}
                onChange={(e) => setCollege(e.target.value)}
                placeholder="Medical College Name"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="profile-state" className={labelClass}>
                State / UT *
              </label>
              <input
                id="profile-state"
                type="text"
                required
                value={stateUt}
                onChange={(e) => setStateUt(e.target.value)}
                placeholder="State / Union Territory"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="profile-msn-id" className={labelClass}>
                MSN ID (Optional)
              </label>
              <input
                id="profile-msn-id"
                type="text"
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                placeholder="MSN ID (Optional)"
                className={inputClass}
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-sm border border-rose-500/40 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:border-rose-400/50 dark:bg-rose-950/50 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          {success && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-sm border border-emerald-600/35 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900 dark:border-[#B9D96B]/50 dark:bg-[#111B20] dark:text-[#B9D96B]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{success}</span>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2.5 border-t border-[#111B20]/15 pt-4 sm:flex-row sm:justify-end dark:border-[#75838A]/25">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-[44px] rounded-sm border border-[#111B20]/25 bg-transparent px-4 text-xs font-semibold uppercase tracking-wider text-[#111B20] hover:bg-[#EAECE4] dark:border-[#75838A]/45 dark:text-[#E8E8DE] dark:hover:bg-[#111B20]"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] rounded-sm bg-[#B9D96B] px-5 text-xs font-extrabold uppercase tracking-wider text-[#111B20] hover:brightness-105 disabled:opacity-60 transition-all"
            >
              {saving ? 'Saving Profile...' : 'Save Profile'}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

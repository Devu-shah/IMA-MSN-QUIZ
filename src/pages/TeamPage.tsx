import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, RefreshCw, Users } from 'lucide-react';
import { groupTeamMembersBySection } from '../../shared/teamHierarchy';
import type { TeamMemberRecord } from '../../shared/types';
import type { AppRoute } from '../hooks/useRouter';
import { listTeamMembers } from '../services/teamService';
import { EmptyState } from '../components/common/EmptyState';

interface TeamPageProps {
  onNavigate: (route: AppRoute) => void;
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((p) => p && !/^(dr|prof|mr|ms|mrs)\.?$/i.test(p));
  if (parts.length === 0) return name.slice(0, 2).toUpperCase() || 'IM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function TeamMemberCard({ member, index }: { member: TeamMemberRecord; index: number }) {
  const [imgSrc, setImgSrc] = useState<string | null>(member.photoUrl ?? member.fallbackPhotoUrl ?? null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgSrc(member.photoUrl ?? member.fallbackPhotoUrl ?? null);
    setImgFailed(false);
  }, [member.photoUrl, member.fallbackPhotoUrl]);

  const showImage = Boolean(imgSrc) && !imgFailed;
  const accentBar =
    member.group === 'IMA'
      ? 'bg-[#0F766E] dark:bg-[#66D6CB]'
      : 'bg-[#3F6212] dark:bg-[#B9D96B]';

  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: Math.min(index * 0.04, 0.28), ease: [0.16, 1, 0.3, 1] }}
      className="group relative flex flex-col overflow-hidden rounded-sm border border-[#111B20]/15 bg-white shadow-sm transition-colors hover:border-[#0F766E]/45 dark:border-[#75838A]/30 dark:bg-[#172329] dark:hover:border-[#66D6CB]/50"
    >
      <div aria-hidden="true" className={`h-[3px] w-full ${accentBar}`} />

      <div className="relative aspect-[4/4] w-full overflow-hidden bg-[#EAECE4] dark:bg-[#0C1317]">
        {showImage ? (
          <img
            src={imgSrc ?? ''}
            alt={`${member.name} — ${member.designation}`}
            loading="lazy"
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => {
              if (member.fallbackPhotoUrl && imgSrc !== member.fallbackPhotoUrl) {
                setImgSrc(member.fallbackPhotoUrl);
              } else {
                setImgFailed(true);
              }
            }}
            className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#EAECE4] to-[#DCE2D8] dark:from-[#0C1317] dark:to-[#1B2B33]">
            <span className="font-display text-4xl font-semibold tracking-wide text-[#0F766E]/80 dark:text-[#66D6CB]/80">
              {getInitials(member.name)}
            </span>
          </div>
        )}
        {/* Transparent overlay shields image from casual right-click/long-press saves */}
        <div aria-hidden="true" className="absolute inset-0 bg-transparent" />
      </div>

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <h3 className="font-display text-lg font-semibold leading-snug text-[#111B20] dark:text-[#E8E8DE]">
          {member.name}
        </h3>
        <p className="mt-1 text-sm font-semibold text-[#0F766E] dark:text-[#66D6CB]">
          {member.designation}
        </p>

        {(member.college || member.state) && (
          <p className="mt-2 text-xs font-medium text-[#5A6870] dark:text-[#93A0A6]">
            {[member.college, member.state].filter(Boolean).join(' · ')}
          </p>
        )}

        {member.bio && (
          <p className="mt-3 text-sm leading-relaxed text-[#3E4D54] dark:text-[#A6B1B6]">
            {member.bio}
          </p>
        )}
      </div>
    </motion.article>
  );
}

export function TeamPage({ onNavigate }: TeamPageProps) {
  const [members, setMembers] = useState<TeamMemberRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTeam = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const data = await listTeamMembers({ forceRefresh });
      setMembers(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the team directory right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTeam(false);
  }, []);

  const imaMembers = members.filter((m) => m.group === 'IMA');
  const msnMembers = members.filter((m) => m.group === 'IMA_MSN');
  const imaSections = groupTeamMembersBySection(imaMembers);
  const msnSections = groupTeamMembersBySection(msnMembers);

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6 lg:px-8 space-y-12">
      {/* Page Header */}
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
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl space-y-3">
            <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
              National Council 2026 Leadership
            </p>
            <h1 className="type-page-title text-[#111B20] dark:text-[#E8E8DE]">
              IMA &amp; IMA MSN TEAM
            </h1>
            <p className="type-body text-[#3E4D54] dark:text-[#A6B1B6]">
              Meet the office bearers, mentors, and student leaders steering the Indian Medical
              Association and its Medical Students Network for the National Council 2026 Quiz &amp;
              Examination Platform.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void loadTeam(true)}
              disabled={loading}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-sm border border-[#111B20]/20 bg-[#F4F5EF] px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] hover:text-[#0F766E] transition-colors disabled:opacity-60 dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE] dark:hover:border-[#66D6CB] dark:hover:text-[#66D6CB]"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/contact')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:bg-[#66D6CB] transition-colors"
            >
              <span>Contact Us</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </motion.section>

      {error && (
        <div
          role="alert"
          className="rounded-sm border border-rose-500/40 bg-rose-50 px-5 py-4 text-sm font-medium text-rose-800 dark:bg-rose-950/35 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {loading && members.length === 0 ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="h-[340px] rounded-sm border border-[#111B20]/10 bg-white skeleton-shimmer dark:border-[#75838A]/20 dark:bg-[#172329]"
            />
          ))}
        </div>
      ) : members.length === 0 ? (
        <EmptyState
          title="TEAM DIRECTORY COMING SOON"
          description="Administrators are currently updating the official IMA and IMA MSN leadership roster. Please check back shortly."
          actionLabel="Contact the Organizers"
          onAction={() => onNavigate('/contact')}
        />
      ) : (
        <div className="space-y-14">
          {imaMembers.length > 0 && (
            <section className="space-y-8" aria-labelledby="ima-team-heading">
              <div className="flex items-end justify-between border-b border-[#111B20]/15 pb-3 dark:border-[#75838A]/30">
                <div className="space-y-1">
                  <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
                    Parent Body Leadership
                  </p>
                  <h2 id="ima-team-heading" className="type-section-title text-[#111B20] dark:text-[#E8E8DE]">
                    INDIAN MEDICAL ASSOCIATION (IMA)
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5A6870] dark:text-[#93A0A6]">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  {imaMembers.length} {imaMembers.length === 1 ? 'member' : 'members'}
                </span>
              </div>

              <div className="space-y-9">
                {imaSections.map((section) => (
                  <div key={section.title} className="space-y-4">
                    <h3 className="text-xs font-bold tracking-[0.12em] text-[#0F766E] dark:text-[#66D6CB]">
                      {section.title}
                    </h3>
                    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {section.members.map((member, index) => (
                        <TeamMemberCard key={member.id} member={member} index={index} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {msnMembers.length > 0 && (
            <section className="space-y-8" aria-labelledby="msn-team-heading">
              <div className="flex items-end justify-between border-b border-[#111B20]/15 pb-3 dark:border-[#75838A]/30">
                <div className="space-y-1">
                  <p className="type-eyebrow text-[#3F6212] dark:text-[#B9D96B]">
                    National Student Wing
                  </p>
                  <h2 id="msn-team-heading" className="type-section-title text-[#111B20] dark:text-[#E8E8DE]">
                    IMA MEDICAL STUDENTS NETWORK (MSN)
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5A6870] dark:text-[#93A0A6]">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  {msnMembers.length} {msnMembers.length === 1 ? 'member' : 'members'}
                </span>
              </div>

              <div className="space-y-9">
                {msnSections.map((section) => (
                  <div key={section.title} className="space-y-4">
                    <h3 className="text-xs font-bold tracking-[0.12em] text-[#3F6212] dark:text-[#B9D96B]">
                      {section.title}
                    </h3>
                    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {section.members.map((member, index) => (
                        <TeamMemberCard key={member.id} member={member} index={index} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </main>
  );
}

import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, RefreshCw, Users } from 'lucide-react';
import { TEAM_COMMITTEE_LEVELS, groupTeamMembersBySection } from '../../shared/teamHierarchy';
import type { TeamGroup, TeamMemberRecord } from '../../shared/types';
import type { AppRoute } from '../hooks/useRouter';
import { listTeamMembers } from '../services/teamService';
import { EmptyState } from '../components/common/EmptyState';

interface TeamPageProps {
  onNavigate: (route: AppRoute) => void;
}

const LEVEL_ACCENTS: Record<
  TeamGroup,
  { bar: string; eyebrow: string; sectionLabel: string }
> = {
  IMA: {
    bar: 'bg-[#0F766E] dark:bg-[#66D6CB]',
    eyebrow: 'text-[#0F766E] dark:text-[#66D6CB]',
    sectionLabel: 'text-[#0F766E] dark:text-[#66D6CB]',
  },
  IMA_MSN_STANDING: {
    bar: 'bg-[#3F6212] dark:bg-[#B9D96B]',
    eyebrow: 'text-[#3F6212] dark:text-[#B9D96B]',
    sectionLabel: 'text-[#3F6212] dark:text-[#B9D96B]',
  },
  IMA_MSN: {
    bar: 'bg-[#475569] dark:bg-[#93A0A6]',
    eyebrow: 'text-[#475569] dark:text-[#93A0A6]',
    sectionLabel: 'text-[#475569] dark:text-[#93A0A6]',
  },
};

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
  const accent = LEVEL_ACCENTS[member.group] ?? LEVEL_ACCENTS.IMA_MSN;

  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: Math.min(index * 0.04, 0.28), ease: [0.16, 1, 0.3, 1] }}
      className="group relative flex flex-col overflow-hidden rounded-sm border border-[#111B20]/15 bg-white shadow-sm transition-colors hover:border-[#0F766E]/45 dark:border-[#75838A]/30 dark:bg-[#172329] dark:hover:border-[#66D6CB]/50"
    >
      <div aria-hidden="true" className={`h-[3px] w-full ${accent.bar}`} />

      {/* Compact horizontal portrait card on mobile; balanced vertical card on tablet/desktop */}
      <div className="flex flex-1 flex-row sm:flex-col">
        <div className="relative h-28 w-24 shrink-0 overflow-hidden bg-[#EAECE4] sm:h-auto sm:w-full sm:aspect-square sm:max-h-60 dark:bg-[#0C1317]">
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
              <span className="font-display text-2xl font-semibold tracking-wide text-[#0F766E]/80 sm:text-4xl dark:text-[#66D6CB]/80">
                {getInitials(member.name)}
              </span>
            </div>
          )}
          {/* Transparent overlay shields image from casual right-click/long-press saves */}
          <div aria-hidden="true" className="absolute inset-0 bg-transparent" />
        </div>

        <div className="flex min-w-0 flex-1 flex-col justify-center p-3.5 sm:justify-start sm:p-5">
          <h3 className="font-display text-base font-semibold leading-snug text-[#111B20] sm:text-lg dark:text-[#E8E8DE]">
            {member.name}
          </h3>
          <p className="mt-0.5 text-xs font-semibold text-[#0F766E] sm:mt-1 sm:text-sm dark:text-[#66D6CB]">
            {member.designation}
          </p>

          {(member.college || member.state) && (
            <p className="mt-1.5 text-[11px] font-medium text-[#5A6870] sm:mt-2 sm:text-xs dark:text-[#93A0A6]">
              {[member.college, member.state].filter(Boolean).join(' · ')}
            </p>
          )}

          {member.bio && (
            <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[#3E4D54] sm:mt-3 sm:line-clamp-none sm:text-sm dark:text-[#A6B1B6]">
              {member.bio}
            </p>
          )}
        </div>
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

  const committeeSections = TEAM_COMMITTEE_LEVELS.map((level) => {
    const levelMembers = members.filter((m) => m.group === level.group);
    return {
      level,
      members: levelMembers,
      sections: groupTeamMembersBySection(levelMembers),
    };
  }).filter((entry) => entry.members.length > 0);

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 sm:py-10 lg:px-8 space-y-10 sm:space-y-12">
      {/* Page Header */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
        className="relative overflow-hidden rounded-sm border border-[#111B20]/15 bg-white p-5 sm:p-10 shadow-sm dark:border-[#75838A]/30 dark:bg-[#0C1317]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#0F766E] via-[#66D6CB] to-[#B9D96B]"
        />
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl space-y-3">
            <p className="type-eyebrow text-[#0F766E] dark:text-[#66D6CB]">
              National Council 2026 Leadership
            </p>
            <h1 className="type-page-title text-[#111B20] dark:text-[#E8E8DE]">
              IMA &amp; IMA MSN TEAM
            </h1>
            <p className="type-body text-[#3E4D54] dark:text-[#A6B1B6]">
              Meet the office bearers across IMA HQs, the IMA MSN Standing Committee, and the IMA
              MSN National Council steering the 2026 Quiz &amp; Examination Platform.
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
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 rounded-sm border border-[#111B20]/10 bg-white skeleton-shimmer sm:h-[320px] dark:border-[#75838A]/20 dark:bg-[#172329]"
            />
          ))}
        </div>
      ) : committeeSections.length === 0 ? (
        <EmptyState
          title="TEAM DIRECTORY COMING SOON"
          description="Administrators are currently updating the official IMA HQs, Standing Committee, and National Council roster. Please check back shortly."
          actionLabel="Contact the Organizers"
          onAction={() => onNavigate('/contact')}
        />
      ) : (
        <div className="space-y-12 sm:space-y-14">
          {committeeSections.map(({ level, members: levelMembers, sections }) => {
            const accent = LEVEL_ACCENTS[level.group];
            return (
              <section
                key={level.group}
                className="space-y-6 sm:space-y-8"
                aria-labelledby={`team-level-${level.group}`}
              >
                <div className="flex items-end justify-between gap-4 border-b border-[#111B20]/15 pb-3 dark:border-[#75838A]/30">
                  <div className="space-y-1">
                    <p className={`type-eyebrow ${accent.eyebrow}`}>{level.eyebrow}</p>
                    <h2
                      id={`team-level-${level.group}`}
                      className="type-section-title uppercase text-[#111B20] dark:text-[#E8E8DE]"
                    >
                      {level.title.toUpperCase()}
                    </h2>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[#5A6870] dark:text-[#93A0A6]">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    {levelMembers.length} {levelMembers.length === 1 ? 'member' : 'members'}
                  </span>
                </div>

                <div className="space-y-8">
                  {sections.map((section) => (
                    <div key={section.title} className="space-y-3.5 sm:space-y-4">
                      <h3 className={`text-xs font-bold tracking-[0.12em] ${accent.sectionLabel}`}>
                        {section.title}
                      </h3>
                      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3 xl:grid-cols-4">
                        {section.members.map((member, index) => (
                          <TeamMemberCard key={member.id} member={member} index={index} />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}

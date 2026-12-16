// ============================================================================
// INITIAL DATABASE USER SEEDING & SUPER ADMIN GOVERNANCE
// Ensures the dedicated "quizzes" database always contains the configured
// Super Admin, Quiz Master, and Participant accounts idempotently on startup.
// ============================================================================

import type { ParticipantProfile, UserRecord } from '../shared/types';
import { hashPassword } from './auth';
import type { PlatformRepository } from './db/repository';

export const SUPER_ADMIN_EMAIL = 'devanshshah768@gmail.com';

export function isSuperAdminEmail(email: string): boolean {
  return email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export async function ensureInitialPlatformUsers(repo: PlatformRepository): Promise<void> {
  const now = Date.now();

  // 1. Super Admin — devanshshah768@gmail.com (complete database control)
  const existingAdmin = await repo.getUserByEmail(SUPER_ADMIN_EMAIL);
  if (!existingAdmin) {
    const { hash, salt } = hashPassword('Devansh@123');
    const superAdmin: UserRecord = {
      id: 'usr_super_admin_devansh',
      email: SUPER_ADMIN_EMAIL,
      fullName: 'Devansh Shah',
      role: 'ADMIN',
      passwordHash: hash,
      passwordSalt: salt,
      organization: 'IMA MSN National Council 2026',
      designation: 'Super Administrator',
      createdAt: now,
      updatedAt: now,
      isActive: true,
      isBanned: false,
      bannedAt: null,
      bannedBy: null,
      isSuperAdmin: true,
    };
    await repo.saveUser(superAdmin);
  } else if (
    existingAdmin.role !== 'ADMIN' ||
    !existingAdmin.isActive ||
    existingAdmin.isBanned ||
    !existingAdmin.isSuperAdmin
  ) {
    // Guarantee devanshshah768@gmail.com always retains unrestricted Admin control
    await repo.saveUser({
      ...existingAdmin,
      role: 'ADMIN',
      isActive: true,
      isBanned: false,
      banReason: undefined,
      bannedAt: null,
      bannedBy: null,
      isSuperAdmin: true,
      updatedAt: now,
    });
  }

  // 2. Quiz Master — quizzer@msn.com
  const existingQm = await repo.getUserByEmail('quizzer@msn.com');
  if (!existingQm) {
    const { hash, salt } = hashPassword('Quizzer@123');
    const qmUser: UserRecord = {
      id: 'qm_official_quizzer',
      email: 'quizzer@msn.com',
      fullName: 'MSN Official Quiz Master',
      role: 'QUIZ_MASTER',
      passwordHash: hash,
      passwordSalt: salt,
      organization: 'IMA MSN National Council 2026',
      designation: 'National Quiz Master',
      createdAt: now,
      updatedAt: now,
      isActive: true,
      isBanned: false,
      bannedAt: null,
      bannedBy: null,
    };
    await repo.saveUser(qmUser);
  }

  // 3. Participant — participant@msn.com
  const existingParticipant = await repo.getUserByEmail('participant@msn.com');
  if (!existingParticipant) {
    const { hash, salt } = hashPassword('Participant@123');
    const participantUserId = 'part_official_msn';
    const participantCode = 'IMAMSN-2026-100001';

    const participantUser: UserRecord = {
      id: participantUserId,
      email: 'participant@msn.com',
      fullName: 'MSN Registered Participant',
      role: 'PARTICIPANT',
      passwordHash: hash,
      passwordSalt: salt,
      organization: 'IMA Medical Students Network',
      participantId: participantCode,
      createdAt: now,
      updatedAt: now,
      isActive: true,
      isBanned: false,
      bannedAt: null,
      bannedBy: null,
    };

    const participantProfile: ParticipantProfile = {
      id: participantUserId,
      participantId: participantCode,
      fullName: 'MSN Registered Participant',
      email: 'participant@msn.com',
      mobileNumber: '9876543210',
      college: 'IMA Medical Students Network',
      batchYear: '2023',
      state: 'Maharashtra',
      studentId: 'MSN-2026-001',
      phoneVerified: false,
      createdAt: now,
      updatedAt: now,
    };

    await repo.saveUser(participantUser);
    await repo.saveParticipant(participantProfile);
  } else {
    const existingProfile = await repo.getParticipantById(existingParticipant.id);
    if (!existingProfile && existingParticipant.role === 'PARTICIPANT') {
      const code = existingParticipant.participantId || 'IMAMSN-2026-100001';
      await repo.saveParticipant({
        id: existingParticipant.id,
        participantId: code,
        fullName: existingParticipant.fullName,
        email: existingParticipant.email,
        mobileNumber: '9876543210',
        college: existingParticipant.organization || 'IMA Medical Students Network',
        batchYear: '2023',
        state: 'Maharashtra',
        studentId: 'MSN-2026-001',
        phoneVerified: false,
        createdAt: existingParticipant.createdAt,
        updatedAt: now,
      });
    }
  }
}

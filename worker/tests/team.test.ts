import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import {
  applyDragDeltaToCrop,
  computeCoverSlack,
  getPhotoCropStyle,
  normalizePhotoCrop,
} from '../../shared/photoCrop';
import { getTeamHierarchyRank, groupTeamMembersBySection, sortTeamMembersByHierarchy } from '../../shared/teamHierarchy';
import type { TeamMemberRecord, UserRecord } from '../../shared/types';
import { bytesToBase64Url } from '../src/auth/firebaseAuth';
import { createWorkerFetchHandler } from '../src/router';
import type { WorkerEnv } from '../src/types';
import { MockFirestoreStore } from './mockStore';

const PROJECT_ID = 'ima-msn-national';
const DATABASE_ID = 'ai-studio-imamsnnationalco-8676cee7-b2d6-4360-a0ce-bbae1ccf5204';
const ENV: WorkerEnv = {
  FIREBASE_PROJECT_ID: PROJECT_ID,
  FIREBASE_DATABASE_ID: DATABASE_ID,
  ALLOWED_ORIGINS: 'https://ima-msn-national.web.app',
};

async function createRsaPair() {
  return webcrypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
}

async function mintToken(privateKey: CryptoKey, uid: string, email: string, nowSec: number) {
  const enc = new TextEncoder();
  const h = bytesToBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k1' })));
  const p = bytesToBase64Url(
    enc.encode(
      JSON.stringify({
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        aud: PROJECT_ID,
        sub: uid,
        email,
        email_verified: true,
        auth_time: nowSec - 10,
        iat: nowSec - 10,
        exp: nowSec + 3600,
      })
    )
  );
  const sig = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, enc.encode(`${h}.${p}`));
  return `${h}.${p}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

test('sortTeamMembersByHierarchy orders IMA office bearers accurately', () => {
  const sample: TeamMemberRecord[] = [
    {
      id: 'm1',
      name: 'Dr. Joint Sec B',
      designation: 'Hony. Joint Secretary',
      group: 'IMA',
      orderIndex: 2,
      updatedBy: 'Admin',
      updatedAt: 1,
      createdAt: 1,
    },
    {
      id: 'm2',
      name: 'Dr. Asst Sec',
      designation: 'Hony. Assistant Secretary',
      group: 'IMA',
      orderIndex: 0,
      updatedBy: 'Admin',
      updatedAt: 1,
      createdAt: 1,
    },
    {
      id: 'm3',
      name: 'Dr. VP',
      designation: 'National Vice President',
      group: 'IMA',
      orderIndex: 0,
      updatedBy: 'Admin',
      updatedAt: 1,
      createdAt: 1,
    },
    {
      id: 'm4',
      name: 'Dr. Sec Gen',
      designation: 'Hony. Secretary General',
      group: 'IMA',
      orderIndex: 0,
      updatedBy: 'Admin',
      updatedAt: 1,
      createdAt: 1,
    },
    {
      id: 'm5',
      name: 'Dr. Finance',
      designation: 'Hony. Finance Secretary',
      group: 'IMA',
      orderIndex: 0,
      updatedBy: 'Admin',
      updatedAt: 1,
      createdAt: 1,
    },
    {
      id: 'm6',
      name: 'Dr. President',
      designation: 'National President',
      group: 'IMA',
      orderIndex: 99,
      updatedBy: 'Admin',
      updatedAt: 1,
      createdAt: 1,
    },
    {
      id: 'm7',
      name: 'Dr. Joint Sec A',
      designation: 'Hony. Joint Secretary',
      group: 'IMA',
      orderIndex: 1,
      updatedBy: 'Admin',
      updatedAt: 1,
      createdAt: 1,
    },
    {
      id: 'm8',
      name: 'Dr. Past Pres',
      designation: 'Immediate Past National President',
      group: 'IMA',
      orderIndex: 0,
      updatedBy: 'Admin',
      updatedAt: 1,
      createdAt: 1,
    },
    {
      id: 'm9',
      name: 'Dr. Pres Elect',
      designation: 'National President-Elect',
      group: 'IMA',
      orderIndex: 0,
      updatedBy: 'Admin',
      updatedAt: 1,
      createdAt: 1,
    },
  ];

  const sorted = sortTeamMembersByHierarchy(sample);
  assert.deepEqual(
    sorted.map((m) => m.id),
    ['m6', 'm8', 'm9', 'm3', 'm4', 'm5', 'm7', 'm1', 'm2']
  );

  // Specific multi-word titles must not be misclassified by generic substrings
  assert.ok(getTeamHierarchyRank('Immediate Past President') > getTeamHierarchyRank('National President'));
  assert.ok(getTeamHierarchyRank('National Vice President') > getTeamHierarchyRank('National President-Elect'));
  assert.ok(getTeamHierarchyRank('Hony. Joint Finance Secretary') > getTeamHierarchyRank('Hony. Joint Secretary'));

  const sections = groupTeamMembersBySection(sorted);
  assert.equal(sections[0].title, 'PRESIDENT & EXECUTIVE LEADERSHIP');
  assert.equal(sections[1].title, 'SECRETARIAT & FINANCE');
});

test('GET /api/team is publicly readable without login and Admin team routes enforce RBAC & photo URL validation', async () => {
  const now = 1_750_000_000_000;
  const nowSec = Math.floor(now / 1000);
  const store = new MockFirestoreStore();
  const keys = await createRsaPair();

  const adminUser: UserRecord = {
    id: 'uid_admin',
    uid: 'uid_admin',
    email: 'admin@imamsn.org',
    fullName: 'National Admin',
    role: 'ADMIN',
    passwordHash: 'h',
    passwordSalt: 's',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  const studentUser: UserRecord = {
    id: 'uid_student',
    uid: 'uid_student',
    email: 'student@med.edu',
    fullName: 'Student Member',
    role: 'PARTICIPANT',
    passwordHash: 'h',
    passwordSalt: 's',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  store.seedDoc('users/uid_admin', adminUser as unknown as Record<string, unknown>);
  store.seedDoc('users/uid_student', studentUser as unknown as Record<string, unknown>);

  const adminToken = await mintToken(keys.privateKey, 'uid_admin', adminUser.email, nowSec);
  const studentToken = await mintToken(keys.privateKey, 'uid_student', studentUser.email, nowSec);

  const handler = createWorkerFetchHandler({
    storeFactory: () => store,
    resolvePublicKey: async () => keys.publicKey,
    nowFn: () => now,
  });

  // 1) Unauthenticated visitor can read empty public team directory
  const emptyRes = await handler(
    new Request('https://worker.example/api/team', {
      method: 'GET',
      headers: { Origin: 'https://ima-msn-national.web.app' },
    }),
    ENV
  );
  assert.equal(emptyRes.status, 200);
  assert.equal(emptyRes.headers.get('Cache-Control'), 'public, max-age=120, s-maxage=300');
  assert.deepEqual(await emptyRes.json(), { members: [] });

  // 2) Unauthenticated / participant writes are blocked
  const unauthSave = await handler(
    new Request('https://worker.example/api/admin/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Hacker', designation: 'President', group: 'IMA' }),
    }),
    ENV
  );
  assert.equal(unauthSave.status, 401);

  const studentSave = await handler(
    new Request('https://worker.example/api/admin/team', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Student', designation: 'President', group: 'IMA' }),
    }),
    ENV
  );
  assert.equal(studentSave.status, 403);

  // 3) Admin rejects unsafe photo URL
  const badPhotoRes = await handler(
    new Request('https://worker.example/api/admin/team', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Dr. Test',
        designation: 'National President',
        group: 'IMA',
        photoUrl: 'javascript:alert(1)',
      }),
    }),
    ENV
  );
  assert.equal(badPhotoRes.status, 400);

  // 4) Admin adds Joint Secretary, President, and Vice President out of order
  const save = async (payload: Record<string, unknown>) =>
    handler(
      new Request('https://worker.example/api/admin/team', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }),
      ENV
    );

  assert.equal(
    (await save({ name: 'Dr. Jt Sec', designation: 'Hony. Joint Secretary', group: 'IMA' })).status,
    200
  );
  const badCropRes = await save({
    name: 'Dr. Bad Crop',
    designation: 'National President',
    group: 'IMA',
    photoUrl: 'https://example.org/president.jpg',
    photoCrop: { x: 'left', y: 10, zoom: 1 },
  });
  assert.equal(badCropRes.status, 400);

  const presRes = await save({
    name: 'Dr. Pres',
    designation: 'National President',
    group: 'IMA',
    photoUrl: 'https://example.org/president.jpg',
    photoCrop: { x: 42.5, y: 12.25, zoom: 1.4 },
    state: 'Gujarat',
  });
  assert.equal(presRes.status, 200);
  const presBody = (await presRes.json()) as { member: TeamMemberRecord };
  assert.equal(presBody.member.photoUrl, 'https://example.org/president.jpg');
  assert.deepEqual(presBody.member.photoCrop, { x: 42.5, y: 12.3, zoom: 1.4 });

  assert.equal(
    (await save({ name: 'Dr. VP', designation: 'National Vice President', group: 'IMA' })).status,
    200
  );
  assert.equal(
    (await save({ name: 'Dr. Council Sec', designation: 'National Secretary', group: 'IMA_MSN' })).status,
    200
  );
  assert.equal(
    (await save({ name: 'Dr. Standing Chair', designation: 'Chairman', group: 'IMA_MSN_STANDING' })).status,
    200
  );
  assert.equal(
    (await save({ name: 'Dev Lead', designation: 'Lead Full-Stack Developer', group: 'DEVELOPER' })).status,
    200
  );

  // 5) Unauthenticated GET /api/team returns members in decreasing hierarchy order
  //    (Developer -> IMA HQs -> IMA MSN Standing Committee -> IMA MSN National Council)
  //    and never exposes internal updatedBy metadata.
  const listRes = await handler(new Request('https://worker.example/api/team', { method: 'GET' }), ENV);
  assert.equal(listRes.status, 200);
  const listBody = (await listRes.json()) as { members: Array<TeamMemberRecord & { updatedBy?: string }> };
  assert.deepEqual(
    listBody.members.map((m) => m.name),
    ['Dev Lead', 'Dr. Pres', 'Dr. VP', 'Dr. Jt Sec', 'Dr. Standing Chair', 'Dr. Council Sec']
  );
  for (const member of listBody.members) {
    assert.equal('updatedBy' in member, false, 'public team projection must omit updatedBy');
  }
  const publicPres = listBody.members.find((m) => m.name === 'Dr. Pres');
  assert.deepEqual(publicPres?.photoCrop, { x: 42.5, y: 12.3, zoom: 1.4 });

  // 5b) Reordering within a committee assigns dynamic 1..N orderIndex and overrides title ranking
  const imaByName = new Map(
    listBody.members.filter((m) => m.group === 'IMA').map((m) => [m.name, m.id])
  );
  const standingId = listBody.members.find((m) => m.group === 'IMA_MSN_STANDING')!.id;

  const studentReorder = await handler(
    new Request('https://worker.example/api/admin/team/reorder', {
      method: 'POST',
      headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        group: 'IMA',
        orderedIds: [imaByName.get('Dr. Jt Sec'), imaByName.get('Dr. VP'), imaByName.get('Dr. Pres')],
      }),
    }),
    ENV
  );
  assert.equal(studentReorder.status, 403);

  const crossGroupReorder = await handler(
    new Request('https://worker.example/api/admin/team/reorder', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        group: 'IMA',
        orderedIds: [imaByName.get('Dr. Jt Sec'), standingId],
      }),
    }),
    ENV
  );
  assert.equal(crossGroupReorder.status, 400);

  const reorderRes = await handler(
    new Request('https://worker.example/api/admin/team/reorder', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        group: 'IMA',
        orderedIds: [imaByName.get('Dr. Jt Sec'), imaByName.get('Dr. VP'), imaByName.get('Dr. Pres')],
      }),
    }),
    ENV
  );
  assert.equal(reorderRes.status, 200);
  const reorderBody = (await reorderRes.json()) as { members: TeamMemberRecord[] };
  const reorderedIma = reorderBody.members.filter((m) => m.group === 'IMA');
  assert.deepEqual(
    reorderedIma.map((m) => [m.name, m.orderIndex, m.manualOrder]),
    [
      ['Dr. Jt Sec', 1, true],
      ['Dr. VP', 2, true],
      ['Dr. Pres', 3, true],
    ]
  );

  // Adding a new member to a manually-ordered committee appends dynamically at #4
  const appendRes = await save({ name: 'Dr. Treasurer', designation: 'Hony. Finance Secretary', group: 'IMA' });
  assert.equal(appendRes.status, 200);
  const appendBody = (await appendRes.json()) as { member: TeamMemberRecord };
  assert.equal(appendBody.member.orderIndex, 4);
  assert.equal(appendBody.member.manualOrder, true);

  // Remove appended member so remaining assertions stay clean
  await handler(
    new Request(`https://worker.example/api/admin/team/${appendBody.member.id}/delete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    ENV
  );

  // GET /api/team reflects exact manual order within IMA
  const afterReorderList = await handler(new Request('https://worker.example/api/team', { method: 'GET' }), ENV);
  const afterReorderBody = (await afterReorderList.json()) as { members: TeamMemberRecord[] };
  assert.deepEqual(
    afterReorderBody.members.map((m) => m.name),
    ['Dev Lead', 'Dr. Jt Sec', 'Dr. VP', 'Dr. Pres', 'Dr. Standing Chair', 'Dr. Council Sec']
  );

  // 6) Admin delete removes member and logs audit; non-admin delete is 403
  const studentDel = await handler(
    new Request(`https://worker.example/api/admin/team/${presBody.member.id}/delete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${studentToken}` },
    }),
    ENV
  );
  assert.equal(studentDel.status, 403);

  const adminDel = await handler(
    new Request(`https://worker.example/api/admin/team/${presBody.member.id}/delete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    ENV
  );
  assert.equal(adminDel.status, 200);

  const afterDel = await handler(new Request('https://worker.example/api/team', { method: 'GET' }), ENV);
  const afterDelBody = (await afterDel.json()) as { members: TeamMemberRecord[] };
  assert.deepEqual(
    afterDelBody.members.map((m) => m.name),
    ['Dev Lead', 'Dr. Jt Sec', 'Dr. VP', 'Dr. Standing Chair', 'Dr. Council Sec']
  );
});

test('photoCrop helpers clamp bounds, compute exact cover slack, and preserve drag tracking', () => {
  assert.deepEqual(normalizePhotoCrop({ x: -12, y: 125.44, zoom: 5 }), { x: 0, y: 100, zoom: 3 });
  assert.equal(normalizePhotoCrop({ x: 'bad', y: 50, zoom: 1 }), undefined);

  // Landscape 2000x1000 photo inside a 300x300 (1:1) frame at zoom 1 -> cover width 600, slackX 300, slackY 0
  const slack = computeCoverSlack({
    naturalWidth: 2000,
    naturalHeight: 1000,
    frameWidth: 300,
    frameHeight: 300,
    zoom: 1,
  });
  assert.equal(Math.round(slack.slackX), 300);
  assert.equal(Math.round(slack.slackY), 0);

  // Dragging right by 75px reveals more left side -> x drops from 50% by 25% to 25%
  const dragged = applyDragDeltaToCrop({
    startCrop: { x: 50, y: 50, zoom: 1 },
    dx: 75,
    dy: 40,
    naturalWidth: 2000,
    naturalHeight: 1000,
    frameWidth: 300,
    frameHeight: 300,
  });
  assert.deepEqual(dragged, { x: 25, y: 50, zoom: 1 });

  // CSS style matches focal point and omits transform at zoom 1
  assert.deepEqual(getPhotoCropStyle({ x: 25, y: 15, zoom: 1 }), {
    objectPosition: '25% 15%',
    transformOrigin: '25% 15%',
  });
  assert.deepEqual(getPhotoCropStyle({ x: 25, y: 15, zoom: 1.5 }), {
    objectPosition: '25% 15%',
    transformOrigin: '25% 15%',
    transform: 'scale(1.5)',
  });
});

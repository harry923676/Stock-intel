import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildUserProfilePayload,
  createDeduplicatedRunner,
  hasProfileChanged,
  isPermissionDeniedError,
  mapProfileSyncError,
} from './profileSync.ts';

test('buildUserProfilePayload prefers verified tokenEmail and sanitizes fields', () => {
  const payload = buildUserProfilePayload({
    uid: '  PMhGmFwLKucNu6eFF7YqliRluUf1  ',
    displayName: '  PAWAN PAJI  ',
    email: 'PawanPaji199@gmail.com',
    tokenEmail: 'pawanpaji199@gmail.com',
    photoURL: 'https://lh3.googleusercontent.com/avatar.png',
  });
  assert.deepEqual(payload, {
    uid: 'PMhGmFwLKucNu6eFF7YqliRluUf1',
    displayName: 'PAWAN PAJI',
    email: 'pawanpaji199@gmail.com',
    photoURL: 'https://lh3.googleusercontent.com/avatar.png',
  });
});

test('buildUserProfilePayload drops insecure photo URLs and applies safe defaults', () => {
  const payload = buildUserProfilePayload({
    uid: 'abc123',
    displayName: '   ',
    email: 'investor@example.com',
    photoURL: 'http://insecure.example.com/pic.png',
  });
  assert.deepEqual(payload, {
    uid: 'abc123',
    displayName: 'investor',
    email: 'investor@example.com',
    photoURL: '',
  });
});

test('buildUserProfilePayload returns null when uid or email is missing', () => {
  assert.equal(buildUserProfilePayload({ uid: '', email: 'a@b.co' }), null);
  assert.equal(buildUserProfilePayload({ uid: 'u1', email: '' }), null);
});

test('hasProfileChanged detects no-op updates and field changes', () => {
  const existing = {
    displayName: 'PAWAN PAJI',
    email: 'pawanpaji199@gmail.com',
    photoURL: 'https://lh3.googleusercontent.com/a.png',
  };
  assert.equal(hasProfileChanged(existing, existing), false);
  assert.equal(
    hasProfileChanged(existing, { ...existing, displayName: 'Pawan' }),
    true
  );
  assert.equal(
    hasProfileChanged(existing, { ...existing, photoURL: '' }),
    true
  );
  assert.equal(hasProfileChanged(undefined, existing), true);
});

test('isPermissionDeniedError handles SDK codes and wrapped JSON messages', () => {
  assert.equal(isPermissionDeniedError({ code: 'permission-denied' }), true);
  assert.equal(
    isPermissionDeniedError(
      new Error(
        JSON.stringify({
          error: 'Missing or insufficient permissions.',
          operationType: 'create',
          path: 'users/abc',
        })
      )
    ),
    true
  );
  assert.equal(isPermissionDeniedError(new Error('Network timeout')), false);
});

test('mapProfileSyncError never leaks raw JSON into user messages', () => {
  const raw = JSON.stringify({
    error: 'Missing or insufficient permissions.',
    authInfo: { userId: 'abc', email: 'secret@example.com' },
    operationType: 'write',
    path: 'users/abc',
  });
  const msg = mapProfileSyncError(new Error(raw));
  assert.equal(msg.includes('{'), false);
  assert.equal(msg.includes('secret@example.com'), false);
  assert.match(msg, /Retry Sync/);

  const netMsg = mapProfileSyncError(new Error('Failed to get document because the client is offline.'));
  assert.match(netMsg, /connection/i);
});

test('createDeduplicatedRunner prevents concurrent duplicate creates for same key', async () => {
  const runner = createDeduplicatedRunner();
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const p1 = runner.run('uid_1', async () => {
    calls += 1;
    await gate;
  });
  const p2 = runner.run('uid_1', async () => {
    calls += 1;
  });
  const p3 = runner.run('uid_2', async () => {
    calls += 1;
  });

  assert.equal(runner.isRunning('uid_1'), true);
  release();
  await Promise.all([p1, p2, p3]);
  assert.equal(runner.isRunning('uid_1'), false);
  assert.equal(calls, 2);

  // Subsequent run after completion executes normally.
  await runner.run('uid_1', async () => {
    calls += 1;
  });
  assert.equal(calls, 3);
});

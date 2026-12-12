import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { mailTestRecipients, validateStagingMailSettings } from '../scripts/mail-test-recipients.mjs';

test('staging inbox config accepts the existing single address or a normalised list', () => {
  assert.deepEqual(mailTestRecipients({ MAIL_TEST_RECIPIENT: ' First@Example.invalid ' }), ['first@example.invalid']);
  assert.deepEqual(mailTestRecipients({
    MAIL_TEST_RECIPIENTS: ' First@Example.invalid, second@example.invalid, first@example.invalid ',
    MAIL_TEST_RECIPIENT: 'old@example.invalid',
  }), ['first@example.invalid', 'second@example.invalid']);
});

test('invalid or blank inbox lists disable delivery without falling back to old settings', () => {
  for (const list of ['', 'first@example.invalid,', 'first@example.invalid,invalid']) {
    assert.deepEqual(mailTestRecipients({ MAIL_TEST_RECIPIENTS: list, MAIL_TEST_RECIPIENT: 'old@example.invalid' }), []);
  }
  assert.deepEqual(mailTestRecipients({ MAIL_TEST_RECIPIENT: 'first@example.invalid,second@example.invalid' }), []);
});

test('staging supports one legacy inbox and requires a verified sender setting for multiple inboxes', () => {
  const single = { MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_fixture', MAIL_TEST_RECIPIENT: 'first@example.com' };
  validateStagingMailSettings(single);
  const multiple = { ...single, MAIL_TEST_RECIPIENTS: 'first@example.com,second@example.com' };
  validateStagingMailSettings({ ...multiple, MAIL_FROM: 'Fixture <shop@notify.example.com>' });
  assert.throws(() => validateStagingMailSettings(multiple), /verified Resend domain/);
  assert.throws(() => validateStagingMailSettings({ ...multiple, MAIL_FROM: 'Fixture <onboarding@resend.dev>' }), /verified Resend domain/);
});

test('the staging worker rejects a malformed list before starting delivery', () => {
  const result = spawnSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', 'scripts/mail-flush.ts'], {
    encoding: 'utf8', timeout: 10_000,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production', STAGING_MODE: '1', APP_URL: 'https://staging.example.invalid', STAGING_ACCESS_PASSWORD: 'a'.repeat(64),
      DATABASE_URL: 'postgresql://fixture:synthetic@127.0.0.1:1/fixture',
      MAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_fixture', MAIL_FROM: 'Fixture <shop@notify.example.com>',
      MAIL_TEST_RECIPIENT: 'first@example.com', MAIL_TEST_RECIPIENTS: 'first@example.com,second@example.com,',
    },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /at least one approved inbox for staging mail/);
  assert.doesNotMatch(result.stdout, /Processed/);
});

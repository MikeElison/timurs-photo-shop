/** @param {Record<string, string | undefined>} [env] */
export function mailTestRecipients(env = process.env) {
  const values = env.MAIL_TEST_RECIPIENTS?.split(',') ?? [env.MAIL_TEST_RECIPIENT ?? ''];
  const emails = values.map(value => value.trim().toLowerCase());
  if (emails.some(email => email.length > 254 || !/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email))) return [];
  return [...new Set(emails)];
}

/** @param {Record<string, string | undefined>} [env] */
export function validateStagingMailSettings(env = process.env) {
  const recipients = mailTestRecipients(env);
  if (env.MAIL_TRANSPORT !== 'resend' || !env.RESEND_API_KEY?.startsWith('re_') || !recipients.length) {
    throw new Error('Configure Resend and at least one approved inbox for staging mail. Check MAIL_TEST_RECIPIENTS (or MAIL_TEST_RECIPIENT), MAIL_TRANSPORT and RESEND_API_KEY.');
  }
  if (recipients.length > 1 && (!env.MAIL_FROM?.trim() || /@resend\.dev\s*>?\s*$/i.test(env.MAIL_FROM))) {
    throw new Error('Set MAIL_FROM to an address on a verified Resend domain to use multiple staging inboxes.');
  }
}

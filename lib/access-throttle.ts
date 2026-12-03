export const ACCESS_COOLDOWN_SECONDS = 30;
export const ACCESS_EMAIL_HOURLY_LIMIT = 5;
export const ACCESS_GLOBAL_HOURLY_LIMIT = 60;
export type AccessLimit = 'cooldown' | 'hourly' | 'global';
export type AccessRequestResult = { blocked: boolean; retryAt: number; limit: AccessLimit };

export function accessRequestLimit(requests: { emailHash: string; createdAt: number }[], emailHash: string, now: number): Omit<AccessRequestResult, 'blocked'> | undefined {
  const recent = requests.filter(row => row.createdAt > now - 3600_000).sort((a, b) => b.createdAt - a.createdAt);
  const matching = recent.filter(row => row.emailHash === emailHash);
  const limits: { retryAt: number; limit: AccessLimit }[] = [];
  if (matching.length) limits.push({ retryAt: matching[0].createdAt + ACCESS_COOLDOWN_SECONDS * 1000, limit: 'cooldown' });
  if (matching.length >= ACCESS_EMAIL_HOURLY_LIMIT) limits.push({ retryAt: matching[ACCESS_EMAIL_HOURLY_LIMIT - 1].createdAt + 3600_000, limit: 'hourly' });
  if (recent.length >= ACCESS_GLOBAL_HOURLY_LIMIT) limits.push({ retryAt: recent[ACCESS_GLOBAL_HOURLY_LIMIT - 1].createdAt + 3600_000, limit: 'global' });
  return limits.filter(limit => limit.retryAt > now).sort((a, b) => b.retryAt - a.retryAt)[0];
}

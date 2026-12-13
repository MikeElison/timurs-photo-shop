export const ACCESS_COOLDOWN_SECONDS = 30;
export const ACCESS_EMAIL_HOURLY_LIMIT = 5;
export const ACCESS_GLOBAL_HOURLY_LIMIT = 60;
const recoveryHourlyLimit = 20;
const sourceHourlyLimit = { account: 20, recovery: 10 };
export type AccessScope = keyof typeof sourceHourlyLimit;
export type AccessLimit = 'cooldown' | 'hourly' | 'global' | 'source';
export type AccessRequestResult = { blocked: boolean; retryAt: number; limit: AccessLimit };

type RequestStamp = { emailHash: string; createdAt: number; scope?: AccessScope; sourceHash?: string | null };

export function accessRequestLimit(requests: RequestStamp[], emailHash: string, now: number,
  { scope = 'account', sourceHash }: { scope?: AccessScope; sourceHash?: string } = {},
): Omit<AccessRequestResult, 'blocked'> | undefined {
  const recent = requests.filter(row => row.createdAt > now - 3600_000).sort((a, b) => b.createdAt - a.createdAt);
  const matching = recent.filter(row => row.emailHash === emailHash);
  const scopeRequests = recent.filter(row => (row.scope ?? 'account') === scope);
  const globalLimit = scope === 'recovery' ? recoveryHourlyLimit : ACCESS_GLOBAL_HOURLY_LIMIT;
  const limits: { retryAt: number; limit: AccessLimit }[] = [];
  if (matching.length) limits.push({ retryAt: matching[0].createdAt + ACCESS_COOLDOWN_SECONDS * 1000, limit: 'cooldown' });
  if (matching.length >= ACCESS_EMAIL_HOURLY_LIMIT) limits.push({ retryAt: matching[ACCESS_EMAIL_HOURLY_LIMIT - 1].createdAt + 3600_000, limit: 'hourly' });
  if (scopeRequests.length >= globalLimit) limits.push({ retryAt: scopeRequests[globalLimit - 1].createdAt + 3600_000, limit: 'global' });
  if (sourceHash) {
    const sourceRequests = scopeRequests.filter(row => row.sourceHash === sourceHash);
    const sourceLimit = sourceHourlyLimit[scope];
    if (sourceRequests.length >= sourceLimit) limits.push({ retryAt: sourceRequests[sourceLimit - 1].createdAt + 3600_000, limit: 'source' });
  }
  return limits.filter(limit => limit.retryAt > now).sort((a, b) => b.retryAt - a.retryAt)[0];
}

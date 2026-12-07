/** @param {Record<string, string | undefined>} [env] */
export function stagingAccess(env = process.env) {
  if (env.STAGING_MODE !== '1' || !/^[a-f0-9]{64}$/.test(env.STAGING_ACCESS_PASSWORD ?? '')) return;
  const url = URL.parse(env.APP_URL ?? '');
  if (url?.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) return;
  return { origin: url.origin, host: url.host, password: env.STAGING_ACCESS_PASSWORD };
}

/** @param {Record<string, string | undefined>} [env] */
export function stagingDatabase(env = process.env) {
  if (env.STAGING_MODE !== '1') throw new Error('Set STAGING_MODE=1 for the staging database.');
  const url = URL.parse(env.DATABASE_URL ?? '');
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname ||
      url.pathname.length < 2 || !url.username || !url.password || url.hash ||
      [...url.searchParams].some(([key, value]) => key !== 'sslmode' || !['require', 'verify-full'].includes(value))) {
    throw new Error('Provide a staging PostgreSQL URL with a database, user and password. Use sslmode=require or verify-full.');
  }
  // pg lets SSL options in the URL replace the explicit TLS configuration.
  url.search = '';
  return {
    connectionString: url.href,
    connectionTimeoutMillis: 5000,
    ssl: env.DATABASE_CA_CERT ? { rejectUnauthorized: true, ca: env.DATABASE_CA_CERT } : { rejectUnauthorized: true },
  };
}

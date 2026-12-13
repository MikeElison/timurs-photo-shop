function directUploadOrigin(env: NodeJS.ProcessEnv) {
  if (env.PHOTO_STORAGE !== 's3') return '';
  if (env.S3_ENDPOINT) {
    const endpoint = URL.parse(env.S3_ENDPOINT);
    if (endpoint && (endpoint.protocol === 'https:' ||
        (env.NODE_ENV === 'development' && endpoint.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(endpoint.hostname)))) {
      return ' ' + endpoint.origin;
    }
    return '';
  }
  const region = env.S3_REGION;
  if (!region || !/^[a-z]{2}(?:-gov)?-[a-z]+-[0-9]+$/.test(region)) return '';
  const suffix = region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com';
  return ` https://s3.${region}.${suffix}${region === 'us-east-1' ? ' https://s3.amazonaws.com' : ''}`;
}

export function shopContentPolicy(nonce: string, env = process.env) {
  const dev = env.NODE_ENV === 'development';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${directUploadOrigin(env)}${dev ? ' ws://127.0.0.1:* ws://localhost:*' : ''}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self' https://checkout.stripe.com",
  ].join('; ');
}

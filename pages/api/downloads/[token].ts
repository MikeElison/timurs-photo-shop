import type { NextApiRequest, NextApiResponse } from 'next';
import { pipeline } from 'node:stream/promises';
import { downloadResponse } from '../../../lib/download-response';

export const config = { api: { bodyParser: false, responseLimit: false } };

export default async function download(request: NextApiRequest, response: NextApiResponse) {
  const headers = new Headers();
  for (const name of ['host', 'authorization', 'range', 'if-range']) {
    const value = request.headers[name];
    if (typeof value === 'string') headers.set(name, value);
  }
  const result = await downloadResponse(request.method, headers, request.query.token);
  if (response.destroyed) {
    await result.body?.cancel().catch(() => {});
    return;
  }
  // The App Router strips Content-Length from streamed responses. Use the Node API to set the exact byte count.
  response.writeHead(result.status, Object.fromEntries(result.headers));
  if (result.body) await pipeline(result.body, response).catch(() => {}); // A broken transfer closes the response.
  else response.end();
}

export interface WorkerEnv {
  GAS_WEB_APP_URL: string;
  GAS_SHARED_SECRET: string;
  ALLOWED_ORIGIN: string;
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function mapErrorStatus(message: string): number {
  if (message.startsWith('UNAUTHORIZED:')) return 401;
  if (message.startsWith('PASSWORD_CHANGE_REQUIRED:')) return 403;
  if (message.startsWith('FORBIDDEN:')) return 403;
  if (message.startsWith('NOT_FOUND:')) return 404;
  if (message.startsWith('LOCKED:')) return 423;
  if (message.startsWith('RATE_LIMITED:')) return 429;
  if (message.startsWith('VALIDATION:')) return 400;
  if (message.startsWith('GAS_GATEWAY_ERROR:')) return 502;
  return 500;
}

export async function forwardToGas(
  env: WorkerEnv,
  action: string,
  payload: Record<string, unknown>,
  token: string | null,
  clientIp: string
): Promise<Response> {
  if (!env.GAS_WEB_APP_URL || !env.GAS_SHARED_SECRET) {
    return Response.json(
      { ok: false, error: 'Gateway backend secrets are not configured.' },
      { status: 503 }
    );
  }

  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const ipHash = (await sha256Hex(clientIp || 'unknown')).slice(0, 16);
  const canonical = [
    timestamp,
    nonce,
    action,
    JSON.stringify(payload || {}),
    token || '',
  ].join('.');
  const signature = await hmacSha256Hex(env.GAS_SHARED_SECRET, canonical);

  const gasRes = await fetch(env.GAS_WEB_APP_URL, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      payload: payload || {},
      token,
      _gateway: { timestamp, nonce, ipHash, signature },
    }),
  });

  const rawText = await gasRes.text();
  let data: { ok?: boolean; error?: string; [key: string]: unknown };
  try {
    data = JSON.parse(rawText) as { ok?: boolean; error?: string; [key: string]: unknown };
  } catch {
    return Response.json(
      {
        ok: false,
        error: `GAS_GATEWAY_ERROR: Apps Script returned HTTP ${gasRes.status} non-JSON response.`,
      },
      { status: 502 }
    );
  }

  if (!gasRes.ok) {
    return Response.json(data, { status: 502 });
  }

  if (data && data.ok === false && typeof data.error === 'string') {
    return Response.json(data, { status: mapErrorStatus(data.error) });
  }

  return Response.json(data, { status: 200 });
}

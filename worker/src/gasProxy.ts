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

export interface GasVersionProbe {
  gasReachable: boolean;
  gasVersion: string | null;
  gasTimestamp: string | null;
  gasProbeError?: string;
}

export async function probeGasVersion(gasUrl: string): Promise<GasVersionProbe> {
  if (!gasUrl) {
    return { gasReachable: false, gasVersion: null, gasTimestamp: null, gasProbeError: 'GAS_WEB_APP_URL is unset.' };
  }
  try {
    const res = await fetch(gasUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
    });
    const text = await res.text();
    try {
      const json = JSON.parse(text) as { version?: unknown; timestamp?: unknown };
      return {
        gasReachable: res.ok,
        gasVersion: typeof json.version === 'string' && json.version.trim() ? json.version.trim() : null,
        gasTimestamp: typeof json.timestamp === 'string' ? json.timestamp : null,
      };
    } catch {
      return {
        gasReachable: res.ok,
        gasVersion: null,
        gasTimestamp: null,
        gasProbeError: `Non-JSON response (HTTP ${res.status})`,
      };
    }
  } catch (err) {
    return {
      gasReachable: false,
      gasVersion: null,
      gasTimestamp: null,
      gasProbeError: err instanceof Error ? err.message : 'Probe timed out',
    };
  }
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
    const lower = rawText.toLowerCase();
    let detail = 'Verify Web App access is set to "Anyone" and no syntax or duplicate-name errors exist in Apps Script.';
    if (lower.includes('accounts.google.com') || lower.includes('service login') || lower.includes('sign in')) {
      detail = 'Google returned a Sign-In page. In Apps Script Deploy → Manage deployments, set "Who has access" to "Anyone" and deploy a New version.';
    } else if (
      lower.includes('syntaxerror') ||
      lower.includes('referenceerror') ||
      lower.includes('already been declared') ||
      lower.includes('typeerror')
    ) {
      const m = rawText.match(/(SyntaxError|ReferenceError|TypeError)[^<\n]{0,140}/i);
      detail = m
        ? `Apps Script load error: ${m[0].trim()}`
        : 'Apps Script has a syntax or duplicate-declaration error in one of the .gs files.';
    } else if (lower.includes('exceeded maximum execution time') || lower.includes('too many times')) {
      detail = 'Google Apps Script hit a temporary quota or timeout limit. Please retry in a moment.';
    }
    return Response.json(
      {
        ok: false,
        error: `GAS_GATEWAY_ERROR: Apps Script returned HTTP ${gasRes.status} non-JSON response. ${detail}`,
      },
      { status: 502 }
    );
  }

  if (!gasRes.ok) {
    return Response.json(data, { status: 502 });
  }

  if (data && data.ok === false && typeof data.error === 'string') {
    if (data.error.includes('UNKNOWN_ACTION')) {
      const probe = await probeGasVersion(env.GAS_WEB_APP_URL);
      return Response.json(
        {
          ...data,
          gasVersion: probe.gasVersion,
          gasTimestamp: probe.gasTimestamp,
          gasReachable: probe.gasReachable,
          ...(probe.gasProbeError ? { gasProbeError: probe.gasProbeError } : {}),
        },
        { status: mapErrorStatus(data.error) }
      );
    }
    return Response.json(data, { status: mapErrorStatus(data.error) });
  }

  return Response.json(data, { status: 200 });
}

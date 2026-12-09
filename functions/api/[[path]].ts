import workerHandler from '../../worker/src/index';
import type { WorkerEnv } from '../../worker/src/gasProxy';

interface PagesFunctionContext {
  request: Request;
  env: WorkerEnv;
}

/**
 * Cloudflare Pages Function catch-all handler for /api/*.
 * Proxies all API requests directly on the same Pages origin using HMAC-SHA256
 * so no separate Worker or CORS configuration is required.
 */
export const onRequest = async (context: PagesFunctionContext): Promise<Response> => {
  return workerHandler.fetch(context.request, context.env);
};

import handler from './gateway';
import { captureFailure, cloudflareOptions, withSentry, type TelemetryEnv } from '@rodkisten/error-catcher/cloudflare';

type Env = Parameters<typeof handler.fetch>[1] & TelemetryEnv;

export default withSentry(cloudflareOptions('orb-preview-gateway'), {
  ...handler,
  async fetch(request: Parameters<typeof handler.fetch>[0], env: Env) {
    const response = await handler.fetch(request, env);
    if (response.status === 502) captureFailure('http_5xx', response.status);
    return response;
  },
});

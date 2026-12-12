import handler from './worker';
import { cloudflareOptions, withSentry, type TelemetryEnv } from '@rodkisten/error-catcher/cloudflare';

type Env = Parameters<typeof handler.fetch>[1] & TelemetryEnv;

export default withSentry(cloudflareOptions('orb-web-edge'), {
  ...handler,
  async fetch(request: Parameters<typeof handler.fetch>[0], env: Env) {
    return handler.fetch(request, env);
  },
});

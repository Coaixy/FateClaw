import type { FastifyInstance } from 'fastify';

import { getPublicModelSettings } from '#modules/system/system-config';
export async function modelSettingsRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (request) => {
    await request.requireAuth();
  });

  app.get('/', async () => getPublicModelSettings());
}

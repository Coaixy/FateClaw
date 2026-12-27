import { FastifyInstance } from 'fastify';

import {
  getBillingDailyUsage,
  getBillingOverview,
  getBillingTransactions,
  getBillingUsage,
  resetBillingScope,
} from '#modules/billing/billing-service';
import {
  createRechargeOrderForUser,
  getRechargeStatsForUser,
  handleRechargeNotification,
  listRechargeOrdersForUser,
  syncRechargeOrderForUser,
} from '#modules/billing/recharge-service';
import { resolvePaymentCallbackUrls } from './payment-callback-urls.js';
import { getRedis } from '#infrastructure/redis';

const RECHARGE_NOTIFY_RATE_LIMIT_PER_MIN = 120;

async function allowRechargeNotify(ip: string): Promise<boolean> {
  try {
    const key = `ratelimit:recharge-notify:${ip || 'unknown'}`;
    const count = await getRedis().incr(key);
    if (count === 1) {
      await getRedis().expire(key, 60);
    }
    return count <= RECHARGE_NOTIFY_RATE_LIMIT_PER_MIN;
  } catch {
    return true;
  }
}

export async function billingRoutes(app: FastifyInstance): Promise<void> {
  app.get('/', async (request, reply) => {
    await request.requireAuth();
    const result = await getBillingOverview(request.user.userId);
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.get('/usage', async (request, reply) => {
    await request.requireAuth();
    const result = await getBillingUsage(request.user.userId);
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.get('/usage/daily', async (request, reply) => {
    await request.requireAuth();
    const result = await getBillingDailyUsage(request.user.userId);
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.get<{ Querystring: { before?: string } }>(
    '/transactions',
    async (request, reply) => {
      await request.requireAuth();
      const before = request.query.before;
      if (
        before !== undefined &&
        (typeof before !== 'string' || !before || before.length > 256)
      )
        return reply.code(400).send({ error: '明细游标无效' });
      const result = await getBillingTransactions(
        request.user.userId,
        20,
        before,
      );
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );

  app.get('/recharge/orders', async (request, reply) => {
    await request.requireAuth();
    const result = await listRechargeOrdersForUser(request.user.userId);
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.get('/recharge/stats', async (request, reply) => {
    await request.requireAuth();
    const result = await getRechargeStatsForUser(request.user.userId);
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.post('/recharge/orders', async (request, reply) => {
    await request.requireAuth();
    const body = (request.body || {}) as {
      amount_coins?: unknown;
      pay_type?: unknown;
    };
    const result = await createRechargeOrderForUser({
      userId: request.user.userId,
      amountCoins: body.amount_coins,
      payType: body.pay_type,
      clientIp: request.ip,
      callbackUrls: resolvePaymentCallbackUrls(request),
    });
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.post<{ Params: { tradeId: string } }>(
    '/recharge/orders/:tradeId/sync',
    async (request, reply) => {
      await request.requireAuth();
      const result = await syncRechargeOrderForUser({
        userId: request.user.userId,
        tradeId: request.params.tradeId,
      });
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );

  app.get('/recharge/notify', async (request, reply) => {
    if (!(await allowRechargeNotify(request.ip))) {
      return reply.code(429).type('text/plain; charset=utf-8').send('fail');
    }
    const result = await handleRechargeNotification(request.query);
    if (!result.ok) {
      return reply
        .code(result.statusCode)
        .type('text/plain; charset=utf-8')
        .send('fail');
    }
    return reply.type('text/plain; charset=utf-8').send('success');
  });

  app.post('/recharge/notify', async (request, reply) => {
    if (!(await allowRechargeNotify(request.ip))) {
      return reply.code(429).type('text/plain; charset=utf-8').send('fail');
    }
    const result = await handleRechargeNotification(request.body);
    if (!result.ok) {
      return reply
        .code(result.statusCode)
        .type('text/plain; charset=utf-8')
        .send('fail');
    }
    return reply.type('text/plain; charset=utf-8').send('success');
  });

  app.post('/reset', async (request, reply) => {
    await request.requireAuth();

    const { scope = 'all' } = (request.body as { scope?: string }) || {};
    const validScopes = ['all', 'messages', 'memories'];
    if (!validScopes.includes(scope)) {
      return reply
        .code(400)
        .send({ error: `无效的 scope，可选值：${validScopes.join(', ')}` });
    }

    const result = await resetBillingScope(
      request.user.userId,
      scope as 'all' | 'messages' | 'memories',
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }

    return result.data;
  });
}

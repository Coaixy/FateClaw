import '@fastify/jwt';
import '@fastify/static';
import type { AdminPrincipalDto } from '@fateclaw/contracts/auth';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { userId: string; authTokenVersion?: number };
    user: { userId: string; authTokenVersion?: number };
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    jwt: {
      sign: (
        payload: { userId: string; authTokenVersion?: number },
        options?: { expiresIn?: string | number },
      ) => string;
    };
  }

  interface FastifyReply {
    sendFile: (filename: string) => FastifyReply;
  }

  interface FastifyRequest {
    jwtVerify: () => Promise<{ userId: string; authTokenVersion?: number }>;
    user: { userId: string; authTokenVersion?: number };
    requireAuth: () => Promise<void>;
    adminPrincipal?: AdminPrincipalDto;
    apiKeyPrincipal?: {
      userId: string;
      apiKeyId: string;
      keyName: string;
    };
  }
}

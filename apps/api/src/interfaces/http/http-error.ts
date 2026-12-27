import { ZodError } from 'zod';

const DEFAULT_CLIENT_ERROR_MESSAGE = '请求参数错误';
const DEFAULT_SERVER_ERROR_MESSAGE = '服务暂时不可用，请稍后重试';
const INVALID_JSON_MESSAGE = '请求体不是合法的 JSON';

export interface NormalizedHttpError {
  statusCode: number;
  publicMessage: string;
}

type HttpErrorLike = Error & {
  statusCode?: number;
  code?: string;
};

function getZodMessage(error: ZodError): string {
  return error.issues[0]?.message || DEFAULT_CLIENT_ERROR_MESSAGE;
}

export function normalizeHttpError(error: HttpErrorLike): NormalizedHttpError {
  if (error instanceof ZodError) {
    return {
      statusCode: 400,
      publicMessage: getZodMessage(error),
    };
  }

  if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
    return {
      statusCode: 413,
      publicMessage: '请求内容过大，请减少内容后重试',
    };
  }

  if (
    error.code === 'FST_ERR_CTP_INVALID_JSON_BODY' ||
    (error instanceof SyntaxError &&
      (error.statusCode === 400 || /JSON/i.test(error.message)))
  ) {
    return {
      statusCode: 400,
      publicMessage: INVALID_JSON_MESSAGE,
    };
  }

  const statusCode = error.statusCode ?? 500;
  if (statusCode >= 500) {
    return {
      statusCode,
      publicMessage: DEFAULT_SERVER_ERROR_MESSAGE,
    };
  }

  return {
    statusCode,
    publicMessage: error.message?.trim() || DEFAULT_CLIENT_ERROR_MESSAGE,
  };
}

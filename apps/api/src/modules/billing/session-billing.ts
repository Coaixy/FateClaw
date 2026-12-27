export class SessionBillingConflict extends Error {
  readonly statusCode = 409;
}

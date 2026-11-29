export interface Bindings {
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  MAIL_MODE?: 'capture' | 'resend';
  RESEND_API_KEY?: string;
  RESEND_WEBHOOK_SECRET?: string;
  PUBLIC_ORIGIN?: string;
  OPERATOR_PASSWORD?: string;
  DB: D1Database;
  IMAGES: R2Bucket;
  ASSETS: Fetcher;
}
export type AppEnv = { Bindings: Bindings };

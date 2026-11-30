import type { StudioOperator } from '../shared/model';
export type { StudioOperator } from '../shared/model';

export interface Bindings {
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  GITHUB_SOURCES_REPO?: string;
  GITHUB_SOURCES_APP_ID?: string;
  GITHUB_SOURCES_INSTALLATION_ID?: string;
  GITHUB_SOURCES_PRIVATE_KEY?: string;
  MAIL_MODE?: string;
  RESEND_API_KEY?: string;
  STUDIO_RESEND_API_KEY?: string;
  INTEGRATION_ENCRYPTION_KEY?: string;
  STUDIO_OPENAI_CONNECTION?: boolean;
  STUDIO_RESEND_CONNECTION?: boolean;
  STUDIO_RESEND_DOMAIN_LIMIT?: string;
  RESEND_SENDER_DOMAINS?: string;
  RESEND_WEBHOOK_SECRET?: string;
  PUBLIC_ORIGIN?: string;
  BETTER_AUTH_SECRET?: string;
  STUDIO_AUTH_FROM?: string;
  DB: D1Database;
  IMAGES: R2Bucket;
  ASSETS: Fetcher;
}
export type AppEnv = {
  Bindings: Bindings;
  Variables: { operator: StudioOperator; workspaceId: string };
};

export interface Bindings {
  DB: D1Database;
  IMAGES: R2Bucket;
  ASSETS: Fetcher;
}
export type AppEnv = { Bindings: Bindings };

export interface Tenant {
  id: string;
  tokenHash: string;
  sourcePrefix: string;
}
export interface Env {
  MEDIA_BUCKET?: R2Bucket;
  MEDIA_COORDINATOR?: DurableObjectNamespace;
  MEDIA_TENANTS_JSON: string;
  MEDIA_SOURCE_GATEWAY?: Fetcher;
  MEDIA_SOURCE_GATEWAY_URL: string;
  MEDIA_SOURCE_TOKEN: string;
  MEDIA_ACCESS_CLIENT_ID?: string;
  MEDIA_ACCESS_CLIENT_SECRET?: string;
  MEDIA_IMAGOR_URL?: string;
  MEDIA_IMAGOR_SECRET?: string;
  MEDIA_X_BEARER_TOKEN?: string;
  MEDIA_FXTWITTER_ENABLED?: string;
  MEDIA_OCR_URL?: string;
  MEDIA_OCR_TOKEN?: string;
  MEDIA_OCR_ACCESS_CLIENT_ID?: string;
  MEDIA_OCR_ACCESS_CLIENT_SECRET?: string;
  MEDIA_ASR_URL?: string;
  MEDIA_ASR_TOKEN?: string;
  MEDIA_ASR_ACCESS_CLIENT_ID?: string;
  MEDIA_ASR_ACCESS_CLIENT_SECRET?: string;
  MEDIA_ASR_PROFILE?: string;
}

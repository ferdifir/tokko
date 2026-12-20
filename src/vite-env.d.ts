/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_KIOSAPI_BASE_URL?: string;
  readonly VITE_KIOSAPI_KEY?: string;
  readonly VITE_KIOSAPI_MODEL?: string;
  readonly VITE_AI_SESSION_CAP?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

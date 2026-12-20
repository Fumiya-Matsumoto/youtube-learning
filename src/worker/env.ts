export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;

  /** Google OAuth クライアント（Personal モードで作ったもの） */
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** ログインを許可する Google アカウントのメールアドレス */
  ALLOWED_EMAIL: string;
  /** セッション ID のハッシュ化に使う乱数（base64、32 バイト以上） */
  SESSION_SECRET: string;
  /** Google のトークンを D1 に暗号化して保存するための鍵（base64、32 バイト） */
  TOKEN_ENCRYPTION_KEY: string;
  /** iPhone のショートカットから記録するときの合言葉（Bearer トークン） */
  CAPTURE_TOKEN?: string;
  /** 同期する自作プレイリストの名前（既定は「ラン用」） */
  RUN_PLAYLIST_TITLE?: string;
  /** Claude API のキー（分類・要約・クイズ） */
  ANTHROPIC_API_KEY?: string;
  /** Gemini API のキー（エンジニア系の動画の文字起こし） */
  GEMINI_API_KEY?: string;
  /** 文字起こしに使う Gemini のモデル名 */
  GEMINI_MODEL?: string;
  /** 1 か月に自動で要約する本数の上限（費用の上限を守るため） */
  SUMMARY_MONTHLY_LIMIT?: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    userEmail: string;
  };
};

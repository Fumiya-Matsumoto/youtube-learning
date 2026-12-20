import type { Env } from "../env";

export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";

export class GeminiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "GeminiError";
  }
}

const PROMPT = `この YouTube 動画の音声を文字起こししてください。
- 話された言葉をそのまま、元の言語で書き起こす（要約・翻訳・意見の追加はしない）
- 段落の始まりと、少なくとも 1 分ごとに [mm:ss]（1 時間を超えたら [h:mm:ss]）の時刻を付ける
- 映像の説明は不要。スライドやコードの文字が話の理解に必要なときだけ、[画面: ...] として短く添える
- 文字起こし以外の前置きや結びは書かない`;

/**
 * Gemini に YouTube の URL を渡して文字起こしだけをしてもらう。
 * 公開動画のみ対応。プレビュー機能で無料枠は 1 日 8 時間分（設計書参照）。
 */
export async function transcribeWithGemini(env: Env, videoId: string): Promise<{ text: string; model: string }> {
  if (!env.GEMINI_API_KEY) throw new GeminiError(0, "GEMINI_API_KEY is not set");
  const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const res = await fetch(INTERACTIONS_URL, {
    method: "POST",
    headers: { "x-goog-api-key": env.GEMINI_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      input: [
        { type: "text", text: PROMPT },
        { type: "video", uri: `https://www.youtube.com/watch?v=${videoId}` },
      ],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new GeminiError(res.status, `Gemini transcription failed: ${res.status} ${body.slice(0, 300)}`);
  }
  const text = extractText(await res.json());
  if (!text.trim()) throw new GeminiError(200, "Gemini returned an empty transcript");
  return { text, model };
}

/** interactions の応答から本文を取り出す（output_text、または最後の model_output ステップ） */
export function extractText(json: unknown): string {
  const obj = json as {
    output_text?: string;
    steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
  };
  if (typeof obj.output_text === "string") return obj.output_text;
  const steps = obj.steps ?? [];
  const outputs = steps.filter((s) => s.type === "model_output");
  const chosen = outputs.length ? outputs : steps;
  return chosen
    .flatMap((s) => s.content ?? [])
    .filter((c) => c.type === undefined || c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n")
    .trim();
}

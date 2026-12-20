import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "../env";

/** 分類は安い Haiku、要約・クイズ・サジェストは Sonnet（設計書の予算 $10/月に合わせた選択） */
export const MODEL_CLASSIFY = "claude-haiku-5-5";
export const MODEL_SUMMARY = "claude-sonnet-5-5";

export class AnthropicNotConfiguredError extends Error {
  constructor() {
    super("ANTHROPIC_API_KEY is not set");
    this.name = "AnthropicNotConfiguredError";
  }
}

export function anthropicClient(env: Env): Anthropic {
  if (!env.ANTHROPIC_API_KEY) throw new AnthropicNotConfiguredError();
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2 });
}

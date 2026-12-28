/** Named preset fallback policy when no headline passes guardrails (PRJ-5810). */
export const PRESET_FALLBACK_VERSION = "preset-fallback-v1";

export const PRESET_FALLBACK_POLICY = {
  version: PRESET_FALLBACK_VERSION,
  reviewThreshold: 60,
  excludeThreshold: 85,
  maxFallbackAttempts: 2,
  chains: {
    balanced: ["safe-viral", "wholesome"],
    breaking: ["balanced", "safe-viral"],
    "meme-hunt": ["safe-viral", "balanced"],
    "lore-drop": ["meme-hunt", "balanced"],
    shitpost: ["meme-hunt", "safe-viral"],
    wholesome: ["balanced", "safe-viral"],
    "safe-viral": ["balanced", "wholesome"],
    "deep-dive": ["balanced", "safe-viral"],
    "uk-audience": ["balanced", "safe-viral"],
  } as Record<string, string[]>,
  onNoSafeCandidate: {
    action: "try_fallback_presets_then_explain",
    neverReturnRiskAtOrAbove: 85,
    requiresHumanReviewForRiskAtOrAbove: 60,
    relaxable: ["preset"],
    nonRelaxable: ["risk>=85 hard block", "satire exclusion from corroboration", "captions neutral-voice/personal-name guardrails"],
  },
} as const;

export function fallbackChainFor(preset: string): string[] {
  const chain = PRESET_FALLBACK_POLICY.chains[preset] ?? ["balanced", "safe-viral"];
  return [...new Set(chain.filter((p) => p !== preset))].slice(0, PRESET_FALLBACK_POLICY.maxFallbackAttempts);
}

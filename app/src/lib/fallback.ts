// Where a chat that hit a usage limit can continue. Pure, so the chat page and the API pick the same one.
// Never Copilot: it is often an employer's seat. Never on its own: the user taps it (another harness can cost money).

export type FallbackHarness = { id: string; label: string; enabled: boolean; available: boolean; limited?: boolean; models: string[] };

export function fallbackFor(chatHarness: string, chatModel: string, harnesses: FallbackHarness[]): { harness: string; label: string; model: string } | null {
  const h = harnesses.find((x) => x.id !== chatHarness && x.id !== 'copilot' && x.enabled && x.available && !x.limited);
  if (!h) return null;
  const model = h.models.includes(chatModel) ? chatModel : h.models.includes('claude-sonnet-5-5') ? 'claude-sonnet-5-5' : h.models[0];
  return { harness: h.id, label: h.label, model };
}

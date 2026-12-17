/**
 * Unexpected errors are logged by kind and message, so a failure can be traced. Their text can
 * hold secrets: a Telegram file download's URL carries the bot token, and a request URL may carry
 * an API key. Those are masked before anything is logged.
 */
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  // fetch reports "fetch failed" and keeps the reason, such as a reset socket, in its cause.
  const cause = error.cause instanceof Error ? `; cause: ${error.cause.name}: ${error.cause.message}` : "";
  return maskSecrets(`${error.name}: ${error.message}${cause}`).slice(0, 300);
}

/** Key or token URL parameters, Telegram bot tokens (also inside URLs), Google API keys and JSON web tokens. */
export function maskSecrets(text: string): string {
  return text
    .replace(/([?&](?:key|token|access_token|api_key)=)[^&\s]+/gi, "$1<masked>")
    .replace(/\d{6,}:[\w-]{30,}/g, "<telegram token>")
    .replace(/AIza[\w-]{30,}/g, "<Google API key>")
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "<token>");
}

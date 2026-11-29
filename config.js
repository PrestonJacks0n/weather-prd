// Public client config. Safe to commit: suggestUrl is a PUBLIC endpoint by design.
// The Anthropic API key lives only in the Cloudflare Worker (worker/) as a secret,
// never in this repo or the browser.
window.BP_CONFIG = {
  suggestUrl: "", // e.g. https://be-prepared-suggest.<account>.workers.dev/suggest
};

// Public client config. Safe to commit: suggestUrl is a PUBLIC endpoint by design.
// The Anthropic API key lives only in the Cloudflare Worker (worker/) as a secret,
// never in this repo or the browser.
window.BP_CONFIG = {
  suggestUrl: "https://be-prepared-suggest.alessioyu.workers.dev/suggest",
};

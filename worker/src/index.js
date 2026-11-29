// be-prepared-suggest — locked-down proxy from the static weather site to the Anthropic API.
// One route (POST /suggest), origin allowlist, pinned model/params. See ../../AGENT.md.
import { handle } from './handler.js';

export default {
  async fetch(request, env) {
    return handle(request, env);
  },
};

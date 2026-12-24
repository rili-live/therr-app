import HoneycombBeeline from 'honeycomb-beeline';
import { redactEventSecrets } from 'therr-js-utilities/redact-trace-secrets';

const beeline = HoneycombBeeline({
    writeKey: process.env.HONEYCOMB_API_KEY,
    serviceName: 'therr-server-client-dashboard',
    httpTracePropagationHook: HoneycombBeeline.w3c.httpTracePropagationHook,
    // URLs carry credentials (e-mail verification and invite tokens)
    presendHook: redactEventSecrets,

    /* ... additional optional configuration ... */
});

export default beeline;

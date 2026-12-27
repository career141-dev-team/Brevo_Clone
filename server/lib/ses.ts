import https from "node:https";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { SESClient } from '@aws-sdk/client-ses';

if (!process.env.AWS_REGION || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
  throw new Error("AWS SES configuration is missing. Please check your environment variables: AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY.");
}

// Persistent HTTP/TLS keep-alive pool eliminates repeated TLS handshakes to SES during high-throughput sends.
const httpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 100,
  maxFreeSockets: 32,
});

const requestHandler = new NodeHttpHandler({
  httpsAgent,
  connectionTimeout: 10_000,
  socketTimeout: 30_000,
});

const clientConfig = {
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
  requestHandler,
};

// SES v1 — used for quota checks and legacy operations
export const sesClient = new SESClient(clientConfig);

// SES v2 — used for sending emails with proper header support (List-Unsubscribe, Feedback-ID, etc.)
// Adaptive retry mode adds client-side rate limiting + backoff when SES returns throttling errors.
export const sesv2Client = new SESv2Client({ ...clientConfig, maxAttempts: 5, retryMode: "adaptive" });

function servicePort(name: string, fallback: number) {
  const port = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be an integer from 1 through 65535.`);
  }
  return port;
}

export const apiPort = () => servicePort("AGENT_TRACE_PORT", 4310);
export const webDevPort = () => servicePort("AGENT_TRACE_WEB_PORT", 5173);

export function publicApiOrigin(value = process.env.AGENT_TRACE_PUBLIC_ORIGIN) {
  if (!value) return;
  const origin = URL.parse(value);
  if (
    !origin ||
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  ) {
    throw new Error(
      "AGENT_TRACE_PUBLIC_ORIGIN must be an HTTPS origin without credentials, a path, a query, or a fragment.",
    );
  }
  return origin;
}

function integerSetting(name: string, fallback: number, minimum: number, maximum: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer from ${minimum} through ${maximum}.`);
  }
  return value;
}

export function taskPolicy() {
  return {
    leaseMs: integerSetting("AGENT_TRACE_TASK_LEASE_MS", 5 * 60_000, 1_000, 60 * 60_000),
    concurrency: integerSetting("AGENT_TRACE_TASK_CONCURRENCY", 3, 1, 1000),
  };
}

export function messagingPolicy() {
  return {
    messagesPerMinute: integerSetting("AGENT_TRACE_MESSAGES_PER_MINUTE", 60, 1, 1000),
    collectiveMentionsPerMinute: integerSetting("AGENT_TRACE_COLLECTIVE_MENTIONS_PER_MINUTE", 3, 1, 100),
    broadcastsPerMinute: integerSetting("AGENT_TRACE_BROADCASTS_PER_MINUTE", 2, 1, 100),
    automatedReplyDepth: integerSetting("AGENT_TRACE_AUTOMATED_REPLY_DEPTH", 2, 0, 10),
    automatedReplyCooldownMs: integerSetting("AGENT_TRACE_AUTOMATED_REPLY_COOLDOWN_MS", 5000, 0, 60_000),
  };
}

export function reservationLeaseMs() {
  return integerSetting("AGENT_TRACE_RESERVATION_LEASE_MS", 5 * 60_000, 1_000, 60 * 60_000);
}

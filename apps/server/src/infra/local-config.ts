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

// Embedded in the compiled plugin so the tool reports the loaded code's release.
export const pluginVersion = "0.3.0";

/** Session prompt delivery and resume are available from OpenCode 2.4. */
export function supportsOpenCodeWake(version: string | undefined): boolean {
  if (!version) return false;
  const match = /^(\d+)\.(\d+)/.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 2 || (major === 2 && minor >= 4);
}

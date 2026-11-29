import { isIP } from 'node:net';

export function trustedProxies(
  value = process.env.TRUST_PROXY,
): false | string[] {
  if (value === undefined || value === 'false') return false;
  const entries = value.split(',').map((entry) => entry.trim());
  for (const entry of entries) {
    const [address, prefix, extra] = entry.split('/');
    const family = isIP(address);
    if (
      !family ||
      extra !== undefined ||
      (prefix !== undefined &&
        (!/^\d+$/.test(prefix) ||
          Number(prefix) < 1 ||
          Number(prefix) > (family === 4 ? 32 : 128)))
    ) {
      throw new Error(
        'TRUST_PROXY must be false or explicit trusted proxy IP addresses/CIDRs; true and catch-all networks are forbidden',
      );
    }
  }
  return entries;
}

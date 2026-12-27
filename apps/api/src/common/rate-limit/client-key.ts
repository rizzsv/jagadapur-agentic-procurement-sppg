import { isIPv6 } from 'node:net';

const MAPPED_IPV4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/iu;
const NETWORK_GROUPS = 4;
const ALL_GROUPS = 8;

/**
 * Whom an address counts as, for a limit per address.
 *
 * An IPv6 connection hands out a whole /64, so one phone could use a new address
 * for every request. Its network is counted instead. IPv4 counts as it is, also
 * when the socket spells it as IPv6.
 *
 * Takes `request.ip` and never the `X-Forwarded-For` header itself: the header's
 * left end is whatever the caller wrote there. Express counts `TRUST_PROXY_HOPS`
 * entries from the right, which are the ones our own proxy appended.
 */
export function clientKey(ip: string | undefined): string {
  if (ip === undefined) {
    return 'tanpa-alamat';
  }
  const mapped = MAPPED_IPV4.exec(ip)?.[1];
  if (mapped !== undefined) {
    return mapped;
  }
  if (!isIPv6(ip)) {
    return ip;
  }

  const [left = '', right] = ip.split('::');
  const head = groupsOf(left);
  const tail = groupsOf(right ?? '');
  const zeros = Array.from({ length: ALL_GROUPS - head.length - tail.length }, () => '0');
  const network = [...head, ...zeros, ...tail].slice(0, NETWORK_GROUPS);
  return `${network.map((group) => Number.parseInt(group, 16).toString(16)).join(':')}::/64`;
}

function groupsOf(part: string): string[] {
  return part === '' ? [] : part.split(':');
}

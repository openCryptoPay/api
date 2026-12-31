import { isIP } from 'node:net';

/** What one `/admin` request leaves in the log. */
export type AdminRequestLogInput = {
  /** Whether the admin signature was accepted. */
  accepted: boolean;
  /** Status of the answer. */
  status: number;
  method: string;
  /** Request URL. Only its path is logged. */
  url: string;
  /** The `CF-Connecting-IP` header as received. */
  connectingIp: string | undefined;
};

const MAX_METHOD_CHARS = 16;
const MAX_PATH_CHARS = 256;
/** Longest text form of an IPv6 address, the one with an embedded IPv4 address. */
const MAX_IP_CHARS = 45;

/**
 * One line of JSON for one `/admin` request.
 * The path is the percent-encoded URL path without the query string. Method and path are cut to a
 * fixed length, and a client IP that is not an IP address is logged as null.
 *
 * @param input - Outcome, status, method, URL, and the `CF-Connecting-IP` header.
 * @returns The JSON object without a trailing newline.
 */
export function adminRequestLogLine(input: AdminRequestLogInput): string {
  const ip = input.connectingIp ?? '';
  return JSON.stringify({
    event: 'admin_request',
    outcome: input.accepted ? 'accepted' : 'refused',
    status: input.status,
    method: input.method.slice(0, MAX_METHOD_CHARS),
    path: new URL(input.url).pathname.slice(0, MAX_PATH_CHARS),
    clientIp: ip.length <= MAX_IP_CHARS && isIP(ip) !== 0 ? ip : null,
  });
}

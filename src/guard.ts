import { lookup as dnsLookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import { Agent, buildConnector, fetch as undiciFetch } from "undici";

// Every crawler request to a target site goes through here. The connector resolves the
// hostname itself, rejects private/reserved addresses (also for literal IPs and on each
// redirect hop) and connects to the address it checked, so DNS rebinding cannot reach
// internal services. Response bodies are capped so a hostile site cannot exhaust memory.
// KVKK_LINT_ALLOW_PRIVATE_TARGETS=1 disables the address check for local development.

const blockedV4 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blockedV4.addSubnet(net, prefix, "ipv4");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const blockedV6 = new BlockList();
for (const [net, prefix] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) blockedV6.addSubnet(net, prefix, "ipv6");

const MAX_BODY_BYTES = Number(process.env.KVKK_LINT_MAX_FETCH_BYTES ?? 5_000_000);

export class BlockedTargetError extends Error {
  code = "BLOCKED_TARGET";
}

const allowPrivate = () => process.env.KVKK_LINT_ALLOW_PRIVATE_TARGETS === "1";

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address, "ipv4");
  if (family === 6) {
    const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return !blockedV4.check(mapped[1], "ipv4");
    return globalV6.check(address, "ipv6") && !blockedV6.check(address, "ipv6");
  }
  return false;
}

/** Shape checks that need no network: scheme, credentials, port, literal IPs, internal names. */
export function assertPublicUrl(input: string | URL) {
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol)) throw new BlockedTargetError("Only http and https targets are supported.");
  if (allowPrivate()) return url;
  if (url.username || url.password) throw new BlockedTargetError("Credentials must not be embedded in the target URL.");
  if (!["", "80", "443"].includes(url.port)) throw new BlockedTargetError("Only the default ports 80 and 443 are allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new BlockedTargetError(`Target address ${host} is not publicly routable.`);
  } else if (host === "localhost" || !host.includes(".") || /\.(localhost|local|internal|intranet|lan|home\.arpa)$/.test(host)) {
    throw new BlockedTargetError(`Target host ${host} is not a public domain name.`);
  }
  return url;
}

function guardedLookup(hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) {
  dnsLookup(hostname, { all: true, verbatim: true }, (error, results) => {
    if (error) return callback(error);
    if (!allowPrivate() && (results.length === 0 || results.some((item) => !isPublicAddress(item.address)))) {
      return callback(new BlockedTargetError(`Target host ${hostname} resolves to a non-public address.`));
    }
    if (options?.all) return callback(null, results);
    return callback(null, results[0].address, results[0].family);
  });
}

const baseConnector = buildConnector({ lookup: guardedLookup } as never);
const agent = new Agent({
  connect(options, callback) {
    const host = String(options.hostname).replace(/^\[|\]$/g, "");
    // Literal IPs never reach the lookup hook, so check them here as well.
    if (!allowPrivate() && isIP(host) && !isPublicAddress(host)) {
      return callback(new BlockedTargetError(`Target address ${host} is not publicly routable.`), null);
    }
    if (!allowPrivate() && !["", "80", "443"].includes(String(options.port ?? ""))) {
      return callback(new BlockedTargetError("Only the default ports 80 and 443 are allowed."), null);
    }
    return baseConnector(options, callback);
  },
});

function capBody(body: ReadableStream<Uint8Array>, limit: number) {
  let seen = 0;
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      seen += chunk.byteLength;
      if (seen > limit) {
        // Keep what fits and end the stream; callers parse a truncated page instead of failing.
        const room = chunk.byteLength - (seen - limit);
        if (room > 0) controller.enqueue(chunk.subarray(0, room));
        controller.terminate();
        return;
      }
      controller.enqueue(chunk);
    },
  }));
}

/** Drop-in for fetch() against target sites. */
export async function guardedFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const url = assertPublicUrl(input);
  const response = await undiciFetch(url, { ...(init as object), dispatcher: agent } as never) as unknown as Response;
  // A null-body status (204/304...) cannot be re-wrapped; there is nothing to cap anyway.
  if (!response.body || [101, 204, 205, 304].includes(response.status)) return response;
  const capped = new Response(capBody(response.body, MAX_BODY_BYTES), { status: response.status, statusText: response.statusText, headers: response.headers });
  Object.defineProperty(capped, "url", { value: response.url });
  Object.defineProperty(capped, "redirected", { value: response.redirected });
  return capped;
}

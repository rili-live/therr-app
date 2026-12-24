import { BlockList, isIP, isIPv6 } from 'net';
import { getSmsSenderKey } from '../services/phone/smsSenderFlagging';

/**
 * Cloudflare's published ranges: https://www.cloudflare.com/ips-v4/ and https://www.cloudflare.com/ips-v6/
 * An address missing here is not a security problem: its visitors are limited together, by that address.
 */
const CLOUDFLARE_RANGES_V4: [string, number][] = [
    ['173.245.48.0', 20],
    ['103.21.244.0', 22],
    ['103.22.200.0', 22],
    ['103.31.4.0', 22],
    ['141.101.64.0', 18],
    ['108.162.192.0', 18],
    ['190.93.240.0', 20],
    ['188.114.96.0', 20],
    ['197.234.240.0', 22],
    ['198.41.128.0', 17],
    ['162.158.0.0', 15],
    ['104.16.0.0', 13],
    ['104.24.0.0', 14],
    ['172.64.0.0', 13],
    ['131.0.72.0', 22],
];
const CLOUDFLARE_RANGES_V6: [string, number][] = [
    ['2400:cb00::', 32],
    ['2606:4700::', 32],
    ['2803:f800::', 32],
    ['2405:b500::', 32],
    ['2405:8100::', 32],
    ['2a06:98c0::', 29],
    ['2c0f:f248::', 32],
];

const cloudflareRanges = new BlockList();
CLOUDFLARE_RANGES_V4.forEach(([address, prefix]) => cloudflareRanges.addSubnet(address, prefix, 'ipv4'));
CLOUDFLARE_RANGES_V6.forEach(([address, prefix]) => cloudflareRanges.addSubnet(address, prefix, 'ipv6'));

const isCloudflareAddress = (ip?: string): boolean => (
    !!ip && !!isIP(ip) && cloudflareRanges.check(ip, isIPv6(ip) ? 'ipv6' : 'ipv4')
);

/**
 * The visitor's own address (#3674). `req.ip` is whoever connected to our ingress, which in
 * production is a Cloudflare server shared by strangers. Cloudflare puts the visitor's address in
 * `CF-Connecting-IP` and overwrites whatever the visitor sent there, so the header is believed only
 * when the connection came from Cloudflare. Anyone else could write their own.
 */
export const getClientIp = (req): string => {
    const visitorIp = req.headers?.['cf-connecting-ip'];

    return isCloudflareAddress(req.ip) && isIP(visitorIp) ? visitorIp : req.ip;
};

/**
 * What a per-visitor limit counts under. IPv6 is grouped by /64, because one subscriber holds a whole
 * /64 and could otherwise use a fresh address, and so a fresh allowance, for every request.
 */
export const getClientIpKey = (req): string => getSmsSenderKey(getClientIp(req));

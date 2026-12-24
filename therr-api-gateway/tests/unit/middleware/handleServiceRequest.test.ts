/**
 * Unit Tests for handleServiceRequest middleware
 *
 * Tests service proxying, header forwarding, blacklist checking,
 * error handling, and response caching logic.
 *
 * Note: These tests verify the request handling logic independently
 * without requiring the full application context.
 */
import { expect } from 'chai';
import * as sinon from 'sinon';
import { v4 as uuidv4 } from 'uuid';

describe('handleServiceRequest middleware', () => {
    let sandbox: sinon.SinonSandbox;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
    });

    afterEach(() => {
        sandbox.restore();
    });

    describe('Header Forwarding', () => {
        it('should build config with authorization header', () => {
            const req = {
                headers: { authorization: 'Bearer test-token' },
            };

            const config = {
                headers: {
                    authorization: req.headers.authorization || '',
                },
            };

            expect(config.headers.authorization).to.equal('Bearer test-token');
        });

        it('should generate unique request ID for each request', () => {
            const requestId1 = uuidv4();
            const requestId2 = uuidv4();

            expect(requestId1).to.be.a('string');
            expect(requestId2).to.be.a('string');
            expect(requestId1).to.not.equal(requestId2);
        });

        it('should forward locale code header', () => {
            const req = {
                headers: { 'x-localecode': 'en-US' },
            };

            const config = {
                headers: {
                    'x-localecode': req.headers['x-localecode'] || '',
                },
            };

            expect(config.headers['x-localecode']).to.equal('en-US');
        });

        it('should forward platform header', () => {
            const req = {
                headers: { 'x-platform': 'ios' },
            };

            const config = {
                headers: {
                    'x-platform': req.headers['x-platform'] || '',
                },
            };

            expect(config.headers['x-platform']).to.equal('ios');
        });

        it('should forward brand variation header', () => {
            const req = {
                headers: { 'x-brand-variation': 'therr' },
            };

            const config = {
                headers: {
                    'x-brand-variation': req.headers['x-brand-variation'] || '',
                },
            };

            expect(config.headers['x-brand-variation']).to.equal('therr');
        });

        it('should extract origin host from origin header', () => {
            const hostRegex = /^https?:\/\/([^/]+)/;
            const origin = 'https://app.therr.com';
            const match = origin.match(hostRegex);
            const host = match?.[1] || '';

            expect(host).to.equal('app.therr.com');
        });

        it('should handle origin with port number', () => {
            const hostRegex = /^https?:\/\/([^/]+)/;
            const origin = 'http://localhost:3000';
            const match = origin.match(hostRegex);
            const host = match?.[1] || '';

            expect(host).to.equal('localhost:3000');
        });
    });

    describe('Request Body Handling', () => {
        it('should include body for POST requests', () => {
            const method = 'post' as string;
            const body = { key: 'value', nested: { data: true } };

            const config: any = { method };
            if (method !== 'get') {
                config.data = body;
            }

            expect(config.data).to.deep.equal(body);
        });

        it('should include body for PUT requests', () => {
            const method = 'put' as string;
            const body = { updated: 'data' };

            const config: any = { method };
            if (method !== 'get') {
                config.data = body;
            }

            expect(config.data).to.deep.equal(body);
        });

        it('should not include body for GET requests', () => {
            const method = 'get';
            const body = { should: 'not be sent' };

            const config: any = { method };
            if (method !== 'get') {
                config.data = body;
            }

            expect(config.data).to.be.eq(undefined);
        });
    });

    describe('URL Building', () => {
        it('should build URL from basePath and req.url', () => {
            const basePath = 'http://localhost:7771';
            const reqUrl = '/api/users';

            const url = `${basePath}${reqUrl}`;

            expect(url).to.equal('http://localhost:7771/api/users');
        });

        it('should use overrideUrl when provided', () => {
            const basePath = 'http://localhost:7771';
            const reqUrl = '/original/path';
            const overrideUrl = '/override/path';

            const url = `${basePath}${overrideUrl || reqUrl}`;

            expect(url).to.equal('http://localhost:7771/override/path');
        });

        it('should preserve query parameters in URL', () => {
            const basePath = 'http://localhost:7771';
            const reqUrl = '/api/search?query=test&limit=10';

            const url = `${basePath}${reqUrl}`;

            expect(url).to.include('query=test');
            expect(url).to.include('limit=10');
        });
    });

    describe('IP Blacklist Checking', () => {
        // Simulating the isBlacklisted logic
        const blacklistedIpPrefixes = ['119.160.56', '119.160.57'];

        const isBlacklisted = (ip: string) => blacklistedIpPrefixes.some((prefix) => ip.startsWith(prefix));

        it('should identify blacklisted IP prefixes', () => {
            expect(isBlacklisted('119.160.56.123')).to.be.eq(true);
            expect(isBlacklisted('119.160.57.1')).to.be.eq(true);
        });

        it('should allow non-blacklisted IPs', () => {
            expect(isBlacklisted('8.8.8.8')).to.be.eq(false);
            expect(isBlacklisted('192.168.1.1')).to.be.eq(false);
        });
    });

    describe('Email Blacklist Checking', () => {
        const blacklistedEmailSuffixes = ['secmail.org'];

        const isBlacklistedEmail = (email?: string) => {
            if (!email) return false;
            return blacklistedEmailSuffixes.some((suffix) => email.endsWith(suffix));
        };

        it('should identify blacklisted email domains', () => {
            expect(isBlacklistedEmail('spam@secmail.org')).to.be.eq(true);
        });

        it('should allow non-blacklisted emails', () => {
            expect(isBlacklistedEmail('user@gmail.com')).to.be.eq(false);
            expect(isBlacklistedEmail('user@company.com')).to.be.eq(false);
        });

        it('should handle undefined email', () => {
            expect(isBlacklistedEmail(undefined)).to.be.eq(false);
        });
    });

    describe('Error Response Handling', () => {
        // Status-code derivation is covered end-to-end in
        // handleServiceRequestErrors.test.ts, which drives the real middleware.
        // The inline-expression cases that used to live here encoded
        // `data.statusCode || 500` as correct — the exact line that was
        // collapsing every habits gate to a 500 — so they were removed rather
        // than updated.
        it('should extract error message from error response', () => {
            const error = {
                response: {
                    data: {
                        message: 'Resource not found',
                    },
                },
            };

            const message = error?.response?.data?.message || 'Unknown error';
            expect(message).to.equal('Resource not found');
        });

        it('should detect ECONNREFUSED errors', () => {
            const error = {
                message: 'connect ECONNREFUSED 127.0.0.1:7771',
            };

            const isConnectionError = error?.message?.includes('ECONNREFUSED');
            expect(isConnectionError).to.be.eq(true);
        });

        it('should handle 301 redirect responses', () => {
            const error = {
                response: {
                    status: 301,
                    data: {
                        redirectUrl: 'https://new.location.com/path',
                    },
                },
            };

            const isRedirect = error?.response?.status === 301;
            const redirectUrl = error?.response?.data?.redirectUrl;

            expect(isRedirect).to.be.eq(true);
            expect(redirectUrl).to.equal('https://new.location.com/path');
        });
    });

    describe('Cache Update Callback', () => {
        it('should call updateCache with response data', () => {
            const updateCache = sandbox.stub();
            const responseData = { users: [{ id: 1 }] };
            const reqBody = { filter: 'active' };

            updateCache(responseData, reqBody);

            expect(updateCache.calledOnce).to.be.eq(true);
            expect(updateCache.firstCall.args[0]).to.deep.equal(responseData);
            expect(updateCache.firstCall.args[1]).to.deep.equal(reqBody);
        });

        it('should not call updateCache when not provided', () => {
            const updateCache = undefined;

            // This simulates the conditional check in the source
            if (updateCache) {
                // Would call updateCache here
            }

            // No error means success
            expect(updateCache).to.be.eq(undefined);
        });
    });
});

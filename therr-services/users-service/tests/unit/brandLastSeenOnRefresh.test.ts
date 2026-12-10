/**
 * A token refresh records a return visit (#3063).
 *
 * The app stays signed in on refresh tokens, so before this `brandVariations[].lastSeenAt` only moved
 * on an interactive login and daily users read as never having come back. A refresh now bumps it for
 * the session's brand, at most once per user per UTC day.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { refreshToken } from '../../src/handlers/auth';
import { createRefreshToken } from '../../src/utilities/userHelpers';
import { shouldRecordBrandLastSeen } from '../../src/utilities/brandLastSeen';

const USER_ID = '7a2c3b65-3c6b-4e4d-8b1f-4e6f9a7b8c21';
const NOW = new Date('2026-12-09T15:00:00.000Z');

const makeRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

describe('brand lastSeenAt on token refresh (#3063)', () => {
    afterEach(() => {
        sinon.restore();
    });

    describe('shouldRecordBrandLastSeen', () => {
        it('records when lastSeenAt is on an earlier UTC day', () => {
            const brands = [{ brand: 'habits', lastSeenAt: '2026-12-08T23:59:00.000Z' }];
            expect(shouldRecordBrandLastSeen(brands, 'habits', NOW)).to.equal(true);
        });

        it('does not record twice on the same UTC day', () => {
            const brands = [{ brand: 'habits', lastSeenAt: '2026-12-09T00:01:00.000Z' }];
            expect(shouldRecordBrandLastSeen(brands, 'habits', NOW)).to.equal(false);
        });

        it('reads only the entry for the session brand', () => {
            const brands = [
                { brand: 'therr', lastSeenAt: '2026-12-09T10:00:00.000Z' },
                { brand: 'habits', lastSeenAt: '2026-11-30T10:00:00.000Z' },
            ];
            expect(shouldRecordBrandLastSeen(brands, 'habits', NOW)).to.equal(true);
            expect(shouldRecordBrandLastSeen(brands, 'therr', NOW)).to.equal(false);
        });

        it('records when the brand has no entry, or its lastSeenAt is missing or unparsable', () => {
            expect(shouldRecordBrandLastSeen([], 'habits', NOW)).to.equal(true);
            expect(shouldRecordBrandLastSeen(null, 'habits', NOW)).to.equal(true);
            expect(shouldRecordBrandLastSeen([{ brand: 'habits' }], 'habits', NOW)).to.equal(true);
            expect(shouldRecordBrandLastSeen([{ brand: 'habits', lastSeenAt: 'nope' }], 'habits', NOW)).to.equal(true);
        });

        it('never records without a brand', () => {
            expect(shouldRecordBrandLastSeen([], undefined, NOW)).to.equal(false);
            expect(shouldRecordBrandLastSeen([], '', NOW)).to.equal(false);
        });
    });

    describe('refresh handler', () => {
        const refreshAs = async (token: string, user: any, headers: Record<string, string> = {}) => {
            sinon.stub(Store.users, 'getUsers').resolves([user]);
            sinon.stub(Store.userOrganizations, 'get').resolves([]);
            const upsert = sinon.stub(Store.users, 'upsertBrandVariation').resolves();
            const res = makeRes();
            await refreshToken({ body: { refreshToken: token }, headers } as any, res, () => {});
            return { res, upsert };
        };

        const user = (brandVariations: any[]) => ({
            id: USER_ID,
            userName: 'returner',
            email: 'returner@example.com',
            accessLevels: [AccessLevels.EMAIL_VERIFIED],
            isBlocked: false,
            tokenVersion: 0,
            brandVariations,
        });

        it('bumps the session brand when it was last seen on an earlier day', async () => {
            const token = createRefreshToken(USER_ID, true, 'habits', 0).token;
            const { res, upsert } = await refreshAs(token, user([{ brand: 'habits', lastSeenAt: '2020-01-01T00:00:00.000Z' }]));

            expect(res.status.firstCall.args[0]).to.equal(200);
            expect(upsert.calledOnceWithExactly(USER_ID, 'habits')).to.equal(true);
        });

        it('does not write when the brand was already seen today', async () => {
            const token = createRefreshToken(USER_ID, true, 'habits', 0).token;
            const { res, upsert } = await refreshAs(token, user([{ brand: 'habits', lastSeenAt: new Date().toISOString() }]));

            expect(res.status.firstCall.args[0]).to.equal(200);
            expect(upsert.called).to.equal(false);
        });

        it('ignores an unknown brand from the header on a legacy brand-less token', async () => {
            const token = createRefreshToken(USER_ID, true, undefined, 0).token;
            const { res, upsert } = await refreshAs(token, user([]), { 'x-brand-variation': 'not-a-brand' });

            expect(res.status.firstCall.args[0]).to.equal(200);
            expect(upsert.called).to.equal(false);
        });

        it('still answers 200 when the write fails', async () => {
            const token = createRefreshToken(USER_ID, true, 'habits', 0).token;
            sinon.stub(Store.users, 'getUsers').resolves([user([])]);
            sinon.stub(Store.userOrganizations, 'get').resolves([]);
            sinon.stub(Store.users, 'upsertBrandVariation').rejects(new Error('db down'));
            const res = makeRes();
            await refreshToken({ body: { refreshToken: token }, headers: {} } as any, res, () => {});

            expect(res.status.firstCall.args[0]).to.equal(200);
        });
    });
});

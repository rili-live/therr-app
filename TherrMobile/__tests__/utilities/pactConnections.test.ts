import { describe, expect, it } from '@jest/globals';
import {
    buildPactConnectionsQuery,
    getPactConnectionPartners,
    PACT_CONNECTIONS_PAGE_SIZE,
} from '../../main/utilities/pactConnections';

/**
 * The pact pickers (Add members, and the create-pact wizard's Friends section) read
 * `activeConnections || connections`. `activeConnections` is only the friends online right now,
 * and an empty array is truthy, so a user whose friends were all offline was told they had no
 * connections to add. These lock in that both lists are read, the complete one first.
 */

const ME = 'me';

const record = (id: string, other: { id: string; firstName?: string }, extra: any = {}) => ({
    id,
    requestingUserId: ME,
    acceptingUserId: other.id,
    requestStatus: 'complete',
    isConnectionBroken: false,
    users: [{ id: ME, firstName: 'Me' }, other],
    ...extra,
});

describe('getPactConnectionPartners', () => {
    it('lists connections when nobody is online (activeConnections is an empty array)', () => {
        const partners = getPactConnectionPartners({
            activeConnections: [],
            connections: [record('c1', { id: 'u1', firstName: 'Ann' }), record('c2', { id: 'u2', firstName: 'Bo' })],
        }, ME);

        expect(partners.map((p) => p.id)).toEqual(['u1', 'u2']);
    });

    it('picks the other user whichever side of the record the current user is on', () => {
        const reversed = {
            ...record('c1', { id: 'u1' }),
            users: [{ id: 'u1', firstName: 'Ann' }, { id: ME, firstName: 'Me' }],
        };

        expect(getPactConnectionPartners({ connections: [reversed] }, ME).map((p) => p.id)).toEqual(['u1']);
    });

    it('merges online-only friends after the complete list, without duplicates', () => {
        const partners = getPactConnectionPartners({
            activeConnections: [{ id: 'u2', firstName: 'Bo', status: 'active' }, { id: 'u3', firstName: 'Cy' }],
            connections: [record('c1', { id: 'u1' }), record('c2', { id: 'u2' })],
        }, ME);

        expect(partners.map((p) => p.id)).toEqual(['u1', 'u2', 'u3']);
    });

    it('still works before the complete list has loaded', () => {
        const partners = getPactConnectionPartners({ activeConnections: [{ id: 'u3' }], connections: [] }, ME);

        expect(partners.map((p) => p.id)).toEqual(['u3']);
    });

    it('drops broken and not-yet-accepted connections', () => {
        const partners = getPactConnectionPartners({
            connections: [
                record('c1', { id: 'u1' }, { isConnectionBroken: true }),
                record('c2', { id: 'u2' }, { requestStatus: 'pending' }),
                record('c3', { id: 'u3' }),
            ],
        }, ME);

        expect(partners.map((p) => p.id)).toEqual(['u3']);
    });

    it('hides excluded ids (people already on the pact) and the current user', () => {
        const partners = getPactConnectionPartners({
            activeConnections: [{ id: ME }],
            connections: [record('c1', { id: 'u1' }), record('c2', { id: 'u2' })],
        }, ME, new Set(['u1']));

        expect(partners.map((p) => p.id)).toEqual(['u2']);
    });

    it('tolerates a missing or malformed slice', () => {
        expect(getPactConnectionPartners(undefined, ME)).toEqual([]);
        expect(getPactConnectionPartners({ connections: null, activeConnections: null }, ME)).toEqual([]);
        expect(getPactConnectionPartners({ connections: [null, { users: [] }] }, ME)).toEqual([]);
    });
});

describe('buildPactConnectionsQuery', () => {
    it('asks for the current user\'s connections from both sides, in one page', () => {
        expect(buildPactConnectionsQuery('42')).toEqual(expect.objectContaining({
            filterBy: 'acceptingUserId',
            query: '42',
            shouldCheckReverse: true,
            itemsPerPage: PACT_CONNECTIONS_PAGE_SIZE,
            pageNumber: 1,
        }));
    });
});

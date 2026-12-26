import { expect } from 'chai';
import sinon from 'sinon';
import ChallengesStore from '../../src/store/ChallengesStore';

/**
 * A challenge is served to anyone with its link, so what the queries select is what strangers
 * see. These pin the two rules that live in SQL: no first name from a private profile, and no
 * deactivated accounts on the board or in the count.
 */
describe('ChallengesStore — what a stranger with the link can see', () => {
    const setup = () => {
        const query = sinon.stub().resolves({ rows: [] });
        const store = new ChallengesStore({ read: { query }, write: { query } } as any);
        return { query, store };
    };
    const squash = (sql: string) => sql.replace(/\s+/g, ' ');
    const PUBLIC_FIRST_NAME = 'CASE WHEN u."settingsIsProfilePublic" AND u."settingsIsAccountSoftDeleted" IS NOT TRUE THEN u."firstName" END';

    it('selects a member\'s first name only from a public profile', async () => {
        const { query, store } = setup();
        await store.getStandings({
            id: 'c1', habitGoalId: 'g1', startDate: '2026-12-26', endDate: '2027-01-24',
        });

        const sql = squash(query.firstCall.args[0]);
        expect(sql).to.include(`${PUBLIC_FIRST_NAME} AS "firstName"`);
        expect(sql.split('u."firstName"').length - 1).to.equal(1);
        expect(sql).to.include('m.status = \'active\' AND u."settingsIsAccountSoftDeleted" IS NOT TRUE');
    });

    it('applies the same rule to the creator, and leaves deactivated members out of the count', async () => {
        const { query, store } = setup();
        await store.getDetailByToken('AbCdEf123456');
        await store.getDetailsForMember('u1');

        query.args.forEach(([raw]) => {
            const sql = squash(raw);
            expect(sql).to.include(`${PUBLIC_FIRST_NAME} as "creatorFirstName"`);
            expect(sql).to.not.include('"u"."firstName"');
            expect(sql).to.include('cm.status = \'active\' AND mu."settingsIsAccountSoftDeleted" IS NOT TRUE');
        });
    });
});

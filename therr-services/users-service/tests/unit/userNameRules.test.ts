import { expect } from 'chai';
import sinon from 'sinon';
import { getMentionedUserNames } from 'therr-js-utilities/mentions';
import Store from '../../src/store';
import { createUser, getUserByUserName, updateUser } from '../../src/handlers/users';
import { isRefusedUserName } from '../../src/handlers/helpers/user';
import { findReferralInviterId } from '../../src/handlers/helpers/usernameReferral';

const makeRes = () => {
    const res: any = {};
    res.status = sinon.stub().callsFake((code: number) => {
        res.statusCode = code;
        return res;
    });
    res.send = sinon.stub().callsFake((body: any) => {
        res.body = body;
        return res;
    });
    return res;
};

const headers = { 'x-userid': 'user-1', 'x-localecode': 'en-us', 'x-brand-variation': 'habits' };

describe('Username rules', () => {
    afterEach(() => {
        sinon.restore();
    });

    describe('looking someone up by username', () => {
        it('finds "sam" for a tag typed as "Sam"', async () => {
            const lookup = sinon.stub(Store.users, 'getUserByConditions').resolves([]);
            const res = makeRes();

            await getUserByUserName({ headers, params: { userName: 'Sam' } }, res);

            expect(lookup.args[0][0]).to.include({ userName: 'sam' });
            expect(res.statusCode).to.equal(404);
        });

        it('finds the inviter for a referral code typed as "Sam"', async () => {
            const lookup = sinon.stub(Store.users, 'findUser').resolves([{ id: 'inviter-1' }]);

            expect(await findReferralInviterId('Sam')).to.equal('inviter-1');
            expect(lookup.args[0][0]).to.deep.equal({ userName: 'sam' });
        });
    });

    describe('isRefusedUserName', () => {
        it('refuses a new name that ends in a period', () => {
            expect(isRefusedUserName('sam.')).to.equal(true);
            expect(isRefusedUserName(' Sam. ')).to.equal(true);
            expect(isRefusedUserName('sam.', 'sam')).to.equal(true);
        });

        it('refuses a new name that starts with a period or has two in a row', () => {
            expect(isRefusedUserName('.sam')).to.equal(true);
            expect(isRefusedUserName('sam..smith')).to.equal(true);
            expect(isRefusedUserName('a.b...c', 'a.b.c')).to.equal(true);
            expect(isRefusedUserName('.')).to.equal(true);
        });

        it('refuses a new name with a character a tag cannot hold', () => {
            expect(isRefusedUserName('sam-smith')).to.equal(true);
            expect(isRefusedUserName('sam smith')).to.equal(true);
            expect(isRefusedUserName('josé')).to.equal(true);
            expect(isRefusedUserName('sam-smith', 'sam')).to.equal(true);
            expect(isRefusedUserName('   ')).to.equal(true);
        });

        it('refuses exactly the names a tag cannot reach', () => {
            [
                'sam', 'sam.smith', 'a.b.c', '_sam_', '.sam', 'sam.', 'a..b', '..', 'sam._.b',
                'sam-smith', 'sam smith', 'josé', 'sam@home', '-sam', 'sam\n',
            ].forEach((name) => {
                const canBeTagged = getMentionedUserNames(`@${name}`)[0] === name.trim();

                expect(isRefusedUserName(name), name).to.equal(!canBeTagged);
            });
        });

        it('accepts single periods inside the name, and no name at all', () => {
            expect(isRefusedUserName('sam.smith')).to.equal(false);
            expect(isRefusedUserName('s.a.m')).to.equal(false);
            expect(isRefusedUserName(undefined, 'sam')).to.equal(false);
            expect(isRefusedUserName(null)).to.equal(false);
            expect(isRefusedUserName('')).to.equal(false);
        });

        it('lets someone keep the name they already have', () => {
            expect(isRefusedUserName('Sam.', 'sam.')).to.equal(false);
            expect(isRefusedUserName('.sam', '.sam')).to.equal(false);
            expect(isRefusedUserName('a..b', 'a..b')).to.equal(false);
            expect(isRefusedUserName('Sam-Smith', 'sam-smith')).to.equal(false);
            expect(isRefusedUserName('sam smith', 'sam smith ')).to.equal(false);
        });
    });

    describe('saving a username', () => {
        const save = async (body: any, currentUserName: string) => {
            sinon.stub(Store.users, 'getUserById').resolves([{ id: 'user-1', userName: currentUserName, accessLevels: [] }] as any);
            sinon.stub(Store.userOrganizations, 'get').resolves([]);
            const update = sinon.stub(Store.users, 'updateUser').resolves([{ id: 'user-1' }] as any);
            const res = makeRes();
            await updateUser({ headers, params: { id: 'user-1' }, body }, res);
            return { res, update };
        };

        it('answers 400 and saves nothing when a new name ends in a period', async () => {
            const { res, update } = await save({ userName: 'sam.', settingsBio: 'hi' }, 'sam');

            expect(res.statusCode).to.equal(400);
            expect(res.body.message).to.match(/^A username can only have letters/);
            expect(update.called).to.equal(false);
        });

        it('still saves the profile of someone who already has such a name', async () => {
            const { res, update } = await save({ userName: 'sam.', settingsBio: 'hi' }, 'sam.');

            expect(res.statusCode).to.equal(202);
            expect(update.calledOnce).to.equal(true);
        });

        it('answers 400 and saves nothing when a new name has two periods in a row', async () => {
            const { res, update } = await save({ userName: 'sam..smith' }, 'sam');

            expect(res.statusCode).to.equal(400);
            expect(update.called).to.equal(false);
        });

        it('still saves the profile of someone whose name has two periods in a row', async () => {
            const { res, update } = await save({ userName: 'sam..smith', settingsBio: 'hi' }, 'sam..smith');

            expect(res.statusCode).to.equal(202);
            expect(update.calledOnce).to.equal(true);
        });

        it('answers 400 and saves nothing when a new name has a hyphen', async () => {
            const { res, update } = await save({ userName: 'sam-smith' }, 'sam');

            expect(res.statusCode).to.equal(400);
            expect(update.called).to.equal(false);
        });

        it('still saves the profile of someone whose name has a hyphen', async () => {
            const { res, update } = await save({ userName: 'sam-smith', settingsBio: 'hi' }, 'sam-smith');

            expect(res.statusCode).to.equal(202);
            expect(update.calledOnce).to.equal(true);
        });

        it('refuses such a name at sign-up before looking anyone up', async () => {
            const lookup = sinon.stub(Store.users, 'findUser').resolves([]);
            const res = makeRes();

            await (createUser as any)({ headers, body: { email: 'a@test.com', userName: 'sam.' } }, res);

            expect(res.statusCode).to.equal(400);
            expect(lookup.called).to.equal(false);
        });
    });
});

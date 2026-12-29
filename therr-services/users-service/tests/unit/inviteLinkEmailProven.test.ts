/**
 * An invite link is only ever sent to the invited address, so signing up from it proves that e-mail, and a
 * later Google or Apple sign-in must not reset the password and phone number (`resetUnprovenAccount`).
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels } from 'therr-js-utilities/constants';
import { awsSES } from '../../src/api/aws';
import { createUserHelper } from '../../src/handlers/helpers/user';
import Store from '../../src/store';

const INVITED = 'invited@example.com';

describe('Signing up from an invite link', () => {
    let createUser: sinon.SinonStub;

    const signUp = async (email: string) => {
        await createUserHelper({ 'x-localecode': 'en-us', 'x-brand-variation': 'habits' } as any, {
            email, password: 'Passw0rd!x', userName: 'invited',
        } as any, { inviteToken: 'token' });
        return createUser.firstCall.args[0];
    };

    beforeEach(() => {
        sinon.stub(Store.invites, 'getInviteByToken').resolves({
            id: 'invite', requestingUserId: 'inviter', email: INVITED, isAccepted: false,
        } as any);
        sinon.stub(Store.invites, 'updateInvite').resolves([] as any);
        sinon.stub(Store.userConnections, 'createIfNotExist').resolves([] as any);
        sinon.stub(Store.verificationCodes, 'createCode').resolves([] as any);
        sinon.stub(Store.userAchievements, 'create').resolves([] as any);
        sinon.stub(Store.userLeaderboardScores, 'incrementPoints').resolves([] as any);
        sinon.stub(Store.users, 'updateUser').resolves([] as any);
        sinon.stub(awsSES, 'sendEmail').resolves({} as any);
        createUser = sinon.stub(Store.users, 'createUser').callsFake((params: any) => Promise.resolve([{ ...params, id: 'created' }]) as any);
    });

    afterEach(() => sinon.restore());

    it('records the invited e-mail as proven', async () => {
        const created = await signUp(INVITED);

        expect(JSON.parse(created.accessLevels)).to.include(AccessLevels.EMAIL_VERIFIED);
        expect(JSON.parse(created.verificationCodes)).to.deep.equal({ email: {} });
    });

    it('keeps the code when someone uses the link with another e-mail', async () => {
        const created = await signUp('other@example.com');

        expect(JSON.parse(created.accessLevels)).to.not.include(AccessLevels.EMAIL_VERIFIED);
        expect(JSON.parse(created.verificationCodes).email.code).to.be.a('string');
    });
});

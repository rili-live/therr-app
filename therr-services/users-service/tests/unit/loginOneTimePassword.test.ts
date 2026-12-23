/**
 * Signing in with an expired one-time password answered 500 `SQL:AUTH_ROUTES:ERROR`, so no client could tell
 * the person to request a new one (#3629). It must be a 403 with its own `errorCode`: the message is translated.
 */
import { expect } from 'chai';
import sinon from 'sinon';
import { AccessLevels, ErrorCodes } from 'therr-js-utilities/constants';
import Store from '../../src/store';
import { login } from '../../src/handlers/auth';
import { hashPassword } from '../../src/utilities/userHelpers';
import { validatePassword } from '../../src/utilities/passwordUtils';

const ONE_TIME = 'one-time-1';
const REGULAR = 'regular-password-1';

const makeRes = () => {
    const res: any = {};
    res.status = sinon.stub().returns(res);
    res.send = sinon.stub().returns(res);
    return res;
};

describe('one-time password sign-in', () => {
    let oneTimeHash: string;
    let regularHash: string;

    before(async () => {
        [oneTimeHash, regularHash] = await Promise.all([hashPassword(ONE_TIME), hashPassword(REGULAR)]);
    });

    afterEach(() => {
        sinon.restore();
    });

    const loginWith = async (password: string, locale = 'en-us') => {
        sinon.stub(Store.users, 'getUserByConditions').resolves([{
            id: 'user-1',
            accessLevels: [AccessLevels.EMAIL_VERIFIED],
            password: regularHash,
            oneTimePassword: `${oneTimeHash}:${Date.now() - 1000}`,
        }]);
        const res = makeRes();
        await (login as any)({ headers: { 'x-localecode': locale }, body: { userName: 'maya', password } }, res);
        return { status: res.status.firstCall.args[0], body: res.send.firstCall.args[0] };
    };

    ['en-us', 'es', 'fr-ca'].forEach((locale) => {
        it(`answers an expired one with 403 and its own error code (${locale})`, async () => {
            const { status, body } = await loginWith(ONE_TIME, locale);

            expect(status).to.equal(403);
            expect(body.errorCode).to.equal(ErrorCodes.ONE_TIME_PASSWORD_EXPIRED);
            expect(body.message).to.not.contain('SQL:');
        });
    });

    it('still answers a wrong password with 401 while an expired one is on the account', async () => {
        const { status, body } = await loginWith('neither-of-them');

        expect(status).to.equal(401);
        expect(body.errorCode).to.not.equal(ErrorCodes.ONE_TIME_PASSWORD_EXPIRED);
    });

    it('accepts the regular password while an expired one-time password is on the account', async () => {
        const isValid = await validatePassword({
            hashedPassword: regularHash,
            inputPassword: REGULAR,
            locale: 'en-us',
            oneTimePassword: `${oneTimeHash}:${Date.now() - 1000}`,
            res: makeRes(),
        });

        expect(isValid).to.equal(true);
    });
});

/**
 * Unit Tests for users-service request validation chains.
 *
 * Runs the actual express-validator chains against mock requests and asserts on
 * the collected validationResult — i.e. it exercises real validator behavior
 * rather than re-stating constants.
 */
import { expect } from 'chai';
import { validationResult } from 'express-validator';
import { createUserValidation, updateUserValidation } from '../../../../src/services/users/validation/users';
import { authenticateUserValidation } from '../../../../src/services/users/validation/auth';

// A valid version-4 UUID (3rd group starts with '4', variant nibble is 'a').
const VALID_V4_UUID = '550e8400-e29b-41d4-a716-446655440000';

const runValidation = async (chains: any[], req: any) => {
    for (let i = 0; i < chains.length; i += 1) {
        // express-validator chains mutate the request in place; run sequentially.
        await chains[i].run(req); // eslint-disable-line no-await-in-loop
    }
    return validationResult(req);
};

const buildReq = (overrides: any = {}) => ({
    params: { id: VALID_V4_UUID },
    query: {},
    body: {},
    ...overrides,
});

describe('updateUserValidation', () => {
    it('accepts empty-string phoneNumber and email (SSO accounts persist these as "")', async () => {
        // Regression: a bare `.optional()` only skips undefined/null, so an empty-string
        // phoneNumber/email would fail isMobilePhone/isEmail and 400 the entire update.
        // The deployed mobile Settings/CreateProfile screens send user.details.phoneNumber
        // (== '' for Apple/Google SSO users), so this must pass.
        const req = buildReq({
            body: {
                email: '',
                phoneNumber: '',
                firstName: 'Ada',
                lastName: 'Lovelace',
            },
        });

        const result = await runValidation(updateUserValidation, req);

        expect(result.isEmpty(), JSON.stringify(result.array())).to.be.eq(true);
    });

    it('accepts a well-formed phoneNumber and email', async () => {
        const req = buildReq({
            body: {
                email: 'ada@example.com',
                phoneNumber: '+14155552671',
            },
        });

        const result = await runValidation(updateUserValidation, req);

        expect(result.isEmpty(), JSON.stringify(result.array())).to.be.eq(true);
    });

    it('still rejects a non-empty but malformed email', async () => {
        const req = buildReq({
            body: { email: 'not-an-email' },
        });

        const result = await runValidation(updateUserValidation, req);

        expect(result.isEmpty()).to.be.eq(false);
        expect(result.array().some((e: any) => e.path === 'email')).to.be.eq(true);
    });

    it('still rejects a non-empty but malformed phoneNumber', async () => {
        const req = buildReq({
            body: { phoneNumber: 'abc123' },
        });

        const result = await runValidation(updateUserValidation, req);

        expect(result.isEmpty()).to.be.eq(false);
        expect(result.array().some((e: any) => e.path === 'phoneNumber')).to.be.eq(true);
    });

    it('passes the deactivation flag on as a real boolean, so the text "false" signs nobody out', async () => {
        const passedOn = async (settingsIsAccountSoftDeleted: any) => {
            const req = buildReq({ body: { settingsIsAccountSoftDeleted } });
            const result = await runValidation(updateUserValidation, req);
            expect(result.isEmpty(), JSON.stringify(result.array())).to.be.eq(true);
            return req.body.settingsIsAccountSoftDeleted;
        };

        expect(await passedOn('false')).to.be.eq(false);
        expect(await passedOn(false)).to.be.eq(false);
        expect(await passedOn('true')).to.be.eq(true);
        expect(await passedOn(true)).to.be.eq(true);
        expect(await passedOn(null)).to.be.eq(null);
    });

    it('accepts null for a name or setting the account never had', async () => {
        // The app sends the stored profile back, and names are optional in onboarding, so a new
        // account's first save carries null names.
        const req = buildReq({
            body: {
                userName: 'ada',
                firstName: null,
                lastName: null,
                isBusinessAccount: null,
                settingsEmailMarketing: null,
                settingsEmailBusMarketing: null,
                settingsIsProfilePublic: null,
                settingsPushMarketing: null,
                settingsPushBackground: null,
                settingsContentAlgorithm: null,
            },
        });

        const result = await runValidation(updateUserValidation, req);

        expect(result.isEmpty(), JSON.stringify(result.array())).to.be.eq(true);
    });

    it('still rejects a wrong type for a name or setting', async () => {
        const req = buildReq({
            body: { firstName: 42, settingsPushMarketing: 'sometimes', settingsContentAlgorithm: 'nope' },
        });

        const result = await runValidation(updateUserValidation, req);

        expect(result.array().map((e: any) => e.path)).to.have.members([
            'firstName', 'settingsPushMarketing', 'settingsContentAlgorithm',
        ]);
    });

    // Display format is what `UsersStore` writes, so it is what the app sends back.
    [
        '+1 317-555-1234',
        '+44 7911 123456',
        '+52 55 1234 5678',
        '+91 98765 43210',
        '+63 917 123 4567',
        '+502 5123 4567',
        '+447911123456',
    ].forEach((phoneNumber) => {
        it(`accepts the stored phone number ${phoneNumber} unchanged`, async () => {
            const req = buildReq({ body: { phoneNumber } });

            const result = await runValidation(updateUserValidation, req);

            expect(result.isEmpty(), JSON.stringify(result.array())).to.be.eq(true);
            expect(req.body.phoneNumber).to.be.eq(phoneNumber);
        });
    });

    it('drops the Apple sign-in placeholder instead of refusing the save', async () => {
        const req = buildReq({ body: { firstName: 'Ada', phoneNumber: 'apple-sso' } });

        const result = await runValidation(updateUserValidation, req);

        expect(result.isEmpty(), JSON.stringify(result.array())).to.be.eq(true);
        expect(JSON.parse(JSON.stringify(req.body))).to.deep.eq({ firstName: 'Ada' });
    });

    it('rejects a phone number that is not a string', async () => {
        const req = buildReq({ body: { phoneNumber: { a: 1 } } });

        const result = await runValidation(updateUserValidation, req);

        expect(result.array().map((e: any) => e.path)).to.deep.eq(['phoneNumber']);
    });

    // The parser can read these, but users-service skips its accounts-per-number cap for them
    ['+1317555ABCD', '+13175551234x5', 'hello +13175551234'].forEach((phoneNumber) => {
        it(`rejects ${phoneNumber}, which is not written like a phone number`, async () => {
            const result = await runValidation(updateUserValidation, buildReq({ body: { phoneNumber } }));

            expect(result.array().map((e: any) => e.path)).to.deep.eq(['phoneNumber']);
        });
    });

    it('rejects a non-UUID id param', async () => {
        const req = buildReq({ params: { id: 'not-a-uuid' }, body: {} });

        const result = await runValidation(updateUserValidation, req);

        expect(result.isEmpty()).to.be.eq(false);
        expect(result.array().some((e: any) => e.path === 'id')).to.be.eq(true);
    });
});

describe('createUserValidation', () => {
    it('accepts an empty-string phoneNumber (SSO/dashboard signup may omit it)', async () => {
        const req = buildReq({
            body: {
                email: 'ada@example.com',
                password: 'stronGpass1',
                phoneNumber: '',
            },
        });

        const result = await runValidation(createUserValidation, req);

        expect(result.isEmpty(), JSON.stringify(result.array())).to.be.eq(true);
    });

    it('still rejects a non-empty but malformed phoneNumber', async () => {
        const req = buildReq({
            body: {
                email: 'ada@example.com',
                password: 'stronGpass1',
                phoneNumber: 'abc123',
            },
        });

        const result = await runValidation(createUserValidation, req);

        expect(result.isEmpty()).to.be.eq(false);
        expect(result.array().some((e: any) => e.path === 'phoneNumber')).to.be.eq(true);
    });

    // Sent by the mobile app from a Firebase Test Lab device; labels the account for reports.
    it('accepts isTestDevice as a boolean, or omitted', async () => {
        const withFlag = await runValidation(createUserValidation, buildReq({
            body: { email: 'ada@example.com', password: 'stronGpass1', isTestDevice: true },
        }));
        const withoutFlag = await runValidation(createUserValidation, buildReq({
            body: { email: 'ada@example.com', password: 'stronGpass1' },
        }));

        expect(withFlag.isEmpty(), JSON.stringify(withFlag.array())).to.be.eq(true);
        expect(withoutFlag.isEmpty(), JSON.stringify(withoutFlag.array())).to.be.eq(true);
    });

    it('rejects a non-boolean isTestDevice', async () => {
        const result = await runValidation(createUserValidation, buildReq({
            body: { email: 'ada@example.com', password: 'stronGpass1', isTestDevice: 'yes' },
        }));

        expect(result.array().some((e: any) => e.path === 'isTestDevice')).to.be.eq(true);
    });
});

describe('authenticateUserValidation (SSO branch)', () => {
    it('accepts an empty-string userEmail when SSO fields are present (Apple omits email on repeat logins)', async () => {
        const req = buildReq({
            body: {
                isSSO: true,
                ssoProvider: 'apple',
                idToken: 'some-id-token',
                userEmail: '',
            },
        });

        const result = await runValidation(authenticateUserValidation, req);

        expect(result.isEmpty(), JSON.stringify(result.array())).to.be.eq(true);
    });
});

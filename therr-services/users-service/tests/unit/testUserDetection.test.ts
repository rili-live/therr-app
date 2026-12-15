import { expect } from 'chai';
import {
    getClosedTesterEmails,
    getTestUserReason,
    isTestUserSignup,
} from '../../src/utilities/testUserDetection';

/**
 * `main.users."isTestUser"` is a report label set once at signup. These cases pin which signups
 * get it, and, as importantly, that nothing about a real user's signup can set it by accident.
 */
describe('utilities/testUserDetection', () => {
    const noTesters = {};
    const testers = { PLAY_CLOSED_TESTER_EMAILS: ' First.Last@gmail.com , tester@example.com,, ' };

    describe('getTestUserReason', () => {
        it('labels a Firebase Test Lab device', () => {
            expect(getTestUserReason({ email: 'someone@example.com', isTestDevice: true }, noTesters)).to.equal('testDevice');
        });

        it('only accepts a literal true from the device, never a truthy string', () => {
            expect(getTestUserReason({ email: 'someone@example.com', isTestDevice: 'true' }, noTesters)).to.equal(undefined);
            expect(getTestUserReason({ email: 'someone@example.com', isTestDevice: 'false' }, noTesters)).to.equal(undefined);
            expect(getTestUserReason({ email: 'someone@example.com', isTestDevice: 1 }, noTesters)).to.equal(undefined);
        });

        it('labels a Test Lab Google account, whatever the case', () => {
            expect(getTestUserReason({ email: 'robo-123@cloudtestlabaccounts.com' }, noTesters)).to.equal('testLabEmail');
            expect(getTestUserReason({ email: 'Robo.123@CloudTestLabAccounts.com' }, noTesters)).to.equal('testLabEmail');
        });

        it('does not label a lookalike domain', () => {
            expect(getTestUserReason({ email: 'me@notcloudtestlabaccounts.company' }, noTesters)).to.equal(undefined);
            expect(getTestUserReason({ email: 'cloudtestlabaccounts.com@gmail.com' }, noTesters)).to.equal(undefined);
        });

        it('labels a configured closed tester, matched the way signup stores emails', () => {
            // gmail: case, dots and +tags are ignored on both sides.
            expect(getTestUserReason({ email: 'firstlast@gmail.com' }, testers)).to.equal('closedTesterEmail');
            expect(getTestUserReason({ email: 'First.Last+play@Gmail.com' }, testers)).to.equal('closedTesterEmail');
            expect(getTestUserReason({ email: 'TESTER@example.com' }, testers)).to.equal('closedTesterEmail');
        });

        it('does not label an email that is not on the list', () => {
            expect(getTestUserReason({ email: 'real.user@gmail.com' }, testers)).to.equal(undefined);
        });

        it('labels nobody by email when the list is unset or empty', () => {
            expect(getTestUserReason({ email: 'tester@example.com' }, noTesters)).to.equal(undefined);
            expect(getTestUserReason({ email: 'tester@example.com' }, { PLAY_CLOSED_TESTER_EMAILS: '' })).to.equal(undefined);
            expect(getTestUserReason({ email: 'tester@example.com' }, { PLAY_CLOSED_TESTER_EMAILS: ' , ,' })).to.equal(undefined);
        });

        it('treats a missing or malformed email as a real user rather than throwing', () => {
            expect(getTestUserReason({}, testers)).to.equal(undefined);
            expect(getTestUserReason({ email: '' }, testers)).to.equal(undefined);
            expect(getTestUserReason({ email: 'not-an-email' }, testers)).to.equal(undefined);
            expect(getTestUserReason({ email: 42 as any }, testers)).to.equal(undefined);
        });

        it('reads PLAY_CLOSED_TESTER_EMAILS from process.env by default', () => {
            const previous = process.env.PLAY_CLOSED_TESTER_EMAILS;
            process.env.PLAY_CLOSED_TESTER_EMAILS = 'env.tester@example.com';
            try {
                expect(isTestUserSignup({ email: 'env.tester@example.com' })).to.equal(true);
            } finally {
                if (previous === undefined) {
                    delete process.env.PLAY_CLOSED_TESTER_EMAILS;
                } else {
                    process.env.PLAY_CLOSED_TESTER_EMAILS = previous;
                }
            }
        });
    });

    describe('getClosedTesterEmails', () => {
        it('normalizes, trims and drops blanks', () => {
            expect([...getClosedTesterEmails(testers)].sort()).to.deep.equal(['firstlast@gmail.com', 'tester@example.com']);
        });
    });

    describe('isTestUserSignup', () => {
        it('is false for an ordinary signup', () => {
            expect(isTestUserSignup({ email: 'real.user@gmail.com', isTestDevice: false }, testers)).to.equal(false);
        });

        it('is true when any source matches', () => {
            expect(isTestUserSignup({ email: 'real.user@gmail.com', isTestDevice: true }, testers)).to.equal(true);
            expect(isTestUserSignup({ email: 'x@cloudtestlabaccounts.com' }, testers)).to.equal(true);
            expect(isTestUserSignup({ email: 'tester@example.com' }, testers)).to.equal(true);
        });
    });
});

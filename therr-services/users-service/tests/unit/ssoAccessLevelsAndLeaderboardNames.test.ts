/**
 * #3033 — a username-less SSO user must not be promoted to EMAIL_VERIFIED by logging in again,
 * and the leaderboard must not carry the first/last name of a private profile.
 */
import { expect } from 'chai';
import { AccessLevels } from 'therr-js-utilities/constants';
import { computeSSOLoginAccessLevels } from '../../src/handlers/helpers/user';
import { toPublicLeaderboardEntry } from '../../src/store/UserLeaderboardScoresStore';

describe('computeSSOLoginAccessLevels (#3033)', () => {
    it('gives a username-less user MISSING_PROPERTIES on the first login', () => {
        const levels = computeSSOLoginAccessLevels([], true);
        expect(levels).to.deep.equal([AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES]);
    });

    it('does not grant EMAIL_VERIFIED on the second login while the profile is still incomplete', () => {
        const afterFirst = computeSSOLoginAccessLevels([], true);
        const afterSecond = computeSSOLoginAccessLevels(afterFirst, true);
        const afterThird = computeSSOLoginAccessLevels(afterSecond, true);

        expect(afterSecond).to.deep.equal([AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES]);
        expect(afterThird).to.not.include(AccessLevels.EMAIL_VERIFIED);
    });

    it('grants EMAIL_VERIFIED once the user has a username', () => {
        const levels = computeSSOLoginAccessLevels([AccessLevels.EMAIL_VERIFIED_MISSING_PROPERTIES], false);
        expect(levels).to.include(AccessLevels.EMAIL_VERIFIED);
    });

    it('keeps unrelated levels and never duplicates one', () => {
        const levels = computeSSOLoginAccessLevels([AccessLevels.MOBILE_VERIFIED, AccessLevels.EMAIL_VERIFIED], false);
        expect(levels).to.have.members([AccessLevels.MOBILE_VERIFIED, AccessLevels.EMAIL_VERIFIED]);
        expect(levels).to.have.length(2);
    });

    it('tolerates a row with no access levels', () => {
        expect(computeSSOLoginAccessLevels(undefined, false)).to.deep.equal([AccessLevels.EMAIL_VERIFIED]);
    });
});

describe('toPublicLeaderboardEntry (#3033)', () => {
    const row = {
        userId: 'u1',
        userName: 'sam',
        firstName: 'Sam',
        lastName: 'Rivera',
        media: null,
        league: 'gold',
        points: '42',
    };

    it('keeps names for a public profile', () => {
        const entry = toPublicLeaderboardEntry({ ...row, settingsIsProfilePublic: true });
        expect(entry.firstName).to.equal('Sam');
        expect(entry.lastName).to.equal('Rivera');
        expect(entry.points).to.equal(42);
    });

    it('blanks names for a private profile but keeps the username', () => {
        const entry = toPublicLeaderboardEntry({ ...row, settingsIsProfilePublic: false });
        expect(entry.firstName).to.equal('');
        expect(entry.lastName).to.equal('');
        expect(entry.userName).to.equal('sam');
    });

    it('treats a missing flag as private, like sanitizeUserResult', () => {
        const entry = toPublicLeaderboardEntry({ ...row, settingsIsProfilePublic: null });
        expect(entry.firstName).to.equal('');
    });

    it('does not send the privacy flag on', () => {
        const entry: any = toPublicLeaderboardEntry({ ...row, settingsIsProfilePublic: true });
        expect(entry).to.not.have.property('settingsIsProfilePublic');
    });

    it('defaults league to null and non-numeric points to 0', () => {
        const entry = toPublicLeaderboardEntry({
            ...row, league: undefined, points: null, settingsIsProfilePublic: true,
        });
        expect(entry.league).to.equal(null);
        expect(entry.points).to.equal(0);
    });
});

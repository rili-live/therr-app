jest.mock('../../../services/UsersService', () => ({
    __esModule: true,
    default: {},
}));

// eslint-disable-next-line import/first
import UsersActions from '../Users';

const createActions = () => new (UsersActions as any)({}, { getItem: jest.fn(), setItem: jest.fn() });

describe('UsersActions.extractUserData', () => {
    // Regression: the habits companion derives "days together" from user.details.createdAt.
    // The whitelist dropped it, so every account read as 0 days old and the companion never grew.
    it('keeps the account createdAt on user details', () => {
        const { userData } = createActions().extractUserData({
            id: 'u1',
            userName: 'user1',
            createdAt: '2026-01-02T03:04:05.000Z',
        });

        expect(userData.createdAt).toBe('2026-01-02T03:04:05.000Z');
    });

    // Regression: iOS shows the EULA whenever this is falsy. The whitelist dropped it, so users who
    // had already agreed were asked again after every sign-in.
    it('keeps hasAgreedToTerms on user details', () => {
        const { userData } = createActions().extractUserData({ id: 'u1', userName: 'user1', hasAgreedToTerms: true });

        expect(userData.hasAgreedToTerms).toBe(true);
    });

    it('leaves hasAgreedToTerms out when the response does not carry it', () => {
        const { userData } = createActions().extractUserData({ id: 'u1', userName: 'user1' });

        // A present-but-undefined key would wipe the stored value when the details are merged.
        expect('hasAgreedToTerms' in userData).toBe(false);
    });

    // Regression: the habits companion counts "days together" from this app's firstSeenAt. The whitelist
    // dropped brandVariations, so it fell back to the account's age and a years-old Therr account that had
    // just joined Friends with Habits showed 2,000+ days together.
    it('keeps the per-app brandVariations memberships on user details', () => {
        const brandVariations = [
            {
                brand: 'therr', firstSeenAt: '2020-09-01T00:00:00.000Z', lastSeenAt: '2026-12-01T00:00:00.000Z', isActive: true,
            },
            {
                brand: 'habits', firstSeenAt: '2026-08-01T00:00:00.000Z', lastSeenAt: '2026-12-13T00:00:00.000Z', isActive: true,
            },
        ];
        const { userData } = createActions().extractUserData({ id: 'u1', userName: 'user1', brandVariations });

        expect(userData.brandVariations).toEqual(brandVariations);
    });

    it('leaves brandVariations out when the response does not carry it', () => {
        const { userData } = createActions().extractUserData({ id: 'u1', userName: 'user1' });

        expect('brandVariations' in userData).toBe(false);
    });
});

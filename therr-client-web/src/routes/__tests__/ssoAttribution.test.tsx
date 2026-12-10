/**
 * @jest-environment jsdom
 */
import { ATTRIBUTION_STORAGE_KEY } from 'therr-react/utilities/attribution';
import { LoginComponent } from '../Login';
import { RegisterComponent } from '../Register';

// The real module opens a socket at import; `login` reaches the components as a prop.
jest.mock('../../redux/actions/UsersActions', () => ({
    __esModule: true,
    default: { login: jest.fn(), register: jest.fn() },
}));

const ssoData = {
    isSSO: true, idToken: 'google-id-token', ssoProvider: 'google', userEmail: 'new.person@example.com',
};
const acquisition = { utmSource: 'google', utmCampaign: 'fwh-web', surface: 'web' };

const buildProps = (login: jest.Mock): any => ({
    location: { search: '', state: null },
    login,
    navigation: { navigate: jest.fn() },
    register: jest.fn(),
    translate: (key: string) => key,
    user: { isAuthenticated: false, details: {} },
});

// #3384: a first Google sign-in creates the account through the login endpoint, from either page.
describe('web SSO sends the session attribution', () => {
    const entryPoints: [string, (login: jest.Mock) => Promise<any>][] = [
        ['Login', (login) => new LoginComponent(buildProps(login)).loginSSO(ssoData)],
        ['Register', (login) => new RegisterComponent(buildProps(login)).registerSSO(ssoData)],
    ];

    beforeEach(() => {
        window.sessionStorage.clear();
        jest.spyOn(console, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    entryPoints.forEach(([name, submit]) => {
        it(`${name}: includes what was captured on landing`, async () => {
            window.sessionStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(acquisition));
            const login = jest.fn(() => Promise.resolve());

            await submit(login);

            expect(login).toHaveBeenCalledWith({ ...ssoData, userAcquisition: acquisition }, { google: 'google-id-token' });
        });

        it(`${name}: signs in without it when nothing was captured`, async () => {
            const login = jest.fn(() => Promise.resolve());

            await submit(login);

            expect((login.mock.calls as any)[0][0].userAcquisition).toBeUndefined();
        });
    });
});

import 'react-native';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

/**
 * The sign-up screen hands both forms (phone-first and email) one `register`, and that function
 * marks a registration from a Firebase Test Lab device (Google Play's pre-launch report) with
 * `isTestDevice: true`, so users-service labels the account `isTestUser` for reports. Pinned at
 * the screen, because a form wired straight to `this.props.register` again would drop the flag
 * on that path with no error anywhere.
 */

let mockIsTestLab = false;
jest.mock('../../main/utilities/analyticsCollection', () => ({
    isRunningInFirebaseTestLab: () => mockIsTestLab,
}));

// Niche builds of this screen log sign-up events through @react-native-firebase/analytics, whose
// native module is absent under Jest. Mocked at the package so the test runs on general and on
// every niche branch that merges it down.
jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn(() => Promise.resolve()),
    setUserId: jest.fn(() => Promise.resolve()),
    setUserProperties: jest.fn(() => Promise.resolve()),
}));

jest.mock('therr-react/services', () => ({
    ApiService: {},
    UsersService: { getInviteByToken: jest.fn() },
}));

jest.mock('react-redux', () => ({
    ...jest.requireActual('react-redux'),
    useSelector: (selector: (state: any) => any) => selector({ user: { settings: {} } }),
}));

jest.mock('../../main/utilities/rememberedProfiles', () => ({
    getRememberedProfiles: jest.fn(() => Promise.resolve([])),
    rememberCurrentUser: jest.fn(() => Promise.resolve()),
    forgetProfile: jest.fn(() => Promise.resolve([])),
}));

jest.mock('react-native-toast-message', () => {
    const MockToast = () => null;
    MockToast.show = jest.fn();
    MockToast.hide = jest.fn();
    return { __esModule: true, default: MockToast };
});

jest.mock('@invertase/react-native-apple-authentication', () => ({
    appleAuth: { isSupported: false },
    AppleButton: { Type: { SIGN_IN: 'SIGN_IN' } },
}));

jest.mock('../../main/components/LoginButtons/GoogleSignInButton', () => function MockGoogleSignInButton() {
    return null;
});

jest.mock('../../main/components/LoginButtons/AppleSignInButton', () => function MockAppleSignInButton() {
    return null;
});

jest.mock('../../main/components/Modals/AccountPickerModal', () => function MockAccountPickerModal() {
    return null;
});

jest.mock('react-native-country-picker-modal');
jest.mock('react-native-phone-input');
jest.mock('react-native-date-picker', () => 'DatePicker');

// Note: must be required after the mocks above.
const { RegisterComponent } = require('../../main/routes/Register');

const buildScreen = () => {
    const register = jest.fn(() => Promise.resolve());
    const screen = new RegisterComponent({
        register,
        login: jest.fn(),
        setPreLoginLocale: jest.fn(),
        navigation: { setOptions: jest.fn(), navigate: jest.fn() },
        route: { params: {} },
        user: { settings: {} },
    });
    return { screen, register };
};

describe('Register screen — Test Lab devices', () => {
    beforeEach(() => {
        mockIsTestLab = false;
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('marks a registration from a Firebase Test Lab device', () => {
        mockIsTestLab = true;
        const { screen, register } = buildScreen();

        screen.registerFromDevice({ email: 'robo@example.com', password: 'strinG123!' });

        expect(register).toHaveBeenCalledWith({ email: 'robo@example.com', password: 'strinG123!', isTestDevice: true });
    });

    it('passes an ordinary device\'s registration through unchanged', () => {
        const { screen, register } = buildScreen();
        const registration = { email: 'person@example.com', password: 'strinG123!' };

        screen.registerFromDevice(registration);

        expect(register).toHaveBeenCalledWith(registration);
        expect((register.mock.calls[0] as any[])[0]).not.toHaveProperty('isTestDevice');
    });

    it('gives both sign-up forms the flagging register, not the raw action', () => {
        const { screen, register } = buildScreen();
        const rendered = (signupMethod: 'phone' | 'email') => {
            screen.state = { ...screen.state, signupMethod };
            return screen.render();
        };
        // Walk the element tree for the form that received a `register` prop.
        const findRegisterProp = (node: any): any => {
            if (!node || typeof node !== 'object') {
                return undefined;
            }
            if (Array.isArray(node)) {
                return node.map(findRegisterProp).find(Boolean);
            }
            if (node.props?.register) {
                return node.props.register;
            }
            return findRegisterProp(node.props?.children);
        };

        [rendered('phone'), rendered('email')].forEach((tree) => {
            const formRegister = findRegisterProp(tree);
            expect(formRegister).toBe(screen.registerFromDevice);
            expect(formRegister).not.toBe(register);
        });
    });
});

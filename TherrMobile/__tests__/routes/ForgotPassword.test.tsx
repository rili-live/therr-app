import 'react-native';

jest.mock('../../main/utilities/VerificationCodesService', () => ({
    __esModule: true,
    default: { requestOneTimePassword: jest.fn() },
}));

import { ForgotPassword } from '../../main/routes/ForgotPassword';
import VerificationCodesService from '../../main/utilities/VerificationCodesService';

const mockRequest = VerificationCodesService.requestOneTimePassword as jest.Mock;
const flush = () => new Promise((resolve) => { setImmediate(resolve); });

const buildScreen = () => {
    const screen: any = new (ForgotPassword as any)({ navigation: {}, user: { settings: { locale: 'en-us' } } });
    screen.setState = (update: any) => { screen.state = { ...screen.state, ...update }; };
    screen.state.inputs.email = 'someone@example.com';
    return screen;
};

describe('ForgotPassword', () => {
    it('says so when the request never got an answer, and drops the message once it is sent (#3770)', async () => {
        mockRequest.mockRejectedValueOnce(new Error('timeout of 25000ms exceeded')).mockResolvedValueOnce({});
        const screen = buildScreen();

        screen.onSubmit();
        await flush();
        expect(screen.state).toMatchObject({
            errorMsg: 'Connection error. Please try again later.', successMsg: '', isSubmitting: false,
        });

        screen.onSubmit();
        await flush();
        expect(screen.state.errorMsg).toBe('');
        expect(screen.state.successMsg).toBeTruthy();
    });
});

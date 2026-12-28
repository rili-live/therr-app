/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { mount } from 'enzyme';
import { act } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import VerificationCodesService from '../../services/VerificationCodesService';
import { EmailVerificationComponent } from '../EmailVerification';

jest.mock('../../store', () => ({ __esModule: true, default: { dispatch: jest.fn() } }));
jest.mock('../Login', () => ({ routeAfterLogin: '/' }));
jest.mock('../../services/VerificationCodesService', () => ({
    __esModule: true,
    default: { verifyEmail: jest.fn(), resendVerification: jest.fn() },
}));

describe('EmailVerification', () => {
    const resend = async (error: any) => {
        (VerificationCodesService.verifyEmail as jest.Mock).mockRejectedValue({ message: 'Token has expired' });
        (VerificationCodesService.resendVerification as jest.Mock).mockRejectedValue(error);
        const wrapper = mount(
            <MemoryRouter>
                <MantineProvider>
                    <EmailVerificationComponent navigation={{ navigate: jest.fn() }} translate={(key: string) => key} />
                </MantineProvider>
            </MemoryRouter>,
        );
        await act(async () => {}); // the link's own check, which fails first
        wrapper.update();
        await act(async () => {
            (wrapper.find(EmailVerificationComponent).instance() as any).onSubmit({ preventDefault: () => {} });
        });
        wrapper.update();
        return wrapper.text();
    };

    // The page used to stay exactly as it was, so the person went on waiting for an e-mail
    it('says so when a new e-mail could not be sent', async () => {
        expect(await resend({ statusCode: 500, message: 'SQL:USER_ROUTES:ERROR' })).toContain('failedMessageResend');
    });

    it('still names an unknown e-mail address', async () => {
        const text = await resend({ statusCode: 404, message: 'User not found' });

        expect(text).toContain('failedMessageUserNotFound');
        expect(text).not.toContain('failedMessageResend');
    });
});

import { Platform } from 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';
import { Dialog, Provider as PaperProvider } from 'react-native-paper';
import EulaPromptModal from '../../main/components/Modals/EulaPromptModal';
import ModalButton from '../../main/components/Modals/ModalButton';
import { buildStyles as buildButtonsStyles } from '../../main/styles/buttons';
import { isEulaAgreementNeeded } from '../../main/utilities/eulaAgreement';
import { showToast } from '../../main/utilities/toasts';
import translator from '../../main/utilities/translator';

jest.mock('react-redux', () => ({ useSelector: (selector: any) => selector({ user: { settings: {} } }) }));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn() } }));

/**
 * iOS users must accept the EULA before posting anywhere (App Store Guideline 1.2). The check used to sit on the
 * map's create buttons only, so thoughts, groups and DMs never asked, and Friends with Habits has no map at all.
 */
const translate = (key: string, params?: any) => translator('en-us', key, params);
const signedIn = (details: any) => ({ isAuthenticated: true, details: { id: 'u1', ...details } });

describe('isEulaAgreementNeeded', () => {
    const originalOS = Platform.OS;

    beforeEach(() => { (Platform as any).OS = 'ios'; });
    afterEach(() => { (Platform as any).OS = originalOS; });

    it('asks a signed-in account that has not agreed', () => {
        expect(isEulaAgreementNeeded(signedIn({ hasAgreedToTerms: false }))).toBe(true);
        expect(isEulaAgreementNeeded(signedIn({}))).toBe(true);
    });

    it('does not ask an account that agreed', () => {
        expect(isEulaAgreementNeeded(signedIn({ hasAgreedToTerms: true }))).toBe(false);
    });

    it('does not ask when signed out, although the last account\'s id is still stored', () => {
        expect(isEulaAgreementNeeded({ isAuthenticated: false, details: { id: 'u1' } })).toBe(false);
        expect(isEulaAgreementNeeded(undefined)).toBe(false);
    });

    it('does not ask on Android', () => {
        (Platform as any).OS = 'android';
        expect(isEulaAgreementNeeded(signedIn({ hasAgreedToTerms: false }))).toBe(false);
    });
});

describe('EulaPromptModal', () => {
    // Paper's Modal animates on mount; unmount every renderer so the animation cannot outlive Jest.
    let component: renderer.ReactTestRenderer;

    const renderModal = async (props: any) => {
        await act(async () => {
            component = renderer.create(
                <PaperProvider>
                    <EulaPromptModal
                        isVisible
                        onAgree={jest.fn(() => Promise.resolve())}
                        onDecline={jest.fn()}
                        translate={translate}
                        themeButtons={buildButtonsStyles('light')}
                        {...props}
                    />
                </PaperProvider>,
            );
        });
    };
    const button = (title: string) => component.root.findAllByType(ModalButton).find((node) => node.props.title === title)!;
    const press = async (title: string) => {
        await act(async () => { await button(title).props.onPress(); });
    };

    beforeEach(() => { (showToast.error as any).mockClear(); });
    afterEach(async () => { await act(async () => { component.unmount(); }); });

    it('cannot be closed by tapping outside it', async () => {
        await renderModal({});

        expect(component.root.findByType(Dialog).props.dismissable).toBe(false);
    });

    it('saves on Agree, and signs out on Log Out', async () => {
        const onAgree = jest.fn(() => Promise.resolve());
        const onDecline = jest.fn();
        await renderModal({ onAgree, onDecline });

        await press('Agree');
        expect(onAgree).toHaveBeenCalledTimes(1);
        expect(onDecline).not.toHaveBeenCalled();

        await press('Log Out');
        expect(onDecline).toHaveBeenCalledTimes(1);
    });

    it('says so when the save fails, and lets the person tap Agree again', async () => {
        const onAgree = jest.fn(() => Promise.reject(new Error('Network Error')));
        await renderModal({ onAgree });

        await press('Agree');
        expect(showToast.error).toHaveBeenCalledWith({ text1: translate('modals.eulaPrompt.saveFailed') });
        expect(button('Agree').props.disabled).toBe(false);

        await press('Agree');
        expect(onAgree).toHaveBeenCalledTimes(2);
    });
});

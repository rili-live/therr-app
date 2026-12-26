import 'react-native';
import React from 'react';
import { Provider } from 'react-redux';
import Toast from 'react-native-toast-message';
import { UsersService } from 'therr-react/services';
import { CreateProfile } from '../../main/routes/CreateProfile/index';
import CreateProfileInterests from '../../main/components/0_First_Time_UI/onboarding-stages/CreateProfileInterests';
import CreateProfilePicture from '../../main/components/0_First_Time_UI/onboarding-stages/CreateProfilePicture';
import InterestsLoadError from '../../main/components/0_First_Time_UI/onboarding-stages/InterestsLoadError';
import { hasBypassedInterestsRedirect, resetInterestsRedirectBypass } from '../../main/utilities/interestsRedirectGuard';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

// The onboarding flow advances by calling `scrollViewRef.scrollTo(...)` inside
// the `.finally()` of every submit. The ref is a `react-native-keyboard-controller`
// KeyboardAwareScrollView, whose imperative handle exposes `scrollTo` but NOT the
// legacy `scrollToPosition`. A previous bug called `scrollToPosition`, which threw
// inside `.finally()` and left `isSubmitting` permanently `true` — silently locking
// users out of the rest of onboarding. These mocks reproduce that real ref shape so
// a regression (calling a method the ref does not have) makes the tests fail.
const mockScrollTo = jest.fn();
jest.mock('react-native-keyboard-controller', () => {
    const ReactLib = require('react');
    const { View } = require('react-native');
    const KeyboardAwareScrollView = ReactLib.forwardRef((props: any, ref: any) => {
        ReactLib.useImperativeHandle(ref, () => ({
            // Intentionally only the methods the real ref provides. No scrollToPosition.
            scrollTo: mockScrollTo,
            assureFocusedInputVisible: jest.fn(),
        }), []);
        return <View>{props.children}</View>;
    });
    return { KeyboardAwareScrollView };
});

jest.mock('react-native-toast-message', () => {
    const MockToast = () => null;
    MockToast.show = jest.fn();
    MockToast.hide = jest.fn();
    return { __esModule: true, default: MockToast };
});

jest.mock('lottie-react-native', () => 'LottieView');

// This file exercises the full Therr stage order. HABITS trims it (no interests, no
// phone stage) and is covered separately in CreateProfile.habits.test.tsx; pinning the
// brand keeps these tests meaning the same thing on `general` and on niche branches.
jest.mock('../../main/config/brandConfig', () => ({
    ...jest.requireActual('../../main/config/brandConfig'),
    CURRENT_BRAND_VARIATION: 'therr',
}));

jest.mock('@notifee/react-native', () => ({
    __esModule: true,
    default: { createChannel: jest.fn() },
    AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
    AndroidVisibility: { PUBLIC: 1 },
}));

jest.mock('react-native-blob-util', () => ({
    fetch: jest.fn(),
    wrap: jest.fn(),
}));

jest.mock('../../main/components/UserContent/UserImage', () => {
    return function MockUserImage() {
        return null;
    };
});

jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('therr-react/services', () => ({
    UsersService: {
        getInterests: jest.fn().mockResolvedValue({ data: {} }),
    },
    ApiService: {
        verifyPhone: jest.fn().mockResolvedValue({}),
        validateCode: jest.fn().mockResolvedValue({}),
    },
}));

const mockUploadImage = jest.fn();
jest.mock('../../main/utilities/uploadImage', () => ({
    __esModule: true,
    default: (...args: any[]) => mockUploadImage(...args),
}));

jest.mock('../../main/utilities/content', () => ({
    getUserImageUri: jest.fn().mockReturnValue('https://example.com/image.jpg'),
    signImageUrl: jest.fn().mockResolvedValue({ data: { url: ['https://signed-url.com'] } }),
}));

jest.mock('../../main/utilities/areaUtils', () => ({
    getImagePreviewPath: jest.fn(),
}));

const mockSyncMobileContacts = jest.fn().mockResolvedValue({ contacts: [], matchedUsers: [] });
jest.mock('../../main/utilities/contacts', () => ({
    synceMobileContacts: (...args: any[]) => mockSyncMobileContacts(...args),
}));

const mockMarkContactsSynced = jest.fn().mockResolvedValue({});
const mockMarkContactsSkipped = jest.fn().mockResolvedValue({});
const mockMarkInterestsSelected = jest.fn().mockResolvedValue({});
jest.mock('../../main/utilities/profileCompletion', () => ({
    markContactsSynced: (...args: any[]) => mockMarkContactsSynced(...args),
    markContactsSkipped: (...args: any[]) => mockMarkContactsSkipped(...args),
    markInterestsSelected: (...args: any[]) => mockMarkInterestsSelected(...args),
}));

const mockStore = {
    getState: () => ({ user: { settings: { mobileThemeName: 'light' } } }),
    subscribe: () => () => {},
    dispatch: () => {},
};

beforeEach(() => {
    jest.useFakeTimers();
    mockScrollTo.mockClear();
});

afterEach(() => {
    jest.clearAllMocks();
    jest.clearAllTimers();
});

const mockUser = {
    details: {
        id: 'user-123',
        email: 'test@example.com',
        phoneNumber: '',
        firstName: 'Test',
        lastName: 'User',
        userName: 'testuser',
    },
    settings: {
        mobileThemeName: 'light',
        locale: 'en-us',
    },
};

const buildProps = (overrides: any = {}) => ({
    navigation: {
        navigate: jest.fn(),
        push: jest.fn(),
        setOptions: jest.fn(),
        goBack: jest.fn(),
        canGoBack: jest.fn().mockReturnValue(true),
    },
    route: { params: {} },
    user: mockUser,
    updateUser: jest.fn().mockResolvedValue({}),
    updateUserInterests: jest.fn().mockResolvedValue({}),
    ...overrides,
});

const renderCreateProfile = (props: any) => {
    const ref = React.createRef<CreateProfile>();
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <Provider store={mockStore as any}>
                <CreateProfile ref={ref} {...props} />
            </Provider>
        );
    });
    return { ref, component: component! };
};

describe('CreateProfile (onboarding flow)', () => {
    describe('Form gating — users must be able to advance', () => {
        it('enables the details step when a valid username is present', () => {
            const { ref } = renderCreateProfile(buildProps());
            // username "testuser" (>= 3 chars), not submitting → not disabled.
            expect(ref.current!.isFormUserDetailsDisabled()).toBe(false);
        });

        it('disables the details step when the username is too short', () => {
            const { ref } = renderCreateProfile(buildProps());
            act(() => { ref.current!.onInputChange('userName', 'ab'); });
            expect(ref.current!.isFormUserDetailsDisabled()).toBe(true);
        });

        it('does NOT keep the interests step permanently disabled (selection is gated in the child)', () => {
            // The interests submit gate lives inside CreateProfileInterests; the parent
            // must only block while a submit is in flight, never indefinitely.
            const { ref } = renderCreateProfile(buildProps());
            expect(ref.current!.isFormInterestsDisabled()).toBe(false);
        });
    });

    describe('Stage advancement', () => {
        it('advances details → interests after a successful submit', async () => {
            const { ref } = renderCreateProfile(buildProps());
            await act(async () => {
                ref.current!.onSubmit('details');
                await Promise.resolve();
            });
            expect(ref.current!.state.stage).toBe('interests');
        });

        it('advances interests → picture after submitting interests', async () => {
            const { ref } = renderCreateProfile(buildProps());
            await act(async () => {
                ref.current!.onSubmitInterests('interests', []);
                await Promise.resolve();
            });
            expect(ref.current!.state.stage).toBe('picture');
        });

        it('advances picture → phone via onContinue', () => {
            const { ref } = renderCreateProfile(buildProps());
            act(() => { ref.current!.onContinue(); });
            expect(ref.current!.state.stage).toBe('phone');
        });

        it('advances phone → contacts so the contact-sync ask is a real step', async () => {
            const { ref } = renderCreateProfile(buildProps());
            act(() => { ref.current!.onPhoneInputChange('phoneNumber', '+15555555555', true); });
            await act(async () => {
                ref.current!.onSubmit('phone');
                await Promise.resolve();
            });
            expect(ref.current!.state.stage).toBe('contacts');
        });

        it('saves the verified number, not the one the profile held before', async () => {
            // Any other number counts as a phone change on the server, which revokes the verification.
            const props = buildProps({
                route: { params: { stage: 'phone' } },
                user: { ...mockUser, details: { ...mockUser.details, phoneNumber: 'apple-sso' } },
            });
            const { ref } = renderCreateProfile(props);
            act(() => { ref.current!.onPhoneInputChange('phoneNumber', '+15555555555', true); });

            await act(async () => { await ref.current!.onSubmit('phone', false, '+15555555555'); });

            expect(props.updateUser).toHaveBeenCalledWith('user-123', expect.objectContaining({ phoneNumber: '+15555555555' }));
        });

        it('starts at the stage the profile checklist hands off', () => {
            const { ref } = renderCreateProfile(buildProps({
                route: { params: { stage: 'contacts', isGuidedStep: true } },
            }));
            expect(ref.current!.state.stage).toBe('contacts');
        });
    });

    describe('Guided progress', () => {
        it('numbers each stage so the progress bar fills as the user advances', () => {
            const { ref } = renderCreateProfile(buildProps());

            expect(ref.current!.getStageStepNumber('details')).toBe(1);
            expect(ref.current!.getStageStepNumber('interests')).toBe(2);
            expect(ref.current!.getStageStepNumber('picture')).toBe(3);
            expect(ref.current!.getStageStepNumber('phone')).toBe(4);
            expect(ref.current!.getStageStepNumber('contacts')).toBe(5);
            // `invite` sits past the tracked stages — the bar reads as full.
            expect(ref.current!.getStageStepNumber('invite')).toBe(5);
        });

        it('steps backward through the flow rather than leaving the screen', () => {
            const props = buildProps({ route: { params: { stage: 'picture' } } });
            const { ref } = renderCreateProfile(props);

            act(() => { ref.current!.onGoBackStage(); });

            expect(ref.current!.state.stage).toBe('interests');
            expect(props.navigation.goBack).not.toHaveBeenCalled();
        });

        it('leaves the screen when backing out of the first stage', () => {
            const props = buildProps();
            const { ref } = renderCreateProfile(props);

            act(() => { ref.current!.onGoBackStage(); });

            expect(props.navigation.goBack).toHaveBeenCalled();
        });
    });

    describe('Contact sync step', () => {
        it('records the sync so the checklist and people list both see it as done', async () => {
            const props = buildProps();
            const { ref } = renderCreateProfile(props);

            await act(async () => {
                await ref.current!.onSyncContacts();
            });

            expect(mockMarkContactsSynced).toHaveBeenCalledWith('user-123');
            expect(props.navigation.navigate).toHaveBeenCalledWith('PhoneContacts', expect.any(Object));
            expect(ref.current!.state.isSyncingContacts).toBe(false);
        });

        it('surfaces an error and clears the spinner when the sync fails', async () => {
            mockSyncMobileContacts.mockRejectedValueOnce(new Error('permissions-denied'));
            const props = buildProps();
            const { ref } = renderCreateProfile(props);

            await act(async () => {
                await ref.current!.onSyncContacts();
            });

            expect(ref.current!.state.isSyncingContacts).toBe(false);
            expect(ref.current!.state.errorMsg).toBeTruthy();
            expect(mockMarkContactsSynced).not.toHaveBeenCalled();
            expect(props.navigation.navigate).not.toHaveBeenCalledWith('PhoneContacts', expect.any(Object));
        });

        it('treats a failed contacts lookup as an error, not as "nobody here"', async () => {
            mockSyncMobileContacts.mockResolvedValueOnce({ contacts: [{}], matchedUsers: [], isMatchingFailed: true });
            const props = buildProps();
            const { ref } = renderCreateProfile(props);

            await act(async () => {
                await ref.current!.onSyncContacts();
            });

            expect(ref.current!.state.errorMsg).toBe('We could not sync your contacts. Please try again.');
            expect(mockMarkContactsSynced).not.toHaveBeenCalled();
            expect(props.navigation.navigate).not.toHaveBeenCalledWith('PhoneContacts', expect.any(Object));
        });

        it('records a skip and moves on to the invite stage during first-run onboarding', () => {
            const { ref } = renderCreateProfile(buildProps({ route: { params: { stage: 'contacts' } } }));

            act(() => { ref.current!.onSkipContactsSync(); });

            expect(mockMarkContactsSkipped).toHaveBeenCalledWith('user-123');
            expect(ref.current!.state.stage).toBe('invite');
        });

        it('returns to the profile instead of the invite stage when entered from the checklist', () => {
            const props = buildProps({ route: { params: { stage: 'contacts', isGuidedStep: true } } });
            const { ref } = renderCreateProfile(props);

            act(() => { ref.current!.onSkipContactsSync(); });

            expect(props.navigation.goBack).toHaveBeenCalled();
            expect(props.navigation.navigate).not.toHaveBeenCalledWith('Map');
        });
    });

    describe('Interests that do not load', () => {
        const getInterests = UsersService.getInterests as jest.Mock<any>;
        const interests = {
            'categories.music': [{ id: 'i1', categoryKey: 'categories.music', emoji: '🎸', displayNameKey: 'interests.rock' }],
        };
        const renderInterestsStage = async () => {
            const result = renderCreateProfile(buildProps({ route: { params: { stage: 'interests' } } }));
            await act(async () => {});
            return result;
        };

        beforeEach(() => resetInterestsRedirectBypass());

        it.each([
            // What the interceptor makes of a GET without a connection
            ['no connection', () => getInterests.mockResolvedValueOnce({ data: {}, isOfflineFallback: true })],
            ['a server error', () => getInterests.mockRejectedValueOnce({ statusCode: 500 })],
            ['an empty list', () => getInterests.mockResolvedValueOnce({ data: {} })],
        ])('offers Retry after %s, and shows the list once it loads', async (_, failOnce) => {
            failOnce();
            const { component } = await renderInterestsStage();
            expect(component.root.findAllByType(CreateProfileInterests)).toHaveLength(0);

            getInterests.mockResolvedValueOnce({ data: interests });
            await act(async () => { component.root.findByType(InterestsLoadError).props.onRetry(); });

            expect(component.root.findAllByType(InterestsLoadError)).toHaveLength(0);
            expect(component.root.findByType(CreateProfileInterests).props).toMatchObject({
                availableInterests: interests,
                isLoading: false,
            });
        });

        it('offers a way past the step, which is not asked again right away', async () => {
            getInterests.mockResolvedValueOnce({ data: {}, isOfflineFallback: true });
            const { ref, component } = await renderInterestsStage();

            await act(async () => { component.root.findByType(InterestsLoadError).props.onSkip(); });

            expect(ref.current!.state.stage).toBe('picture');
            expect(hasBypassedInterestsRedirect()).toBe(true);
            expect(mockMarkInterestsSelected).not.toHaveBeenCalled();
        });
    });

    describe('Profile picture', () => {
        const pickPicture = async (updateUser: any) => {
            mockUploadImage.mockImplementation(() => Promise.resolve({ path: 'stored/picture.jpg' }));
            const { ref, component } = renderCreateProfile(buildProps({ route: { params: { stage: 'picture' } }, updateUser }));
            await act(async () => {
                (component.root.findByType(CreateProfilePicture).instance as any).onDoneCropping({ path: 'local/picture.jpg' });
            });
            return ref;
        };

        it('says so, and drops the preview, when the uploaded picture could not be saved', async () => {
            const updateUser = jest.fn(() => Promise.reject(new Error('timeout of 25000ms exceeded')));
            const ref = await pickPicture(updateUser);

            expect(updateUser).toHaveBeenCalledTimes(1);
            expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: 'Photo Not Saved' }));
            expect(ref.current!.state.croppedImageDetails).toEqual({});
        });

        it('gives the reason when the server refuses the picture', async () => {
            await pickPicture(jest.fn(() => Promise.reject({ statusCode: 400, message: 'Restricted Media' })));

            expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: 'Photo Not Saved', text2: 'Restricted Media' }));
        });

        it('keeps a second picture when the first one fails late', async () => {
            let failFirst: any;
            const updateUser = jest.fn()
                .mockImplementationOnce(() => new Promise((_, reject) => { failFirst = reject; }))
                .mockImplementation(() => Promise.resolve({}));
            mockUploadImage.mockImplementation(() => Promise.resolve({ path: 'stored/picture.jpg' }));
            const { ref, component } = renderCreateProfile(buildProps({ route: { params: { stage: 'picture' } }, updateUser }));
            const step = component.root.findByType(CreateProfilePicture).instance as any;

            await act(async () => { step.onDoneCropping({ path: 'local/first.jpg' }); });
            await act(async () => { step.onDoneCropping({ path: 'local/second.jpg' }); });
            await act(async () => { failFirst(new Error('timeout of 25000ms exceeded')); });

            expect(Toast.show).not.toHaveBeenCalled();
            expect(ref.current!.state.croppedImageDetails).toEqual({ path: 'local/second.jpg' });
        });

        it('keeps the preview, without an error, when it was saved', async () => {
            const ref = await pickPicture(jest.fn(() => Promise.resolve({})));

            expect(Toast.show).not.toHaveBeenCalled();
            expect(ref.current!.state.croppedImageDetails).toEqual({ path: 'local/picture.jpg' });
        });
    });

    describe('Regression: submit must never leave isSubmitting stuck true', () => {
        // This is the bug that locked users out of onboarding. After any submit
        // resolves, the `.finally()` scrolls the view and clears `isSubmitting`.
        // If the scroll call uses a method the ref does not implement, it throws
        // before `isSubmitting` is reset, disabling the button forever.

        it('clears isSubmitting and uses scrollTo (not scrollToPosition) after a successful submit', async () => {
            const { ref } = renderCreateProfile(buildProps());
            await act(async () => {
                ref.current!.onSubmit('details');
                await Promise.resolve();
            });
            expect(ref.current!.state.isSubmitting).toBe(false);
            expect(mockScrollTo).toHaveBeenCalled();
        });

        it('clears isSubmitting even when the update request fails', async () => {
            const updateUser = jest.fn().mockRejectedValue({ statusCode: 500 });
            const { ref } = renderCreateProfile(buildProps({ updateUser }));
            await act(async () => {
                ref.current!.onSubmit('details');
                await Promise.resolve();
            });
            expect(ref.current!.state.isSubmitting).toBe(false);
        });

        it('says so when the profile could not be saved for lack of a connection, until the next try', async () => {
            // The shape a timeout or a lost connection has: no `statusCode`
            const updateUser = jest.fn().mockRejectedValueOnce(new Error('timeout of 25000ms exceeded')).mockResolvedValue({});
            const { ref } = renderCreateProfile(buildProps({ updateUser }));
            await act(async () => { ref.current!.onSubmit('details'); });
            expect(ref.current!.state).toMatchObject({
                stage: 'details',
                isSubmitting: false,
                errorMsg: 'Connection error. Please try again later.',
            });

            await act(async () => { ref.current!.onSubmit('details'); });
            expect(ref.current!.state).toMatchObject({ stage: 'interests', errorMsg: '' });
        });

        it('says so when interests could not be saved, and stays on the step', async () => {
            const updateUserInterests = jest.fn().mockRejectedValue(new Error('timeout of 25000ms exceeded'));
            const { ref } = renderCreateProfile(buildProps({ route: { params: { stage: 'interests' } }, updateUserInterests }));
            await act(async () => { ref.current!.onSubmitInterests('interests', []); });

            expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
                type: 'errorBig',
                text2: 'Connection error. Please try again later.',
            }));
            expect(ref.current!.state).toMatchObject({ stage: 'interests', isSubmitting: false, errorMsg: '' });
        });

        it('clears isSubmitting after submitting interests', async () => {
            const { ref } = renderCreateProfile(buildProps());
            await act(async () => {
                ref.current!.onSubmitInterests('interests', []);
                await Promise.resolve();
            });
            expect(ref.current!.state.isSubmitting).toBe(false);
        });
    });
});

import 'react-native';
import React from 'react';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, beforeEach, afterEach, expect } from '@jest/globals';

/**
 * The first screen of a Friends with Habits install (#3117)
 *
 * It was a three-slide carousel that needed two taps before Register was reachable. These pin
 * the replacement: the whole mechanic on one screen, and account creation one tap away.
 */

let mockBrand = 'habits';
jest.mock('../../main/config/brandConfig', () => ({
    __esModule: true,
    get CURRENT_BRAND_VARIATION() { return mockBrand; },
}));

const mockLogEvent = jest.fn((..._args: any[]) => Promise.resolve());
jest.mock('@react-native-firebase/analytics', () => ({
    getAnalytics: jest.fn(() => ({})),
    logEvent: (...args: any[]) => mockLogEvent(...args),
}));

jest.mock('../../main/utilities/edgeToEdge', () => ({
    enableEdgeToEdge: jest.fn(),
    disableEdgeToEdge: jest.fn(),
}));

jest.mock('../../main/components/BaseStatusBar', () => () => null);

// The shared Reanimated mock has no `Animated.Image`, which only the carousel uses.
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { Image: 'AnimatedImage', createAnimatedComponent: (component: any) => component },
    useSharedValue: (value: any) => ({ value }),
    useAnimatedStyle: (factory: () => any) => factory(),
    withTiming: (value: any) => value,
}));

jest.mock('react-native-safe-area-context', () => ({
    ...jest.requireActual<any>('react-native-safe-area-context'),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-redux', () => ({
    ...jest.requireActual('react-redux'),
    useSelector: (selector: (state: any) => any) => selector({ user: { settings: {} } }),
}));

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';
import { BrandVariations } from 'therr-js-utilities/constants';
import { LandingComponent as Landing } from '../../main/routes/Landing';
import LandingExplainer from '../../main/components/Habits/LandingExplainer';
import { Button } from '../../main/components/BaseButton';
import enUs from '../../main/locales/en-us/dictionary.json';
import es from '../../main/locales/es/dictionary.json';
import frCa from '../../main/locales/fr-ca/dictionary.json';

let tree: renderer.ReactTestRenderer | undefined;
let navigation: any;

const mount = (locale = 'en-us') => {
    navigation = { navigate: jest.fn(), setOptions: jest.fn() };
    act(() => {
        tree = renderer.create(
            <Landing
                navigation={navigation}
                route={{ params: {} }}
                login={jest.fn()}
                user={{ settings: { locale } } as any}
            />,
        );
    });
    return tree!;
};

const button = (testID: string) => tree!.root.findAll((node) => node.type === Button && node.props.testID === testID)[0];

beforeEach(() => {
    mockBrand = BrandVariations.HABITS;
    mockLogEvent.mockClear();
});

afterEach(() => {
    act(() => tree?.unmount());
    tree = undefined;
});

describe('Habits landing explainer', () => {
    it.each([['en-us', enUs], ['es', es], ['fr-ca', frCa]])('shows the three steps and "start solo" together in %s', (locale, dictionary) => {
        const text = JSON.stringify(mount(locale as string).toJSON());
        const { explainer } = (dictionary as any).pages.landing;

        [
            explainer.title,
            explainer.soloNote,
            ...Object.values(explainer.steps).flatMap((step: any) => [step.title, step.body]),
        ].forEach((copy) => expect(text).toContain(JSON.stringify(copy).slice(1, -1)));
    });

    it('opens Register with the first press of the main button', () => {
        mount();
        expect(button('landing-create-account').props.title).toBe(enUs.pages.landing.explainer.createAccount);

        act(() => button('landing-create-account').props.onPress());

        expect(navigation.navigate).toHaveBeenCalledWith('Register');
        expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'landing_create_account_click');
    });

    it('opens Login from the secondary link', () => {
        mount();

        act(() => button('landing-sign-in').props.onPress());

        expect(navigation.navigate).toHaveBeenCalledWith('Login');
        expect(mockLogEvent).toHaveBeenCalledWith(expect.anything(), 'landing_sign_in_click', { slideIndex: 0 });
    });

    it('leaves the carousel in place for other brands', () => {
        mockBrand = BrandVariations.THERR;

        expect(mount().root.findAllByType(LandingExplainer)).toHaveLength(0);
        expect(button('landing-create-account')).toBeUndefined();
    });
});

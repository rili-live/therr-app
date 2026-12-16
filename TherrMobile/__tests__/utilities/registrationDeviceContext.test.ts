// The Test Lab flag comes from @react-native-firebase/app's synchronous `isRunningInTestLab`
// constant, which reads the Android setting `firebase.test.lab`. A fresh registry per test lets
// each case choose the platform and the constant's value.
const loadModule = (
    os: 'android' | 'ios',
    utilsFactory: () => any,
): typeof import('../../main/utilities/registrationDeviceContext') => {
    jest.resetModules();
    jest.doMock('@react-native-firebase/app', () => ({ utils: utilsFactory }));
    require('react-native').Platform.OS = os;
    return require('../../main/utilities/registrationDeviceContext');
};

describe('withTestDeviceFlag', () => {
    const registration = { email: 'someone@example.com', password: 'strinG123!' };

    it('marks a registration from a Firebase Test Lab device', () => {
        const { withTestDeviceFlag } = loadModule('android', () => ({ isRunningInTestLab: true }));

        expect(withTestDeviceFlag(registration)).toEqual({ ...registration, isTestDevice: true });
    });

    it('sends an ordinary device\'s registration unchanged, without an isTestDevice key', () => {
        const { withTestDeviceFlag } = loadModule('android', () => ({ isRunningInTestLab: false }));

        const result = withTestDeviceFlag(registration);

        expect(result).toBe(registration);
        expect(result).not.toHaveProperty('isTestDevice');
    });

    it('never marks an iOS registration', () => {
        const { withTestDeviceFlag } = loadModule('ios', () => ({ isRunningInTestLab: true }));

        expect(withTestDeviceFlag(registration)).not.toHaveProperty('isTestDevice');
    });

    it('treats a missing native module as an ordinary device rather than failing the signup', () => {
        const { withTestDeviceFlag } = loadModule('android', () => {
            throw new Error('RNFBUtilsModule is not linked');
        });

        expect(withTestDeviceFlag(registration)).toBe(registration);
    });

    it('does not mutate the caller\'s object', () => {
        const { withTestDeviceFlag } = loadModule('android', () => ({ isRunningInTestLab: true }));
        const original = { ...registration };

        withTestDeviceFlag(original);

        expect(original).toEqual(registration);
    });
});

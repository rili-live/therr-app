jest.mock('therr-js-utilities/constants', () => ({
    SocketClientActionTypes: {
        UPDATE_USER: 'CLIENT:UPDATE_USER',
        UPDATE_SESSION: 'CLIENT:UPDATE_SESSION',
    },
}));

jest.mock('../../../services/UsersService', () => ({
    __esModule: true,
    default: {
        update: jest.fn(),
        block: jest.fn(),
        unblock: jest.fn(),
        getBlockedUsers: jest.fn(),
        changePassword: jest.fn(),
    },
}));

// eslint-disable-next-line import/first
import { SocketClientActionTypes } from 'therr-js-utilities/constants';

// eslint-disable-next-line import/first
import UsersService from '../../../services/UsersService';
// eslint-disable-next-line import/first
import UsersActions from '../Users';

const nativeStorage = {
    getItem: jest.fn().mockResolvedValue('{}'),
    setItem: jest.fn(),
};

const createActions = () => new (UsersActions as any)({}, nativeStorage);

const serverUser = {
    id: 'u1',
    email: 'u1@test.com',
    firstName: 'First',
    lastName: 'Last',
    userName: 'user1',
    phoneNumber: '+10000000000',
    media: {},
    accessLevels: [],
    blockedUsers: [],
    hasAgreedToTerms: true,
    isBusinessAccount: false,
    isCreatorAccount: false,
    isSuperUser: false,
    shouldHideMatureContent: false,
    settingsLocale: 'en-us',
    // Stale theme — simulates the server response reflecting pre-commit state of a concurrent
    // settings write (e.g. a theme change racing with this FCM-token update).
    settingsThemeName: 'light',
};

describe('UsersActions.update — Redux settings dispatch scoping', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (UsersService.update as jest.Mock).mockResolvedValue({ data: serverUser });
        nativeStorage.getItem.mockResolvedValue('{}');
    });

    it('does NOT dispatch settings when the request has no settings* keys', async () => {
        const dispatch = jest.fn();
        const actions = createActions();
        await actions.update('u1', { deviceMobileFirebaseToken: 'new-token' })(dispatch);

        const updateDispatch = dispatch.mock.calls.find(
            ([action]) => action?.type === SocketClientActionTypes.UPDATE_USER,
        );
        expect(updateDispatch).toBeDefined();
        expect(updateDispatch[0].data.details).toBeDefined();
        expect(updateDispatch[0].data.settings).toBeUndefined();
    });

    it('does NOT dispatch settings for hasAgreedToTerms-only updates', async () => {
        const dispatch = jest.fn();
        const actions = createActions();
        await actions.update('u1', { hasAgreedToTerms: true })(dispatch);

        const updateDispatch = dispatch.mock.calls.find(
            ([action]) => action?.type === SocketClientActionTypes.UPDATE_USER,
        );
        expect(updateDispatch[0].data.settings).toBeUndefined();
    });

    it('dispatches settings when the request includes a settingsThemeName change', async () => {
        (UsersService.update as jest.Mock).mockResolvedValue({
            data: { ...serverUser, settingsThemeName: 'dark' },
        });
        const dispatch = jest.fn();
        const actions = createActions();
        await actions.update('u1', { settingsThemeName: 'dark' })(dispatch);

        const updateDispatch = dispatch.mock.calls.find(
            ([action]) => action?.type === SocketClientActionTypes.UPDATE_USER,
        );
        expect(updateDispatch[0].data.settings).toBeDefined();
        expect(updateDispatch[0].data.settings.mobileThemeName).toBe('dark');
    });

    // The content algorithm is the first setting whose value drives server-side SQL ordering
    // rather than client rendering, so it has to survive the round trip into redux — the
    // Settings screen seeds its picker from this slice on next mount. It keeps its DB column
    // name through to redux (unlike settingsThemeName -> mobileThemeName); the `settings`
    // prefix is what makes the dispatch guard below fire at all.
    it('dispatches settings when the request includes a settingsContentAlgorithm change', async () => {
        (UsersService.update as jest.Mock).mockResolvedValue({
            data: { ...serverUser, settingsContentAlgorithm: 'focus' },
        });
        const dispatch = jest.fn();
        const actions = createActions();
        await actions.update('u1', { settingsContentAlgorithm: 'focus' })(dispatch);

        const updateDispatch = dispatch.mock.calls.find(
            ([action]) => action?.type === SocketClientActionTypes.UPDATE_USER,
        );
        expect(updateDispatch[0].data.settings).toBeDefined();
        expect(updateDispatch[0].data.settings.settingsContentAlgorithm).toBe('focus');
    });

    it('dispatches settings when the request includes any settingsEmail* change', async () => {
        const dispatch = jest.fn();
        const actions = createActions();
        await actions.update('u1', { settingsEmailMentions: false })(dispatch);

        const updateDispatch = dispatch.mock.calls.find(
            ([action]) => action?.type === SocketClientActionTypes.UPDATE_USER,
        );
        expect(updateDispatch[0].data.settings).toBeDefined();
    });

    // The HABITS push toggles on ManageNotifications render an absent value as On (absent
    // means opted in). These fields were missing from the allowlist below, so a saved Off
    // never reached redux and the screen showed On again on its next mount — while the
    // server had in fact stored the Off.
    it('carries the habits push preferences into redux settings', async () => {
        (UsersService.update as jest.Mock).mockResolvedValue({
            data: { ...serverUser, settingsPushHabitReminders: false, settingsPushStreakAlerts: false },
        });
        const dispatch = jest.fn();
        const actions = createActions();
        await actions.update('u1', { settingsPushHabitReminders: false, settingsPushStreakAlerts: false })(dispatch);

        const updateDispatch = dispatch.mock.calls.find(
            ([action]) => action?.type === SocketClientActionTypes.UPDATE_USER,
        );
        expect(updateDispatch[0].data.settings.settingsPushHabitReminders).toBe(false);
        expect(updateDispatch[0].data.settings.settingsPushStreakAlerts).toBe(false);
    });

    it('carries the leaderboard alerts preference into redux settings', async () => {
        (UsersService.update as jest.Mock).mockResolvedValue({
            data: { ...serverUser, settingsPushLeaderboardAlerts: false },
        });
        const dispatch = jest.fn();
        const actions = createActions();
        await actions.update('u1', { settingsPushLeaderboardAlerts: false })(dispatch);

        const updateDispatch = dispatch.mock.calls.find(
            ([action]) => action?.type === SocketClientActionTypes.UPDATE_USER,
        );
        expect(updateDispatch[0].data.settings.settingsPushLeaderboardAlerts).toBe(false);
    });
});

// A password change signs every session out, this device's included, and answers with new
// tokens for this device. Dropping them signs the user out at their next request.
describe('UsersActions — adopting the tokens a password change answers with', () => {
    const findIdTokenDispatch = (dispatch: jest.Mock) => dispatch.mock.calls.find(
        ([action]) => action?.type === SocketClientActionTypes.UPDATE_USER && action.data?.details?.idToken,
    );

    beforeEach(() => {
        jest.clearAllMocks();
        nativeStorage.getItem.mockResolvedValue('{}');
    });

    it('update: stores the new refresh token under its own key and the idToken in redux', async () => {
        (UsersService.update as jest.Mock).mockResolvedValue({
            data: { ...serverUser, idToken: 'new-id-token', refreshToken: 'new-refresh-token' },
        });
        const dispatch = jest.fn();
        await createActions().update('u1', { oldPassword: 'a', password: 'b' })(dispatch);

        expect(nativeStorage.setItem).toHaveBeenCalledWith('therrRefreshToken', 'new-refresh-token');
        expect(findIdTokenDispatch(dispatch)[0].data.details.idToken).toBe('new-id-token');
    });

    it('update: keeps the refresh token out of the stored user object', async () => {
        (UsersService.update as jest.Mock).mockResolvedValue({
            data: { ...serverUser, idToken: 'new-id-token', refreshToken: 'new-refresh-token' },
        });
        await createActions().update('u1', { oldPassword: 'a', password: 'b' })(jest.fn());

        const storedUsers = nativeStorage.setItem.mock.calls
            .filter(([key]) => key === 'therrUser')
            .map(([, value]) => JSON.parse(value));
        expect(storedUsers.length).toBeGreaterThan(0);
        storedUsers.forEach((user) => {
            expect(user.refreshToken).toBeUndefined();
            expect(user.idToken).toBe('new-id-token');
        });
    });

    it('update: touches no token for an ordinary profile save', async () => {
        (UsersService.update as jest.Mock).mockResolvedValue({ data: serverUser });
        const dispatch = jest.fn();
        await createActions().update('u1', { firstName: 'New' })(dispatch);

        expect(nativeStorage.setItem).not.toHaveBeenCalledWith('therrRefreshToken', expect.anything());
        expect(findIdTokenDispatch(dispatch)).toBeUndefined();
    });

    it('changePassword: adopts both tokens', async () => {
        (UsersService.changePassword as jest.Mock).mockResolvedValue({
            data: { idToken: 'new-id-token', refreshToken: 'new-refresh-token' },
        });
        const dispatch = jest.fn();
        await createActions().changePassword({
            oldPassword: 'a', newPassword: 'b', email: 'u1@test.com', userName: 'user1',
        })(dispatch);

        expect(nativeStorage.setItem).toHaveBeenCalledWith('therrRefreshToken', 'new-refresh-token');
        expect(nativeStorage.setItem).toHaveBeenCalledWith('therrUser', JSON.stringify({ idToken: 'new-id-token' }));
        expect(findIdTokenDispatch(dispatch)[0].data.details.idToken).toBe('new-id-token');
    });

    it('changePassword: leaves the session alone when an older server answers without tokens', async () => {
        (UsersService.changePassword as jest.Mock).mockResolvedValue({ data: '' });
        const dispatch = jest.fn();
        await createActions().changePassword({
            oldPassword: 'a', newPassword: 'b', email: 'u1@test.com', userName: 'user1',
        })(dispatch);

        expect(nativeStorage.setItem).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
    });

    // The server refuses and disconnects a socket whose handshake still carries the revoked token
    // (#3379). Without a reconnect, this device's live messages would stop after the change.
    describe('re-opening the websocket with the new token', () => {
        const buildSocket = () => {
            const listeners: Record<string, () => void> = {};
            return {
                id: 'old-socket-id',
                io: { opts: { query: { token: 'old-id-token', brandVariation: 'habits', platform: 'mobile' } } },
                disconnect: jest.fn(),
                connect: jest.fn(),
                once: jest.fn((event: string, listener: () => void) => { listeners[event] = listener; }),
                fireConnect: () => listeners.connect?.(),
            };
        };

        it('changePassword: reconnects with the new token and re-registers the session once connected', async () => {
            const socket = buildSocket();
            nativeStorage.getItem.mockResolvedValue(JSON.stringify({ id: 'u1', userName: 'user1' }));
            (UsersService.changePassword as jest.Mock).mockResolvedValue({
                data: { idToken: 'new-id-token', refreshToken: 'new-refresh-token' },
            });
            const dispatch = jest.fn();
            await new (UsersActions as any)(socket, nativeStorage).changePassword({
                oldPassword: 'a', newPassword: 'b', email: 'u1@test.com', userName: 'user1',
            })(dispatch);

            expect(socket.io.opts.query).toEqual({ token: 'new-id-token', brandVariation: 'habits', platform: 'mobile' });
            expect(socket.disconnect).toHaveBeenCalledTimes(1);
            expect(socket.connect).toHaveBeenCalledTimes(1);
            expect(socket.disconnect.mock.invocationCallOrder[0]).toBeLessThan(socket.connect.mock.invocationCallOrder[0]);
            const sessionDispatches = () => dispatch.mock.calls.filter(([a]) => a.type === SocketClientActionTypes.UPDATE_SESSION);
            expect(sessionDispatches()).toHaveLength(0);

            socket.fireConnect();

            expect(sessionDispatches()).toHaveLength(1);
            expect(sessionDispatches()[0][0].data).toEqual({
                details: { id: 'u1', userName: 'user1', idToken: 'new-id-token' },
                socketDetails: { session: { id: 'old-socket-id' } },
                isAuthenticated: true,
            });
        });

        it('update: reconnects after a password change made through a profile save', async () => {
            const socket = buildSocket();
            (UsersService.update as jest.Mock).mockResolvedValue({
                data: { ...serverUser, idToken: 'new-id-token', refreshToken: 'new-refresh-token' },
            });
            await new (UsersActions as any)(socket, nativeStorage).update('u1', { oldPassword: 'a', password: 'b' })(jest.fn());

            expect(socket.io.opts.query.token).toBe('new-id-token');
            expect(socket.connect).toHaveBeenCalledTimes(1);
        });

        it('update: leaves the websocket alone for an ordinary profile save', async () => {
            const socket = buildSocket();
            (UsersService.update as jest.Mock).mockResolvedValue({ data: serverUser });
            await new (UsersActions as any)(socket, nativeStorage).update('u1', { firstName: 'New' })(jest.fn());

            expect(socket.disconnect).not.toHaveBeenCalled();
            expect(socket.connect).not.toHaveBeenCalled();
        });
    });
});

describe('UsersActions.block and unblock (#3790)', () => {
    it.each(['block', 'unblock'])('%s keeps the list the server answered, in the session and the store', async (action) => {
        nativeStorage.setItem.mockClear();
        nativeStorage.getItem.mockResolvedValue(JSON.stringify({ id: 'u1', blockedUsers: ['stale'] }));
        (UsersService as any)[action].mockResolvedValue({ data: { blockedUsers: ['ann'] } });
        const dispatch = jest.fn();

        await expect(createActions()[action]('sam', [])(dispatch)).resolves.toEqual({ blockedUsers: ['ann'] });

        expect((UsersService as any)[action].mock.calls[0][0]).toBe('sam');
        expect(JSON.parse(nativeStorage.setItem.mock.calls[0][1])).toEqual({ id: 'u1', blockedUsers: ['ann'] });
        expect(dispatch).toHaveBeenCalledWith({
            type: SocketClientActionTypes.UPDATE_USER,
            data: { details: { blockedUsers: ['ann'] } },
        });
    });

    it('getBlockedUsers brings a stale list up to date, and leaves it alone without a connection', async () => {
        const dispatch = jest.fn();
        const answer = { data: { users: [], blockedUsers: ['ann'] } };
        (UsersService as any).getBlockedUsers.mockResolvedValueOnce(answer);
        await expect(createActions().getBlockedUsers()(dispatch)).resolves.toBe(answer);
        expect(dispatch).toHaveBeenCalledWith({
            type: SocketClientActionTypes.UPDATE_USER,
            data: { details: { blockedUsers: ['ann'] } },
        });

        dispatch.mockClear();
        (UsersService as any).getBlockedUsers.mockResolvedValueOnce({ data: {}, isOfflineFallback: true });
        await createActions().getBlockedUsers()(dispatch);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('keeps the block list a user response carries, and never clears it when there is none', () => {
        expect(createActions().extractUserData({ ...serverUser, blockedUsers: ['ann'] }).userData.blockedUsers).toEqual(['ann']);
        expect(createActions().extractUserData({ ...serverUser, blockedUsers: undefined }).userData).not.toHaveProperty('blockedUsers');
    });
});

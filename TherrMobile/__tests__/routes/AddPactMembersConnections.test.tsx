import {
    it, describe, expect, jest,
} from '@jest/globals';

/**
 * Add members told users "You don't have any connections to add yet" while they had connections.
 * The screen never loaded the connection list and read only the friends who were online at that
 * moment. These drive the real class and lock in that it loads the list on open and lists offline
 * friends.
 */

jest.mock('react-native-toast-message', () => ({
    __esModule: true,
    default: { show: jest.fn() },
}));

// Imported after the mocks above so their factories are registered before the screen's chain.
import { AddPactMembers } from '../../main/routes/Pacts/AddPactMembers';

const connectionWith = (id: string, firstName: string) => ({
    id: `c-${id}`,
    requestingUserId: 'me',
    acceptingUserId: id,
    requestStatus: 'complete',
    isConnectionBroken: false,
    users: [{ id: 'me', firstName: 'Me' }, { id, firstName }],
});

const buildInstance = (overrides: any = {}) => {
    const searchUserConnections = jest.fn(() => Promise.resolve());
    const props: any = {
        user: { settings: {}, details: { id: 'me' } },
        userConnections: { activeConnections: [], connections: [] },
        navigation: { setOptions: jest.fn(), goBack: jest.fn() },
        route: { params: { pactId: 'pact-1', existingMemberIds: ['me'] } },
        addPactMembers: jest.fn(),
        getPactDetails: jest.fn(),
        searchUserConnections,
        ...overrides,
    };
    const instance = new AddPactMembers(props);
    // Not mounted by a renderer, so setState would warn; record calls instead.
    instance.setState = jest.fn() as any;
    return { instance, searchUserConnections };
};

describe('Add members connection list', () => {
    it('loads the current user\'s complete connection list on open', () => {
        const { instance, searchUserConnections } = buildInstance();

        instance.componentDidMount();

        expect(searchUserConnections).toHaveBeenCalledTimes(1);
        expect(searchUserConnections).toHaveBeenCalledWith(
            expect.objectContaining({ filterBy: 'acceptingUserId', query: 'me', shouldCheckReverse: true }),
            'me',
        );
    });

    it('lists friends who are offline (activeConnections empty)', () => {
        const { instance } = buildInstance({
            userConnections: {
                activeConnections: [],
                connections: [connectionWith('u1', 'Ann'), connectionWith('u2', 'Bo')],
            },
        });

        expect(instance.getFriends().map((f) => f.id)).toEqual(['u1', 'u2']);
    });

    it('hides people already on the pact', () => {
        const { instance } = buildInstance({
            userConnections: {
                activeConnections: [{ id: 'u2', firstName: 'Bo' }],
                connections: [connectionWith('u1', 'Ann'), connectionWith('u2', 'Bo')],
            },
            route: { params: { pactId: 'pact-1', existingMemberIds: ['me', 'u1'] } },
        });

        expect(instance.getFriends().map((f) => f.id)).toEqual(['u2']);
    });
});

import { UsersService } from 'therr-react/services';
import { loadInterests, loadUserInterests } from '../../main/utilities/loadInterests';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect } from '@jest/globals';

jest.mock('therr-react/services', () => ({
    UsersService: {
        getInterests: jest.fn(),
        getUserInterests: jest.fn(),
    },
}));

const getInterests = UsersService.getInterests as jest.Mock<any>;
const getUserInterests = UsersService.getUserInterests as jest.Mock<any>;

describe('loadInterests', () => {
    it('gives the interests by category', async () => {
        getInterests.mockResolvedValueOnce({ data: { music: [{ id: 'i1' }] } });
        await expect(loadInterests()).resolves.toEqual({ music: [{ id: 'i1' }] });
    });

    it.each([
        ['without a connection', { data: {}, isOfflineFallback: true }],
        ['when the list is empty', { data: {} }],
    ])('rejects %s', async (_, response) => {
        getInterests.mockResolvedValueOnce(response);
        await expect(loadInterests()).rejects.toThrow('interests-not-loaded');
    });
});

describe('loadUserInterests', () => {
    it('gives an empty list for someone who chose nothing', async () => {
        getUserInterests.mockResolvedValueOnce({ data: [] });
        await expect(loadUserInterests()).resolves.toEqual([]);
    });

    // Areas sends people without interests to the form, so "unknown" must not look like "none"
    it('rejects without a connection instead of answering "none"', async () => {
        getUserInterests.mockResolvedValueOnce({ data: {}, isOfflineFallback: true });
        await expect(loadUserInterests()).rejects.toThrow('user-interests-not-loaded');
    });
});

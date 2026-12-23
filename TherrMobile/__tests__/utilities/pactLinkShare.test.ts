import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import { Share } from 'react-native';
import { PactsService } from 'therr-react/services';
import { hasSeatForPactLink, sharePactLink } from '../../main/utilities/pactLinkShare';

const CLAIM_URL = 'https://habits.therr.com/claim-pact/2a8f9c1e-7b3d-4a2e-9f11-6c5d4e3b2a10';
const translate = (key: string, params?: any) => `${key}|${params?.shareUrl || ''}`;

describe('sharePactLink', () => {
    let createLinkSeat: any;
    let share: any;

    beforeEach(() => {
        jest.restoreAllMocks();
        createLinkSeat = jest.spyOn(PactsService, 'createLinkSeat').mockResolvedValue({ data: { url: CLAIM_URL } } as any);
        share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction } as any);
    });

    const run = () => sharePactLink({
        pactId: 'pact-1', habitName: 'Correr', locale: 'es', translate,
    });

    it('shares the pact link the server made, with the habit and language on it', async () => {
        await expect(run()).resolves.toBe(true);
        expect(createLinkSeat).toHaveBeenCalledWith('pact-1');
        const { message, url } = share.mock.calls[0][0];
        expect(url).toBe(`${CLAIM_URL}?habit=Correr&lang=es`);
        expect(message).toContain(url);
    });

    it('resolves false when the share sheet is dismissed or fails, since the link still works', async () => {
        share.mockResolvedValueOnce({ action: Share.dismissedAction });
        await expect(run()).resolves.toBe(false);
        share.mockRejectedValueOnce(new Error('no sheet'));
        await expect(run()).resolves.toBe(false);
    });

    it('rejects without opening the sheet when there is no link', async () => {
        createLinkSeat.mockRejectedValueOnce({ statusCode: 400 });
        await expect(run()).rejects.toEqual({ statusCode: 400 });
        createLinkSeat.mockResolvedValueOnce({ data: {} });
        await expect(run()).rejects.toThrow('missing pact link');
        expect(share).not.toHaveBeenCalled();
    });
});

describe('hasSeatForPactLink', () => {
    const withMembers = (count: number, status = 'active'): any => ({
        members: Array.from({ length: count }, (_, i) => ({ userId: `u${i}`, status })),
    });

    it('counts active and invited people, not those who left', () => {
        expect(hasSeatForPactLink(withMembers(5))).toBe(true);
        expect(hasSeatForPactLink(withMembers(6, 'pending'))).toBe(false);
        expect(hasSeatForPactLink(withMembers(6, 'left'))).toBe(true);
    });
});

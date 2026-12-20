import 'react-native';
import React from 'react';
import { Image } from 'react-native';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

import {
    it, describe, beforeEach, afterEach, expect, jest,
} from '@jest/globals';

/**
 * The photo on a pact chat check-in card (#3160). The server decides what a partner may see,
 * so the card shows a photo only when a proof comes back with a URL, and otherwise renders
 * nothing and keeps reporting "not showing", which keeps the card's "Photo proof" marker.
 */

const mockGetProofs = jest.fn<(id: string) => Promise<any>>();

jest.mock('therr-react/services', () => ({
    HabitCheckinsService: {
        getProofs: (id: string) => mockGetProofs(id),
    },
}));

import PactChatProofPhoto, { clearPactChatProofPhotoCache } from '../../main/components/Habits/PactChatProofPhoto';

const mounted: renderer.ReactTestRenderer[] = [];

const render = async (checkinId = 'checkin-1') => {
    const onLoaded = jest.fn();
    let component: renderer.ReactTestRenderer;
    await act(async () => {
        component = renderer.create(
            <PactChatProofPhoto checkinId={checkinId} accessibilityLabel="photo" onLoaded={onLoaded} />,
        );
    });
    await act(async () => {
        await Promise.resolve();
    });
    mounted.push(component!);
    return { component: component!, onLoaded };
};

describe('PactChatProofPhoto', () => {
    beforeEach(() => {
        mockGetProofs.mockReset();
        clearPactChatProofPhotoCache();
    });

    afterEach(() => {
        mounted.splice(0).forEach((c) => act(() => c.unmount()));
    });

    it('shows the first image proof by its server-built URL', async () => {
        mockGetProofs.mockResolvedValue({
            data: {
                proofs: [
                    { mediaType: 'video', url: 'https://ik.example/video.mp4' },
                    { mediaType: 'image', url: 'https://ik.example/photo.jpg' },
                ],
            },
        });

        const { component, onLoaded } = await render();

        expect(component.root.findByType(Image).props.source).toEqual({ uri: 'https://ik.example/photo.jpg' });
        expect(onLoaded).toHaveBeenLastCalledWith(true);
    });

    it('renders nothing when the server returns no visible proof', async () => {
        mockGetProofs.mockResolvedValue({ data: { proofs: [] } });

        const { component, onLoaded } = await render();

        expect(component.root.findAllByType(Image)).toHaveLength(0);
        expect(onLoaded).not.toHaveBeenCalledWith(true);
    });

    it('renders nothing when the viewer is refused', async () => {
        mockGetProofs.mockRejectedValue({ response: { status: 403 } });

        const { component } = await render();

        expect(component.root.findAllByType(Image)).toHaveLength(0);
    });

    it('drops the photo and reports it when the image fails to load', async () => {
        mockGetProofs.mockResolvedValue({ data: { proofs: [{ mediaType: 'image', url: 'https://ik.example/photo.jpg' }] } });

        const { component, onLoaded } = await render();
        await act(async () => {
            component.root.findByType(Image).props.onError();
        });

        expect(component.root.findAllByType(Image)).toHaveLength(0);
        expect(onLoaded).toHaveBeenLastCalledWith(false);
    });

    it('fetches a check-in once, then reads the cache', async () => {
        mockGetProofs.mockResolvedValue({ data: { proofs: [{ mediaType: 'image', url: 'https://ik.example/photo.jpg' }] } });

        await render('checkin-2');
        await render('checkin-2');

        expect(mockGetProofs).toHaveBeenCalledTimes(1);
    });

    it('shows the photo on a later view when it was still in moderation the first time', async () => {
        mockGetProofs.mockResolvedValueOnce({ data: { proofs: [] } });
        mockGetProofs.mockResolvedValueOnce({ data: { proofs: [{ mediaType: 'image', url: 'https://ik.example/photo.jpg' }] } });

        const { component: first } = await render();
        expect(first.root.findAllByType(Image)).toHaveLength(0);

        const { component: second } = await render();
        expect(second.root.findAllByType(Image)).toHaveLength(1);
    });

    it('shows the photo on a later view when the first request failed', async () => {
        mockGetProofs.mockRejectedValueOnce(new Error('Network Error'));
        mockGetProofs.mockResolvedValueOnce({ data: { proofs: [{ mediaType: 'image', url: 'https://ik.example/photo.jpg' }] } });

        await render();
        const { component: second } = await render();

        expect(second.root.findAllByType(Image)).toHaveLength(1);
    });

    it('does not ask again once the viewer is refused', async () => {
        // The app's axios interceptor rejects with the response body, not the axios error.
        mockGetProofs.mockRejectedValue({ statusCode: 403 });

        await render();
        await render();

        expect(mockGetProofs).toHaveBeenCalledTimes(1);
    });
});

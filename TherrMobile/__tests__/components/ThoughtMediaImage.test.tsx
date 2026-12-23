import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { MapActions } from 'therr-react/redux/actions';
import { ContentActionTypes } from 'therr-react/types';
import { legacy_createStore as createStore, applyMiddleware } from 'redux';
import ThoughtMediaImage, { getThoughtMedia } from '../../main/components/UserContent/ThoughtMediaImage';
import { Image } from '../../main/components/BaseImage';

const PRIVATE = { path: 'author-1/content/goal.jpg', type: 'user-image-private' };
const PUBLIC = { path: 'author-1/content/post.jpg', type: 'user-image-public' };
const SIGNED = 'https://private.example.com/author-1/content/goal.jpg';

const thunk = ({ dispatch }: any) => (next: any) => (action: any) => (
    typeof action === 'function' ? action(dispatch) : next(action)
);

const buildStore = (media = {}) => createStore((state: any = { content: { media } }, action: any) => (
    action.type === ContentActionTypes.FETCH_MEDIA
        ? { content: { media: { ...state.content.media, ...action.data } } }
        : state
), applyMiddleware(thunk));

const render = async (media: any, store = buildStore()) => {
    let tree: any;
    await act(async () => {
        tree = renderer.create(<Provider store={store}><ThoughtMediaImage media={media} /></Provider>);
    });
    return tree.root.findAllByType(Image).map((image: any) => image.props.source.uri);
};

describe('ThoughtMediaImage', () => {
    let fetchMedia: any;
    const respondWith = (data: any) => fetchMedia.mockImplementation(() => async (dispatch: any) => {
        dispatch({ type: ContentActionTypes.FETCH_MEDIA, data });
    });

    beforeEach(() => {
        // The action, not MapsService: each therr-react entry point bundles its own copy of the
        // service, so a spy on 'therr-react/services' never sees the call.
        fetchMedia = jest.spyOn(MapActions, 'fetchMedia');
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('asks the server for a private photo, then shows it', async () => {
        respondWith({ [PRIVATE.path]: SIGNED });

        expect(await render(PRIVATE)).toEqual([SIGNED]);
        expect(fetchMedia).toHaveBeenCalledTimes(1);
        expect(fetchMedia).toHaveBeenCalledWith(undefined, [PRIVATE]);
    });

    it('shows nothing, and does not ask again, when the server withholds the photo', async () => {
        respondWith({});

        expect(await render(PRIVATE)).toEqual([]);
        expect(fetchMedia).toHaveBeenCalledTimes(1);
    });

    it('shows nothing when the request fails', async () => {
        jest.spyOn(console, 'log').mockImplementation(() => {});
        fetchMedia.mockImplementation(() => () => Promise.reject(new Error('offline')));

        expect(await render(PRIVATE)).toEqual([]);
        expect(fetchMedia).toHaveBeenCalledTimes(1);
    });

    it('reuses a URL that is already loaded', async () => {
        expect(await render(PRIVATE, buildStore({ [PRIVATE.path]: SIGNED }))).toEqual([SIGNED]);
        expect(fetchMedia).not.toHaveBeenCalled();
    });

    it('shows a public photo without a request', async () => {
        const uris = await render(PUBLIC);

        expect(uris).toHaveLength(1);
        expect(uris[0]).toContain(PUBLIC.path);
        expect(fetchMedia).not.toHaveBeenCalled();
    });
});

describe('getThoughtMedia', () => {
    it('reads private and public images from either key', () => {
        expect(getThoughtMedia({ media: [PRIVATE] })).toEqual(PRIVATE);
        expect(getThoughtMedia({ medias: [PUBLIC] })).toEqual(PUBLIC);
    });

    it('ignores other shapes and types', () => {
        expect(getThoughtMedia({ media: {} })).toBeUndefined();
        expect(getThoughtMedia({ media: [{ path: 'a/b.mp4', type: 'video' }] })).toBeUndefined();
        expect(getThoughtMedia(undefined)).toBeUndefined();
    });
});

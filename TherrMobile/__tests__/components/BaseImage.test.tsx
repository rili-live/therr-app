import React from 'react';
import { Image as RNImage, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { it, describe, expect } from '@jest/globals';
import { Image } from '../../main/components/BaseImage';

const render = (uri: string) => <Image source={{ uri }} PlaceholderContent={<Text>loading</Text>} />;

const mount = (uri: string) => {
    let tree: any;
    act(() => { tree = renderer.create(render(uri)); });
    return {
        tree,
        fire: (event: string) => act(() => {
            tree.root.findByType(RNImage).props[event]?.({ nativeEvent: {} });
        }),
        isPlaceholderShown: () => tree.root.findAllByType(Text).length > 0,
    };
};

describe('BaseImage placeholder', () => {
    it('shows until the image has loaded', () => {
        const { fire, isPlaceholderShown } = mount('https://a.test/1.png');
        expect(isPlaceholderShown()).toBe(true);

        fire('onLoadStart');
        fire('onLoad');
        fire('onLoadEnd');

        expect(isPlaceholderShown()).toBe(false);
    });

    // Regression: the order iOS uses for a cached image. The spinner stayed on top of every avatar.
    it('stays hidden when load end arrives before load start', () => {
        const { fire, isPlaceholderShown } = mount('https://a.test/1.png');

        fire('onLoad');
        fire('onLoadEnd');
        fire('onLoadStart');

        expect(isPlaceholderShown()).toBe(false);
    });

    it('shows again for a new source, and stays when the image fails', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const { tree, fire, isPlaceholderShown } = mount('https://a.test/1.png');
        fire('onLoadEnd');

        act(() => { tree.update(render('https://a.test/2.png')); });
        expect(isPlaceholderShown()).toBe(true);

        fire('onError');
        fire('onLoadEnd');
        expect(isPlaceholderShown()).toBe(true);
        warn.mockRestore();
    });
});

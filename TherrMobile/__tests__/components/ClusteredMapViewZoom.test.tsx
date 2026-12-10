import React from 'react';
import { Platform } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { it, describe, expect, afterEach } from '@jest/globals';
import MapView from 'react-native-maps';
import ClusteredMapView from '../../main/components/ClusteredMapView';

jest.mock('react-native-maps', () => {
    const { View } = require('react-native');
    return { __esModule: true, default: View, Marker: View };
});

// ESM-only, and irrelevant without markers.
jest.mock('supercluster', () => class {
    load() { return this; }
    getClusters() { return []; }
});

const originalOS = Platform.OS;

const renderedMaxZoom = (os: typeof Platform.OS, props: Record<string, unknown>) => {
    Platform.OS = os;
    let tree: renderer.ReactTestRenderer;
    act(() => {
        tree = renderer.create(<ClusteredMapView {...props} />);
    });
    const { maxZoomLevel } = tree!.root.findAllByType(MapView as any)[0].props;
    act(() => tree!.unmount());
    return maxZoomLevel;
};

describe('ClusteredMapView zoom limits', () => {
    afterEach(() => {
        Platform.OS = originalOS;
    });

    // An omitted max reaches Google Maps on iOS as 0, and a min above it aborts the app.
    it('always sends iOS a max zoom above the min', () => {
        expect(renderedMaxZoom('ios', { minZoomLevel: 1 })).toBe(21);
    });

    it('keeps a max zoom the caller chose', () => {
        expect(renderedMaxZoom('ios', { minZoomLevel: 1, maxZoomLevel: 15 })).toBe(15);
    });

    it('leaves Android on the native default', () => {
        expect(renderedMaxZoom('android', { minZoomLevel: 1 })).toBeUndefined();
    });
});

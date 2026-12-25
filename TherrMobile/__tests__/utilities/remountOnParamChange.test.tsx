import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import {
    NavigationContainer, StackRouter, createNavigationContainerRef, createNavigatorFactory, useNavigationBuilder,
} from '@react-navigation/native';
import {
    it, describe, expect, jest, beforeEach,
} from '@jest/globals';
import remountOnParamChange from '../../main/utilities/remountOnParamChange';

/**
 * Tapping a push about pact B while pact A is on screen (#3745). Runs on the real stack router,
 * because the bug is what `navigate` does to the screen on top: it swaps the params and keeps the
 * component.
 */

const mockLoad = jest.fn();

class LoadsOnMount extends React.Component<any, any> {
    state = { shownFor: this.props.route.params.pactId };

    componentDidMount() {
        mockLoad(this.props.route.params.pactId);
    }

    render() {
        return null;
    }
}

const StackNavigator = (props: any) => {
    const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props);
    return <NavigationContent>{state.routes.map((route: any) => descriptors[route.key].render())}</NavigationContent>;
};
const Stack: any = createNavigatorFactory(StackNavigator as any)();

const openPactA = async (Screen: React.ComponentType<any>) => {
    const ref: any = createNavigationContainerRef();
    let tree: any;
    await act(async () => {
        tree = renderer.create(
            <NavigationContainer ref={ref}>
                <Stack.Navigator>
                    <Stack.Screen name="PactDetail" component={Screen} initialParams={{ pactId: 'a' }} />
                </Stack.Navigator>
            </NavigationContainer>
        );
    });
    const shown = () => tree.root.findAllByType(LoadsOnMount).map((node: any) => node.instance.state.shownFor);
    return { ref, shown };
};

describe('remountOnParamChange', () => {
    beforeEach(() => {
        mockLoad.mockClear();
    });

    it('is needed: without it the screen on top keeps the first pact and never loads the second', async () => {
        const { ref, shown } = await openPactA(LoadsOnMount);
        await act(async () => { ref.navigate('PactDetail', { pactId: 'b' }); });

        expect(ref.getCurrentRoute().params.pactId).toBe('b');
        expect(shown()).toEqual(['a']);
        expect(mockLoad.mock.calls).toEqual([['a']]);
    });

    it('starts over for the new pact, loading it once and adding no screen to go back through', async () => {
        const { ref, shown } = await openPactA(remountOnParamChange(LoadsOnMount, 'pactId'));
        await act(async () => { ref.navigate('PactDetail', { pactId: 'b' }); });

        expect(shown()).toEqual(['b']);
        expect(mockLoad.mock.calls).toEqual([['a'], ['b']]);
        expect(ref.getRootState().routes).toHaveLength(1);
    });

    it('starts over on the screen\'s own setParams too', async () => {
        const { ref, shown } = await openPactA(remountOnParamChange(LoadsOnMount, 'pactId'));
        await act(async () => { ref.setParams({ pactId: 'b' }); });

        expect(shown()).toEqual(['b']);
        expect(mockLoad.mock.calls).toEqual([['a'], ['b']]);
    });

    it('keeps the screen when only another param changes, or the same pact is opened again', async () => {
        const { ref, shown } = await openPactA(remountOnParamChange(LoadsOnMount, 'pactId'));
        const paramsBefore = ref.getCurrentRoute().params;
        await act(async () => { ref.setParams({ pauseOffer: 'suggest' }); });
        await act(async () => { ref.navigate('PactDetail', { pactId: 'a' }); });

        expect(shown()).toEqual(['a']);
        expect(mockLoad.mock.calls).toEqual([['a']]);
        // What PactDetail's own reload relies on: a repeated tap arrives as a new params object.
        expect(ref.getCurrentRoute().params).not.toBe(paramsBefore);
    });

    it('follows an id inside an object param, not the object itself', async () => {
        const { ref, shown } = await openPactA(remountOnParamChange(LoadsOnMount, 'pact.id'));
        await act(async () => { ref.setParams({ pactId: 'b', pact: { id: 'b' } }); });
        expect(shown()).toEqual(['b']);

        await act(async () => { ref.setParams({ pact: { id: 'b', name: 'Read' } }); });
        expect(mockLoad.mock.calls).toEqual([['a'], ['b']]);
    });
});

import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect } from '@jest/globals';

import SpaceStatusNotice from '../../main/components/UserContent/SpaceStatusNotice';
import { getTheme } from '../../main/styles/themes';
import translator from '../../main/utilities/translator';
import enUs from '../../main/locales/en-us/dictionary.json';

const copy = (enUs as any).pages.viewSpace.statusNotice;

const renderNotice = async (props: any) => {
    let component: renderer.ReactTestRenderer;
    await act(async () => {
        component = renderer.create(
            <SpaceStatusNotice
                colors={getTheme('light').colors}
                translate={(key: string, params?: any) => translator('en-us', key, params)}
                {...props}
            />,
        );
    });
    return component!;
};

describe('SpaceStatusNotice', () => {
    it('shows nothing for a space with no reported problem', async () => {
        expect((await renderNotice({ businessStatus: undefined })).toJSON()).toBeNull();
        expect((await renderNotice({ businessStatus: null })).toJSON()).toBeNull();
        expect((await renderNotice({ businessStatus: 'open' })).toJSON()).toBeNull();
    });

    it('says which problem was reported', async () => {
        expect(JSON.stringify((await renderNotice({ businessStatus: 'closed' })).toJSON())).toContain(copy.closed.title);
        expect(JSON.stringify((await renderNotice({ businessStatus: 'outdated' })).toJSON())).toContain(copy.outdated.title);
    });

    it('lets visitors dispute it, but not owners, who have no report handler', async () => {
        const onReportWrong = jest.fn();
        const visitor = await renderNotice({ businessStatus: 'closed', onReportWrong });
        visitor.root.findAllByProps({ testID: 'space-status-report-wrong' })[0].props.onPress();
        expect(onReportWrong).toHaveBeenCalledTimes(1);

        const owner = await renderNotice({ businessStatus: 'closed' });
        expect(owner.root.findAllByProps({ testID: 'space-status-report-wrong' })).toHaveLength(0);
    });
});

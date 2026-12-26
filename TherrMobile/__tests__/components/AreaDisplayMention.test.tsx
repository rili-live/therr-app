import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { UsersService } from 'therr-react/services';
import { AreaDisplayContent } from '../../main/components/UserContent/AreaDisplayMedium';
import { showToast } from '../../main/utilities/toasts';

// Note: import explicitly to use the types shipped with jest.
import { it, describe, expect } from '@jest/globals';

jest.mock('therr-react/services', () => ({
    UsersService: { getByUserName: jest.fn() },
}));
jest.mock('../../main/utilities/toasts', () => ({
    showToast: { error: jest.fn() },
}));

const styles = new Proxy({}, { get: () => ({}) });
const colors = new Proxy({}, { get: () => '#000' });

describe('a tag on a card in the map list', () => {
    it('can be pressed, and says when nobody has the name', async () => {
        (UsersService.getByUserName as jest.Mock<any>).mockRejectedValueOnce({ statusCode: 404 });
        let tree: any;
        await act(async () => {
            tree = renderer.create(
                <AreaDisplayContent
                    translate={(key: string) => key}
                    hashtags={[]}
                    isDarkMode={false}
                    area={{ id: 'a1', message: 'with @Sam' }}
                    areaMedia=""
                    goToViewUser={jest.fn()}
                    inspectContent={jest.fn()}
                    theme={{ styles, colors } as any}
                    themeForms={{ styles, colors } as any}
                    themeViewArea={{ styles, colors } as any}
                />
            );
        });

        const tag = tree.root.findAll((node: any) => typeof node.type === 'string'
            && node.props.children?.[1] === 'Sam')[0];
        await act(async () => {
            (tag.props.onPress || tag.parent.props.onPress)();
        });

        expect(UsersService.getByUserName).toHaveBeenCalledWith('sam');
        expect(showToast.error).toHaveBeenCalledWith(expect.objectContaining({ text1: 'alertTitles.mentionedUserNotFound' }));
    });
});

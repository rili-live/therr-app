import 'react-native';
import React from 'react';

// Note: test renderer must be required after react-native.
import renderer, { act } from 'react-test-renderer';
import { describe, expect, it, jest } from '@jest/globals';

jest.mock('react-redux', () => ({ useSelector: (select: any) => select({ user: { details: { id: 'me' } } }) }));
jest.mock('../../main/components/Modals/BaseModal', () => ({ __esModule: true, default: ({ children }: any) => children }));
jest.mock('../../main/components/Input/MentionComposer', () => ({ __esModule: true, default: () => null }));

import RepostModal from '../../main/components/Modals/RepostModal';
import MentionComposer from '../../main/components/Input/MentionComposer';

const thought = {
    id: 't', fromUserId: 'them', fromUserName: 'alice', fromUserFirstName: 'Alice', fromUserLastName: 'Realname',
};
const composerProps = (post: any): any => {
    let component: renderer.ReactTestRenderer;
    act(() => {
        component = renderer.create(
            <RepostModal
                isVisible
                onCancel={jest.fn()}
                onConfirm={jest.fn()}
                thought={post}
                translate={(key: string) => key}
                themeButtons={{ colors: {}, styles: {} } as any}
            />
        );
    });
    return component!.root.findByType(MentionComposer).props;
};

describe('tagging the author of a repost (#3758)', () => {
    it('offers the username only, because the author may be private', () => {
        const { people, contextId } = composerProps(thought);
        expect(contextId).toBe('t');
        expect(people[0].userName).toBe('alice');
        expect(JSON.stringify(people)).not.toContain('Realname');
        expect(JSON.stringify(people)).not.toContain('Alice');
    });

    it('does not offer yourself', () => {
        expect(composerProps({ ...thought, fromUserId: 'me' }).people).toEqual([]);
    });
});

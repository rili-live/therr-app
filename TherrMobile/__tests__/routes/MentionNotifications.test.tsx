import React from 'react';
import renderer, { act } from 'react-test-renderer';
import {
    it, describe, expect, jest,
} from '@jest/globals';

/** Being tagged with @username: the row in the notifications list, and the switch that mutes the push (#3760, #3761). */

jest.mock('therr-react/redux/actions', () => ({ NotificationActions: {}, UserConnectionsActions: {} }));
jest.mock('../../main/redux/actions/UsersActions', () => ({ __esModule: true, default: {} }));
// The screens' own classes, without the store.
jest.mock('react-redux', () => ({ connect: () => (component: any) => component }));
jest.mock('@notifee/react-native', () => ({
    __esModule: true, default: {}, AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 }, AndroidChannel: {},
}));
jest.mock('react-native-vector-icons/FontAwesome5', () => 'FontAwesome5Icon');
jest.mock('../../main/components/BaseStatusBar', () => 'BaseStatusBar');
jest.mock('../../main/components/ButtonMenu/MainButtonMenu', () => 'MainButtonMenu');
jest.mock('../../main/components/LottieLoader', () => 'LottieLoader');
jest.mock('../../main/components/ListEmpty', () => 'ListEmpty');
jest.mock('../../main/utilities/permissionsOrchestrator', () => ({ __esModule: true, default: {} }));
jest.mock('../../main/utilities/toasts', () => ({ showToast: { error: jest.fn(), success: jest.fn() } }));

import { Text } from 'react-native';
import NotificationsScreen from '../../main/routes/Notifications';
import Notification from '../../main/routes/Notifications/Notification';
import { ManageNotifications } from '../../main/routes/Settings/ManageNotifications';
import { buildStyles } from '../../main/styles/notifications';
import en from '../../../therr-services/users-service/src/locales/en-us/dictionary.json';
import es from '../../../therr-services/users-service/src/locales/es/dictionary.json';
import fr from '../../../therr-services/users-service/src/locales/fr-ca/dictionary.json';

const buildScreen = (Screen: any, settings: any = {}) => new Screen({
    navigation: { navigate: jest.fn(), setOptions: jest.fn() },
    notifications: { messages: [] },
    user: { details: { id: 'me' }, settings: { locale: 'en-us', mobileThemeName: 'light', ...settings } },
});

describe('being tagged', () => {
    it.each([['someone-else', false], ['me', true]])('opens the post, written by %s', (contentUserId, isMyContent) => {
        const screen = buildScreen(NotificationsScreen);
        screen.navigateToNotificationContext({
            type: 'THOUGHT_MENTION', messageParams: { thoughtId: 'thought-1', contentUserId },
        });

        expect(screen.props.navigation.navigate).toHaveBeenCalledWith('ViewThought', expect.objectContaining({
            isMyContent, thought: { id: 'thought-1' },
        }));
    });

    it('opens the chat of the group the user was tagged in', () => {
        const screen = buildScreen(NotificationsScreen);
        screen.navigateToNotificationContext({ type: 'GROUP_MENTION', associationId: 'group-1' });

        expect(screen.props.navigation.navigate).toHaveBeenCalledWith('ViewGroup', { activeTab: 'chat', id: 'group-1' });
    });

    it.each([['en-us', en, 'mentioned you'], ['es', es, 'te mencionó'], ['fr-ca', fr, 't\'a mentionné']])(
        'highlights the words that say so in %s',
        (locale, dictionary: any, phrase) => [
            ['THOUGHT_MENTION', dictionary.notifications.newThoughtMention],
            ['GROUP_MENTION', dictionary.notifications.newGroupMention],
        ].forEach(([type, text]) => {
            const message = text.replace('{fromUserName}', 'sam').replace('{groupName}', 'Runners');
            let component: renderer.ReactTestRenderer;
            act(() => {
                component = renderer.create(
                    <Notification
                        acknowledgeRequest={jest.fn()}
                        handlePress={jest.fn() as any}
                        handlePressAndNavigate={jest.fn() as any}
                        isUnread
                        notification={{ id: '1', type, message, messageParams: { fromUserName: 'sam' } }}
                        translate={(key: string) => key}
                        themeNotification={buildStyles('light') as any}
                    />
                );
            });
            const pieces = component!.root.findAllByType(Text).map((node) => node.props.children);

            expect(pieces).toEqual(expect.arrayContaining(['sam', phrase]));
        }),
    );

    it.each([[undefined, true], [null, true], [true, true], [false, false]])(
        'shows the push switch for a saved value of %s as %s',
        (settingsPushMentions, isOn) => {
            expect(buildScreen(ManageNotifications, { settingsPushMentions }).state.inputs.settingsPushMentions).toBe(isOn);
        },
    );
});

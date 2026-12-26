import React from 'react';
import { GestureResponderEvent, Pressable, Text, View } from 'react-native';
import { Notifications as NotificationEnums } from 'therr-js-utilities/constants';
import FontAwesomeIcon from 'react-native-vector-icons/FontAwesome5';
import { formatRelativeOrAbsolute } from '../../utilities/formatDate';
import { getNotificationDisplay, getToneColor } from '../../utilities/notificationDisplay';
import { tint } from '../../styles/notifications';
import { ITherrThemeColors } from '../../styles/themes';

interface IMessageSegment {
    text: string;
    highlighted: boolean;
}

const getHighlightValues = (notification: any): string[] => {
    const values: string[] = [];
    const params = notification.messageParams;
    const type = notification.type;

    // Add dynamic param values (user names, group names, counts, etc.)
    if (params) {
        if (params.firstName && params.lastName) {
            values.push(`${params.firstName} ${params.lastName}`);
        } else {
            if (params.firstName) values.push(params.firstName);
            if (params.lastName) values.push(params.lastName);
        }
        if (params.userName) values.push(params.userName);
        if (params.inviterUserName) values.push(params.inviterUserName);
        if (params.fromUserName) values.push(params.fromUserName);
        if (params.members) values.push(params.members);
        if (params.groupName) values.push(params.groupName);
        if (params.habitName) values.push(params.habitName);
        if (params.totalAreasActivated) values.push(String(params.totalAreasActivated));
    }

    // Add type-specific action keywords that indicate routing destination
    // Include English, Spanish, and French variants for locale support
    if (type === NotificationEnums.Types.ACHIEVEMENT_COMPLETED) {
        values.push('claim your reward', 'Reclama tu recompensa', 'réclamer tes pièces');
    } else if (type === NotificationEnums.Types.CONNECTION_REQUEST_ACCEPTED) {
        values.push('connection request', 'solicitud de conexión', 'demande de connexion');
    } else if (type === NotificationEnums.Types.CONNECTION_REQUEST_RECEIVED) {
        values.push('connection request', 'solicitud de conexión', 'demande de connexion');
    } else if (type === NotificationEnums.Types.NEW_LIKE_RECEIVED
        || type === NotificationEnums.Types.NEW_SUPER_LIKE_RECEIVED) {
        values.push('your post', 'tu publicación', 'ta publication');
    } else if (type === NotificationEnums.Types.THOUGHT_REPLY) {
        values.push('new replies', 'nuevas respuestas', 'a répondu à ta publication');
    } else if (type === NotificationEnums.Types.THOUGHT_REPOST) {
        // Must match the wording in each users-service dictionary's
        // `notifications.newThoughtRepostReceived`, or the highlight silently
        // does nothing for non-English users.
        values.push('reposted your post', 'republicó tu publicación', 'a republié ta publication');
    } else if (type === NotificationEnums.Types.THOUGHT_MENTION
        || type === NotificationEnums.Types.GROUP_MENTION) {
        // Must match users-service `notifications.newThoughtMention` and `newGroupMention` in each locale.
        values.push('mentioned you', 'te mencionó', 't\'a mentionné');
    } else if (type === NotificationEnums.Types.NEW_DM_RECEIVED) {
        values.push('direct message', 'mensaje directo', 'Nouveau message');
    } else if (type === NotificationEnums.Types.NEW_GROUP_INVITE) {
        values.push('join the group', 'unirte al grupo', 'rejoindre');
    } else if (type === NotificationEnums.Types.NEW_GROUP_MEMBERS) {
        values.push('joined your group', 'se unieron a tu grupo', 'rejoindre ton groupe');
    } else if (type === NotificationEnums.Types.NEW_AREAS_ACTIVATED) {
        values.push('new areas(s)', 'nueva(s) área(s)', 'nouveau(x) secteur(s)');
    } else if (type === NotificationEnums.Types.DISCOVERED_UNIQUE_MOMENT) {
        values.push('activate a moment', 'activar un momento', 'quelque chose de spécial');
    } else if (type === NotificationEnums.Types.DISCOVERED_UNIQUE_SPACE) {
        values.push('activate a space', 'activar un espacio', 'espace unique');
    } else if (type === NotificationEnums.Types.PACT_INVITATION) {
        // Must match users-service `notifications.pactInvitation` in each locale.
        values.push('invited you to a pact', 'te invitó a un pacto', 'invité à un pacte');
    } else if (type === NotificationEnums.Types.PACT_JOIN_REQUEST) {
        // Must match users-service `notifications.pactJoinRequest` in each locale.
        values.push('asked to join your pact', 'pidió unirse a tu pacto', 'demandé à se joindre à ton pacte');
    }

    return values;
};

const splitMessageByHighlights = (message: string, highlights: string[]): IMessageSegment[] => {
    if (!message) return [{ text: '', highlighted: false }];
    if (!highlights.length) return [{ text: message, highlighted: false }];

    // Find all matches with their positions (case-insensitive)
    const messageLower = message.toLowerCase();
    const matches: { start: number; end: number }[] = [];
    for (const highlight of highlights) {
        const idx = messageLower.indexOf(highlight.toLowerCase());
        if (idx !== -1) {
            matches.push({ start: idx, end: idx + highlight.length });
        }
    }

    if (!matches.length) return [{ text: message, highlighted: false }];

    // Sort by position
    matches.sort((a, b) => a.start - b.start);

    // Remove overlapping matches
    const filtered = [matches[0]];
    for (let i = 1; i < matches.length; i++) {
        if (matches[i].start >= filtered[filtered.length - 1].end) {
            filtered.push(matches[i]);
        }
    }

    // Build segments
    const segments: IMessageSegment[] = [];
    let lastEnd = 0;
    for (const match of filtered) {
        if (match.start > lastEnd) {
            segments.push({ text: message.slice(lastEnd, match.start), highlighted: false });
        }
        segments.push({ text: message.slice(match.start, match.end), highlighted: true });
        lastEnd = match.end;
    }
    if (lastEnd < message.length) {
        segments.push({ text: message.slice(lastEnd), highlighted: false });
    }

    return segments;
};

interface INotificationProps {
    acknowledgeRequest: any;
    containerStyles?: any;
    handlePress: ((event: GestureResponderEvent) => void) | undefined;
    handlePressAndNavigate: ((event: GestureResponderEvent) => void) | null | undefined;
    /** An answer to this connection request is on its way */
    isAnswering?: boolean;
    isUnread: boolean;
    notification: any;
    translate: any;
    themeNotification: {
        colors: ITherrThemeColors
        styles: any;
    }
}

const Notification = ({
    acknowledgeRequest,
    isAnswering,
    containerStyles,
    handlePress,
    handlePressAndNavigate,
    isUnread,
    notification,
    translate,
    themeNotification,
}: INotificationProps) => {
    // Styles
    const rootStyle = isUnread ? themeNotification.styles.rootUnread : themeNotification.styles.rootRead;
    const messageStyle = isUnread ? themeNotification.styles.messageUnread : themeNotification.styles.messageRead;
    const highlightStyle = isUnread ? themeNotification.styles.highlightUnread : themeNotification.styles.highlightRead;
    const iconStyle = isUnread ? themeNotification.styles.iconUnread : themeNotification.styles.iconRead;

    const highlightValues = getHighlightValues(notification);
    const messageSegments = splitMessageByHighlights(notification.message, highlightValues);

    // Leading glyph identifies the notification type at a glance. Read rows
    // desaturate it so unread entries stay the brightest thing in the list.
    const { icon, tone } = getNotificationDisplay(notification.type);
    const toneColor = isUnread
        ? getToneColor(tone, themeNotification.colors)
        : themeNotification.colors.onSurfaceMuted;

    const isConnectionRequestPending = notification.userConnection?.requestStatus === 'pending';

    return (
        <Pressable
            android_ripple={{
                color: tint(themeNotification.colors.brand, 0.12),
            }}
            accessibilityRole="button"
            accessibilityLabel={notification.message}
            onPress={handlePressAndNavigate}
            style={[rootStyle, containerStyles]}
        >
            <View
                style={[
                    themeNotification.styles.iconContainer,
                    { backgroundColor: tint(toneColor, isUnread ? 0.14 : 0.08) },
                ]}
            >
                <FontAwesomeIcon name={icon} size={16} color={toneColor} />
            </View>

            <View style={themeNotification.styles.messageContainer}>
                <Text style={messageStyle}>
                    {messageSegments.map((segment, idx) => (
                        segment.highlighted
                            ? <Text key={idx} style={highlightStyle}>{segment.text}</Text>
                            : <React.Fragment key={idx}>{segment.text}</React.Fragment>
                    ))}
                </Text>

                {/* While answering, not `disabled`: a tap on a disabled button goes to the row and opens the profile. The screen ignores it. */}
                {isConnectionRequestPending && (
                    <View style={themeNotification.styles.actionsContainer}>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={translate('components.notification.buttons.accept')}
                            accessibilityState={{ disabled: !!isAnswering }}
                            onPress={(e) => acknowledgeRequest(e, notification, true)}
                            style={({ pressed }) => [
                                themeNotification.styles.actionButton,
                                themeNotification.styles.actionButtonPrimary,
                                (pressed || isAnswering) && themeNotification.styles.actionButtonPressed,
                            ]}
                        >
                            <FontAwesomeIcon name="check" size={13} color={themeNotification.colors.onBrand} />
                            <Text style={themeNotification.styles.actionButtonPrimaryText}>
                                {translate('components.notification.buttons.accept')}
                            </Text>
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={translate('components.notification.buttons.reject')}
                            accessibilityState={{ disabled: !!isAnswering }}
                            onPress={(e) => acknowledgeRequest(e, notification, false)}
                            style={({ pressed }) => [
                                themeNotification.styles.actionButton,
                                themeNotification.styles.actionButtonSecondary,
                                (pressed || isAnswering) && themeNotification.styles.actionButtonPressed,
                            ]}
                        >
                            <FontAwesomeIcon name="times" size={13} color={themeNotification.colors.onSurfaceMuted} />
                            <Text style={themeNotification.styles.actionButtonSecondaryText}>
                                {translate('components.notification.buttons.reject')}
                            </Text>
                        </Pressable>
                        {!!notification.messageParams?.userId && (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={translate('components.notification.buttons.view')}
                                onPress={(e) => handlePressAndNavigate && handlePressAndNavigate(e)}
                                style={({ pressed }) => [
                                    themeNotification.styles.actionButton,
                                    themeNotification.styles.actionButtonSecondary,
                                    pressed && themeNotification.styles.actionButtonPressed,
                                ]}
                            >
                                <FontAwesomeIcon name="eye" size={13} color={themeNotification.colors.onSurfaceMuted} />
                                <Text style={themeNotification.styles.actionButtonSecondaryText}>
                                    {translate('components.notification.buttons.view')}
                                </Text>
                            </Pressable>
                        )}
                    </View>
                )}

                <View style={themeNotification.styles.metaRow}>
                    {isUnread && <View style={themeNotification.styles.unreadDot} />}
                    <Text style={themeNotification.styles.dateText}>
                        {formatRelativeOrAbsolute(notification.createdAt, translate)}
                    </Text>
                </View>
            </View>

            <Pressable
                accessibilityRole="button"
                accessibilityLabel={translate(isUnread
                    ? 'components.notification.buttons.markRead'
                    : 'components.notification.buttons.markUnread')}
                onPress={handlePress}
                style={themeNotification.styles.readToggle}
                hitSlop={8}
            >
                <FontAwesomeIcon
                    name={isUnread ? 'dot-circle' : 'check'}
                    size={isUnread ? 16 : 14}
                    style={iconStyle}
                />
            </Pressable>
        </Pressable>
    );
};

// Custom equality: ignore handler-ref churn from the parent and bail out
// when notification data + presentation flags are unchanged.
export default React.memo(Notification, (prev, next) => (
    prev.notification?.id === next.notification?.id
    && prev.notification?.isUnread === next.notification?.isUnread
    && prev.notification?.message === next.notification?.message
    && prev.notification?.createdAt === next.notification?.createdAt
    && prev.isAnswering === next.isAnswering
    && prev.isUnread === next.isUnread
    && prev.containerStyles === next.containerStyles
    && prev.themeNotification === next.themeNotification
));

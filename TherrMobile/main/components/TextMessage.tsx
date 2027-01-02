import * as React from 'react';
import { ActivityIndicator, StyleSheet, View, Text, Pressable } from 'react-native';
import formatMessageTime from 'therr-react/utilities/formatMessageTime';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { Image } from './BaseImage';
import { getUserImageUri } from '../utilities/content';
import { getMyReaction, isReactableMessage, summarizeReactions } from '../utilities/messageReactions';
import RichText from './RichText';
import handleMentionPress from '../utilities/handleMentionPress';

/**
 * One bubble in a direct message thread.
 *
 * Long-press opens an emoji picker under the bubble; the reactions a message has are chips
 * beneath it, and tapping one toggles yours. Both only when the parent passes `onReact` and the
 * message has a server id to attach a reaction to — the parent owns which bubble's picker is open
 * (`isPickerOpen`) so at most one is open at a time. On the other person's messages the picker ends
 * with a report button, when the parent passes `onReport`.
 */
const TextMessage = ({
    connectionDetails,
    goToUser,
    userDetails,
    isLeft,
    isFirstOfMessage,
    locale,
    message,
    theme,
    themeMessage,
    translate,
    isPickerOpen = false,
    reactionOptions = [],
    onLongPressMessage,
    onReact,
    onReport,
}: {
    connectionDetails: any;
    goToUser: (userId: string) => void;
    userDetails: any;
    isLeft: boolean;
    isFirstOfMessage: boolean;
    locale: string;
    message: any;
    theme: any;
    themeMessage: any;
    translate: Function;
    isPickerOpen?: boolean;
    reactionOptions?: readonly string[];
    onLongPressMessage?: (message: any) => void;
    onReact?: (message: any, emoji: string) => void;
    onReport?: (message: any) => void;
}) => {
    const isYou = () => (message.fromUserId
        ? message.fromUserId === userDetails?.id
        : !!message.fromUserName?.toLowerCase().includes('you'));
    const getName = () => {
        if (isYou()) {
            return 'You';
        }

        let fullName = `${connectionDetails.firstName} ${connectionDetails.lastName}`;
        if (fullName.includes('undefined')) {
            return connectionDetails.userName || translate('pages.userProfile.anonymous');
        }

        return fullName;
    };
    const onUserPress = () => goToUser(isYou() ? userDetails.id : connectionDetails.id);
    const canReact = !!onReact && isReactableMessage(message);
    const viewerUserId = userDetails?.id || '';
    const onLongPress = canReact ? () => onLongPressMessage?.(message) : undefined;
    const summaries = canReact ? summarizeReactions(message.reactions, viewerUserId) : [];
    const myReaction = canReact ? getMyReaction(message.reactions, viewerUserId) : null;

    return (
        <>
            <Pressable
                accessibilityHint={canReact ? translate('pages.directMessage.reactHint') : undefined}
                onLongPress={onLongPress}
                style={isLeft ? themeMessage.styles.messageContainerLeft : themeMessage.styles.messageContainerRight}
            >
                <RichText
                    style={isLeft ? themeMessage.styles.messageTextLeft : themeMessage.styles.messageTextRight}
                    text={message.text}
                    linkStyle={themeMessage.styles.messageLink}
                    onMentionPress={(username) => handleMentionPress(username, goToUser, translate)}
                    onLongPress={onLongPress}
                />
                <Text style={isLeft ? themeMessage.styles.messageDateLeft : themeMessage.styles.messageDateRight}>
                    {formatMessageTime(message.createdAtUnformatted, message.time, locale)}
                </Text>
            </Pressable>
            {
                summaries.length > 0 &&
                <View
                    style={[
                        themeMessage.styles.reactionRow,
                        isLeft ? themeMessage.styles.reactionRowLeft : themeMessage.styles.reactionRowRight,
                    ]}
                >
                    {summaries.map((summary) => (
                        <Pressable
                            key={summary.emoji}
                            accessibilityRole="button"
                            accessibilityLabel={`${summary.emoji} ${summary.count}`}
                            accessibilityState={{ selected: summary.isMine }}
                            onPress={() => onReact?.(message, summary.emoji)}
                            style={[themeMessage.styles.reactionChip, summary.isMine && themeMessage.styles.reactionChipMine]}
                        >
                            <Text style={themeMessage.styles.reactionChipText}>
                                {summary.count > 1 ? `${summary.emoji} ${summary.count}` : summary.emoji}
                            </Text>
                        </Pressable>
                    ))}
                </View>
            }
            {
                canReact && isPickerOpen &&
                <View
                    style={[
                        themeMessage.styles.pickerRow,
                        isLeft ? themeMessage.styles.pickerRowLeft : themeMessage.styles.pickerRowRight,
                    ]}
                >
                    {reactionOptions.map((emoji) => (
                        <Pressable
                            key={emoji}
                            accessibilityRole="button"
                            accessibilityLabel={emoji}
                            accessibilityState={{ selected: myReaction === emoji }}
                            onPress={() => onReact?.(message, emoji)}
                            style={myReaction === emoji ? themeMessage.styles.pickerEmojiSelected : undefined}
                        >
                            <Text style={themeMessage.styles.pickerEmoji}>{emoji}</Text>
                        </Pressable>
                    ))}
                    {
                        !!onReport && !isYou() &&
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={translate('actionSheets.message.reportButton')}
                            hitSlop={8}
                            onPress={() => onReport(message)}
                            style={themeMessage.styles.pickerReport}
                        >
                            <MaterialIcon name="flag" size={20} color={theme.colors.onSurfaceMuted} />
                        </Pressable>
                    }
                </View>
            }
            {
                isFirstOfMessage &&
                <View style={[themeMessage.styles.sectionContainer, isYou() ? localStyles.justifyEnd : localStyles.justifyStart]}>
                    <Pressable
                        onPress={onUserPress}
                    >
                        <Image
                            source={{ uri: getUserImageUri(isYou() ? { details: userDetails } : { details: connectionDetails }, 50) }}
                            style={themeMessage.styles.userImage}
                            PlaceholderContent={<ActivityIndicator />}
                        />
                    </Pressable>
                    <Text style={theme.styles.sectionTitle} onPress={onUserPress}>
                        {getName()}
                    </Text>
                </View>
            }
        </>
    );
};

// Custom equality: parent passes inline arrow handlers per render in chat
// scrolls; bail out when message identity, styling flags, and theme refs are
// unchanged so older messages skip re-render as new ones arrive. The reaction
// handlers are bound class methods on the parent, so they are stable and safe
// to leave out; the reactions array and the open picker are what change.
export default React.memo(TextMessage, (prev, next) => (
    prev.message?.id === next.message?.id
    && prev.message?.text === next.message?.text
    && prev.message?.time === next.message?.time
    && prev.message?.createdAtUnformatted === next.message?.createdAtUnformatted
    && prev.locale === next.locale
    && prev.message?.fromUserId === next.message?.fromUserId
    && prev.message?.reactions === next.message?.reactions
    && prev.isPickerOpen === next.isPickerOpen
    && prev.isLeft === next.isLeft
    && prev.isFirstOfMessage === next.isFirstOfMessage
    && prev.theme === next.theme
    && prev.themeMessage === next.themeMessage
    && prev.translate === next.translate
));

const localStyles = StyleSheet.create({
    justifyEnd: {
        justifyContent: 'flex-end',
    },
    justifyStart: {
        justifyContent: 'flex-start',
    },
});

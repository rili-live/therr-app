import React from 'react';
import { FlatList, Text, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import Toast from 'react-native-toast-message';
import { getAnalytics, logEvent } from '@react-native-firebase/analytics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '../../components/BaseButton';
import 'react-native-gesture-handler';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { MessageActions, SocketActions } from 'therr-react/redux/actions';
import { IUserState, IMessagesState } from 'therr-react/types';
import { DIRECT_MESSAGE_REACTIONS } from 'therr-js-utilities/constants';
import { buildStyles } from '../../styles';
import { buildStyles as buildFormsStyles } from '../../styles/forms';
import { buildStyles as buildMessageStyles } from '../../styles/user-content/messages';
import translator from '../../utilities/translator';
import TextMessage from '../../components/TextMessage';
import RoundInput from '../../components/Input/Round';
import MentionComposer from '../../components/Input/MentionComposer';
import BaseStatusBar from '../../components/BaseStatusBar';
import TherrIcon from '../../components/TherrIcon';
import LoadingPlaceholder from './LoadingPlaceholder';
import spacingStyles from '../../styles/layouts/spacing';
import ListEmpty from '../../components/ListEmpty';
import permissions from '../../utilities/permissionsOrchestrator';
import remountOnParamChange from '../../utilities/remountOnParamChange';
import reportMessage from '../../utilities/reportMessage';
import { bottomSafeAreaInset } from '../../styles/navigation/buttonMenu';
import {
    applyMyReaction,
    getMyReaction,
    getNextReaction,
    isReactableMessage,
} from '../../utilities/messageReactions';

const ITEMS_PER_PAGE = 50;

/**
 * Shrinks the thread column by the keyboard's height so the composer lands on top of the
 * keyboard instead of behind it, and the newest messages stay visible above it.
 *
 * Deliberately not `KeyboardAvoidingView`. That component derives its inset by comparing the
 * view's absolute position in the window (`frame.y + frame.height`) against the keyboard's top
 * edge, and it only learns that position from a native `viewPositionInWindow` call which falls
 * back to parent-relative coordinates. This screen renders beneath the app's custom header, so
 * on that fallback path the inset comes out short by exactly the header's height — enough to
 * leave the whole composer under the keyboard, which is what it did. The keyboard height on its
 * own is unambiguous, and it is the same measurement `KeyboardStickyView` drives the thought
 * details composer with, which does work.
 *
 * The inset is reduced by `bottomSafeAreaInset` because `sendInputsContainer` reserves that much
 * bottom padding for the Android gesture handle. The handle is behind the keyboard while it is
 * open, so letting that padding — and only that padding — sit behind the keyboard keeps the
 * input itself a constant 12dp above the keys rather than floating a safe-area band above them.
 */
const KeyboardInsetView = ({ children, style }: { children: React.ReactNode; style?: any }) => {
    const keyboardHeight = useKeyboardState((state) => state.height);
    const paddingBottom = Math.max(keyboardHeight - bottomSafeAreaInset, 0);

    return (
        <View style={[style, { paddingBottom }]}>
            {children}
        </View>
    );
};

interface IDirectMessageDispatchProps {
    searchDms: Function;
    sendDirectMessage: Function;
    setDMReaction: Function;
}

interface IStoreProps extends IDirectMessageDispatchProps {
    messages?: IMessagesState;
    user: IUserState;
}

// Regular component props
export interface IDirectMessageProps extends IStoreProps {
    navigation: any;
    route: any;
}

interface IDirectMessageState {
    isLoading: boolean;
    isSending: boolean;
    msgInputVal: string;
    msgScrollPosition: number;
    pageNumber: number;
    // The message whose reaction picker is open. One at a time; long-press toggles it.
    selectedMessageId: string | null;
}

/**
 * Virtualization window for the message thread. Wider than the default so scrolling back
 * through history cannot outrun the render batch.
 */
const LIST_INITIAL_NUM_TO_RENDER = 10;
const LIST_MAX_TO_RENDER_PER_BATCH = 10;
const LIST_WINDOW_SIZE = 21;

const mapStateToProps = (state: any) => ({
    messages: state.messages,
    user: state.user,
});

const mapDispatchToProps = (dispatch: any) =>
    bindActionCreators(
        {
            searchDms: MessageActions.searchDMs,
            sendDirectMessage: SocketActions.sendDirectMessage,
            setDMReaction: MessageActions.setDMReaction,
        },
        dispatch
    );

export class DirectMessage extends React.Component<
    IDirectMessageProps,
    IDirectMessageState
> {
    private translate: Function;
    private theme = buildStyles();
    private themeForms = buildFormsStyles();
    private themeMessage = buildMessageStyles();

    constructor(props) {
        super(props);

        this.state = {
            isLoading: false,
            isSending: false,
            msgInputVal: '',
            msgScrollPosition: 0,
            pageNumber: 1,
            selectedMessageId: null,
        };

        this.theme = buildStyles(props.user.settings?.mobileThemeName);
        this.themeForms = buildFormsStyles(props.user.settings?.mobileThemeName);
        this.themeMessage = buildMessageStyles(props.user.settings?.mobileThemeName);
        this.translate = (key: string, params: any) =>
            translator(props.user.settings?.locale || 'en-us', key, params);
    }

    componentDidMount() {
        const { navigation, route } = this.props;
        const { connectionDetails } = route.params;

        navigation.setOptions({
            title: connectionDetails.userName,
        });

        // Always refetch on mount. A cached `dms[peerId]` may hold a single
        // socket-pushed message or a stale snapshot, which otherwise short-
        // circuits the fetch and leaves the user staring at an empty/partial
        // thread (typical when opening from the Connect → Messages tab).
        this.searchDmsByPage(1);

        // TODO: Fetch user details if missing username, name, image, etc.
    }

    goToUser = (userId) => {
        const { navigation } = this.props;
        navigation.navigate('ViewUser', {
            userInView: {
                id: userId,
            },
        });
    };

    searchDmsByPage = (pageNumber: number) => {
        const { route, searchDms } = this.props;
        const { connectionDetails } = route.params;

        if (connectionDetails) {
            this.setState({
                isLoading: true,
            });
            searchDms(
                {
                    filterBy: 'fromUserId',
                    query: connectionDetails.id,
                    itemsPerPage: ITEMS_PER_PAGE,
                    pageNumber,
                    orderBy: 'interactionCount',
                    order: 'desc',
                    shouldCheckReverse: true,
                },
                connectionDetails
            ).finally(() => {
                this.setState({
                    isLoading: false,
                });
            });
        }
    };

    handleInputChange = (val) => {
        this.setState({
            msgInputVal: val,
        });
    };

    handleSend = (e) => {
        e.preventDefault();
        const { isSending, msgInputVal } = this.state;

        if (msgInputVal && !isSending) {
            const { route, sendDirectMessage, user } = this.props;
            const { connectionDetails } = route.params;

            this.setState({ isSending: true });

            sendDirectMessage({
                message: msgInputVal,
                userId: user.details && user.details.id,
                userName: user.details && user.details.userName,
                to: connectionDetails,
            });

            this.setState({
                msgInputVal: '',
            });

            // Engagement-anchored soft-ask. The first DM a user sends is when
            // the value of receiving notifications becomes obvious. No-op if
            // already asked, granted, or blocked.
            permissions.requestIfAppropriate('notifications', {
                trigger: 'firstMessageSent',
            });

            // Brief cooldown to prevent double-tap
            setTimeout(() => {
                this.setState({ isSending: false });
            }, 500);
        }
    };

    onLongPressMessage = (message) => {
        if (!isReactableMessage(message)) { return; }
        this.setState(({ selectedMessageId }) => ({
            selectedMessageId: selectedMessageId === message.id ? null : message.id,
        }));
    };

    /**
     * Sets, replaces or clears the viewer's one reaction on a message: tapping the emoji you
     * already chose clears it. Optimistic — the chip moves at once, and the action puts the
     * previous reactions back if the server refuses.
     */
    handleReact = (message, tappedEmoji: string) => {
        const { route, setDMReaction, user } = this.props;
        const { connectionDetails } = route.params;
        const viewerUserId = user.details?.id;

        if (!viewerUserId || !isReactableMessage(message)) { return; }

        const previousReactions = message.reactions || [];
        const nextEmoji = getNextReaction(getMyReaction(previousReactions, viewerUserId), tappedEmoji);

        this.setState({ selectedMessageId: null });

        setDMReaction({
            contextUserId: connectionDetails.id,
            directMessageId: message.id,
            emoji: nextEmoji,
            optimisticReactions: applyMyReaction(previousReactions, viewerUserId, nextEmoji),
            previousReactions,
        }).then(() => {
            if (nextEmoji) {
                logEvent(getAnalytics(), 'dm_react', { userId: viewerUserId, emoji: nextEmoji }).catch(() => {});
            }
        }).catch(() => {
            Toast.show({
                type: 'error',
                text1: this.translate('pages.directMessage.reactionFailed'),
            });
        });
    };

    handleReport = (message) => {
        this.setState({ selectedMessageId: null });
        reportMessage('direct', message.id, this.translate as (key: string) => string);
    };

    isFirstOfMessage = (messages, index) => {
        if (!messages[index + 1]) { return true; }

        const curr = messages[index];
        const next = messages[index + 1];
        if (curr.fromUserId && next.fromUserId) {
            return curr.fromUserId !== next.fromUserId;
        }
        return curr.fromUserName?.toLowerCase() !== next.fromUserName?.toLowerCase();
    };

    tryLoadMore = () => {
        const { pageNumber } = this.state;
        const { messages, route } = this.props;
        const { connectionDetails } = route.params;
        const dms = messages.dms ? (messages.dms[connectionDetails.id] || []) : [];

        if (!dms.length || dms[dms.length - 1].isFirstMessage) {
            // Already loaded all historical messages
            return;
        }

        const nextPage = pageNumber + 1;
        this.searchDmsByPage(nextPage);
        this.setState({
            pageNumber: nextPage,
        });
    };

    render() {
        const { isLoading, isSending, msgInputVal, selectedMessageId } = this.state;
        const { messages, route, user } = this.props;
        const { connectionDetails } = route.params;
        const dms = messages.dms ? (messages.dms[connectionDetails.id] || []) : [];

        return (
            <>
                <BaseStatusBar therrThemeName={this.props.user.settings?.mobileThemeName}/>
                <SafeAreaView edges={[]} style={[this.theme.styles.safeAreaView]}>
                    <KeyboardInsetView style={this.themeMessage.styles.container}>
                        {
                            isLoading ?
                                <View style={spacingStyles.flexOne}>
                                    <LoadingPlaceholder />
                                    <LoadingPlaceholder />
                                    <LoadingPlaceholder />
                                    <LoadingPlaceholder />
                                </View> :
                                dms.length === 0 ?
                                    <View style={[spacingStyles.flexOne, { justifyContent: 'center', alignItems: 'center' }]}>
                                        <ListEmpty theme={this.theme} text={this.translate(
                                            'pages.directMessage.noMessagesFound',
                                            {
                                                userName: connectionDetails.userName,
                                            }
                                        )} />
                                    </View> :
                                    <View style={spacingStyles.flexOne}>
                                        <Text style={this.themeMessage.styles.reactHint} numberOfLines={2}>
                                            {this.translate('pages.directMessage.reactHint')}
                                        </Text>
                                        <FlatList<any>
                                            data={dms}
                                            inverted
                                            extraData={selectedMessageId}
                                            keyboardShouldPersistTaps="handled"
                                            keyExtractor={(item) => String(item.id || item.key)}
                                            renderItem={({ item, index }) => {
                                                // Prefer fromUserId when available (authoritative); fall back
                                                // to the 'you' name convention for messages cached before
                                                // fromUserId started being persisted.
                                                const isFromMe = item.fromUserId
                                                    ? item.fromUserId === user.details?.id
                                                    : !!item.fromUserName?.toLowerCase().includes('you');
                                                return (
                                                    <TextMessage
                                                        connectionDetails={connectionDetails}
                                                        goToUser={this.goToUser}
                                                        userDetails={user.details}
                                                        locale={user.settings?.locale || 'en-us'}
                                                        message={item}
                                                        isLeft={!isFromMe}
                                                        isFirstOfMessage={this.isFirstOfMessage(dms, index)}
                                                        theme={this.theme}
                                                        themeMessage={this.themeMessage}
                                                        translate={this.translate}
                                                        isPickerOpen={!!item.id && item.id === selectedMessageId}
                                                        reactionOptions={DIRECT_MESSAGE_REACTIONS}
                                                        onLongPressMessage={this.onLongPressMessage}
                                                        onReact={this.handleReact}
                                                        onReport={this.handleReport}
                                                    />
                                                );
                                            }}
                                            onEndReached={this.tryLoadMore}
                                            onEndReachedThreshold={0.5}
                                            /*
                                             * Was a FlashList sized from `estimatedItemSize={60}`.
                                             * Chat bubbles are the most variable-height rows in the
                                             * app — a one-word reply and a ten-line paragraph are
                                             * the same row type — so the recycler positioned cells
                                             * from that single estimate and corrected them once the
                                             * real heights arrived, which reads as bubbles landing
                                             * in the wrong place or a blank gap mid-thread. Same
                                             * failure as the Connect lists; FlashList v1 offers no
                                             * per-row size hint, so this is a plain FlatList.
                                             *
                                             * `removeClippedSubviews` stays unset (see
                                             * routes/Areas/AreaCarousel.tsx), and it would be a
                                             * particularly bad fit here: `inverted` lists are where
                                             * its missing-content bug is most often reported.
                                             */
                                            initialNumToRender={LIST_INITIAL_NUM_TO_RENDER}
                                            maxToRenderPerBatch={LIST_MAX_TO_RENDER_PER_BATCH}
                                            windowSize={LIST_WINDOW_SIZE}
                                        />
                                    </View>
                        }
                        <MentionComposer
                            context="direct-message"
                            contextId={connectionDetails.id}
                            onChangeText={this.handleInputChange}
                            people={[connectionDetails]}
                            theme={this.theme}
                            translate={this.translate}
                            value={msgInputVal}
                        >
                            {(mentionProps) => (
                                <View style={this.themeMessage.styles.sendInputsContainer}>
                                    <RoundInput
                                        {...mentionProps}
                                        placeholder={this.translate(
                                            'pages.directMessage.inputPlaceholder'
                                        )}
                                        onSubmitEditing={this.handleSend}
                                        containerStyle={this.themeMessage.styles.inputContainer}
                                        errorStyle={this.theme.styles.displayNone}
                                        themeForms={this.themeForms}
                                    />
                                    <Button
                                        icon={<TherrIcon name="send" size={26} style={this.themeMessage.styles.icon} />}
                                        buttonStyle={this.themeMessage.styles.sendBtn}
                                        containerStyle={this.themeMessage.styles.sendBtnContainer}
                                        onPress={this.handleSend}
                                        disabled={isSending || !msgInputVal}
                                    />
                                </View>
                            )}
                        </MentionComposer>
                    </KeyboardInsetView>
                </SafeAreaView>
            </>
        );
    }
}

export default remountOnParamChange(connect(mapStateToProps, mapDispatchToProps)(DirectMessage), 'connectionDetails.id');

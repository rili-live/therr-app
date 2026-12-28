import React from 'react';
import { ActivityIndicator, Text, View, Pressable, Share, Platform } from 'react-native';
import { Button } from '../../components/BaseButton';
import { Image } from '../../components/BaseImage';
import { SheetManager } from 'react-native-actions-sheet';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { getUserImageUri } from '../../utilities/content';
import SocialIconLink from './SocialIconLink';
import { createIconSetFromIcoMoon } from 'react-native-vector-icons';
import { BrandVariations, FeatureFlags } from 'therr-js-utilities/constants';
import { IStreak } from 'therr-react/types';
import spacingStyles from '../../styles/layouts/spacing';
import therrIconConfig from '../../assets/therr-font-config.json';
import TherrIcon from '../../components/TherrIcon';
import SuperUserStatusIcon from '../../components/SuperUserStatusIcon';
import { IUserProfileAction } from '../../components/ActionSheet/UserProfileSheet';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import { buildUserUrl } from '../../utilities/shareUrls';
import StreakWidget from '../../components/Habits/StreakWidget';
import { useFeatureFlags } from '../../context/FeatureFlagContext';

const LogoIcon = createIconSetFromIcoMoon(
    therrIconConfig,
    'TherrFont',
    'TherrFont.ttf'
);

const IS_HABITS = CURRENT_BRAND_VARIATION === BrandVariations.HABITS;

const LOGO_GLYPH_NAME = IS_HABITS
    ? 'cami-glyph'
    : 'therr-logo';

const pickTopStreak = (streaks: IStreak[] = []): IStreak | null => {
    if (!streaks.length) {
        return null;
    }
    return streaks.reduce((top, s) => (s.currentStreak > top.currentStreak ? s : top), streaks[0]);
};

interface IActionItem {
    id: string;
    name: string;
    icon: string;
    title: string;
}

const actionMenuOptions: IActionItem[] = [
    // {
    //     id: '1',
    //     name: 'send-message',
    //     icon: 'question-answer',
    //     title: 'user.profile.actions.message',
    // },
    {
        id: '2',
        name: 'share-a-link',
        icon: 'share',
        title: 'user.profile.actions.shareALink',
    },
    {
        id: '8',
        name: 'my-qr-codes',
        icon: 'qr-code-2',
        title: 'user.profile.actions.myQRCodes',
    },
    // Drops (docs/DROPS.md): leave one for a connection, or see your own.
    {
        id: '9',
        name: 'leave-a-drop',
        icon: 'add-location-alt',
        title: 'user.profile.actions.leaveADrop',
    },
    {
        id: '10',
        name: 'my-drops',
        icon: 'place',
        title: 'user.profile.actions.myDrops',
    },
    {
        id: '3',
        name: 'sync-socials',
        icon: 'sync',
        title: 'user.profile.actions.syncSocials',
    },
    {
        id: '4',
        name: 'remove-connection-request',
        icon: 'send',
        title: 'user.profile.actions.unconnect',
    },
    // {
    //     id: '5',
    //     name: 'pending-connection-request',
    //     icon: 'schedule',
    //     title: 'user.profile.actions.pendingConnection',
    // },
    {
        id: '6',
        name: 'report-user',
        icon: 'flag',
        title: 'user.profile.actions.report',
    },
    {
        id: '7',
        name: 'block-user',
        icon: 'report',
        title: 'user.profile.actions.block',
    },
];

const getActionableOptions = (isMe: boolean, userInView: any, areDropsEnabled = false) => {
    let filteredOptions = [...actionMenuOptions];
    if (!areDropsEnabled) {
        filteredOptions = filteredOptions.filter(option => !['leave-a-drop', 'my-drops'].includes(option.name));
    } else if (isMe) {
        filteredOptions = filteredOptions.filter(option => option.name !== 'leave-a-drop');
    } else {
        // A drop can only be left for a live connection; the server refuses anyone else.
        filteredOptions = filteredOptions.filter(option => option.name !== 'my-drops'
            && !(option.name === 'leave-a-drop' && (userInView.isNotConnected || userInView.isPendingConnection)));
    }
    if (isMe) {
        filteredOptions = filteredOptions
            .filter(option => ![
                'send-message',
                'send-connection-request',
                'pending-connection-request',
                'remove-connection-request',
                'report-user',
                'block-user',
            ].includes(option.name));
    } else {
        filteredOptions = filteredOptions
            .filter(option => ![
                'sync-socials',
                'my-qr-codes',
            ].includes(option.name));
    }

    if (!userInView.isNotConnected) {
        // users are connected
        filteredOptions = filteredOptions.filter(option => !['send-connection-request', 'pending-connection-request'].includes(option.name));
    } else if (userInView.isPendingConnection) {
        // pending request
        filteredOptions = filteredOptions.filter(option => !['send-connection-request', 'remove-connection-request'].includes(option.name));
    } else {
        // users are NOT connected
        filteredOptions = filteredOptions.filter(option => !['pending-connection-request', 'remove-connection-request'].includes(option.name));
    }

    return filteredOptions;
};

const MainActionButton = ({
    themeForms,
    themeUser,
    translate,
    onAcceptConnectionRequest,
    onConnectionRequest,
    onMessageUser,
    userInView,
}) => {
    let buttonTitle = translate('user.profile.buttons.message');
    let onPress = () => onMessageUser({}, userInView);
    let iconName = 'send';
    let isDisabled = false;

    if (userInView.isNotConnected && !userInView.isPendingConnection) {
        buttonTitle = translate('user.profile.actions.connect');
        onPress = () => onConnectionRequest({}, userInView);
        iconName = 'person-add';
    } else if (userInView.isPendingConnection && userInView.hasIncomingConnectionRequest) {
        // They sent the request (usually reached from the request notification), so let the viewer answer it here
        buttonTitle = translate('user.profile.actions.acceptConnection');
        onPress = () => onAcceptConnectionRequest(userInView);
        iconName = 'how-to-reg';
    } else if (userInView.isPendingConnection) {
        buttonTitle = translate('user.profile.actions.pendingConnection');
        onPress = () => onConnectionRequest({}, userInView);
        iconName = 'person-add';
        isDisabled = true;
    }

    return (
        <Button
            containerStyle={[spacingStyles.marginHorizLg, spacingStyles.flexOne]}
            buttonStyle={themeForms.styles.buttonPrimarySmall}
            titleStyle={[themeForms.styles.buttonTitleSmall, spacingStyles.padRtSm]}
            title={buttonTitle}
            onPress={onPress}
            disabled={isDisabled}
            icon={
                <MaterialIcon
                    name={iconName}
                    size={30}
                    color={themeUser.colors.brandingWhite}
                    style={spacingStyles.marginRtLg}
                />
            }
        />
    );
};

/**
 * What to call the person, and whether their profile is private to this viewer.
 *
 * The server decides who may see a name: it blanks both names of a private profile unless the viewer is connected,
 * so a name that arrives can be shown. It never sends `settingsIsProfilePublic` here. Without a name, `appBrands`
 * tells the two apart, because only a profile the viewer may see in full carries it.
 */
const getProfileHeading = (userInView: any): { heading: string; isPrivate: boolean } => {
    const fullName = [userInView.firstName, userInView.lastName].filter(Boolean).join(' ');

    return {
        heading: fullName || (userInView.userName ? `@${userInView.userName}` : ''),
        isPrivate: !!userInView.id && !fullName && !userInView.appBrands,
    };
};

const UserDisplayHeader = ({
    goToConnections,
    navigation,
    isDarkMode,
    onAcceptConnectionRequest,
    onBlockUser,
    onConnectionRequest,
    onMessageUser,
    onReportUser,
    onProfilePicturePress,
    themeForms,
    themeUser,
    themeHabits,
    translate,
    user,
    userInView,
    activeStreaks,
}) => {
    // eslint-disable-next-line eqeqeq
    const isMe = user.details?.id == userInView.id;
    const { heading, isPrivate } = getProfileHeading(userInView);
    const privateLabel = isPrivate ? translate('user.profile.labels.profileIsPublicName') : '';
    const { areAllEnabled } = useFeatureFlags();
    const actionsList = getActionableOptions(
        isMe,
        userInView,
        areAllEnabled([FeatureFlags.ENABLE_DROPS, FeatureFlags.ENABLE_MAP]),
    );
    const topStreak = IS_HABITS && isMe ? pickTopStreak(activeStreaks) : null;

    const handleAction = (action: IUserProfileAction) => {
        switch (action.name) {
            case 'sync-socials':
                navigation.navigate('SocialSync', userInView);
                break;
            case 'my-qr-codes':
                navigation.navigate('MyQRCodes');
                break;
            case 'leave-a-drop':
                navigation.navigate('CreateDrop', {
                    recipient: { id: userInView.id, userName: userInView.userName },
                });
                break;
            case 'my-drops':
                navigation.navigate('Drops');
                break;
            case 'remove-connection-request':
                onConnectionRequest(action, userInView);
                break;
            case 'block-user':
                onBlockUser(action, userInView);
                break;
            case 'report-user':
                onReportUser(action, userInView);
                break;
            case 'share-a-link': {
                const userUrl = buildUserUrl(user.settings?.locale || 'en-us', userInView.id);
                Share.share({
                    message: Platform.OS === 'ios' ? undefined : userUrl,
                    url: userUrl,
                    title: translate('modals.contentOptions.shareLink.titleUser', {
                        userName: userInView.userName,
                    }),
                }).catch((err) => {
                    console.error(err);
                });
                break;
            }
            default:
                break;
        }
    };

    const onShowMoreOptions = () => {
        if (actionsList.length) {
            SheetManager.show('user-profile-sheet', {
                payload: {
                    actions: actionsList,
                    translate,
                    themeForms,
                    onAction: handleAction,
                },
            });
        }
    };

    return (
        <>
            <View style={themeUser.styles.profileInfoContainer}>
                <Pressable
                    onPress={() => onProfilePicturePress(userInView, isMe)}
                    style={themeUser.styles.profileImageContainer}
                    accessibilityRole="imagebutton"
                >
                    <Image
                        source={{ uri: getUserImageUri({ details: userInView }, 400) }}
                        style={themeUser.styles.profileImage}
                        height={themeUser.styles.profileImage.height}
                        width={themeUser.styles.profileImage.width}
                        containerStyle={{}}
                        PlaceholderContent={<ActivityIndicator size="large" color={themeUser.colors.brandingBlueGreen}/>}
                        transition={false}
                    />
                </Pressable>
                <View style={themeUser.styles.profileSummaryContainer}>
                    <View style={[
                        spacingStyles.flexRow,
                        spacingStyles.alignCenter,
                    ]}>
                        <Text style={themeUser.styles.profileFullName}>{heading || privateLabel}</Text>
                        <SuperUserStatusIcon
                            isSuperUser={userInView.isSuperUser}
                            size={16}
                            isDarkMode={isDarkMode}
                            style={[
                                {
                                    marginBottom: themeUser.styles.profileFullName.marginBottom,
                                },
                                spacingStyles.padLtSm,
                            ]}
                        />
                    </View>
                    {!!heading && !!privateLabel && (
                        <Text style={themeUser.styles.profilePrivateLabel}>{privateLabel}</Text>
                    )}
                    <Text style={themeUser.styles.profileBio} numberOfLines={3}>
                        {userInView.settingsBio || translate('user.profile.labels.noBioYet')}
                    </Text>
                    {
                        !!userInView?.connectionCount &&
                        <Pressable style={themeUser.styles.connectionCountContainer} onPress={goToConnections}>
                            <LogoIcon
                                name={LOGO_GLYPH_NAME}
                                size={20}
                                style={themeUser.styles.connectionCountIcon}
                            />
                            <Text style={themeUser.styles.connectionCountNumber} numberOfLines={1}>
                                {userInView?.connectionCount}
                            </Text>
                            <Text style={themeUser.styles.connectionCountText} numberOfLines={1}>
                                {translate('user.profile.labels.connections')}
                            </Text>
                        </Pressable>
                    }
                </View>
            </View>
            <View style={themeUser.styles.socialLinksContainer}>
                <SocialIconLink
                    iconName="instagram"
                    isMe={isMe}
                    navigation={navigation}
                    themeUser={themeUser}
                    userInView={userInView}
                />
                <SocialIconLink
                    iconName="tiktok"
                    isMe={isMe}
                    navigation={navigation}
                    themeUser={themeUser}
                    userInView={userInView}
                />
                <SocialIconLink
                    iconName="youtube"
                    isMe={isMe}
                    navigation={navigation}
                    themeUser={themeUser}
                    userInView={userInView}
                />
                <SocialIconLink
                    iconName="twitter"
                    isMe={isMe}
                    navigation={navigation}
                    themeUser={themeUser}
                    userInView={userInView}
                />
            </View>
            <View style={themeUser.styles.actionsContainer}>
                {
                    isMe &&
                    <>
                        <Button
                            containerStyle={[spacingStyles.marginLtLg, spacingStyles.flexOne]}
                            buttonStyle={themeForms.styles.buttonPrimarySmall}
                            titleStyle={[themeForms.styles.buttonTitleSmall, spacingStyles.padRtSm]}
                            title={translate('user.profile.buttons.editProfile')}
                            onPress={() => navigation.navigate('Settings', { scrollToSection: 'userProfile' })}
                            icon={
                                <TherrIcon
                                    name="edit"
                                    size={21}
                                    style={themeForms.styles.buttonIconSmall}
                                />
                            }
                        />
                        <Button
                            containerStyle={[spacingStyles.marginHorizLg, spacingStyles.flexOne]}
                            buttonStyle={themeForms.styles.buttonPrimarySmall}
                            titleStyle={[themeForms.styles.buttonTitleSmall, spacingStyles.padRtSm]}
                            title={translate('user.profile.buttons.myQRCode')}
                            onPress={() => navigation.navigate('MyQRCodes')}
                            icon={
                                <MaterialIcon
                                    name="qr-code-2"
                                    size={22}
                                    style={themeForms.styles.buttonIconSmall}
                                />
                            }
                        />
                    </>
                }
                {
                    !isMe &&
                    <MainActionButton
                        themeForms={themeForms}
                        themeUser={themeUser}
                        translate={translate}
                        onAcceptConnectionRequest={onAcceptConnectionRequest}
                        onConnectionRequest={onConnectionRequest}
                        onMessageUser={onMessageUser}
                        userInView={userInView}
                    />
                }
                <Button
                    containerStyle={spacingStyles.marginRtLg}
                    buttonStyle={[themeForms.styles.buttonRoundAltSmall, themeForms.styles.buttonRoundAltSmallWidth]}
                    onPress={onShowMoreOptions}
                    icon={
                        <TherrIcon
                            name="dots-horiz"
                            size={23}
                            color={themeUser.colors.brandingBlueGreen}
                        />
                    }
                />
            </View>
            {topStreak && themeHabits && (
                <StreakWidget
                    compact
                    streak={topStreak}
                    themeHabits={themeHabits}
                    translate={translate}
                />
            )}
        </>
    );
};

export default React.memo(UserDisplayHeader);

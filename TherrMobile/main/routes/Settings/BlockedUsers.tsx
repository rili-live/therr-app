import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';
import { RefreshControl } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';
import { connect } from 'react-redux';
import { IUserState } from 'therr-react/types';
import { Avatar } from '../../components/BaseAvatar';
import { Button } from '../../components/BaseButton';
import BaseStatusBar from '../../components/BaseStatusBar';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import UsersActions from '../../redux/actions/UsersActions';
import { buildStyles } from '../../styles';
import { buildStyles as buildBlockedUsersStyles } from '../../styles/blockedUsers';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { getUserImageUri } from '../../utilities/content';
import { showToast } from '../../utilities/toasts';
import translator from '../../utilities/translator';

interface IBlockedUser {
    id: string;
    userName?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    media?: any;
}

interface IBlockedUsersProps {
    navigation: any;
    user: IUserState;
    getBlockedUsers: () => Promise<any>;
    unblockUser: (userId: string) => Promise<any>;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
});

const mapDispatchToProps = {
    getBlockedUsers: UsersActions.getBlockedUsers,
    unblockUser: UsersActions.unblock,
};

/** The people this user has blocked, with the way to undo it (#3790). */
export const BlockedUsers = ({ navigation, user, getBlockedUsers, unblockUser }: IBlockedUsersProps) => {
    const [people, setPeople] = useState<IBlockedUser[] | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [hasLoadError, setHasLoadError] = useState(false);
    const [unblockingId, setUnblockingId] = useState<string | null>(null);
    const isMountedRef = useRef(true);

    const hasPeopleRef = useRef(false);
    hasPeopleRef.current = !!people?.length;
    const isUnblockingRef = useRef(false);
    isUnblockingRef.current = !!unblockingId;

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    const themeName = user.settings?.mobileThemeName;
    const theme = useMemo(() => buildStyles(themeName), [themeName]);
    const themeMenu = useMemo(() => buildMenuStyles(themeName), [themeName]);
    const { colors, styles } = useMemo(() => buildBlockedUsersStyles(themeName), [themeName]);
    const locale = user.settings?.locale || 'en-us';
    const translate = useCallback((key: string, params?: any) => translator(locale, key, params), [locale]);

    const fetchPeople = useCallback(() => {
        // A list read before the unblock could answer after it, and bring the person back.
        if (isUnblockingRef.current) {
            return Promise.resolve();
        }
        setIsLoading(true);
        const showError = () => {
            setHasLoadError(true);
            // The message in the empty list is only seen while there is nobody in it.
            if (hasPeopleRef.current) {
                showToast.error({ text1: translate('pages.blockedUsers.loadError') });
            }
        };
        return getBlockedUsers().then((response: any) => {
            if (!isMountedRef.current) {
                return;
            }
            // Without a connection the interceptor answers an empty body, which is not an empty list.
            if (!Array.isArray(response?.data?.users)) {
                showError();
                return;
            }
            setHasLoadError(false);
            setPeople(response.data.users);
        }).catch(() => {
            if (isMountedRef.current) {
                showError();
            }
        }).finally(() => {
            if (isMountedRef.current) {
                setIsLoading(false);
            }
        });
    }, [getBlockedUsers, translate]);

    useEffect(() => {
        navigation.setOptions({ title: translate('pages.blockedUsers.headerTitle') });
    }, [navigation, translate]);

    useEffect(() => {
        fetchPeople();
    }, [fetchPeople]);

    const getName = (person: IBlockedUser) => person.userName || person.firstName || translate('alertTitles.nameUnknown');

    const onUnblock = (person: IBlockedUser) => {
        // One at a time: each answer replaces the stored list, so two that cross would leave one behind.
        setUnblockingId(person.id);
        // Gone from the list only once the server has answered: until then the person is still blocked.
        unblockUser(person.id).then(() => {
            showToast.success({
                text1: translate('pages.blockedUsers.alertTitles.unblocked', { userName: getName(person) }),
            });
            if (isMountedRef.current) {
                setPeople((current) => (current || []).filter(({ id }) => id !== person.id));
            }
        }).catch(() => {
            showToast.error({
                text1: translate('alertTitles.backendErrorMessage'),
                text2: translate('alertMessages.backendErrorMessage'),
            });
        }).finally(() => {
            if (isMountedRef.current) {
                setUnblockingId(null);
            }
        });
    };

    const renderPerson = ({ item }: { item: IBlockedUser }) => {
        const name = getName(item);
        const fullName = [item.firstName, item.lastName].filter(Boolean).join(' ');

        return (
            <View style={styles.row}>
                <Avatar title={name.charAt(0).toUpperCase()} source={{ uri: getUserImageUri({ details: item }, 88) }} size={44} />
                <View style={styles.names}>
                    <Text style={styles.userName} numberOfLines={1}>{name}</Text>
                    {!!fullName && fullName !== name && <Text style={styles.fullName} numberOfLines={1}>{fullName}</Text>}
                </View>
                <Button
                    title={translate('pages.blockedUsers.buttons.unblock')}
                    accessibilityLabel={translate('pages.blockedUsers.buttons.unblockUser', { userName: name })}
                    type="outline"
                    variant="primary"
                    size="sm"
                    shape="pill"
                    buttonStyle={styles.unblockButton}
                    titleStyle={styles.unblockButtonTitle}
                    loading={unblockingId === item.id}
                    disabled={!!unblockingId || isLoading}
                    onPress={() => onUnblock(item)}
                />
            </View>
        );
    };

    const renderEmpty = () => {
        if (hasLoadError && !isLoading) {
            return (
                <View style={styles.messageContainer}>
                    <Text style={styles.messageText}>{translate('pages.blockedUsers.loadError')}</Text>
                    <Button
                        title={translate('pages.blockedUsers.buttons.retry')}
                        variant="primary"
                        size="md"
                        shape="pill"
                        onPress={fetchPeople}
                    />
                </View>
            );
        }
        if (!people) {
            return (
                <View style={styles.messageContainer}>
                    <ActivityIndicator size="large" color={colors.onSurface} />
                </View>
            );
        }
        return (
            <View style={styles.messageContainer}>
                <Text style={styles.messageTitle}>{translate('pages.blockedUsers.emptyTitle')}</Text>
                <Text style={styles.messageText}>{translate('pages.blockedUsers.emptyBody')}</Text>
            </View>
        );
    };

    return (
        <>
            <BaseStatusBar therrThemeName={themeName} />
            <SafeAreaView edges={[]} style={[theme.styles.safeAreaView, styles.body]}>
                <FlatList
                    data={people || []}
                    keyExtractor={(item) => item.id}
                    renderItem={renderPerson}
                    extraData={unblockingId}
                    contentContainerStyle={styles.listContent}
                    refreshControl={<RefreshControl refreshing={isLoading && !!people} onRefresh={fetchPeople} />}
                    ListHeaderComponent={people?.length
                        ? <Text style={styles.description}>{translate('pages.blockedUsers.description')}</Text>
                        : null}
                    ListEmptyComponent={renderEmpty()}
                />
            </SafeAreaView>
            <MainButtonMenu
                navigation={navigation}
                onActionButtonPress={fetchPeople}
                translate={translate}
                user={user}
                themeMenu={themeMenu}
            />
        </>
    );
};

export default connect(mapStateToProps, mapDispatchToProps)(BlockedUsers);

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { RefreshControl } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { UsersService } from 'therr-react/services';
import { HabitActions } from 'therr-react/redux/actions';
import { IDailyStreakPendingPlacement, IUserState } from 'therr-react/types';
import FontAwesome5Icon from 'react-native-vector-icons/FontAwesome5';
import { Avatar } from '../../components/BaseAvatar';
import MainButtonMenu from '../../components/ButtonMenu/MainButtonMenu';
import LeagueBadge from '../../components/LeagueBadge';
import BaseStatusBar from '../../components/BaseStatusBar';
import translator from '../../utilities/translator';
import { showToast } from '../../utilities/toasts';
import { getUserImageUri } from '../../utilities/content';
import { buildStyles } from '../../styles';
import { buildStyles as buildMenuStyles } from '../../styles/navigation/buttonMenu';
import { buildStyles as buildLeaderboardStyles, LEAGUE_ZONE_COLORS, MEDAL_COLORS } from '../../styles/leaderboard';
import { buildStyles as buildCelebrationStyles } from '../../styles/celebrations';
import { getPlacementLeagueMove, PODIUM_PLACEMENT_MAX } from '../../utilities/celebrationQueue';
import formatOrdinal from '../../utilities/formatOrdinal';
import { CURRENT_BRAND_VARIATION } from '../../config/brandConfig';
import LeagueHeader from './LeagueHeader';
import {
    ILeaderboardLeagueStatus,
    LeagueLine,
    getLeagueLinesAbove,
    getLeagueNameKey,
    getLeagueZone,
    resolveLeague,
} from './leagues';

const PAGE_SIZE = 50;

type ILeaderboardPeriod = 'week' | 'allTime';
// 'league' ranks the requester's own league; the server answers it with the global board (and says
// so in the response's `scope`) whenever leagues are not running for the brand.
type ILeaderboardScope = 'global' | 'connections' | 'league';

interface ILeaderboardEntry {
    userId: string;
    userName: string;
    firstName?: string;
    lastName?: string;
    media?: any;
    points: number;
    rank: number;
    isRequestingUser: boolean;
    /** App-level daily streak, for the 🔥 chip. 0 means no chip. */
    dailyStreak?: number;
    /** Stored league id; null means the lowest league. Absent on servers that predate leagues. */
    league?: string | null;
}

interface ILeaderboardProps {
    navigation: any;
    /** `initialScope` opens a specific board — the home-screen widget links to the one it shows. */
    route?: { params?: { initialScope?: ILeaderboardScope } };
    user: IUserState;
    /**
     * Unacknowledged end-of-period placements, loaded by the daily-streak fetch on app
     * foreground. Podium finishes get a full-screen celebration instead; anything below shows
     * as the dismissible card at the top of this board.
     */
    pendingPlacements: IDailyStreakPendingPlacement[];
    acknowledgePlacement: Function;
}

const mapStateToProps = (state: any) => ({
    user: state.user,
    pendingPlacements: state.habits?.dailyStreak?.pendingPlacements || [],
});

const mapDispatchToProps = (dispatch: any) => bindActionCreators({
    acknowledgePlacement: HabitActions.acknowledgePlacement,
}, dispatch);

const getDaysUntilReset = (periodEnd: string | null): number => {
    if (!periodEnd) {
        return 0;
    }
    const msRemaining = new Date(`${periodEnd}T00:00:00Z`).getTime() - Date.now();
    return Math.max(1, Math.ceil(msRemaining / (24 * 60 * 60 * 1000)));
};

export const Leaderboard = ({
    navigation,
    route,
    user,
    pendingPlacements,
    acknowledgePlacement,
}: ILeaderboardProps) => {
    const [entries, setEntries] = useState<ILeaderboardEntry[]>([]);
    const [currentUser, setCurrentUser] = useState<{ userId: string; points: number; rank: number } | null>(null);
    const [periodEnd, setPeriodEnd] = useState<string | null>(null);
    const [period, setPeriod] = useState<ILeaderboardPeriod>('week');
    const initialScope = route?.params?.initialScope === 'connections' ? 'connections' : 'global';
    const [scope, setScope] = useState<ILeaderboardScope>(initialScope);
    const [league, setLeague] = useState<ILeaderboardLeagueStatus | null>(null);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
    const isMountedRef = useRef(true);
    // Leagues open on the user's own league the first time the server says one is running, once
    // per visit — after that the tabs are the user's to choose. The first request asks for the
    // league board outright: the server answers it with the global board when no league is running,
    // so one request settles which board to show, with no flash of the wrong one.
    // A board opened on a specific scope (the home-screen widget) keeps it and skips that probe.
    const hasPickedInitialScopeRef = useRef(!!route?.params?.initialScope);
    // Set when a response moves `scope` to the board it already served, so the effect that fetches
    // on scope changes does not request that same board a second time.
    const skipNextFetchRef = useRef(false);
    // Only the latest request may update the board: a slow response must not overwrite a tab the
    // user has since switched to.
    const latestRequestIdRef = useRef(0);

    useEffect(() => () => {
        isMountedRef.current = false;
    }, []);

    const theme = useMemo(() => buildStyles(user.settings?.mobileThemeName), [user.settings?.mobileThemeName]);
    const themeMenu = useMemo(() => buildMenuStyles(user.settings?.mobileThemeName), [user.settings?.mobileThemeName]);
    const themeLeaderboard = useMemo(
        () => buildLeaderboardStyles(user.settings?.mobileThemeName),
        [user.settings?.mobileThemeName],
    );
    const themeCelebration = useMemo(
        () => buildCelebrationStyles(user.settings?.mobileThemeName),
        [user.settings?.mobileThemeName],
    );
    const translate = useCallback(
        (key: string, params?: any) => translator(user.settings?.locale || 'en-us', key, params),
        [user.settings?.locale],
    );

    const fetchLeaderboard = useCallback((nextPeriod: ILeaderboardPeriod, nextScope: ILeaderboardScope) => {
        setIsRefreshing(true);
        const requestId = latestRequestIdRef.current + 1;
        latestRequestIdRef.current = requestId;
        const isInitialProbe = !hasPickedInitialScopeRef.current && nextScope === 'global' && nextPeriod === 'week';
        if (!isInitialProbe) {
            // The user chose a board before the probe answered (its late response is discarded as
            // stale), so the initial pick is settled: a later tap on Everyone must not be turned
            // into a league request and land them back on My League.
            hasPickedInitialScopeRef.current = true;
        }
        return UsersService.getLeaderboard({
            period: nextPeriod,
            scope: isInitialProbe ? 'league' : nextScope,
            limit: PAGE_SIZE,
        }).then((response: any) => {
            if (!isMountedRef.current || requestId !== latestRequestIdRef.current) {
                return;
            }
            // The axios interceptor resolves transient/offline GET failures with
            // `{ data: {}, isOfflineFallback: true }` — keep the last board visible
            // instead of clobbering it with an empty response (offline-first pattern).
            if (response?.isOfflineFallback || !Array.isArray(response?.data?.entries)) {
                return;
            }
            setEntries(response.data.entries);
            setCurrentUser(response.data.currentUser || null);
            setPeriodEnd(response.data.periodEnd || null);
            const nextLeague: ILeaderboardLeagueStatus | null = response.data.league || null;
            setLeague(nextLeague);
            // A server that predates leagues omits `league` and answers an unknown scope globally.
            const servedScope: ILeaderboardScope = nextLeague && response.data.scope === 'league' ? 'league' : 'global';
            hasPickedInitialScopeRef.current = true;
            if (isInitialProbe) {
                if (servedScope === 'league') {
                    skipNextFetchRef.current = true;
                    setScope('league');
                }
                return;
            }
            // Asked for a league that is not running (it ended, or this brand never had one): the
            // server served the global board, so the tabs should say so too.
            if (nextScope === 'league' && servedScope !== 'league') {
                skipNextFetchRef.current = true;
                setScope('global');
            }
        }).catch(() => {
            // Non-transient server errors (transient ones resolve via the interceptor
            // fallback above). Keep the previous board and let the user know.
            if (isMountedRef.current && requestId === latestRequestIdRef.current) {
                showToast.error({
                    text1: translate('alertTitles.backendErrorMessage'),
                    text2: translate('alertMessages.backendErrorMessage'),
                });
            }
        }).finally(() => {
            // A superseded request leaves the spinner to the one that replaced it.
            if (isMountedRef.current && requestId === latestRequestIdRef.current) {
                setIsRefreshing(false);
                setHasLoadedOnce(true);
            }
        });
    }, [translate]);

    useEffect(() => {
        navigation.setOptions({
            title: translate('pages.leaderboard.headerTitle'),
        });
    }, [navigation, translate]);

    // A second widget tap while the board is already open arrives as new params, not a remount.
    useEffect(() => {
        if (route?.params?.initialScope) {
            setScope(initialScope);
        }
    }, [route?.params?.initialScope, initialScope]);

    useEffect(() => {
        if (skipNextFetchRef.current) {
            skipNextFetchRef.current = false;
            return;
        }
        fetchLeaderboard(period, scope);
    }, [fetchLeaderboard, period, scope]);

    const goToViewUser = (userId: string) => {
        if (userId === user.details?.id) {
            return;
        }
        navigation.navigate('ViewUser', {
            userInView: {
                id: userId,
            },
        });
    };

    const renderRank = (rank: number) => {
        if (rank <= MEDAL_COLORS.length) {
            return (
                <FontAwesome5Icon
                    name="medal"
                    size={20}
                    color={MEDAL_COLORS[rank - 1]}
                />
            );
        }
        return (
            <Text style={themeLeaderboard.styles.rankText}>{rank}</Text>
        );
    };

    // On the mixed boards (everyone, friends), each row wears its league so the ladder is visible
    // across leagues. On the league board everyone shares one league, so the badge would be noise.
    const renderLeagueBadge = (item: ILeaderboardEntry) => {
        if (!league || scope === 'league' || item.league === undefined) {
            return null;
        }
        const itemLeague = resolveLeague(CURRENT_BRAND_VARIATION, item.league);
        if (!itemLeague) {
            return null;
        }
        return (
            <LeagueBadge
                brand={CURRENT_BRAND_VARIATION}
                leagueId={itemLeague.id}
                size={22}
                style={themeLeaderboard.styles.leagueBadge}
                accessibilityLabel={translate('pages.leaderboard.leagues.title', {
                    league: translate(getLeagueNameKey(CURRENT_BRAND_VARIATION, itemLeague.id)),
                })}
            />
        );
    };

    const renderZoneIndicator = (rank: number, position: number) => {
        if (scope !== 'league') {
            return null;
        }
        const zone = getLeagueZone(rank, position, league);
        return (
            <View style={themeLeaderboard.styles.leagueZoneIndicator}>
                {
                    zone
                    && <FontAwesome5Icon
                        name={zone === 'promote' ? 'arrow-up' : 'arrow-down'}
                        size={12}
                        color={LEAGUE_ZONE_COLORS[zone]}
                        accessibilityLabel={translate(zone === 'promote'
                            ? 'pages.leaderboard.leagues.promotionZoneAccessibility'
                            : 'pages.leaderboard.leagues.demotionZoneAccessibility')}
                    />
                }
            </View>
        );
    };

    // The two lines that decide next week, drawn across the league board between rows: everyone
    // above the promotion line moves up a league at the weekly close, everyone below the demotion
    // line drops one.
    const renderLeagueLine = (line: LeagueLine) => {
        const color = LEAGUE_ZONE_COLORS[line === 'promotion' ? 'promote' : 'demote'];
        return (
            <View
                key={line}
                style={themeLeaderboard.styles.leagueLine}
                accessible
                accessibilityLabel={translate(line === 'promotion'
                    ? 'pages.leaderboard.leagues.promotionLineAccessibility'
                    : 'pages.leaderboard.leagues.demotionLineAccessibility')}
            >
                <View style={[themeLeaderboard.styles.leagueLineRule, { backgroundColor: color }]} />
                <FontAwesome5Icon
                    name={line === 'promotion' ? 'arrow-up' : 'arrow-down'}
                    size={10}
                    color={color}
                    style={themeLeaderboard.styles.leagueLineIcon}
                />
                <Text style={[themeLeaderboard.styles.leagueLineLabel, { color }]}>
                    {translate(line === 'promotion'
                        ? 'pages.leaderboard.leagues.promotionLine'
                        : 'pages.leaderboard.leagues.demotionLine')}
                </Text>
                <View style={[themeLeaderboard.styles.leagueLineRule, { backgroundColor: color }]} />
            </View>
        );
    };

    const renderItem = ({ item, index }: { item: ILeaderboardEntry, index: number }) => (
        <>
            {scope === 'league' && getLeagueLinesAbove(entries, index, league).map(renderLeagueLine)}
            <Pressable
                onPress={() => goToViewUser(item.userId)}
                style={[
                    themeLeaderboard.styles.rowContainer,
                    item.isRequestingUser ? themeLeaderboard.styles.rowContainerHighlighted : null,
                ]}
            >
                <View style={themeLeaderboard.styles.rankContainer}>
                    {renderRank(item.rank)}
                </View>
                <Avatar
                    title={`${item.firstName?.substring(0, 1) || ''}${item.lastName?.substring(0, 1) || ''}`}
                    rounded
                    source={{
                        uri: getUserImageUri({ details: { id: item.userId, media: item.media } }, 100),
                    }}
                    size="small"
                />
                <Text
                    style={[
                        themeLeaderboard.styles.userNameText,
                        !item.isRequestingUser && !item.userName ? themeLeaderboard.styles.userNameTextAnonymous : null,
                    ]}
                    numberOfLines={1}
                >
                    {/* Accounts that never chose a username come back with an empty one. Label them
                        rather than leave a blank row that reads as a loading bug. */}
                    {item.isRequestingUser
                        ? translate('pages.leaderboard.labels.you')
                        : item.userName || translate('pages.userProfile.anonymous')}
                </Text>
                {renderLeagueBadge(item)}
                {item.dailyStreak ? (
                    <View
                        style={[themeCelebration.styles.streakChip, themeLeaderboard.styles.streakChipSpacing]}
                        accessibilityLabel={translate('pages.leaderboard.labels.dailyStreakAccessibility', {
                            count: item.dailyStreak,
                        })}
                    >
                        <FontAwesome5Icon name="fire" size={12} color={themeCelebration.colors.brandingOrange} />
                        <Text style={themeCelebration.styles.streakChipText}>{item.dailyStreak}</Text>
                    </View>
                ) : null}
                <Text style={themeLeaderboard.styles.pointsText}>
                    {translate('pages.leaderboard.labels.xpPoints', { points: item.points })}
                </Text>
                {renderZoneIndicator(item.rank, index + 1)}
            </Pressable>
        </>
    );

    // Below the page, the lines are out of sight, so the rank bar says which side of them the
    // user is on. Their position is past the page, so their rank stands in for it.
    const currentUserZone = scope === 'league' && currentUser
        ? getLeagueZone(currentUser.rank, Math.max(currentUser.rank, entries.length + 1), league)
        : null;

    const renderTab = (
        labelKey: string,
        isActive: boolean,
        onPress: () => void,
    ) => (
        <Pressable
            onPress={onPress}
            style={[
                themeLeaderboard.styles.tab,
                isActive ? themeLeaderboard.styles.tabActive : null,
            ]}
        >
            <Text
                style={[
                    themeLeaderboard.styles.tabText,
                    isActive ? themeLeaderboard.styles.tabTextActive : null,
                ]}
            >
                {translate(labelKey)}
            </Text>
        </Pressable>
    );

    // The league board is weekly only, so its header takes the place of the period tabs.
    const renderLeagueHeaderOrPeriodTabs = () => {
        if (scope === 'league' && league) {
            return (
                <LeagueHeader
                    brand={CURRENT_BRAND_VARIATION}
                    league={league}
                    themeLeaderboard={themeLeaderboard}
                    translate={translate}
                />
            );
        }
        return (
            <View style={themeLeaderboard.styles.tabsContainer}>
                {renderTab('pages.leaderboard.tabs.thisWeek', period === 'week', () => setPeriod('week'))}
                {renderTab('pages.leaderboard.tabs.allTime', period === 'allTime', () => setPeriod('allTime'))}
            </View>
        );
    };

    const isCurrentUserVisible = entries.some((entry) => entry.isRequestingUser);
    const isRankBarVisible = !isCurrentUserVisible && !!currentUser;

    // A podium finish gets the full-screen celebration (queued on app foreground), so only the
    // rest land here. Newest first, and only the first one: a stack of cards above the board is
    // the wall of modals this was meant to avoid, in a different shape.
    const inlinePlacement = pendingPlacements
        .filter((placement) => placement.placement > PODIUM_PLACEMENT_MAX)[0];

    const renderInlinePlacement = () => {
        if (!inlinePlacement) {
            return null;
        }
        // Below the podium a week can move the user either way, so both directions are said.
        const leagueMove = getPlacementLeagueMove(CURRENT_BRAND_VARIATION, inlinePlacement);
        const movedTo = leagueMove ? resolveLeague(CURRENT_BRAND_VARIATION, inlinePlacement.leagueTo) : undefined;

        return (
            <View style={themeCelebration.styles.placementCard}>
                <FontAwesome5Icon name="medal" size={20} color={themeCelebration.colors.textWhite} />
                <View style={themeCelebration.styles.placementCardTextContainer}>
                    <Text style={themeCelebration.styles.placementCardTitle}>
                        {translate('pages.leaderboard.placementCard.title', {
                            // "21st", not "21th": the suffix is a per-locale plural rule, so
                            // it comes from the dictionary rather than a rule in code.
                            placement: formatOrdinal(
                                user.settings?.locale || 'en-us',
                                inlinePlacement.placement,
                                'pages.leaderboard.placementCard.ordinal',
                            ),
                            participants: inlinePlacement.participants,
                        })}
                    </Text>
                    <Text style={themeCelebration.styles.placementCardSubtitle}>
                        {translate('pages.leaderboard.placementCard.subtitle', {
                            period: inlinePlacement.periodStart,
                            score: inlinePlacement.score,
                        })}
                    </Text>
                    {leagueMove && movedTo ? (
                        <Text style={themeCelebration.styles.placementCardSubtitle}>
                            {translate(`pages.leaderboard.placementCard.${leagueMove}`, {
                                league: `${movedTo.emoji} ${translate(getLeagueNameKey(CURRENT_BRAND_VARIATION, movedTo.id))}`,
                            })}
                        </Text>
                    ) : null}
                </View>
                <Pressable
                    onPress={() => acknowledgePlacement(inlinePlacement.periodId)?.catch?.(() => {})}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={translate('pages.leaderboard.placementCard.dismiss')}
                    style={themeCelebration.styles.placementCardDismiss}
                >
                    <FontAwesome5Icon name="times" size={16} color={themeCelebration.colors.textWhite} />
                </Pressable>
            </View>
        );
    };

    return (
        <>
            <BaseStatusBar therrThemeName={user.settings?.mobileThemeName} />
            <SafeAreaView edges={[]} style={[theme.styles.safeAreaView, { backgroundColor: theme.colors.backgroundGray }]}>
                {/* flex: 1 bounds the body to the screen so the FlatList, not the body, absorbs the height of
                    the placement card, tabs, league header and reset countdown above it. Without it the list's last rows
                    overflow off-screen and can never be scrolled into view. */}
                <View style={[theme.styles.body, themeLeaderboard.styles.body, { backgroundColor: theme.colors.backgroundGray }]}>
                    {renderInlinePlacement()}
                    <View style={themeLeaderboard.styles.tabsContainer}>
                        {
                            !!league
                            && renderTab('pages.leaderboard.tabs.myLeague', scope === 'league', () => {
                                // A league is a weekly competition: it has no all-time board.
                                setPeriod('week');
                                setScope('league');
                            })
                        }
                        {renderTab('pages.leaderboard.tabs.everyone', scope === 'global', () => setScope('global'))}
                        {renderTab('pages.leaderboard.tabs.friends', scope === 'connections', () => setScope('connections'))}
                    </View>
                    {renderLeagueHeaderOrPeriodTabs()}
                    {
                        period === 'week' && !!periodEnd
                        && <Text style={themeLeaderboard.styles.resetCountdownText}>
                            {translate('pages.leaderboard.labels.resetsIn', { days: getDaysUntilReset(periodEnd) })}
                        </Text>
                    }
                    <FlatList
                        data={entries}
                        keyExtractor={(item) => item.userId}
                        renderItem={renderItem}
                        contentContainerStyle={isRankBarVisible ? undefined : themeLeaderboard.styles.listContentContainer}
                        refreshControl={<RefreshControl
                            refreshing={isRefreshing}
                            onRefresh={() => fetchLeaderboard(period, scope)}
                        />}
                        ListEmptyComponent={
                            <View style={themeLeaderboard.styles.emptyContainer}>
                                {
                                    hasLoadedOnce
                                        ? <Text style={themeLeaderboard.styles.emptyText}>
                                            {translate(scope === 'connections'
                                                ? 'pages.leaderboard.info.noFriendScores'
                                                : 'pages.leaderboard.info.noScores')}
                                        </Text>
                                        : <ActivityIndicator size="large" color={theme.colors.primary3} />
                                }
                            </View>
                        }
                    />
                    {
                        isRankBarVisible
                        && <View style={themeLeaderboard.styles.currentUserBar}>
                            <View style={themeLeaderboard.styles.currentUserBarTextContainer}>
                                <Text style={themeLeaderboard.styles.currentUserBarText}>
                                    {translate('pages.leaderboard.labels.yourRank', {
                                        rank: currentUser.rank,
                                    })}
                                </Text>
                                {
                                    !!currentUserZone
                                    && <Text style={[
                                        themeLeaderboard.styles.currentUserBarZoneText,
                                        { color: LEAGUE_ZONE_COLORS[currentUserZone] },
                                    ]}>
                                        {translate(currentUserZone === 'promote'
                                            ? 'pages.leaderboard.leagues.youArePromoting'
                                            : 'pages.leaderboard.leagues.youAreDemoting')}
                                    </Text>
                                }
                            </View>
                            <Text style={themeLeaderboard.styles.pointsText}>
                                {translate('pages.leaderboard.labels.xpPoints', { points: currentUser.points })}
                            </Text>
                        </View>
                    }
                </View>
            </SafeAreaView>
            <MainButtonMenu
                navigation={navigation}
                onActionButtonPress={() => fetchLeaderboard(period, scope)}
                translate={translate}
                user={user}
                themeMenu={themeMenu}
            />
        </>
    );
};

export default connect(mapStateToProps, mapDispatchToProps)(Leaderboard);

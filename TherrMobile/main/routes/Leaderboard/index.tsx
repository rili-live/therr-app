import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View, ViewToken } from 'react-native';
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
import useReduceMotion from '../../components/Motion/useReduceMotion';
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
    ILeaderboardClimb,
    ILeaderboardClimbPlan,
    ILeaderboardLeagueStatus,
    LeagueLine,
    getLeagueLinesAbove,
    getLeagueNameKey,
    getLeagueZone,
    planLeaderboardClimb,
    resolveLeague,
} from './leagues';
import {
    ClimbCell,
    ClimbCount,
    ClimbGlow,
    ClimbSlide,
    ClimbingCellContext,
    LinePulse,
    getClimbSlideDuration,
    getClimbTotalDuration,
    splitAroundValue,
} from './ClimbMotion';

const PAGE_SIZE = 50;
/** How long a climb waits for the list to report which rows are on screen (#3436). */
const VIEWABILITY_WAIT_MS = 150;
/** Time for a scroll to the user's row to land before the climb starts. */
const SCROLL_SETTLE_MS = 450;
const SCROLL_SETTLE_REDUCED_MS = 100;
const ROW_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 100 };

type ILeaderboardPeriod = 'week' | 'allTime';
// 'league' ranks the requester's own league; the server answers it with the global board (and says
// so in the response's `scope`) whenever leagues are not running for the brand.
type ILeaderboardScope = 'global' | 'connections' | 'league';

interface ILeaderboardBoard {
    period: ILeaderboardPeriod;
    scope: ILeaderboardScope;
}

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
    /**
     * `initialScope` opens a specific board — the home-screen widget links to the one it shows.
     * `climb` comes only from the dashboard's rank-up toast, and plays the climb once (#3424).
     */
    route?: { params?: { initialScope?: ILeaderboardScope; climb?: ILeaderboardClimb } };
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

const isValidClimb = (climb: any): climb is ILeaderboardClimb => (
    !!climb
    && typeof climb.fromRank === 'number'
    && typeof climb.fromPoints === 'number'
    && typeof climb.key === 'number'
    && (climb.leagueId === null || typeof climb.leagueId === 'string')
);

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
    // The board `entries` belong to, null until one has loaded. A tab moves `period` and `scope` at
    // once, so until its response lands they name a board whose rows are not here yet (#3947).
    const [shownBoard, setShownBoard] = useState<ILeaderboardBoard | null>(null);
    const shownBoardRef = useRef<ILeaderboardBoard | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    // Whether the load was asked for with a pull (or the menu's refresh button). Only that shows the
    // pull-to-refresh indicator; a tab shows its loader in the list.
    const [isUserRefresh, setIsUserRefresh] = useState(false);
    const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
    const isMountedRef = useRef(true);
    // Leagues open on the user's own league the first time the server says one is running, once
    // per visit — after that the tabs are the user's to choose. The first request asks for the
    // league board outright: the server answers it with the global board when no league is running,
    // so one request settles which board to show, with no flash of the wrong one.
    // A board opened on a specific scope (the home-screen widget) keeps it and skips that probe.
    const hasPickedInitialScopeRef = useRef(!!route?.params?.initialScope);
    // Set when a response moves `scope` to the board it already served, so the effect that fetches
    // on scope changes does not request that same board a second time. Names the board, so a tab
    // tapped in the same moment is still fetched.
    const skipNextFetchRef = useRef<ILeaderboardBoard | null>(null);
    // Only the latest request may update the board: a slow response must not overwrite a tab the
    // user has since switched to.
    const latestRequestIdRef = useRef(0);
    // A climb from the rank-up toast, waiting for the first board to load. Taken by that load
    // whether or not it can play there, so a refresh or a tab switch never replays it.
    const climbParam = route?.params?.climb;
    const pendingClimbRef = useRef<ILeaderboardClimb | null>(isValidClimb(climbParam) ? climbParam : null);
    const takenClimbKeyRef = useRef<number | null>(pendingClimbRef.current?.key ?? null);
    const [climb, setClimb] = useState<ILeaderboardClimbPlan | null>(null);
    // The last climb played. Outlives `climb`, so the user's row keeps its identity when the climb
    // ends: a row that changed wrapper or key there remounted, and its avatar blinked.
    const [climbRowKey, setClimbRowKey] = useState(0);
    // A climb whose row has to be brought on screen before it plays, so it is not spent below the
    // fold (#3436). Only a climb with a row to slide waits; a rank-bar count plays in place.
    const [climbAwaitingRow, setClimbAwaitingRow] = useState<ILeaderboardClimbPlan | null>(null);
    const listRef = useRef<FlatList<ILeaderboardEntry>>(null);
    const isReduceMotion = useReduceMotion();
    // Which rows the list last reported fully on screen, by user id. Null until it has reported.
    const visibleUserIdsRef = useRef<Set<string> | null>(null);
    // FlatList requires this callback to keep its identity for the life of the list.
    const handleViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
        visibleUserIdsRef.current = new Set(viewableItems.map((token) => token.item?.userId));
    }).current;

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

    const fetchLeaderboard = useCallback((
        nextPeriod: ILeaderboardPeriod,
        nextScope: ILeaderboardScope,
        isRefresh = false,
    ) => {
        setIsLoading(true);
        setIsUserRefresh(isRefresh);
        const requestId = latestRequestIdRef.current + 1;
        latestRequestIdRef.current = requestId;
        const isInitialProbe = !hasPickedInitialScopeRef.current && nextScope === 'global' && nextPeriod === 'week';
        if (!isInitialProbe) {
            // The user chose a board before the probe answered (its late response is discarded as
            // stale), so the initial pick is settled: a later tap on Everyone must not be turned
            // into a league request and land them back on My League.
            hasPickedInitialScopeRef.current = true;
        }
        // The tab the user tapped has nothing to show, so go back to the board still held. Answers
        // whether there was one to go back to.
        const returnToShownBoard = (): boolean => {
            const board = shownBoardRef.current;
            if (!board || (board.period === nextPeriod && board.scope === nextScope)) {
                return false;
            }
            skipNextFetchRef.current = board;
            setPeriod(board.period);
            setScope(board.scope);
            return true;
        };
        const showLoadFailed = () => showToast.error({
            text1: translate('alertTitles.backendErrorMessage'),
            text2: translate('alertMessages.backendErrorMessage'),
        });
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
                if (returnToShownBoard()) {
                    showLoadFailed();
                }
                return;
            }
            setEntries(response.data.entries);
            setCurrentUser(response.data.currentUser || null);
            setPeriodEnd(response.data.periodEnd || null);
            const nextLeague: ILeaderboardLeagueStatus | null = response.data.league || null;
            setLeague(nextLeague);
            // A server that predates leagues omits `league` and answers an unknown scope globally.
            const servedScope: ILeaderboardScope = nextLeague && response.data.scope === 'league' ? 'league' : 'global';
            const board: ILeaderboardBoard = {
                period: nextPeriod,
                scope: nextScope === 'connections' ? 'connections' : servedScope,
            };
            shownBoardRef.current = board;
            setShownBoard(board);
            if (pendingClimbRef.current) {
                const plan = planLeaderboardClimb(pendingClimbRef.current, {
                    servedScope: nextScope === 'connections' ? 'connections' : servedScope,
                    period: nextPeriod,
                    league: nextLeague,
                    entries: response.data.entries,
                    currentUser: response.data.currentUser || null,
                });
                pendingClimbRef.current = null;
                if (plan && plan.slots > 0) {
                    setClimbAwaitingRow(plan);
                } else {
                    setClimb(plan);
                    if (plan) {
                        setClimbRowKey(plan.key);
                    }
                }
            }
            hasPickedInitialScopeRef.current = true;
            if (isInitialProbe) {
                if (servedScope === 'league') {
                    skipNextFetchRef.current = board;
                    setScope('league');
                }
                return;
            }
            // Asked for a league that is not running (it ended, or this brand never had one): the
            // server served the global board, so the tabs should say so too.
            if (nextScope === 'league' && servedScope !== 'league') {
                skipNextFetchRef.current = board;
                setScope('global');
            }
        }).catch(() => {
            // Non-transient server errors (transient ones resolve via the interceptor
            // fallback above). Keep the previous board and let the user know.
            if (isMountedRef.current && requestId === latestRequestIdRef.current) {
                returnToShownBoard();
                showLoadFailed();
            }
        }).finally(() => {
            // A superseded request leaves the spinner to the one that replaced it.
            if (isMountedRef.current && requestId === latestRequestIdRef.current) {
                setIsLoading(false);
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

    // A rank-up toast tapped while the board is already open arrives as new params, not a remount:
    // go to the board the climb happened on and load it fresh, so it plays from there.
    useEffect(() => {
        if (!isValidClimb(climbParam) || climbParam.key === takenClimbKeyRef.current) {
            return;
        }
        takenClimbKeyRef.current = climbParam.key;
        pendingClimbRef.current = climbParam;
        setClimb(null);
        setClimbAwaitingRow(null);
        const climbScope: ILeaderboardScope = climbParam.leagueId ? 'league' : 'global';
        if (period === 'week' && scope === climbScope) {
            fetchLeaderboard('week', climbScope);
            return;
        }
        hasPickedInitialScopeRef.current = true;
        setPeriod('week');
        setScope(climbScope);
        // Only the param starts this; the board's own state changes must not.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [climbParam?.key]);

    useEffect(() => {
        const alreadyHeld = skipNextFetchRef.current;
        skipNextFetchRef.current = null;
        if (alreadyHeld?.period === period && alreadyHeld.scope === scope) {
            return;
        }
        fetchLeaderboard(period, scope);
    }, [fetchLeaderboard, period, scope]);

    // Bring the user's row on screen, then play the climb (#3436). A row already in view does not
    // scroll; under reduced motion the list jumps instead of scrolling, and the highlight still fades.
    useEffect(() => {
        if (!climbAwaitingRow) {
            return undefined;
        }
        const plan = climbAwaitingRow;
        let settleTimeout: ReturnType<typeof setTimeout> | null = null;
        const start = () => {
            if (isMountedRef.current) {
                setClimbAwaitingRow(null);
                setClimb(plan);
                // A new key remounts the row's ClimbSlide, which slides only on its first layout.
                setClimbRowKey(plan.key);
            }
        };
        // Give the list a moment to lay the new board out and report what is on screen.
        const decideTimeout = setTimeout(() => {
            const index = entries.findIndex((entry) => entry.isRequestingUser);
            const visibleUserIds = visibleUserIdsRef.current;
            // No report from the list (nothing to go on) or the row is already in view: play here.
            if (index < 0 || !visibleUserIds || visibleUserIds.has(entries[index].userId)) {
                start();
                return;
            }
            listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated: !isReduceMotion });
            settleTimeout = setTimeout(start, isReduceMotion ? SCROLL_SETTLE_REDUCED_MS : SCROLL_SETTLE_MS);
        }, VIEWABILITY_WAIT_MS);
        return () => {
            clearTimeout(decideTimeout);
            if (settleTimeout) {
                clearTimeout(settleTimeout);
            }
        };
        // Started by the plan alone; the entries it reads are the ones that plan was made from.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [climbAwaitingRow]);

    // A tab tap moves to another board, so a climb planned on this one must not play there (#3454):
    // its row key and slot count belong to the board it was planned on. This runs from the tab
    // handlers only, not from an effect on [period, scope]: the initial league probe sets the scope
    // in the same batch as the waiting climb, and an effect would cancel the climb it was meant to play.
    const selectBoard = (nextPeriod: ILeaderboardPeriod, nextScope: ILeaderboardScope) => {
        if (nextPeriod === period && nextScope === scope) {
            return;
        }
        setClimbAwaitingRow(null);
        setClimb(null);
        setPeriod(nextPeriod);
        setScope(nextScope);
    };

    // Rows have no fixed height, so a row past the rendered window cannot be scrolled to directly:
    // jump to its estimated offset, which renders it, then centre it.
    const handleScrollToIndexFailed = useCallback((info: { index: number; averageItemLength: number }) => {
        listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
        setTimeout(() => {
            if (isMountedRef.current) {
                listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.5, animated: false });
            }
        }, 50);
    }, []);

    // Once the climb has played, the board renders settled, so a row scrolled out of view and back
    // (a FlatList remounts it) does not climb a second time.
    useEffect(() => {
        if (!climb) {
            return undefined;
        }
        const timeout = setTimeout(() => {
            if (isMountedRef.current) {
                setClimb(null);
            }
        }, getClimbTotalDuration(climb.slots, climb.toPoints - climb.fromPoints));
        return () => clearTimeout(timeout);
    }, [climb]);

    const pointsAffixes = useMemo(
        () => splitAroundValue(translate, 'pages.leaderboard.labels.xpPoints', 'points'),
        [translate],
    );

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
        const lineView = (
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
        if (line === 'promotion' && climb?.crossesPromotionLine) {
            return (
                <LinePulse key={`${line}-${climb.key}`} delayMs={getClimbSlideDuration(climb.slots)}>
                    {lineView}
                </LinePulse>
            );
        }
        return lineView;
    };

    // Climbing, the points count up from where they were before the check-in; otherwise plain text.
    const renderPoints = (points: number, isCounting: boolean, testID?: string) => {
        if (isCounting && climb) {
            return (
                <ClimbCount
                    key={`points-${climb.key}`}
                    fromValue={climb.fromPoints}
                    toValue={points}
                    prefix={pointsAffixes.prefix}
                    suffix={pointsAffixes.suffix}
                    align="right"
                    style={themeLeaderboard.styles.pointsText}
                    testID={testID}
                />
            );
        }
        return (
            <Text style={themeLeaderboard.styles.pointsText}>
                {translate('pages.leaderboard.labels.xpPoints', { points })}
            </Text>
        );
    };

    const renderItem = ({ item, index }: { item: ILeaderboardEntry, index: number }) => {
        const isClimbing = !!climb && climb.slots > 0 && item.isRequestingUser;
        const row = (
            <Pressable
                onPress={() => goToViewUser(item.userId)}
                style={[
                    themeLeaderboard.styles.rowContainer,
                    item.isRequestingUser ? themeLeaderboard.styles.rowContainerHighlighted : null,
                ]}
            >
                {
                    isClimbing
                    && <ClimbGlow
                        key={`glow-${climb.key}`}
                        delayMs={getClimbSlideDuration(climb.slots)}
                        color={theme.colors.primary3}
                        style={themeLeaderboard.styles.climbGlow}
                    />
                }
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
                {renderPoints(item.points, isClimbing)}
                {renderZoneIndicator(item.rank, index + 1)}
            </Pressable>
        );
        return (
            <>
                {scope === 'league' && getLeagueLinesAbove(entries, index, league).map(renderLeagueLine)}
                {
                    item.isRequestingUser
                        ? <ClimbSlide key={`row-${climbRowKey}`} slots={isClimbing ? climb.slots : 0}>{row}</ClimbSlide>
                        : row
                }
            </>
        );
    };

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
                {renderTab('pages.leaderboard.tabs.thisWeek', period === 'week', () => selectBoard('week', scope))}
                {renderTab('pages.leaderboard.tabs.allTime', period === 'allTime', () => selectBoard('allTime', scope))}
            </View>
        );
    };

    // Never one board's rows under another board's tab.
    const isBoardLoading = shownBoard
        ? shownBoard.period !== period || shownBoard.scope !== scope
        : isLoading;
    const boardEntries = isBoardLoading ? [] : entries;
    // Without a board nothing has answered yet, so "no scores" would be a guess.
    const boardEmptyTextKey = scope === 'connections'
        ? 'pages.leaderboard.info.noFriendScores'
        : 'pages.leaderboard.info.noScores';
    const emptyTextKey = shownBoard ? boardEmptyTextKey : 'alertMessages.backendErrorMessage';
    const currentUserIndex = boardEntries.findIndex((entry) => entry.isRequestingUser);
    const isCurrentUserVisible = currentUserIndex >= 0;
    const climbingIndex = climb && climb.slots > 0 ? currentUserIndex : -1;
    const isRankBarVisible = !isBoardLoading && !isCurrentUserVisible && !!currentUser;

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
                                selectBoard('week', 'league');
                            })
                        }
                        {renderTab('pages.leaderboard.tabs.everyone', scope === 'global', () => selectBoard(period, 'global'))}
                        {renderTab('pages.leaderboard.tabs.friends', scope === 'connections', () => selectBoard(period, 'connections'))}
                    </View>
                    {renderLeagueHeaderOrPeriodTabs()}
                    {
                        period === 'week' && !!periodEnd
                        && <Text style={themeLeaderboard.styles.resetCountdownText}>
                            {translate('pages.leaderboard.labels.resetsIn', { days: getDaysUntilReset(periodEnd) })}
                        </Text>
                    }
                    <ClimbingCellContext.Provider value={climbingIndex}>
                        <FlatList
                            ref={listRef}
                            data={boardEntries}
                            onViewableItemsChanged={handleViewableItemsChanged}
                            viewabilityConfig={ROW_VIEWABILITY_CONFIG}
                            onScrollToIndexFailed={handleScrollToIndexFailed}
                            keyExtractor={(item) => item.userId}
                            renderItem={renderItem}
                            CellRendererComponent={ClimbCell}
                            extraData={climb}
                            contentContainerStyle={isRankBarVisible ? undefined : themeLeaderboard.styles.listContentContainer}
                            refreshControl={<RefreshControl
                                refreshing={isLoading && isUserRefresh}
                                onRefresh={() => fetchLeaderboard(period, scope, true)}
                            />}
                            ListEmptyComponent={
                                <View style={themeLeaderboard.styles.emptyContainer}>
                                    {
                                        hasLoadedOnce && !isBoardLoading
                                            ? <Text style={themeLeaderboard.styles.emptyText}>{translate(emptyTextKey)}</Text>
                                            : <ActivityIndicator size="large" color={theme.colors.primary3} />
                                    }
                                </View>
                            }
                        />
                    </ClimbingCellContext.Provider>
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
                            {/* Past the page there is no slot to slide from, so the points count up in place. */}
                            {renderPoints(currentUser.points, !!climb && climb.slots === 0, 'leaderboard-rank-bar-points')}
                        </View>
                    }
                </View>
            </SafeAreaView>
            <MainButtonMenu
                navigation={navigation}
                onActionButtonPress={() => fetchLeaderboard(period, scope, true)}
                translate={translate}
                user={user}
                themeMenu={themeMenu}
            />
        </>
    );
};

export default connect(mapStateToProps, mapDispatchToProps)(Leaderboard);

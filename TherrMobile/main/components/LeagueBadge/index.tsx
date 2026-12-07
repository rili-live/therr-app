import React, { useId, useMemo } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { BrandVariations } from 'therr-js-utilities/constants';
import { getLeaderboardLeagues } from 'therr-js-utilities/config';
import { getLeagueBadgeArt, LEAGUE_BADGE_VIEWBOX, LeagueBadgeEmblem } from './leagueBadgeArt';

// Each brand's mark at the heart of its badges. A brand not listed wears the compass.
const EMBLEM_BY_BRAND: { [brand: string]: LeagueBadgeEmblem } = {
    [BrandVariations.HABITS]: 'chameleon',
};

interface ILeagueBadgeProps {
    brand: string;
    /** A league id on `brand`'s ladder. Renders nothing for an id this build does not know. */
    leagueId: string;
    /** Edge length in dp. */
    size: number;
    /** A league the user has not reached yet: drawn in greys. */
    isLocked?: boolean;
    /** Omit when the badge sits beside its own name, so screen readers do not say it twice. */
    accessibilityLabel?: string;
    style?: StyleProp<ViewStyle>;
}

/**
 * A league's badge: the brand's emblem on a crest that gains ornaments with every league up the
 * ladder (artwork in ./leagueBadgeArt.ts). Replaces the emoji the leagues first shipped with, which
 * looked like six unrelated stickers rather than one ladder.
 */
const LeagueBadge = ({
    brand,
    leagueId,
    size,
    isLocked = false,
    accessibilityLabel,
    style,
}: ILeagueBadgeProps) => {
    // SVG gradient ids are global on some renderers; React's ids hold colons, which break `url(#…)`.
    const idPrefix = `league-badge-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const ladder = getLeaderboardLeagues(brand);
    const tier = ladder.findIndex((league) => league.id === leagueId);
    const league = ladder[tier];

    const art = useMemo(() => (league ? getLeagueBadgeArt({
        tier,
        isTop: tier === ladder.length - 1,
        color: league.color,
        emblem: EMBLEM_BY_BRAND[brand] || 'compass',
        isLocked,
        idPrefix,
    }) : null), [league, tier, ladder.length, brand, isLocked, idPrefix]);

    if (!art) {
        return null;
    }

    return (
        <View
            style={[{ width: size, height: size }, style]}
            accessible={!!accessibilityLabel}
            accessibilityLabel={accessibilityLabel}
            accessibilityRole={accessibilityLabel ? 'image' : undefined}
            importantForAccessibility={accessibilityLabel ? 'yes' : 'no-hide-descendants'}
        >
            <Svg width={size} height={size} viewBox={`0 0 ${LEAGUE_BADGE_VIEWBOX} ${LEAGUE_BADGE_VIEWBOX}`}>
                <Defs>
                    {art.gradients.map((gradient) => (
                        <LinearGradient
                            key={gradient.id}
                            id={gradient.id}
                            x1={gradient.x1}
                            y1={gradient.y1}
                            x2={gradient.x2}
                            y2={gradient.y2}
                        >
                            {gradient.stops.map((stop) => (
                                <Stop
                                    key={stop.offset}
                                    offset={stop.offset}
                                    stopColor={stop.color}
                                    stopOpacity={stop.opacity ?? 1}
                                />
                            ))}
                        </LinearGradient>
                    ))}
                </Defs>
                {art.shapes.map((shape, index) => (
                    <Path
                        // The shape list is fixed for a given league, so its order is a stable key.

                        key={index}
                        d={shape.d}
                        fill={shape.fill || 'none'}
                        fillOpacity={shape.fillOpacity ?? 1}
                        stroke={shape.stroke || 'none'}
                        strokeOpacity={shape.strokeOpacity ?? 1}
                        strokeWidth={shape.strokeWidth || 0}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        transform={shape.offsetY ? [{ translateY: shape.offsetY }] : undefined}
                    />
                ))}
            </Svg>
        </View>
    );
};

export default LeagueBadge;

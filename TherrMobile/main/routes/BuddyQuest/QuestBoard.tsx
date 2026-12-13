import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import {
    CHEST_CLOSED_ART,
    CHEST_OPEN_ART,
    ENEMY_ART,
    getGoalArt,
    IQuestBiomeColors,
    NEST_ART,
    QUEST_BIOME_COLORS,
} from './art';
import { ENEMY_BEHAVIOR, FIREBALL_STEP_MS, IQuestState, JUMP_DURATION_MS } from './engine';
import { IQuestPos, QUEST_RELIC_COUNT, QuestTile } from './level';
import PixelSprite from './PixelSprite';

// How long the buddy glides between tiles. A little shorter than a held step (150ms), so it
// always arrives before the next one starts.
const PLAYER_GLIDE_MS = 110;
const POOF_MS = 380;
// Blink rate while the buddy is shaking off a hit.
const BLINK_MS = 120;

const styles = StyleSheet.create({
    layer: {
        position: 'absolute',
        top: 0,
        left: 0,
    },
    row: {
        flexDirection: 'row',
    },
    center: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    pit: {
        justifyContent: 'center',
    },
    glint: {
        borderRadius: 2,
    },
    bush: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-evenly',
    },
    fireCore: {
        backgroundColor: '#FFE27A',
    },
});

interface IMoverProps {
    x: number;
    y: number;
    tileSize: number;
    glideMs: number;
    isReduceMotion: boolean;
    children: React.ReactNode;
}

/** Positions its children on a tile and glides them to the next one when it moves. */
const Mover = ({ x, y, tileSize, glideMs, isReduceMotion, children }: IMoverProps) => {
    const position = useRef(new Animated.ValueXY({ x: x * tileSize, y: y * tileSize })).current;

    useEffect(() => {
        const to = { x: x * tileSize, y: y * tileSize };
        if (isReduceMotion || glideMs <= 0) {
            position.setValue(to);
            return undefined;
        }
        const glide = Animated.timing(position, { toValue: to, duration: glideMs, easing: Easing.linear, useNativeDriver: true });
        glide.start();
        return () => glide.stop();
    }, [x, y, tileSize, glideMs, isReduceMotion, position]);

    return (
        <Animated.View
            pointerEvents="none"
            style={[styles.layer, styles.center, { width: tileSize, height: tileSize, transform: position.getTranslateTransform() }]}
        >
            {children}
        </Animated.View>
    );
};

interface ITileProps {
    tile: QuestTile;
    x: number;
    y: number;
    size: number;
    colors: IQuestBiomeColors;
}

const Tile = ({ tile, x, y, size, colors }: ITileProps) => {
    const ground = (x + y) % 2 === 0 ? colors.floor : colors.floorAlt;
    const box = { width: size, height: size };
    if (tile === 'wall') {
        // A block: the wall color with a lighter top face.
        const top = {
            marginTop: size * 0.1,
            marginHorizontal: size * 0.1,
            height: size * 0.4,
            borderRadius: size * 0.12,
            backgroundColor: colors.wallTop,
        };
        return (
            <View style={[box, { backgroundColor: colors.wall }]}>
                <View style={top} />
            </View>
        );
    }
    if (tile === 'pit') {
        // Water with two glints.
        const glint = { height: Math.max(2, size * 0.08), backgroundColor: colors.pitShine };
        return (
            <View style={[box, styles.pit, { backgroundColor: colors.pit }]}>
                <View style={[styles.glint, glint, { marginLeft: size * 0.2, width: size * 0.35 }]} />
                <View style={[styles.glint, glint, { marginLeft: size * 0.45, marginTop: size * 0.15, width: size * 0.3 }]} />
            </View>
        );
    }
    if (tile === 'bush') {
        const leaves = {
            width: size * 0.82, height: size * 0.82, borderRadius: size * 0.41, backgroundColor: colors.bush,
        };
        const dotSize = Math.max(3, size * 0.14);
        const dot = {
            width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: colors.bushDot,
        };
        return (
            <View style={[box, styles.center, { backgroundColor: ground }]}>
                <View style={[styles.bush, leaves]}>
                    <View style={dot} />
                    <View style={[dot, { marginTop: size * 0.25 }]} />
                </View>
            </View>
        );
    }
    return <View style={[box, { backgroundColor: ground }]} />;
};

interface ITilesProps {
    tiles: QuestTile[][];
    tilesVersion: number;
    tileSize: number;
    colors: IQuestBiomeColors;
}

/** The ground, drawn once per level and redrawn only when a bush burns (tilesVersion). */
const Tiles = React.memo(({ tiles, tileSize, colors }: ITilesProps) => (
    <View>
        {tiles.map((row, y) => (
            <View key={y} style={styles.row}>
                {row.map((tile, x) => (
                    <Tile key={x} tile={tile} x={x} y={y} size={tileSize} colors={colors} />
                ))}
            </View>
        ))}
    </View>
), (prev, next) => prev.tilesVersion === next.tilesVersion
    && prev.tiles === next.tiles
    && prev.tileSize === next.tileSize
    && prev.colors === next.colors);

export interface IQuestPoof extends IQuestPos {
    id: number;
}

const Poof = ({ x, y, tileSize, color }: IQuestPos & { tileSize: number; color: string }) => {
    const progress = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        const animation = Animated.timing(progress, { toValue: 1, duration: POOF_MS, easing: Easing.out(Easing.quad), useNativeDriver: true });
        animation.start();
        return () => animation.stop();
    }, [progress]);
    const size = tileSize * 0.8;
    return (
        <View pointerEvents="none" style={[styles.layer, styles.center, { left: x * tileSize, top: y * tileSize, width: tileSize, height: tileSize }]}>
            <Animated.View
                style={{
                    width: size,
                    height: size,
                    borderRadius: size / 2,
                    borderWidth: Math.max(2, tileSize * 0.12),
                    borderColor: color,
                    opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
                    transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1.4] }) }],
                }}
            />
        </View>
    );
};

interface IHeroProps {
    rows: ReadonlyArray<string>;
    palette: { [key: string]: string };
    tileSize: number;
    facingLeft: boolean;
    jumpCount: number;
    opacity: number;
    isReduceMotion: boolean;
}

/** The user's own habit buddy, hopping in an arc when it jumps. */
const Hero = ({ rows, palette, tileSize, facingLeft, jumpCount, opacity, isReduceMotion }: IHeroProps) => {
    const hop = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        if (jumpCount <= 0 || isReduceMotion) return undefined;
        hop.setValue(0);
        const arc = Animated.sequence([
            Animated.timing(hop, { toValue: 1, duration: JUMP_DURATION_MS / 2, easing: Easing.out(Easing.quad), useNativeDriver: true }),
            Animated.timing(hop, { toValue: 0, duration: JUMP_DURATION_MS / 2, easing: Easing.in(Easing.quad), useNativeDriver: true }),
        ]);
        arc.start();
        return () => arc.stop();
    }, [jumpCount, isReduceMotion, hop]);

    return (
        <Animated.View
            style={{
                opacity,
                transform: [
                    { translateY: Animated.multiply(hop, -tileSize * 0.6) },
                    { scaleX: facingLeft ? -1 : 1 },
                ],
            }}
        >
            {/* A touch larger than a tile: most buddies are wide and flat, so a square fit leaves them shorter than the bad habits. */}
            <PixelSprite rows={rows} palette={palette} size={tileSize * 1.2} />
        </Animated.View>
    );
};

interface IQuestBoardProps {
    state: IQuestState;
    tileSize: number;
    heroRows: ReadonlyArray<string>;
    heroPalette: { [key: string]: string };
    jumpCount: number;
    poofs: IQuestPoof[];
    fireColor: string;
    isReduceMotion: boolean;
}

/** Everything inside the board's frame: ground, A and B, chests, bad habits, fire, the buddy. */
const QuestBoard = ({
    state,
    tileSize,
    heroRows,
    heroPalette,
    jumpCount,
    poofs,
    fireColor,
    isReduceMotion,
}: IQuestBoardProps) => {
    const { level, player } = state;
    const colors = QUEST_BIOME_COLORS[level.biome];
    const isGoalReady = state.relicsCollected >= QUEST_RELIC_COUNT;
    const goalArt = useMemo(() => getGoalArt(isGoalReady), [isGoalReady]);
    const spriteSize = tileSize * 0.92;
    const fireballSize = tileSize * 0.5;
    const isBlinking = player.invulnerableMs > 0 && Math.floor(player.invulnerableMs / BLINK_MS) % 2 === 0;

    const at = (pos: IQuestPos) => ({ left: pos.x * tileSize, top: pos.y * tileSize, width: tileSize, height: tileSize });

    return (
        <View style={{ width: tileSize * level.width, height: tileSize * level.height }}>
            <Tiles tiles={state.tiles} tilesVersion={state.tilesVersion} tileSize={tileSize} colors={colors} />

            <View pointerEvents="none" style={[styles.layer, styles.center, at(level.start)]}>
                <PixelSprite rows={NEST_ART.rows} palette={NEST_ART.palette} size={spriteSize} />
            </View>
            <View pointerEvents="none" style={[styles.layer, styles.center, at(level.goal)]}>
                <PixelSprite rows={goalArt.rows} palette={goalArt.palette} size={spriteSize} />
            </View>

            {state.chests.map((chest) => {
                const art = chest.isOpen ? CHEST_OPEN_ART : CHEST_CLOSED_ART;
                return (
                    <View key={`chest-${chest.id}`} pointerEvents="none" style={[styles.layer, styles.center, at(chest)]}>
                        <PixelSprite rows={art.rows} palette={art.palette} size={spriteSize} />
                    </View>
                );
            })}

            {state.enemies.filter((enemy) => !enemy.isDefeated).map((enemy) => (
                <Mover
                    key={`enemy-${enemy.id}`}
                    x={enemy.x}
                    y={enemy.y}
                    tileSize={tileSize}
                    glideMs={Math.min(240, ENEMY_BEHAVIOR[enemy.kind].stepMs * 0.6)}
                    isReduceMotion={isReduceMotion}
                >
                    <PixelSprite rows={ENEMY_ART[enemy.kind].rows} palette={ENEMY_ART[enemy.kind].palette} size={spriteSize} />
                </Mover>
            ))}

            {state.fireballs.map((fireball) => (
                <Mover
                    key={`fire-${fireball.id}`}
                    x={fireball.x}
                    y={fireball.y}
                    tileSize={tileSize}
                    glideMs={FIREBALL_STEP_MS}
                    isReduceMotion={isReduceMotion}
                >
                    <View style={[styles.center, {
                        width: fireballSize, height: fireballSize, borderRadius: fireballSize / 2, backgroundColor: fireColor,
                    }]}
                    >
                        <View style={[styles.fireCore, { width: fireballSize * 0.5, height: fireballSize * 0.5, borderRadius: fireballSize / 4 }]} />
                    </View>
                </Mover>
            ))}

            {poofs.map((poof) => <Poof key={`poof-${poof.id}`} x={poof.x} y={poof.y} tileSize={tileSize} color={fireColor} />)}

            <Mover
                x={player.x}
                y={player.y}
                tileSize={tileSize}
                glideMs={player.airborneMs > 0 ? JUMP_DURATION_MS : PLAYER_GLIDE_MS}
                isReduceMotion={isReduceMotion}
            >
                <Hero
                    rows={heroRows}
                    palette={heroPalette}
                    tileSize={tileSize}
                    facingLeft={player.facing === 'left'}
                    jumpCount={jumpCount}
                    opacity={isBlinking ? 0.35 : 1}
                    isReduceMotion={isReduceMotion}
                />
            </Mover>
        </View>
    );
};

export default QuestBoard;

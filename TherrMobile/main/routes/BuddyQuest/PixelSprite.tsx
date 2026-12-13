import React, { useMemo } from 'react';
import { PixelRatio, StyleProp, ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { buildSpritePaths } from '../../components/HabitCompanion/sprites';

/**
 * The largest edge length not above `size` at which every sprite pixel covers a whole number of
 * device pixels — the same snapping the habit companion uses (SpriteLayer.getSnappedPixelSize),
 * for any grid size: react-native-svg has no crispEdges, so this is what keeps pixel art sharp.
 */
export const getSnappedSpriteSize = (size: number, gridSize: number): number => {
    const deviceScale = PixelRatio.get() || 1;
    const devicePixelsPerSpritePixel = Math.max(1, Math.floor((size * deviceScale) / gridSize));
    return (devicePixelsPerSpritePixel / deviceScale) * gridSize;
};

interface IPixelSpriteProps {
    rows: ReadonlyArray<string>;
    /** Keep this object stable between renders (memoize it); the paths are rebuilt when it changes. */
    palette: { [key: string]: string };
    /** Largest edge length in dp; the sprite is snapped down to whole device pixels. */
    size: number;
    style?: StyleProp<ViewStyle>;
}

/** A square pixel-art grid of any size, drawn as one merged SVG path per color. */
const PixelSprite = ({ rows, palette, size, style }: IPixelSpriteProps) => {
    const paths = useMemo(() => buildSpritePaths(rows, palette), [rows, palette]);
    const gridSize = rows.length;
    const renderSize = getSnappedSpriteSize(size, gridSize);

    return (
        <Svg width={renderSize} height={renderSize} viewBox={`0 0 ${gridSize} ${gridSize}`} style={style}>
            {paths.map(({ color, d }) => <Path key={color} d={d} fill={color} />)}
        </Svg>
    );
};

export default React.memo(PixelSprite);

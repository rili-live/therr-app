import React, { useState } from 'react';
import {
    ActivityIndicator,
    Image as RNImage,
    ImageResizeMode,
    ImageSourcePropType,
    ImageStyle,
    Pressable,
    StyleProp,
    StyleSheet,
    View,
    ViewStyle,
} from 'react-native';
import { ITherrThemeColors } from '../styles/themes';

// ---------------------------------------------------------------------------
// Named Image export with PlaceholderContent overlay support.
// ---------------------------------------------------------------------------

interface IImageProps {
    source: ImageSourcePropType;
    style?: StyleProp<ImageStyle>;
    containerStyle?: StyleProp<ViewStyle>;
    height?: number;
    width?: number;
    resizeMode?: ImageResizeMode;
    PlaceholderContent?: React.ReactElement;
    onPress?: () => void;
    // Accepted for compat but ignored
    transition?: boolean;
}

export const Image = ({
    source,
    style,
    containerStyle,
    height,
    width,
    resizeMode,
    PlaceholderContent,
    onPress,
}: IImageProps) => {
    // Tracks which source finished instead of toggling on onLoadStart: for a cached image, iOS delivers onLoadEnd
    // *before* onLoadStart, so a start handler turned the spinner back on and it never went away.
    const sourceKey = (source as any)?.uri ?? source;
    const [loadedKey, setLoadedKey] = useState<unknown>(null);
    const [failedKey, setFailedKey] = useState<unknown>(null);
    const isLoading = loadedKey !== sourceKey;
    const hasError = failedKey === sourceKey;

    const sizeStyle: ImageStyle = {};
    if (height != null) { sizeStyle.height = height; }
    if (width != null) { sizeStyle.width = width; }

    const rnImage = (
        <RNImage
            source={source}
            style={[sizeStyle, style]}
            resizeMode={resizeMode}
            onLoad={() => setFailedKey(null)}
            onLoadEnd={() => setLoadedKey(sourceKey)}
            onError={(e) => { console.warn('[BaseImage] failed to load:', (source as any)?.uri, e.nativeEvent); setFailedKey(sourceKey); }}
        />
    );

    // Only wrap in a View when we need overlay support or a container style;
    // otherwise the extra wrapper can collapse percentage-based image sizes to 0.
    const needsWrapper = !!PlaceholderContent || !!containerStyle;
    const imageElement = needsWrapper ? (
        <View style={containerStyle}>
            {rnImage}
            {(isLoading || hasError) && PlaceholderContent && (
                <View style={styles.placeholder}>
                    {PlaceholderContent}
                </View>
            )}
        </View>
    ) : rnImage;

    if (onPress) {
        return <Pressable onPress={onPress}>{imageElement}</Pressable>;
    }
    return imageElement;
};

const styles = StyleSheet.create({
    placeholder: {
        ...StyleSheet.absoluteFill,
        justifyContent: 'center',
        alignItems: 'center',
    },
});

// ---------------------------------------------------------------------------
// Default export: themed BaseImage used by Login, UserImage, etc.
// ---------------------------------------------------------------------------

interface IBaseImageProps {
    height?: number;
    width?: number;
    source: ImageSourcePropType;
    loaderColor?: string;
    loaderSize?: number | 'small' | 'large';
    style?: StyleProp<ImageStyle>;
    theme: {
        colors: ITherrThemeColors;
        styles: any;
    };
}

const BaseImage = ({ height, width, source, loaderColor, loaderSize, style, theme }: IBaseImageProps) => {
    const lColor = loaderColor || theme.colors.brandingBlueGreen;
    const lSize = loaderSize || 'small';

    return (
        <Image
            height={height}
            width={width}
            style={[theme.styles.imageContainer, style]}
            source={source}
            PlaceholderContent={<ActivityIndicator size={lSize} color={lColor} />}
        />
    );
};

export default BaseImage;

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { SpaceBusinessStatuses } from 'therr-js-utilities/constants';
import { ITherrThemeColors } from '../../styles/themes';
import { fontSizes, fontWeights } from '../../styles/text';
import { therrFontFamily } from '../../styles/font';
import { space } from '../../styles/layouts/spacing';

interface ISpaceStatusNoticeProps {
    businessStatus?: string | null;
    /** Omitted for owners, who edit their space directly. */
    onReportWrong?: () => void;
    colors: ITherrThemeColors;
    translate: Function;
}

/** Tells visitors when others have agreed that a space has closed or its listing is out of date. */
const SpaceStatusNotice = ({ businessStatus, onReportWrong, colors, translate }: ISpaceStatusNoticeProps) => {
    if (businessStatus !== SpaceBusinessStatuses.CLOSED && businessStatus !== SpaceBusinessStatuses.OUTDATED) {
        return null;
    }

    const isClosed = businessStatus === SpaceBusinessStatuses.CLOSED;
    const accentColor = isClosed ? colors.accentRed : colors.accentYellow;

    return (
        <View style={[localStyles.container, { borderColor: accentColor }]} testID="space-status-notice">
            <Icon name={isClosed ? 'block' : 'error-outline'} size={22} color={accentColor} />
            <View style={localStyles.textContainer}>
                <Text style={[localStyles.title, { color: colors.onSurface }]}>
                    {translate(`pages.viewSpace.statusNotice.${businessStatus}.title`)}
                </Text>
                <Text style={[localStyles.body, { color: colors.onSurfaceMuted }]}>
                    {translate(`pages.viewSpace.statusNotice.${businessStatus}.body`)}
                </Text>
                {onReportWrong ? (
                    <Pressable
                        accessibilityRole="button"
                        onPress={onReportWrong}
                        hitSlop={8}
                        testID="space-status-report-wrong"
                    >
                        <Text style={[localStyles.body, localStyles.link, { color: colors.onSurface }]}>
                            {translate('pages.viewSpace.statusNotice.reportWrong')}
                        </Text>
                    </Pressable>
                ) : null}
            </View>
        </View>
    );
};

const localStyles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.sm,
        borderWidth: 1,
        borderRadius: 8,
        padding: space.md,
        marginHorizontal: space.md,
        marginVertical: space.sm,
    },
    textContainer: {
        flex: 1,
        gap: space.xs,
    },
    title: {
        fontFamily: therrFontFamily,
        fontSize: fontSizes.md,
        fontWeight: fontWeights.semibold,
    },
    body: {
        fontFamily: therrFontFamily,
        fontSize: fontSizes.sm,
        fontWeight: fontWeights.regular,
    },
    link: {
        textDecorationLine: 'underline',
    },
});

export default SpaceStatusNotice;

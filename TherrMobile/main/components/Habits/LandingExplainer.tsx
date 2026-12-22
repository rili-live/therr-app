import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../BaseButton';
import { therrFontFamily } from '../../styles/font';
import HabitGlyph, { HabitGlyphName } from './HabitGlyph';

/**
 * The first screen of a fresh Friends with Habits install (#3117).
 *
 * One screen instead of the three-slide carousel: what a pact is, in three steps, then the
 * line that a partner can come later, then "create account". A cold install has no other
 * context, so the mechanic has to be readable before the account wall and without swiping.
 *
 * It sits on a darkened photo in every theme, so its colours are fixed rather than themed.
 */
const STEPS: ReadonlyArray<{ key: string; glyph: HabitGlyphName }> = [
    { key: 'pick', glyph: 'seedling' },
    { key: 'checkIn', glyph: 'fire' },
    { key: 'partner', glyph: 'handshake' },
];

interface ILandingExplainerProps {
    onCreateAccountPress: () => void;
    onSignInPress: () => void;
    translate: (key: string, params?: any) => string;
    themeForms: { styles: any };
}

const LandingExplainer = ({
    onCreateAccountPress,
    onSignInPress,
    translate,
    themeForms,
}: ILandingExplainerProps) => {
    const insets = useSafeAreaInsets();

    return (
        <View style={[StyleSheet.absoluteFill, { paddingTop: insets.top, paddingBottom: insets.bottom + 16 }]}>
            {/* Scrolls only when it must: a small phone or a large system font. The buttons stay
                outside it, so account creation is always on screen. */}
            <ScrollView
                style={localStyles.scroll}
                contentContainerStyle={localStyles.content}
                alwaysBounceVertical={false}
            >
                <Text style={localStyles.title} accessibilityRole="header">
                    {translate('pages.landing.explainer.title')}
                </Text>
                {STEPS.map(({ key, glyph }) => (
                    <View key={key} style={localStyles.step} testID={`landing-step-${key}`}>
                        <View style={localStyles.stepIcon}>
                            <HabitGlyph name={glyph} size={20} color="white" />
                        </View>
                        <View style={localStyles.stepText}>
                            <Text style={localStyles.stepTitle}>
                                {translate(`pages.landing.explainer.steps.${key}.title`)}
                            </Text>
                            <Text style={localStyles.stepBody}>
                                {translate(`pages.landing.explainer.steps.${key}.body`)}
                            </Text>
                        </View>
                    </View>
                ))}
                <Text style={localStyles.soloNote} testID="landing-solo-note">
                    {translate('pages.landing.explainer.soloNote')}
                </Text>
            </ScrollView>
            <View style={localStyles.actions}>
                <Button
                    type="clear"
                    buttonStyle={themeForms.styles.buttonRoundAlt}
                    titleStyle={themeForms.styles.buttonTitleAlt}
                    title={translate('pages.landing.explainer.createAccount')}
                    onPress={onCreateAccountPress}
                    testID="landing-create-account"
                />
                <Button
                    type="clear"
                    titleStyle={localStyles.signInTitle}
                    title={translate('pages.landing.alreadyHaveAccount')}
                    onPress={onSignInPress}
                    testID="landing-sign-in"
                />
            </View>
        </View>
    );
};

const localStyles = StyleSheet.create({
    scroll: {
        flex: 1,
    },
    content: {
        flexGrow: 1,
        justifyContent: 'center',
        paddingHorizontal: 24,
        paddingVertical: 24,
    },
    title: {
        color: 'white',
        fontFamily: therrFontFamily,
        fontSize: 30,
        lineHeight: 38,
        fontWeight: '700',
        marginBottom: 28,
    },
    step: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        marginBottom: 20,
    },
    stepIcon: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255,255,255,0.2)',
        marginRight: 16,
    },
    stepText: {
        flex: 1,
    },
    stepTitle: {
        color: 'white',
        fontFamily: therrFontFamily,
        fontSize: 18,
        lineHeight: 24,
        fontWeight: '700',
    },
    stepBody: {
        color: 'white',
        fontFamily: therrFontFamily,
        fontSize: 16,
        lineHeight: 22,
    },
    soloNote: {
        color: 'white',
        fontFamily: therrFontFamily,
        fontSize: 16,
        lineHeight: 22,
        fontWeight: '600',
        marginTop: 8,
    },
    actions: {
        paddingHorizontal: 24,
    },
    signInTitle: {
        color: 'white',
        fontSize: 15,
        textDecorationLine: 'underline',
    },
});

export default LandingExplainer;

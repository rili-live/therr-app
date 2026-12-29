import React, { useEffect, useRef, useState } from 'react';
import {
    Pressable, StyleSheet, Text, View,
} from 'react-native';
import MaterialIcon from 'react-native-vector-icons/MaterialIcons';
import { HabitsChallengesService } from 'therr-react/services';
import { IPactMember } from 'therr-react/types';
import { isReferralRewardProgress, shouldShowReferralReward } from '../../routes/Challenges/challengeFormat';
import { therrFontFamily } from '../../styles/font';
import { space } from '../../styles/layouts/spacing';
import { fontSizes } from '../../styles/text';
import { ITherrThemeColors } from '../../styles/themes';
import BaseModal from '../Modals/BaseModal';
import ModalButton from '../Modals/ModalButton';
import { getMemberName } from './PactMemberRow';

interface IHandOverPactModalProps {
    isVisible: boolean;
    isSaving: boolean;
    /** Who can take the pact over, the most recently active first (`getHandOverCandidates`). */
    candidates: IPactMember[];
    /** Everyone the pact has a row for, including people who left: they count toward the free unlock too. */
    members: IPactMember[];
    onCancel: () => void;
    onConfirm: (member: IPactMember) => void;
    themeButtons: { colors: ITherrThemeColors; styles: any };
    themeHabits: { colors: ITherrThemeColors; styles: any };
    translate: (key: string, params?: any) => string;
}

export const getLastActiveText = (daysSinceActive: number, translate: IHandOverPactModalProps['translate']): string => {
    if (daysSinceActive < 1) {
        return translate('pages.pacts.handOver.activeRecently');
    }
    return daysSinceActive === 1
        ? translate('pages.pacts.handOver.activeOneDayAgo')
        : translate('pages.pacts.handOver.activeDaysAgo', { count: daysSinceActive });
};

/**
 * Where a pact's host picks who runs it next (#3871). Choosing and confirming are one step, because
 * the host needs the same facts for both: when each member was last active, and that the new host takes
 * over at once and is the only one who can hand it back.
 */
const HandOverPactModal: React.FC<IHandOverPactModalProps> = ({
    isVisible,
    isSaving,
    candidates: currentCandidates,
    members,
    onCancel,
    onConfirm,
    themeButtons,
    themeHabits,
    translate,
}) => {
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [referredUserNames, setReferredUserNames] = useState<string[]>([]);
    const { colors, styles } = themeHabits;

    // Handing it over leaves the user nobody to choose, and the list must not empty as the dialog closes.
    const shownCandidates = useRef(currentCandidates);
    if (currentCandidates.length) {
        shownCandidates.current = currentCandidates;
    }
    const candidates = shownCandidates.current;

    // A pact between two people leaves nothing to choose. Judged on opening only: when a refresh takes
    // away whoever was chosen, nobody is chosen, rather than the person who is left.
    const onlyCandidateId = candidates.length === 1 ? candidates[0].userId : null;
    const onlyCandidateIdRef = useRef(onlyCandidateId);
    onlyCandidateIdRef.current = onlyCandidateId;
    useEffect(() => {
        if (isVisible) {
            setSelectedId(onlyCandidateIdRef.current);
        }
    }, [isVisible]);

    // Friends count toward the free unlock only while the pact they joined through is still the
    // host's. Without an answer the note is left out: it must never hold the handover up.
    useEffect(() => {
        if (!isVisible) {
            return undefined;
        }
        let isCurrent = true;
        Promise.resolve()
            .then(() => HabitsChallengesService.getReferralReward())
            .then((response: any) => {
                if (isCurrent && isReferralRewardProgress(response?.data)) {
                    setReferredUserNames(shouldShowReferralReward(response.data)
                        ? response.data.friends.map((friend) => friend.userName)
                        : []);
                }
            })
            .catch(() => undefined);
        return () => { isCurrent = false; };
    }, [isVisible]);

    const selected = candidates.find((member) => member.userId === selectedId);
    const isReferralCreditAtStake = members.some((member) => !!member.userName && referredUserNames.includes(member.userName));

    return (
        <BaseModal
            isVisible={isVisible}
            onDismiss={onCancel}
            dismissable={!isSaving}
            headerText={translate('pages.pacts.handOver.title')}
            actions={(
                <>
                    <ModalButton
                        iconName="close"
                        title={translate('modals.confirmModal.cancel')}
                        onPress={onCancel}
                        disabled={isSaving}
                        iconRight={false}
                        themeButtons={themeButtons}
                    />
                    <ModalButton
                        iconName="check"
                        title={translate('pages.pacts.handOver.confirm')}
                        onPress={() => selected && onConfirm(selected)}
                        disabled={!selected || isSaving}
                        loading={isSaving}
                        iconRight={false}
                        themeButtons={themeButtons}
                    />
                </>
            )}
        >
            <Text style={[localStyles.body, { color: colors.onSurface }]}>{translate('pages.pacts.handOver.body')}</Text>
            {isReferralCreditAtStake && (
                <Text style={[localStyles.body, localStyles.note, { color: colors.onSurface }]}>{translate('pages.pacts.handOver.referralNote')}</Text>
            )}
            <View accessibilityRole="radiogroup" style={localStyles.members}>
                {candidates.map((member, index) => {
                    const isSelected = member.userId === selectedId;
                    return (
                        <Pressable
                            key={member.userId}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: isSelected, disabled: isSaving }}
                            disabled={isSaving}
                            onPress={() => setSelectedId(member.userId)}
                            style={({ pressed }) => [
                                styles.pactMemberRow,
                                index > 0 && styles.pactMemberRowDivided,
                                pressed && styles.pactPressedSurface,
                            ]}
                        >
                            <MaterialIcon
                                name={isSelected ? 'radio-button-checked' : 'radio-button-unchecked'}
                                size={24}
                                color={isSelected ? colors.onSurface : colors.textGray}
                            />
                            <View style={styles.pactMemberDetails}>
                                <Text style={styles.pactMemberName}>{getMemberName(member, translate)}</Text>
                                <Text style={styles.pactMemberMeta}>
                                    {getLastActiveText(member.daysSinceActive as number, translate)}
                                </Text>
                            </View>
                        </Pressable>
                    );
                })}
            </View>
        </BaseModal>
    );
};

const localStyles = StyleSheet.create({
    body: {
        fontFamily: therrFontFamily,
        fontSize: fontSizes.sm,
    },
    note: {
        marginTop: space.sm,
    },
    members: {
        marginVertical: space.sm,
    },
});

export default HandOverPactModal;

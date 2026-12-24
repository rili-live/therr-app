import React, { useState } from 'react';
import { showToast } from '../../utilities/toasts';
import eula from '../../routes/Map/EULA';
import ConfirmModal from './ConfirmModal';

interface IEulaPromptModalProps {
    isVisible: boolean;
    /** Saves the agreement. The prompt closes when the saved value reaches `isVisible`. */
    onAgree: () => Promise<any>;
    /** Declining signs the person out: every way to post is behind sign-in. */
    onDecline: () => void;
    translate: Function;
    themeButtons: any;
}

/**
 * Asks someone who never accepted the EULA to do so before they use the app (see `utilities/eulaAgreement`).
 * There is no way past it but the two buttons, and a failed save keeps it open so Agree can be tapped again.
 */
const EulaPromptModal = ({
    isVisible,
    onAgree,
    onDecline,
    translate,
    themeButtons,
}: IEulaPromptModalProps) => {
    const [isSaving, setIsSaving] = useState(false);

    const handleAgree = () => {
        setIsSaving(true);

        return onAgree()
            .catch((err) => {
                console.log(err);
                showToast.error({
                    text1: translate('modals.eulaPrompt.saveFailed'),
                });
            })
            .finally(() => setIsSaving(false));
    };

    return (
        <ConfirmModal
            headerText={translate('modals.confirmModal.header.eula')}
            isConfirming={isSaving}
            isDismissable={false}
            isVisible={isVisible}
            onCancel={onDecline}
            onConfirm={handleAgree}
            text={eula}
            textCancel={translate('modals.eulaPrompt.logOut')}
            textConfirm={translate('modals.confirmModal.agree')}
            translate={translate}
            themeButtons={themeButtons}
        />
    );
};

export default EulaPromptModal;

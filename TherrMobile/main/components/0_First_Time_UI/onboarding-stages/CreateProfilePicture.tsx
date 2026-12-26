import React from 'react';
import { GestureResponderEvent, View } from 'react-native';
import { Button } from '../../BaseButton';
import { ITherrThemeColors, ITherrThemeColorVariations } from '../../../styles/themes';
import Alert from '../../Alert';
import UserImage from '../../UserContent/UserImage';
import { reportUserImageFailure, uploadProfilePicture, UserImageFailureStage } from '../../../utilities/userImage';

interface ICreateProfilePictureProps {
    user: any;
    errorMsg: string;
    isDisabled: boolean;
    /** Saves the uploaded picture on the profile. Rejects when it was not saved. */
    requestUserUpdate: (imageUploadResponse: any) => Promise<any>;
    onCropComplete: Function;
    onInputChange: Function;
    onContinue: ((event: GestureResponderEvent) => void) | undefined;
    translate: Function;
    theme: {
        colors: ITherrThemeColors;
        colorVariations: ITherrThemeColorVariations;
        styles: any;
    };
    themeAlerts: {
        colorVariations: ITherrThemeColorVariations;
        styles: any;
    };
    themeForms: {
        colors: ITherrThemeColors;
        styles: any;
    };
    themeSettingsForm: {
        styles: any;
    };
    userImageUri: string;
}

interface ICreateProfilePictureState {
}

class CreateProfilePicture extends React.Component<ICreateProfilePictureProps, ICreateProfilePictureState> {
    private latestImage: any;

    constructor(props) {
        super(props);

        this.state = {};
    }

    onDoneCropping = (croppedImageDetails) => {
        const { onCropComplete, requestUserUpdate, translate, user } = this.props;

        if (!croppedImageDetails.didCancel && !croppedImageDetails.errorCode) {
            let stage: UserImageFailureStage = 'upload';
            this.latestImage = croppedImageDetails;
            onCropComplete(croppedImageDetails);

            uploadProfilePicture(croppedImageDetails).then(
                (imageUploadResponse) => {
                    stage = 'save';
                    return requestUserUpdate(imageUploadResponse);
                }
            ).catch((err) => {
                // Another photo was picked since. This one's failure must not clear that one.
                if (this.latestImage !== croppedImageDetails) {
                    return;
                }
                // Clear the preview so the screen does not show a photo that was never saved.
                onCropComplete({});
                reportUserImageFailure({ stage, err, userId: user?.details?.id, translate });
            });
        }
    };

    render() {
        const {
            user,
            errorMsg,
            isDisabled,
            onContinue,
            translate,
            theme,
            themeAlerts,
            themeForms,
            themeSettingsForm,
            userImageUri,
        } = this.props;

        return (
            <View style={themeSettingsForm.styles.userContainer}>
                <Alert
                    containerStyles={themeSettingsForm.styles.alert}
                    isVisible={errorMsg}
                    message={errorMsg}
                    type="error"
                    themeAlerts={themeAlerts}
                />
                <UserImage
                    user={user}
                    onImageReady={this.onDoneCropping}
                    translate={translate}
                    theme={theme}
                    themeForms={themeForms}
                    userImageUri={userImageUri}
                />
                <View style={themeSettingsForm.styles.submitButtonContainer}>
                    <Button
                        buttonStyle={themeForms.styles.buttonPrimary}
                        disabledStyle={themeForms.styles.buttonDisabled}
                        titleStyle={themeForms.styles.buttonTitle}
                        disabledTitleStyle={themeForms.styles.buttonTitleDisabled}
                        title={translate(
                            'forms.createProfile.buttons.submit'
                        )}
                        onPress={onContinue}
                        raised={false}
                        disabled={isDisabled}
                    />
                </View>
            </View>
        );
    }
}

export default CreateProfilePicture;

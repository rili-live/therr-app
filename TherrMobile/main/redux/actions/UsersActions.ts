import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { UsersActions } from 'therr-react/redux/actions';
import SecureStorage from '../../utilities/SecureStorage';
import getConfig from '../../utilities/getConfig';
import { socketIO } from '../../socket-io-middleware';

const config = getConfig();

GoogleSignin.configure({
    webClientId: config.googleOAuth2WebClientId,
    // Android finds its own client from the package name and signing certificate.
    iosClientId: config.googleOAuth2IosClientId,
});

export default new UsersActions(socketIO, SecureStorage, GoogleSignin);

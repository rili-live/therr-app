import { useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Content } from 'therr-js-utilities/constants';
import { MapActions } from 'therr-react/redux/actions';
import getThoughtMediaUri, { getThoughtMedia } from '../utilities/getThoughtMediaUri';

/**
 * The display URL for a thought's image, requesting it first when the image is private.
 *
 * maps-service decides who may see a private image (the author may) and leaves the path out of
 * its answer for anyone else, so the result stays null for them.
 */
const useThoughtMediaUri = (thought: any, height?: number, width?: number): string | null => {
    const dispatch = useDispatch();
    const isAuthenticated = useSelector((state: any) => !!state.user?.isAuthenticated);
    const privateMediaUrls = useSelector((state: any) => state.content?.media);
    const media = getThoughtMedia(thought);
    const uri = getThoughtMediaUri(thought, height, width, privateMediaUrls);
    const missingPrivatePath = isAuthenticated && !uri && media?.type === Content.mediaTypes.USER_IMAGE_PRIVATE
        ? media.path
        : undefined;

    useEffect(() => {
        if (missingPrivatePath) {
            (dispatch(MapActions.fetchMedia(undefined as any, [{
                path: missingPrivatePath,
                type: Content.mediaTypes.USER_IMAGE_PRIVATE,
            }]) as any) as any).catch((err: any) => console.log(err));
        }
    }, [dispatch, missingPrivatePath]);

    return uri;
};

export default useThoughtMediaUri;

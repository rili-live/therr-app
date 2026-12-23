import React, { useEffect } from 'react';
import { ImageStyle, StyleProp } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { Content } from 'therr-js-utilities/constants';
import { MapActions } from 'therr-react/redux/actions';
import { Image } from '../BaseImage';
import { getUserContentUri } from '../../utilities/content';

interface IThoughtMedia {
    path: string;
    type: string;
}

interface IThoughtMediaImageProps {
    media: IThoughtMedia;
    style?: StyleProp<ImageStyle>;
}

/**
 * The image to show for a thought, if it has one this app can display.
 *
 * `media` is normalized to an array by `ThoughtsStore` on every read path; the `medias` fallback
 * covers a row shaped straight from the column. Only the first image renders, because the composer
 * attaches one.
 *
 * Picked by `Array.isArray` rather than by truthiness, matching the web `getThoughtMedia`. `media`
 * is the key the areas code uses for a path-keyed URL *object*, and that would throw on `.find`.
 */
export const getThoughtMedia = (thought: any): IThoughtMedia | undefined => {
    const list = [thought?.media, thought?.medias].find((candidate) => Array.isArray(candidate)) || [];

    return list.find((m) => m?.path
        && (m?.type === Content.mediaTypes.USER_IMAGE_PUBLIC || m?.type === Content.mediaTypes.USER_IMAGE_PRIVATE));
};

/**
 * A photo on a private post lives in the private bucket, so its URL has to come from the server.
 * maps-service decides who gets one (the author does) and leaves the path out for anyone else,
 * in which case nothing renders rather than a broken image.
 */
const PrivateThoughtImage = ({ media, style }: IThoughtMediaImageProps) => {
    const { path, type } = media;
    const dispatch = useDispatch<any>();
    const uri = useSelector((state: any) => state.content?.media?.[path]);

    useEffect(() => {
        if (!uri) {
            dispatch(MapActions.fetchMedia(undefined as any, [{ path, type }]))
                .catch((err) => console.log(err));
        }
    }, [dispatch, path, type, uri]);

    return uri ? <Image source={{ uri }} style={style} resizeMode="cover" /> : null;
};

const ThoughtMediaImage = ({ media, style }: IThoughtMediaImageProps) => (
    media.type === Content.mediaTypes.USER_IMAGE_PRIVATE
        ? <PrivateThoughtImage media={media} style={style} />
        : <Image source={{ uri: getUserContentUri(media) }} style={style} resizeMode="cover" />
);

export default ThoughtMediaImage;

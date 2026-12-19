import React, { useEffect, useState } from 'react';
import { Image, StyleSheet } from 'react-native';
import { HabitCheckinsService } from 'therr-react/services';

/**
 * The photo on a pact chat check-in card (#3160).
 *
 * The server decides what a viewer may see: a partner gets only photos the owner uploaded after
 * being told "Your pact partners will see this photo", and only once moderation passed them. So
 * an empty answer, a 403 or an offline fallback is ordinary, and the card keeps its
 * "Photo proof" marker in every case where no URL comes back.
 *
 * Proofs come with a server-built `url`, which a partner has to use: maps-service `fetchMedia`
 * does not resolve another user's private path. Loaded on mount, which in a FlatList means when
 * the card scrolls into view, and cached per check-in so scrolling back does not fetch again.
 */

// A check-in's resolved photo URL, or null when it has none this viewer can see.
const photoUrlCache = new Map<string, string | null>();

export const clearPactChatProofPhotoCache = () => photoUrlCache.clear();

const loadPhotoUrl = (checkinId: string): Promise<string | null | undefined> => HabitCheckinsService.getProofs(checkinId)
    .then((response: any) => {
        if (response?.isOfflineFallback) {
            // Not cached: try again once the device is back online.
            return undefined;
        }
        const proofs: { mediaType?: string; url?: string }[] = response?.data?.proofs || [];
        const photo = proofs.find((proof) => proof && proof.mediaType !== 'video' && !!proof.url);
        const url = photo?.url || null;
        photoUrlCache.set(checkinId, url);
        return url;
    })
    .catch(() => {
        // 403 for a viewer the server does not let in: nothing to show, and nothing will change.
        photoUrlCache.set(checkinId, null);
        return null;
    });

interface IPactChatProofPhotoProps {
    checkinId: string;
    accessibilityLabel: string;
    /** Called with true once the photo is showing, so the card can drop its text marker. */
    onLoaded?: (isShowing: boolean) => void;
}

const PactChatProofPhoto = ({ checkinId, accessibilityLabel, onLoaded }: IPactChatProofPhotoProps) => {
    const [url, setUrl] = useState<string | null | undefined>(() => photoUrlCache.get(checkinId));
    const [hasFailed, setHasFailed] = useState(false);

    useEffect(() => {
        if (photoUrlCache.has(checkinId)) {
            setUrl(photoUrlCache.get(checkinId));
            return undefined;
        }
        let isCancelled = false;
        loadPhotoUrl(checkinId).then((loaded) => {
            if (!isCancelled) {
                setUrl(loaded);
            }
        });
        return () => {
            isCancelled = true;
        };
    }, [checkinId]);

    const isShowing = !!url && !hasFailed;

    useEffect(() => {
        onLoaded?.(isShowing);
    }, [isShowing, onLoaded]);

    if (!isShowing) {
        return null;
    }

    return (
        <Image
            source={{ uri: url as string }}
            style={localStyles.photo}
            resizeMode="cover"
            accessibilityLabel={accessibilityLabel}
            onError={() => setHasFailed(true)}
        />
    );
};

const localStyles = StyleSheet.create({
    photo: {
        width: 180,
        height: 180,
        borderRadius: 12,
        marginTop: 8,
        alignSelf: 'center',
    },
});

export default PactChatProofPhoto;

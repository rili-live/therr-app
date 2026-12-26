import React, { useEffect, useRef, useState } from 'react';
import {
    AccessibilityInfo,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInputProps,
    View,
} from 'react-native';
import { UsersService } from 'therr-react/services';
import { MentionContext } from 'therr-react/services/UsersService';
import { Avatar } from '../BaseAvatar';
import { fontSizes, fontWeights } from '../../styles/text';
import { therrFontFamily } from '../../styles/font';
import { space } from '../../styles/layouts/spacing';
import { radius } from '../../styles/radii';
import { ITherrThemeColors } from '../../styles/themes';
import { getUserImageUri } from '../../utilities/content';
import {
    getActiveMention, IMentionPerson, insertMention, mergeSuggestions,
} from '../../utilities/mentionComposer';

const SEARCH_DELAY_MS = 200;
const ROW_HEIGHT = 48;
const AVATAR_SIZE = 32;
// The half row shows that the list goes on
const VISIBLE_ROWS = 3.5;

type MentionInputProps = Pick<TextInputProps, 'value' | 'onChangeText' | 'onSelectionChange' | 'selection'>;

interface IMentionComposerProps {
    /** Renders the text box. Spread the props on it: they replace `value` and `onChangeText`. */
    children: (inputProps: MentionInputProps) => React.ReactNode;
    /** Where the text is being written, which decides who can be suggested */
    context: MentionContext;
    /** The post being answered, the group, or the other person's user id. Not needed for a new post. */
    contextId?: string;
    /** Above for a box at the bottom of the screen, where the keyboard would cover anything below it */
    listPlacement?: 'above' | 'below';
    maxLength?: number;
    onChangeText: (text: string) => void;
    /** People already on this screen, offered even when their profile is private */
    people?: IMentionPerson[];
    theme: { colors: ITherrThemeColors };
    translate: Function;
    value: string;
}

const getFullName = ({ firstName, lastName }: IMentionPerson) => [firstName, lastName].filter(Boolean).join(' ');

/** Wraps a message box, and lists people to tag while the cursor is in an `@name`. */
const MentionComposer = ({
    children,
    context,
    contextId,
    listPlacement = 'above',
    maxLength,
    onChangeText,
    people = [],
    theme,
    translate,
    value,
}: IMentionComposerProps) => {
    const [cursor, setCursor] = useState<number>();
    // Set only to move the cursor after a pick. Holding on to `selection` would fight the person's own typing.
    // It counts only for the text it was made for: iOS reports no selection event after a pick, so sending
    // right away would otherwise leave a cursor beyond the end of the emptied box.
    const [forced, setForced] = useState<{ text: string; cursor: number }>();
    // Undefined until the server answers, and again when it fails: then there is no list
    const [suggestions, setSuggestions] = useState<IMentionPerson[]>();

    const mention = getActiveMention(value, Math.min(cursor ?? value.length, value.length));
    const query = mention?.query;

    useEffect(() => {
        if (query === undefined) {
            // Not at once: when the selection event comes before the text, the tag is gone for a moment
            const clearId = setTimeout(() => setSuggestions(undefined), SEARCH_DELAY_MS);

            return () => clearTimeout(clearId);
        }

        let isCurrent = true;
        const answer = (found?: IMentionPerson[]) => {
            if (isCurrent) {
                setSuggestions(found);
            }
        };
        const timeoutId = setTimeout(() => {
            UsersService.getMentionSuggestions({ context, contextId, query })
                // Offline, the interceptor answers with an empty object
                .then((response) => answer(response?.data?.suggestions))
                .catch(() => answer(undefined));
        }, SEARCH_DELAY_MS);

        return () => {
            isCurrent = false;
            clearTimeout(timeoutId);
        };
    }, [context, contextId, query]);

    const options = mention && suggestions
        ? mergeSuggestions(people, suggestions, mention.query)
            .filter(({ userName }) => insertMention(value, mention, userName, maxLength))
        : [];
    const isOpen = options.length > 0;

    const isAnnounced = useRef(false);
    useEffect(() => {
        if (!suggestions?.length) {
            isAnnounced.current = false;
        } else if (isOpen && !isAnnounced.current) {
            isAnnounced.current = true;
            AccessibilityInfo.announceForAccessibility(translate('components.mentionSuggestions.opened'));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, suggestions]);

    const handlePick = (userName: string) => {
        const inserted = mention && insertMention(value, mention, userName, maxLength);
        if (!inserted) {
            return;
        }
        setCursor(inserted.cursor);
        setForced(inserted);
        setSuggestions(undefined);
        onChangeText(inserted.text);
    };

    const inputProps: MentionInputProps = {
        value,
        onChangeText: (text) => {
            setForced(undefined);
            onChangeText(text);
        },
        onSelectionChange: ({ nativeEvent: { selection } }) => {
            setForced(undefined);
            setCursor(selection.end);
        },
        ...(forced?.text === value ? { selection: { start: forced.cursor, end: forced.cursor } } : {}),
    };

    const list = isOpen && (
        <View
            style={[
                localStyles.list,
                listPlacement === 'above' ? localStyles.listAbove : localStyles.listBelow,
                { backgroundColor: theme.colors.surfaceAlt, borderColor: theme.colors.accentDivider },
            ]}
        >
            <ScrollView
                // Without this the first tap only closes the keyboard
                keyboardShouldPersistTaps="always"
                nestedScrollEnabled
            >
                {options.map((person) => {
                    const fullName = getFullName(person);

                    return (
                        <Pressable
                            key={person.id}
                            accessibilityRole="button"
                            accessibilityLabel={translate('components.mentionSuggestions.tagPerson', {
                                name: fullName ? `${fullName}, ${person.userName}` : person.userName,
                            })}
                            onPress={() => handlePick(person.userName)}
                            style={localStyles.row}
                        >
                            <Avatar
                                title={person.userName.substring(0, 1).toUpperCase()}
                                source={{ uri: getUserImageUri({ details: person }, 100) }}
                                size={AVATAR_SIZE}
                            />
                            <View style={localStyles.names}>
                                <Text numberOfLines={1} style={[localStyles.userName, { color: theme.colors.onSurface }]}>
                                    {`@${person.userName}`}
                                </Text>
                                {!!fullName && (
                                    <Text numberOfLines={1} style={[localStyles.fullName, { color: theme.colors.onSurface }]}>
                                        {fullName}
                                    </Text>
                                )}
                            </View>
                        </Pressable>
                    );
                })}
            </ScrollView>
        </View>
    );

    return (
        <>
            {listPlacement === 'above' && list}
            {children(inputProps)}
            {listPlacement === 'below' && list}
        </>
    );
};

const localStyles = StyleSheet.create({
    list: {
        alignSelf: 'stretch',
        borderRadius: radius.md,
        borderWidth: 1,
        maxHeight: ROW_HEIGHT * VISIBLE_ROWS,
        overflow: 'hidden',
    },
    listAbove: {
        marginHorizontal: space.sm,
        marginBottom: space.xs,
    },
    listBelow: {
        marginTop: space.xs,
        marginBottom: space.sm,
    },
    row: {
        alignItems: 'center',
        flexDirection: 'row',
        minHeight: ROW_HEIGHT,
        paddingHorizontal: space.sm,
        paddingVertical: space.xs,
    },
    names: {
        flex: 1,
        marginLeft: space.sm,
    },
    userName: {
        fontFamily: therrFontFamily,
        fontSize: fontSizes.md,
        fontWeight: fontWeights.semibold,
    },
    fullName: {
        fontFamily: therrFontFamily,
        fontSize: fontSizes.sm,
    },
});

export default MentionComposer;

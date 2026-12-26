import React from 'react';
import { Text } from 'react-native';
import Autolink from 'react-native-autolink';
import { parseMentions } from 'therr-js-utilities/mentions';

interface IRichTextProps {
    text: string;
    linkStyle?: any;
    style?: any;
    onMentionPress?: (username: string) => void;
    /** Pass what the surrounding Pressable does: a tag or link takes the touch, so its own long-press never fires. */
    onLongPress?: () => void;
    numberOfLines?: number;
    selectable?: boolean;
}

const RichText: React.FC<IRichTextProps> = ({
    text,
    linkStyle,
    style,
    onMentionPress,
    onLongPress,
    numberOfLines,
    selectable,
}) => {
    if (!text) {
        return null;
    }

    const parts = parseMentions(text);

    const hasMentions = parts.some((p) => p.type === 'mention');

    if (!hasMentions) {
        return (
            <Autolink
                style={style}
                text={text}
                linkStyle={linkStyle}
                phone="sms"
                onLongPress={onLongPress ? () => onLongPress() : undefined}
                numberOfLines={numberOfLines}
                selectable={selectable}
            />
        );
    }

    return (
        <Text style={style} numberOfLines={numberOfLines} selectable={selectable}>
            {parts.map((part, index) => {
                if (part.type === 'mention') {
                    return (
                        <Text
                            key={index}
                            style={onMentionPress ? linkStyle : undefined}
                            onPress={onMentionPress ? () => onMentionPress(part.value) : undefined}
                            onLongPress={onLongPress}
                        >
                            @{part.value}
                        </Text>
                    );
                }

                return (
                    <Autolink
                        key={index}
                        text={part.value}
                        linkStyle={linkStyle}
                        phone="sms"
                        onLongPress={onLongPress ? () => onLongPress() : undefined}
                        selectable={selectable}
                    />
                );
            })}
        </Text>
    );
};

export default RichText;

import { it, describe, expect } from '@jest/globals';
import { youtubeLinkRegex } from '../../main/constants';

jest.mock('@notifee/react-native', () => ({ __esModule: true, default: {}, AndroidImportance: {} }));

const getId = (text: string) => text.match(youtubeLinkRegex)?.[1];

describe('youtubeLinkRegex', () => {
    it.each([
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'look: https://youtu.be/dQw4w9WgXcQ nice',
        'youtube.com/watch?v=dQw4w9WgXcQ&t=10',
    ])('finds the video id in %s', (text) => {
        expect(getId(text)).toBe('dQw4w9WgXcQ');
    });

    // Regression: the preview player was started with the first character typed and never recovered.
    it('ignores a half-typed id', () => {
        expect(getId('https://www.youtube.com/watch?v=dQw4')).toBeUndefined();
    });
});

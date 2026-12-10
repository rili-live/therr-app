import React from 'react';
import { Keyboard } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { it, describe, expect } from '@jest/globals';
import BaseActionSheet from '../../main/components/ActionSheet/BaseActionSheet';

jest.mock('react-native-actions-sheet', () => ({ __esModule: true, default: 'ActionSheet' }));

describe('BaseActionSheet', () => {
    // Regression: on iOS a sheet opened while a form field was focused rendered behind the keyboard.
    it('closes the keyboard when a sheet opens', () => {
        const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});

        act(() => { renderer.create(<BaseActionSheet />); });

        expect(dismiss).toHaveBeenCalledTimes(1);
        dismiss.mockRestore();
    });
});

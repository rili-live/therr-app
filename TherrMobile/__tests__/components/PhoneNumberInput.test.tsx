import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { describe, it, expect } from '@jest/globals';
import PhoneNumberInput from '../../main/components/Input/PhoneNumberInput';

jest.mock('react-native-country-picker-modal', () => 'CountryPicker');

// A stand-in for react-native-phone-input that keeps the one behavior the crash depends on: the
// library reports every keystroke from a setState *callback*, i.e. during the commit's layout phase.
const mockPhoneInputs: any[] = [];
jest.mock('react-native-phone-input', () => {
    const MockReact = require('react');

    class MockPhoneInput extends MockReact.Component<any, { value: string }> {
        constructor(props) {
            super(props);
            this.state = { value: '+1' };
            mockPhoneInputs.push(this);
        }

        type = (text: string) => {
            const value = `+${text.replace(/[^0-9]/g, '')}`;
            this.setState({ value }, () => this.props.onChangePhoneNumber?.(value, 'us'));
        };

        getValue() {
            return this.state.value;
        }

        isValidNumber() {
            return this.state.value.length >= 12;
        }

        selectCountry() {}

        render() {
            return null;
        }
    }

    return { __esModule: true, default: MockPhoneInput };
});

const props = {
    translate: (key: string) => key,
    theme: { colors: {} as any, styles: {} },
    themeForms: { colors: {} as any, styles: {} },
};

// Re-renders PhoneNumberInput on demand, the way CreateProfilePhoneVerify does when its own state
// or props change.
class Parent extends React.Component<{ onChangeText: (value: string, isValid: boolean) => any }, { tick: number }> {
    state = { tick: 0 };

    rerender = () => this.setState(({ tick }) => ({ tick: tick + 1 }));

    render() {
        return <PhoneNumberInput {...props} onChangeText={this.props.onChangeText} />;
    }
}

describe('PhoneNumberInput', () => {
    it('reports a keystroke that commits together with a re-render of the input', () => {
        const onChangeText = jest.fn();
        const parentRef = React.createRef<Parent>();

        act(() => {
            renderer.create(<Parent ref={parentRef} onChangeText={onChangeText} />);
        });
        const phoneInput = mockPhoneInputs[mockPhoneInputs.length - 1];

        // Both updates land in one commit. With an inline ref, React detached it (null) in the
        // mutation phase and re-attached it only after PhoneInput's setState callback had run, so
        // onPhoneInputChange threw "Cannot read property 'getValue' of null".
        expect(() => {
            act(() => {
                parentRef.current!.rerender();
                phoneInput.type('5551234567');
            });
        }).not.toThrow();

        expect(onChangeText).toHaveBeenCalledWith('+5551234567', false);
    });
});

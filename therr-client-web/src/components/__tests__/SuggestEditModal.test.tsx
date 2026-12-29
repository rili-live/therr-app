/**
 * @jest-environment jsdom
 */
import * as React from 'react';
import { mount, ReactWrapper } from 'enzyme';
import { act } from 'react-dom/test-utils';
import { MantineProvider } from '@mantine/core';
import { MapsService } from 'therr-react/services';
import SpaceStatusNotice from '../SpaceStatusNotice';
import SuggestEditModal from '../SuggestEditModal';

jest.mock('therr-react/services', () => ({
    MapsService: { submitSpaceCorrection: jest.fn() },
}));

const submitSpaceCorrection = MapsService.submitSpaceCorrection as unknown as jest.Mock;
const PREFIX = 'pages.viewSpace.suggestEdit';

const mountModal = (props: any = {}) => mount(
    <MantineProvider env="test">
        <SuggestEditModal
            opened
            onClose={jest.fn()}
            spaceId="space-1"
            initialField="businessStatus"
            translate={(key: string) => key}
            {...props}
        />
    </MantineProvider>,
);

const statusValues = (wrapper: ReactWrapper) => wrapper.find('input[type="radio"]').map((input) => input.prop('value'));

const submitButton = (wrapper: ReactWrapper) => wrapper.find('button')
    .filterWhere((button) => button.text() === `${PREFIX}.submit`);

describe('SuggestEditModal - business status', () => {
    beforeEach(() => {
        submitSpaceCorrection.mockReset();
    });

    it('offers only the statuses that would change the space', () => {
        expect(statusValues(mountModal())).toEqual(['closed', 'outdated']);
        expect(statusValues(mountModal({ currentStatus: 'closed' }))).toEqual(['open', 'outdated']);
    });

    it('submits the chosen status and tells the page when it was applied', async () => {
        submitSpaceCorrection.mockResolvedValue({
            data: {
                status: 'applied', agreementCount: 3, threshold: 3, isOwnerClaimed: false,
            },
        });
        const onApplied = jest.fn();
        const wrapper = mountModal({ onApplied });
        expect(submitButton(wrapper).prop('disabled')).toBe(true);

        wrapper.find('input[value="closed"]').simulate('change', { currentTarget: { value: 'closed' } });
        wrapper.update();
        await act(async () => {
            submitButton(wrapper).simulate('click');
        });

        expect(submitSpaceCorrection.mock.calls[0].slice(0, 2)).toEqual([
            'space-1', { fieldName: 'businessStatus', value: 'closed' },
        ]);
        expect(onApplied).toHaveBeenCalledTimes(1);
    });
});

describe('SpaceStatusNotice', () => {
    const mountNotice = (businessStatus?: string | null) => mount(
        <MantineProvider env="test">
            <SpaceStatusNotice businessStatus={businessStatus} onReportWrong={jest.fn()} translate={(key: string) => key} />
        </MantineProvider>,
    ).text();

    it('appears only for a closed or outdated space', () => {
        expect(mountNotice('closed')).toContain('statusNotice.closed.title');
        expect(mountNotice('outdated')).toContain('statusNotice.outdated.title');
        expect(mountNotice('open')).not.toContain('statusNotice');
        expect(mountNotice(null)).not.toContain('statusNotice');
    });
});

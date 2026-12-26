import {
    it, describe, expect, beforeEach, jest,
} from '@jest/globals';

jest.mock('react-native-blob-util', () => ({ __esModule: true, default: { fetch: jest.fn(), wrap: (path: string) => path } }));
jest.mock('../../main/utilities/content', () => ({ signImageUrl: jest.fn() }));

import RNFB from 'react-native-blob-util';
import { signImageUrl } from '../../main/utilities/content';
import uploadCheckinProofImage from '../../main/utilities/checkinProofUpload';

/**
 * A check-in used to be saved with a broken photo when storage refused the upload (#3767): the
 * upload library resolves on a 403 too.
 */
const image = { path: '/tmp/proof.jpg', mime: 'image/jpeg', size: 10 };
const answer = (status: number) => (RNFB.fetch as any).mockReturnValue(Promise.resolve({ info: () => ({ status }) }));

beforeEach(() => {
    (RNFB.fetch as any).mockReset();
    (signImageUrl as any).mockReset();
    (signImageUrl as any).mockReturnValue(Promise.resolve({ data: { url: ['https://bucket'], path: 'me/proof.jpg' } }));
});

describe('uploading a check-in photo', () => {
    it('gives the check-in the stored path, from the private bucket', async () => {
        answer(200);

        await expect(uploadCheckinProofImage('goal', image)).resolves.toEqual({
            path: 'me/proof.jpg', type: 'image', fileSizeBytes: 10,
        });
        expect(signImageUrl).toHaveBeenCalledWith(false, {
            action: 'write', filename: expect.stringMatching(/^content\/habits_proof_goal_\d+\.jpg$/),
        });
    });

    it('fails when storage refuses the photo', async () => {
        answer(403);

        await expect(uploadCheckinProofImage('goal', image)).rejects.toMatchObject({ status: 403 });
    });

    it('fails offline, when there is no address to upload to', async () => {
        (signImageUrl as any).mockReturnValue(Promise.resolve({ data: {} }));

        await expect(uploadCheckinProofImage('goal', image)).rejects.toBeTruthy();
        expect(RNFB.fetch).not.toHaveBeenCalled();
    });
});

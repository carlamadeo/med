import {describe, expect, it} from 'vitest';
import {environmentKey} from '../src/core/environment';

describe('environmentKey', () => {
    it('preserves existing production data names', () => {
        expect(environmentKey('mis-estudios', false)).toBe('mis-estudios');
    });

    it('keeps staging data separate from production data', () => {
        expect(environmentKey('mis-estudios', true)).toBe('staging:mis-estudios');
    });
});

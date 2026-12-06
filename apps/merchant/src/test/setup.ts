import { setLocale } from '@ubay/shared';
import { beforeEach } from 'vitest';
import * as matchers from '@testing-library/jest-dom/matchers';
import { cleanup } from '@testing-library/react';
import { afterEach, expect } from 'vitest';

// Register explicitly against this package's vitest (the hoisted root vitest may differ).
expect.extend(matchers);
afterEach(() => cleanup());

// Existing screen assertions explicitly exercise the English locale.
beforeEach(() => setLocale('en'));

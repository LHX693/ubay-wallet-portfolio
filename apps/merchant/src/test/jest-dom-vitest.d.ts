/**
 * jest-dom 6.x augments `vitest`'s `Assertion<T>`, but vitest 5 declares `Assertion<R, T>`.
 * The type parameters differ, so jest-dom's merge is silently dropped. This restores the matcher types
 * (toBeInTheDocument, toHaveTextContent, ...) for vitest 5. Runtime registration is in ./setup.ts.
 */
import 'vitest';
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers';

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Assertion<R, T> extends TestingLibraryMatchers<unknown, R> {}
}

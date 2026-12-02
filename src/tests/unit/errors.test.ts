import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError, errorToNotice, isInternetUnavailable } from '../../core/errors.js';

test('network failures are treated as internet-unavailable', () => {
  assert.equal(isInternetUnavailable(new AppError('Could not reach GitHub.', 'network')), true);
  assert.equal(isInternetUnavailable(new AppError('Rate limited.', 'http', 429)), false);
  assert.equal(isInternetUnavailable(new AppError('Timed out.', 'timeout')), false);
  assert.equal(isInternetUnavailable(new AppError('Invalid reference.', 'validation')), false);
  assert.equal(isInternetUnavailable(new Error('plain error')), false);
});

test('error notices preserve the underlying message', () => {
  assert.equal(errorToNotice(new AppError('Rate limited by provider.', 'http', 429)), 'ERROR: Rate limited by provider.');
  assert.equal(errorToNotice(new Error('boom')), 'ERROR: boom');
});

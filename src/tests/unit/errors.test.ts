import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError, errorToNotice, isInternetUnavailable, providerRecoveryMessage, withProviderRecoveryHint } from '../../core/errors.js';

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

test('provider recovery messages suggest offline databases and switching providers', () => {
  const message = providerRecoveryMessage('Rate limited by GitHub (https://example.com).');
  assert.match(message, /^Rate limited by GitHub/u);
  assert.match(message, /choose an offline database/iu);
  assert.match(message, /switch provider/iu);
  assert.equal(providerRecoveryMessage(message), message);
});

test('provider recovery hints preserve error details and skip user validation errors', () => {
  const original = new AppError('HTTP Code 403 from GitHub.', 'http', 403);
  original.responseBody = 'rate limited';
  const hinted = withProviderRecoveryHint(original);
  assert.notEqual(hinted, original);
  assert.equal(hinted.kind, 'http');
  assert.equal(hinted.status, 403);
  assert.equal(hinted.responseBody, 'rate limited');
  assert.match(hinted.userMessage, /choose an offline database/iu);
  const validation = new AppError('Invalid reference.', 'validation');
  assert.equal(withProviderRecoveryHint(validation), validation);
});

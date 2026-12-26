import assert from 'node:assert/strict';
import test from 'node:test';
import { secureAddress } from '../public/js/address.mjs';

test('a page that arrives unencrypted from elsewhere moves to the same address on https', () => {
  assert.equal(secureAddress('http://aeon.example/?theme=dark#/tasks/tsk_1?tab=log'), 'https://aeon.example/?theme=dark#/tasks/tsk_1?tab=log');
  for (const lookalike of ['http://localhost.example/', 'http://127.0.0.1.example/']) assert.match(secureAddress(lookalike), /^https:/);
});

test('an encrypted page and the admin\'s own computer stay where they are', () => {
  for (const href of ['https://aeon.example/', 'http://localhost:8800/', 'http://127.0.0.1:8800/#/settings', 'http://[::1]:8800/']) assert.equal(secureAddress(href), null, href);
});

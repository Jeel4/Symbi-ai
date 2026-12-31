// Runs before every test file (Create React App loads this automatically).
import '@testing-library/jest-dom';
import { TextEncoder, TextDecoder } from 'util';

// The router needs these, and the test browser (jsdom) does not provide them.
if (!global.TextEncoder) global.TextEncoder = TextEncoder;
if (!global.TextDecoder) global.TextDecoder = TextDecoder;

// jsdom has no layout, so these browser features have to be stubbed.
window.HTMLElement.prototype.scrollIntoView = () => {};

// Screen width: tests are "desktop" unless they call setMobile(true).
let mobile = false;
export function setMobile(value) { mobile = value; }
// A plain function, not jest.fn(): Create React App resets every jest.fn()
// between tests, which would wipe this out.
window.matchMedia = query => ({
  matches: mobile,
  media: query,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});

beforeEach(() => {
  mobile = false;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

// Let any request a test left in flight finish inside React's test wrapper,
// so its state update is not reported as happening "outside act(...)".
afterEach(async () => {
  const { act } = require('@testing-library/react');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
});

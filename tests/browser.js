/* Launches Chromium for the UI suites. Cloud sessions ship their own Chromium, whose build changes with the
   machine image and not with our pinned Playwright, so use it when it is there; elsewhere (CI, a laptop) use
   the one `npx playwright install chromium` fetched. */
const fs = require('fs');
const { chromium } = require('playwright');
const BUNDLED = '/opt/pw-browsers/chromium';
/* The device most admins hold: an 11-inch iPad on its side, touch only (iPad Air 11; the iPad Pro 11 is 14 px larger each way).
   Chromium's touch emulation, not Safari: a real iPad still has to be tried by hand (docs/UAT.md). */
exports.IPAD = { viewport: { width: 1180, height: 820 }, isMobile: true, hasTouch: true };
exports.PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
exports.launch = () => chromium.launch(fs.existsSync(BUNDLED) ? { executablePath: BUNDLED } : {});

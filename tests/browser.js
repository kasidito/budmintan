/* Launches Chromium for the UI suites. Cloud sessions ship their own Chromium, whose build changes with the
   machine image and not with our pinned Playwright, so use it when it is there; elsewhere (CI, a laptop) use
   the one `npx playwright install chromium` fetched. */
const fs = require('fs');
const { chromium } = require('playwright');
const BUNDLED = '/opt/pw-browsers/chromium';
exports.launch = () => chromium.launch(fs.existsSync(BUNDLED) ? { executablePath: BUNDLED } : {});

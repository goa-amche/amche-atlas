/**
 * The Shoelace components this app actually uses, imported explicitly.
 *
 * Previously every page pulled Shoelace's autoloader (or its full entry) from
 * jsdelivr, which watches the DOM and fetches a chunk per component on
 * demand. That cost ~220 requests on index.html alone, each a separate
 * round trip to a third-party CDN on the critical path.
 *
 * Importing the components we use lets Vite bundle them into the page's own
 * chunk: no autoloader, no per-component round trips, and no runtime
 * dependency on jsdelivr being reachable.
 *
 * When adding a `<sl-*>` element anywhere, add its import here or the element
 * will silently render as an unstyled unknown tag. The list is checked by
 * js/tests/shoelace-components.test.js, which scans the source for `<sl-*>`
 * usage and fails if something is missing.
 */

import '@shoelace-style/shoelace/dist/components/button/button.js';
import '@shoelace-style/shoelace/dist/components/color-picker/color-picker.js';
import '@shoelace-style/shoelace/dist/components/details/details.js';
import '@shoelace-style/shoelace/dist/components/dialog/dialog.js';
import '@shoelace-style/shoelace/dist/components/divider/divider.js';
import '@shoelace-style/shoelace/dist/components/drawer/drawer.js';
import '@shoelace-style/shoelace/dist/components/dropdown/dropdown.js';
import '@shoelace-style/shoelace/dist/components/icon/icon.js';
import '@shoelace-style/shoelace/dist/components/icon-button/icon-button.js';
import '@shoelace-style/shoelace/dist/components/input/input.js';
import '@shoelace-style/shoelace/dist/components/menu/menu.js';
import '@shoelace-style/shoelace/dist/components/menu-item/menu-item.js';
import '@shoelace-style/shoelace/dist/components/option/option.js';
import '@shoelace-style/shoelace/dist/components/progress-bar/progress-bar.js';
import '@shoelace-style/shoelace/dist/components/qr-code/qr-code.js';
import '@shoelace-style/shoelace/dist/components/select/select.js';
import '@shoelace-style/shoelace/dist/components/spinner/spinner.js';
import '@shoelace-style/shoelace/dist/components/switch/switch.js';
import '@shoelace-style/shoelace/dist/components/textarea/textarea.js';
import '@shoelace-style/shoelace/dist/components/tooltip/tooltip.js';

import { setBasePath } from '@shoelace-style/shoelace/dist/utilities/base-path.js';

/**
 * `<sl-icon>` resolves a name to `{basePath}/assets/icons/{name}.svg` at
 * runtime, so the icon set stays a fetch rather than part of the bundle.
 * Point it at the copy vite-plugin-static-copy places in the build (see
 * vite.config.mjs) instead of jsdelivr.
 *
 * Resolved from this module's own URL rather than from the document's path.
 * The build sets `base: './'` so one artifact serves both the domain root
 * (amche.in/) and a subpath (amche.in/dev/), and pages live at several
 * depths (index.html, bus/index.html). Deriving the path from the document
 * would need the depth and would silently resolve outside the deployment
 * under /dev/; the script URL is correct in every case because the bundled
 * chunk and the copied icons keep a fixed relative position.
 */
setBasePath(new URL('../shoelace', import.meta.url).href);

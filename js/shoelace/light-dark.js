/**
 * Shoelace with both themes, matching map-export.html, which loaded the light
 * and dark stylesheets together. light.css defines the tokens on :root and
 * dark.css overrides them under .sl-theme-dark, so loading both keeps the
 * page switchable rather than pinned to one theme.
 */
import '@shoelace-style/shoelace/dist/themes/light.css';
import '@shoelace-style/shoelace/dist/themes/dark.css';
import './components.js';

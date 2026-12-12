/** Demo-shell version — always the `ozo/1.0` package version, never a hardcoded patch. */
import pkg from '../package.json';

export const OZO_VERSION = pkg.version;
export const OZO_SHELL_TITLE = `ozo ${pkg.version} · demo shell`;

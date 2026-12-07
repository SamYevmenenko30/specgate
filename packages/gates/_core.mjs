/**
 * _core.mjs — the ONE place the gates reach into the core directory.
 *
 * NOTHING IN THIS REPOSITORY IS IMPORTED BY PACKAGE NAME, and that is the whole
 * reason it runs anywhere. A bare specifier like `@specgate/core` resolves
 * through `node_modules`, which means an install — measured: before this hop
 * existed, a copy of this repository without `node_modules` could not run a
 * single gate (`ERR_MODULE_NOT_FOUND`). Relative paths need no install, no
 * lockfile, no workspace and no particular package manager, so `npx specgate`,
 * a vendored copy and a git checkout all behave the same.
 *
 * One hop in one named file rather than a relative path scattered through four
 * gates: the boundary between `core` and `gates` stays visible and auditable,
 * and there is exactly one line to change if core moves. A probe asserts the
 * no-install property so it cannot rot back.
 */
export * from '../core/index.mjs';

# 11 · Voxel DDA march (folof)

Compute twin of `ozo/modules/folof/voxel.ts`: each pixel orthographically marches a height-field grid (24/40/64 step quality modes in product).

Production is already a **WebGL fragment** path. This bench A-Bs a WGSL compute port and stresses divergent loops.

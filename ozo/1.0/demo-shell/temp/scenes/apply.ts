/**
 * TEMP — payload passed from scene cards into demo-shell host panels.
 * token changes force re-apply when the same scene is picked again.
 */
export interface SceneApply {
  token: number;
  preset?: string;
  params?: Readonly<Record<string, number>>;
  /** INSERTS id, or '' to clear. Undefined = leave insert alone. */
  insert?: string;
}

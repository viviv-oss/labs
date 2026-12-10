/**
 * TEMP — murum-style scene cards for the demo-shell. Not product UI.
 */
import { SCENES, type DemoScene } from './defs';

export function ScenesPanel({
  activeId,
  onPick,
}: {
  activeId: string | null;
  onPick: (scene: DemoScene) => void;
}) {
  return (
    <section className="panel temp-scenes" data-temp="scenes">
      <header className="panel-head">
        <h2>TEMP scenes</h2>
        <p className="blurb">
          Throwaway cards: pick a look → opens that engine tab and applies preset/params (and optional insert).
          Not a Session grid; not murum. Lives under <code>demo-shell/temp/scenes</code>.
        </p>
      </header>
      <div className="scene-cards" aria-label="TEMP scenes">
        {SCENES.map((s) => (
          <button
            key={s.id}
            type="button"
            className={s.id === activeId ? 'scene-card on' : 'scene-card'}
            aria-pressed={s.id === activeId}
            onClick={() => onPick(s)}
          >
            <span className="scene-card-n">{s.name}</span>
            <span className="scene-card-e">{s.engine}</span>
            <span className="scene-card-l">{s.line}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

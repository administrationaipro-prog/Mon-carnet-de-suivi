import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../state';

/**
 * « ✓ Enregistré — Annuler » : remplace la fenêtre « Êtes-vous sûr ? ».
 * Le bandeau reste 8 secondes ; « Annuler » appelle la fonction fournie (suppression, retour en arrière).
 */
type Item = { title: string; sub?: string; undo?: () => Promise<void> | void; id: number };
const Ctx = createContext<(i: Omit<Item, 'id'>) => void>(() => {});
export const UNDO_MS = 8000;
export const useUndo = () => useContext(Ctx);

export function UndoProvider({ children }: { children: ReactNode }) {
  const { t } = useApp();
  const [item, setItem] = useState<Item | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((i: Omit<Item, 'id'>) => { setItem({ ...i, id: Date.now() }); setState('idle'); }, []);
  useEffect(() => {
    if (!item) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setItem(null), state === 'idle' ? UNDO_MS : 2500);
    return () => window.clearTimeout(timer.current);
  }, [item, state]);
  const run = async () => {
    if (!item?.undo || state !== 'idle') return;
    setState('busy');
    try { await item.undo(); setState('done'); } catch { setState('error'); }
  };
  return <Ctx.Provider value={show}>
    {children}
    {item && <div className="undo-toast" role="status" aria-live="polite" key={item.id}>
      <span className="ic" aria-hidden>{state === 'done' ? '↶' : state === 'error' ? '⚠' : '✓'}</span>
      <span className="tx"><b>{state === 'done' ? t('undo_done') : state === 'error' ? t('undo_failed') : item.title}</b>{item.sub && <small>{item.sub}</small>}</span>
      {item.undo && state !== 'done' && state !== 'error' && <button type="button" className="undo-btn" disabled={state === 'busy'} onClick={run}>↶ {t('undo')}</button>}
      <button type="button" className="undo-x" aria-label={t('close')} onClick={() => setItem(null)}>×</button>
      {state === 'idle' && <i className="bar" style={{ animationDuration: `${UNDO_MS}ms` }} />}
    </div>}
  </Ctx.Provider>;
}

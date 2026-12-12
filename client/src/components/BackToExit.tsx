import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useApp } from '../state';

/**
 * Application installée : sur l'accueil, « retour » affiche « Appuyez encore une fois pour quitter »,
 * et un deuxième appui ferme l'application, au lieu de repasser par toutes les pages déjà vues.
 *
 * Principe : une entrée « garde » est ajoutée à l'historique au-dessus de l'accueil. Le premier retour
 * la consomme ; on saute alors à la toute première entrée de l'historique (remise sur l'accueil), si
 * bien que le second retour sort de l'application. Sans second appui dans les 2,5 s, la garde est remise.
 * Les entrées gardent un numéro « idx » cohérent avec celui du routeur (position réelle dans l'historique).
 */
let pending = false, jumping = false, timer: number | undefined;

const isStandalone = () => {
  try {
    if (localStorage.getItem('carnet.force_standalone') === '1') return true; // tests de bout en bout
    return window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
  } catch { return false; }
};
const state = () => (window.history.state ?? {}) as { idx?: number; exitGuard?: boolean };
function arm() {
  if (pending) return;
  const s = state();
  if (!s.exitGuard) window.history.pushState({ ...s, idx: (s.idx ?? 0) + 1, exitGuard: true }, '');
}

export function BackToExit() {
  const { pathname } = useLocation();
  const navType = useNavigationType();
  const nav = useNavigate();
  const { t } = useApp();
  const [toast, setToast] = useState(false);
  const on = isStandalone();

  useEffect(() => {
    if (!on) return;
    if (navType === 'PUSH' && pending) { pending = false; window.clearTimeout(timer); setToast(false); }
    if (pathname === '/') arm();
  }, [on, pathname, navType]);

  useEffect(() => {
    if (!on) return;
    const onPop = () => {
      const s = state();
      if (jumping) { jumping = false; if (window.location.pathname !== '/') nav('/', { replace: true }); return; }
      if (pending || s.exitGuard || window.location.pathname !== '/') return;
      // Retour depuis la garde de l'accueil
      pending = true; setToast(true);
      const k = s.idx ?? 0;
      if (k > 0) { jumping = true; window.history.go(-k); }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { pending = false; setToast(false); if (window.location.pathname === '/') arm(); }, 2500);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [on, nav]);

  return toast ? <div className="exit-toast" role="status">{t('exit_again')}</div> : null;
}

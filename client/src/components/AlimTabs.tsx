import { NavLink } from 'react-router-dom';
import { useApp } from '../state';
import { useLoad } from './ui';
import { Icon } from './Icon';

/** En-tête commun de la rubrique Alimentation : Rations | Stock | Boutique (les URL /feeding, /stock, /boutique restent valables). */
export function AlimTabs({ action, alerts: known }: { action?: React.ReactNode; alerts?: number }) {
  const { t, farm } = useApp();
  const vet = farm?.role === 'vet';
  // le Stock fournit son propre compte (à jour après chaque saisie) ; ailleurs, chargement léger
  const stock = useLoad<any[]>(farm && !vet && known === undefined ? `/farms/${farm.id}/stock` : null);
  const alerts = known ?? (stock.data ?? []).filter((i) => i.estimate?.status === 'order' || i.estimate?.status === 'empty').length;
  const tab = (to: string, k: string, badge?: number) => (
    <NavLink to={to} replace className={({ isActive }) => (isActive ? 'on' : '')}>
      {t(k)}{badge ? <span className="al-badge" aria-label={t('al_badge', { n: badge })}>{badge}</span> : null}
    </NavLink>
  );
  return (
    <div className="al-head">
      <div className="row between wrap" style={{ gap: '.5rem' }}>
        <h1><Icon name="wheat" size={26} />{t('nav_feeding')}</h1>
        {action}
      </div>
      {!vet && (
        <nav className="al-tabs" aria-label={`${t('al_rations')} · ${t('al_stock')} · ${t('al_shop')}`}>
          {tab('/feeding', 'al_rations')}
          {tab('/stock', 'al_stock', alerts)}
          {tab('/boutique', 'al_shop')}
        </nav>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state';
import { Notice } from '../components/ui';
import html from '../guide/content.html?raw';

/**
 * Guide d'utilisation illustré : contenu statique (rédigé dans le dépôt, pas de donnée utilisateur),
 * captures d'une exploitation de démonstration fictive servies depuis /guide/.
 */
export function Guide() {
  const { t, lang } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<string | null>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    // Maquettes de téléphone avec repères numérotés
    root.querySelectorAll<HTMLElement>('.phone').forEach((ph) => {
      if (ph.querySelector('.scr')) return;
      let pins: [number, number][] = [];
      try { pins = JSON.parse(ph.dataset.pins || '[]'); } catch { /* repères absents */ }
      const scr = document.createElement('div'); scr.className = 'scr';
      const img = document.createElement('img'); img.src = ph.dataset.img ?? ''; img.loading = 'lazy'; img.alt = t('gd_shot');
      scr.appendChild(img);
      pins.forEach((p, i) => {
        const s = document.createElement('span'); s.className = 'pin'; s.textContent = String(i + 1);
        s.style.left = `${p[0]}%`; s.style.top = `${p[1]}%`; scr.appendChild(s);
      });
      ph.appendChild(scr);
      ph.setAttribute('role', 'button'); ph.tabIndex = 0; ph.setAttribute('aria-label', t('gd_zoom'));
      const open = () => setZoom(ph.dataset.img ?? null);
      ph.addEventListener('click', open);
      ph.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
    // Légende ↔ repère
    root.querySelectorAll<HTMLElement>('.screen').forEach((sc) => {
      const pins = sc.querySelectorAll('.pin');
      sc.querySelectorAll('ol.legend li').forEach((li, i) => {
        const on = (v: boolean) => { li.classList.toggle('hl', v); pins[i]?.classList.toggle('hl', v); };
        li.addEventListener('mouseenter', () => on(true));
        li.addEventListener('mouseleave', () => on(false));
        li.addEventListener('click', () => { const v = !li.classList.contains('hl'); sc.querySelectorAll('.hl').forEach((x) => x.classList.remove('hl')); on(v); });
      });
    });
    // Sommaire des chapitres
    const toc = root.querySelector('#gd-toc');
    const chaps = Array.from(root.querySelectorAll<HTMLElement>('.chap'));
    if (toc && !toc.childElementCount) {
      chaps.forEach((c, i) => {
        const a = document.createElement('a'); a.href = `#${c.id}`; a.textContent = `${i + 1}. ${c.dataset.title}`;
        a.addEventListener('click', (e) => { e.preventDefault(); c.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
        toc.appendChild(a);
      });
    }
    // Liens internes « chapitre n » éventuels
    root.querySelectorAll<HTMLAnchorElement>('main a[href^="#"], .chap a[href^="#"]').forEach((a) => {
      a.addEventListener('click', (e) => { const el = root.querySelector(a.getAttribute('href')!); if (el) { e.preventDefault(); el.scrollIntoView({ behavior: 'smooth' }); } });
    });
    const links = toc ? Array.from(toc.querySelectorAll<HTMLAnchorElement>('a')) : [];
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => {
        if (!e.isIntersecting) return;
        const idx = chaps.indexOf(e.target as HTMLElement);
        links.forEach((l, j) => l.classList.toggle('on', j === idx));
        const l = links[idx]; if (l && toc) (toc as HTMLElement).scrollTo({ left: l.offsetLeft - 16, behavior: 'smooth' });
      });
    }, { rootMargin: '-40% 0px -55% 0px' });
    chaps.forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, [t]);

  useEffect(() => {
    if (!zoom) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [zoom]);

  return (
    <div className="guide">
      {lang !== 'fr' && <Notice>{t('gd_fr_only')}</Notice>}
      <div ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
      {zoom && (
        <div className="gd-lb" role="dialog" aria-modal="true" aria-label={t('gd_zoom')} onClick={() => setZoom(null)}>
          <img src={zoom} alt={t('gd_shot')} />
        </div>
      )}
    </div>
  );
}

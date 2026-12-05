// Logo « boucle d’identification » : aubergine #3B0A35, crème #FBF0E2, éclat orange #E8741E.
// Les tracés sont aussi dans public/icon.svg (icône) ; la police du nom est Nunito (libre de droits).
import { useId } from 'react';

const Head = () => (<g>
  <path d="M20 330 C0 290 12 240 55 214 C76 158 112 110 162 97 C202 87 232 100 250 119 C287 141 316 176 336 206 C343 219 341 233 333 241 C325 255 306 263 286 259 C266 263 241 253 226 251 C206 253 191 264 186 287 C183 307 186 320 180 330 Z" fill="#FBF0E2"/>
  <path d="M130 138 C100 174 87 214 91 250 C94 274 111 283 124 272 C142 257 151 226 149 190 C148 168 142 150 130 138 Z" fill="#FBF0E2" stroke="#3B0A35" strokeWidth="7" strokeLinejoin="round"/>
  <path d="M131 196 C124 222 114 242 112 260 C126 251 137 232 137 210 Z" fill="#E8741E"/>
  <path d="M212 140 Q226 128 242 141" fill="none" stroke="#3B0A35" strokeWidth="7" strokeLinecap="round"/>
  <path d="M312 206 Q322 210 327 219" fill="none" stroke="#3B0A35" strokeWidth="6" strokeLinecap="round"/>
  <path d="M276 244 Q298 252 322 243" fill="none" stroke="#3B0A35" strokeWidth="6" strokeLinecap="round"/>
</g>);

/** Icône seule (boucle + tête de mouton), fond crème arrondi. */
export function BrandIcon({ size = 40, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 640 640" role="img" aria-label="Carnet de suivi">
      <rect width="640" height="640" rx="146" fill="#FBF0E2" />
      <defs><clipPath id={`ci${id}`}><path d="M150 210 L232 178 C256 169 262 152 262 128 L262 108 C262 70 288 52 320 52 C352 52 378 70 378 108 L378 128 C378 152 384 169 408 178 L490 210 C528 224 548 252 548 290 L548 520 C548 556 524 580 488 580 L152 580 C116 580 92 556 92 520 L92 290 C92 252 112 224 150 210 Z" /></clipPath></defs>
      <path d="M150 210 L232 178 C256 169 262 152 262 128 L262 108 C262 70 288 52 320 52 C352 52 378 70 378 108 L378 128 C378 152 384 169 408 178 L490 210 C528 224 548 252 548 290 L548 520 C548 556 524 580 488 580 L152 580 C116 580 92 556 92 520 L92 290 C92 252 112 224 150 210 Z" fill="#3B0A35" /><circle cx="320" cy="112" r="22" fill="#FBF0E2" />
      <g clipPath={`url(#ci${id})`}><g transform="translate(86 196) scale(1.34)"><Head /></g></g>
    </svg>
  );
}

/** Logo complet avec le nom (page de connexion, documents). */
export function BrandLogo({ width = 320, className }: { width?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={className} width={width} viewBox="0 0 1000 770" role="img" aria-label="Carnet de suivi">
      <defs><clipPath id={`ct${id}`}><path d="M100 300 L362 228 C398 218 410 198 410 160 L410 122 C410 52 450 18 500 18 C550 18 590 52 590 122 L590 160 C590 198 602 218 638 228 L900 300 C946 313 970 348 970 392 L970 676 C970 718 940 746 898 746 L102 746 C60 746 30 718 30 676 L30 392 C30 348 54 313 100 300 Z" /></clipPath></defs>
      <path d="M100 300 L362 228 C398 218 410 198 410 160 L410 122 C410 52 450 18 500 18 C550 18 590 52 590 122 L590 160 C590 198 602 218 638 228 L900 300 C946 313 970 348 970 392 L970 676 C970 718 940 746 898 746 L102 746 C60 746 30 718 30 676 L30 392 C30 348 54 313 100 300 Z" fill="#3B0A35" /><circle cx="500" cy="112" r="34" fill="#FBF0E2" />
      <g clipPath={`url(#ct${id})`}><g transform="translate(22 300) scale(1.42)"><Head /></g></g>
      <text x="540" y="540" fontSize="120" letterSpacing="-2" fill="#FBF0E2" style={{ fontFamily: "'Nunito', sans-serif", fontWeight: 900 }}>Carnet</text>
      <text x="540" y="674" fontSize="120" letterSpacing="-2" fill="#FBF0E2" style={{ fontFamily: "'Nunito', sans-serif", fontWeight: 900 }}>de suivi</text>
    </svg>
  );
}

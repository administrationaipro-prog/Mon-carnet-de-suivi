// Thème choisi (clair / sombre) appliqué avant l'affichage pour éviter un flash ; sinon, réglage de l'appareil.
try { var t = localStorage.getItem('carnet.theme'); if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t); } catch (e) { /* stockage indisponible */ }

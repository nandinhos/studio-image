import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

function AppPlaceholder() {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem', color: '#e5e7eb', background: '#0b0f17', minHeight: '100vh' }}>
      <h1>Nando Image Studio</h1>
      <p>Inicializando estúdio local...</p>
    </main>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <AppPlaceholder />
    </StrictMode>,
  );
}

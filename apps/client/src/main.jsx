import React from 'react';
import { createRoot } from 'react-dom/client';

// COD Commerce OS — client entry point (Phase 0 placeholder).
// Renders a static foundation page only. There is no dashboard, no data,
// no auth and no routing yet — those land in Phase 1. Nothing here pretends
// to be a working product.
function App() {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '12px',
        fontFamily: 'system-ui, sans-serif',
        textAlign: 'center',
        padding: '24px',
      }}
    >
      <h1>COD Commerce OS</h1>
      <p>Phase 0 foundation — docs + project skeleton only.</p>
      <p>
        Delivered Profit Intelligence for Cash on Delivery merchants in Morocco.
      </p>
      <p>
        The application itself is not built yet. See README.md and
        docs/DEVELOPMENT_ROADMAP.md for the plan.
      </p>
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

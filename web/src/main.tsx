import '@fontsource-variable/manrope';
import './styles.css';
import './screens.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initTheme } from './lib/prefs';
import { captureInstallPrompt } from './screens/InstallHint';
import { watchViewport } from './lib/viewport';

captureInstallPrompt();
watchViewport();

// Стиль из прошлого запуска включаем до первого кадра, чтобы не мигало обычное оформление
void initTheme().catch(() => {}).finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});

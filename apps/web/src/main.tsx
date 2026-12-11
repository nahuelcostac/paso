import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { configFromPage } from './lib/api';
import { restoreTheme } from './lib/theme';
import { markWindowControls } from './lib/desktop';
import { presenterSession } from './present/presenter-channel';
import './styles/tokens.css';
import './styles/app.css';

restoreTheme();
const session = presenterSession(window.location.hash);
const PresenterView = lazy(() => import('./present/PresenterView'));
if (!session) markWindowControls();

createRoot(document.getElementById('root')!).render(
  <StrictMode>{session ? <Suspense fallback={null}><PresenterView session={session} /></Suspense> : <App config={configFromPage()} />}</StrictMode>,
);

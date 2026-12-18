import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { applyDynamicMsnFavicon } from './lib/favicon';

applyDynamicMsnFavicon();

createRoot(document.getElementById('root')!).render(<App />);

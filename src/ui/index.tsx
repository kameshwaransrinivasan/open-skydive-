import { createRoot } from 'react-dom/client';
import { slip } from './bridge';
import { startCapture } from './capture';
import { Overlay } from './overlay';
import { Panel } from './panel';
import { Workspace } from './workspace';
document.documentElement.dataset.view = slip.view;
if (slip.view === 'capture') startCapture(); else createRoot(document.getElementById('root')!).render(slip.view === 'panel' ? <Panel /> : slip.view === 'overlay' ? <Overlay /> : <Workspace />);

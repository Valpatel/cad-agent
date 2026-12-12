import { createFileHost } from '../host/adapters.js';
import { createFeaHost } from './fea-viewer.js';

const analysis = document.querySelector('#analysis');
const original = document.querySelector('#original');
analysis.replaceChildren();
original.replaceChildren();

const results = createFeaHost(analysis, {
  title: 'Specimen displacement',
  caseUrl: new URL('./example.json', import.meta.url).href,
});
results.subscribe(event => {
  if (event.type === 'status' && event.state === 'ready') {
    results.viewer.setField('disp');
    results.viewer.setExaggeration(20);
  }
});
const file = createFileHost(original, {
  title: 'Original tensile specimen',
  file: new URL('./example.stl', import.meta.url).href,
});

addEventListener('pagehide', event => {
  if (!event.persisted) {
    results.dispose();
    file.dispose();
  }
});

// dilid's entry in the shared pop registry (modules/pops): opens from fetef and any page. Code loads on open.
import { pops } from '../pops/registry';

pops.register({
  id: 'dilid',
  title: 'dilid',
  line: 'Time stretch and pitch shift whatever is playing, or a captured buffer',
  keywords: ['dilid', 'stretch', 'time stretch', 'pitch shift', 'wsola', 'granular', 'smear', 'half time', 'transients', 'paulstretch'],
  defaultSide: 'right',
  load: () => import('./DilidPop'),
});

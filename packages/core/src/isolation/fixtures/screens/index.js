// A plugin that brings a screen (68): the isolator leaves it in Kiosko's process (isolation.test.ts).
export default {
  id: 'screens',
  name: 'Screens',
  version: '1.0.0',
  requires: ['devices'],
  permissions: { screens: ['dot'] },
  devices: [{ id: 'dot', name: 'Dot', capabilities: { formats: ['rgba'] }, open: () => ({ send() {}, close() {} }) }],
};

// The probe, declaring the network and a program (isolation.test.ts): the same folder, so it may read the probe's code.
import probe from './index.js';

export default { ...probe, permissions: { network: ['127.0.0.1'], exec: ['node'], env: ['PROBE_TOKEN'] } };

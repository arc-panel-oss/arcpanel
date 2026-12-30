// Writes the recordings of the last PHP panel (E55 spec §8) from the records of one run, after the
// check that they hold no secret of the server. Started by `run.sh --record`.
//
// Environment: CONTRACT_RAW, the folder of the records (not CONTRACT_OUT, which starts the
//   comparison), CONTRACT_LOGINS and CONTRACT_RUN of the run; CONTRACT_RECORDED the folder to write; CONTRACT_COMMIT and CONTRACT_VERSION of the panel that answered.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { recording } from './compare.js';
import { leaks, runValues, serverValues, writeRecordings, writtenValues } from './lib/recording.js';

const { CONTRACT_LOGINS, CONTRACT_RUN, CONTRACT_RECORDED, CONTRACT_COMMIT, CONTRACT_VERSION } =
	process.env;
const from = join(process.env.CONTRACT_RAW, 'php');
const values = runValues(CONTRACT_LOGINS, CONTRACT_RUN);
const source = { commit: CONTRACT_COMMIT, version: CONTRACT_VERSION };

const server = serverValues(CONTRACT_LOGINS);
// The address of the network the server stands in is nobody's business
const refused = server['public ip']
	? [...values, { value: server['public ip'], name: 'public ip', secret: true }]
	: values;

const written = new Map();
let failed = false;
for (const name of readdirSync(from).filter((file) => file.endsWith('.json'))) {
	const file = JSON.parse(readFileSync(join(from, name), 'utf8'));
	const suite = name.slice(0, -'.json'.length);
	const own = writtenValues(join(import.meta.dirname, `${suite}.contract.js`));
	const recorded = recording(file, values, source, { server, written: own });
	const found = recorded.answers.flatMap((answer) =>
		leaks(JSON.stringify(answer), refused).map((secret) => `${answer.step}: ${secret}`),
	);
	if (found.length > 0) {
		// The name of the secret only; nothing of this suite is written.
		console.error(`${name} holds secrets and is not written:\n  ${found.join('\n  ')}`);
		failed = true;
		continue;
	}
	written.set(suite, recorded);
	console.log(`${name}: ${recorded.answers.length} answers`);
}
writeRecordings(CONTRACT_RECORDED, written);
process.exit(failed ? 1 : 0);

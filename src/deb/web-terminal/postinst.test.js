// Tests of the package script: node --test (from src/deb/web-terminal).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const SCRIPT = readFileSync(new URL('./postinst', import.meta.url), 'utf8').replaceAll('\r', '');

/** The systemctl calls of `postinst ARGS…`, with the service enabled or not. */
function calls(args, enabled) {
	const dir = mkdtempSync(join(tmpdir(), 'postinst-'));
	try {
		// A function instead of a file in PATH, so that no real systemctl can answer
		const stub = `systemctl() { echo "$*" >> calls; [ "$1" != is-enabled ] || ${enabled}; }\n`;
		writeFileSync(join(dir, 'postinst'), stub + SCRIPT);
		chmodSync(join(dir, 'postinst'), 0o755);
		execFileSync('bash', ['postinst', ...args], { cwd: dir });
		const log = join(dir, 'calls');
		return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
	} finally {
		rmSync(dir, { recursive: true });
	}
}

test('an update restarts the enabled service, whatever the administrator is called', () => {
	assert.ok(calls(['configure', '1.0.5-1-1'], true).includes('restart arcpanel-web-terminal'));
});

test('an update leaves a disabled service alone', () => {
	const made = calls(['configure', '1.0.5-1-1'], false);
	assert.ok(made.length > 0);
	assert.ok(!made.some((call) => call.startsWith('restart')));
});

test('a first installation restarts nothing', () => {
	assert.deepEqual(calls(['configure'], true), []);
	assert.deepEqual(calls(['abort-upgrade', '1.0.5-1-1'], true), []);
});

// Runs test/e2e/prepare.sh on the test server: through WSL from a Windows
// checkout (E2E_WSL_DISTRO, default arcpanel-test), or directly when the
// suite runs on the server itself (E2E_LOCAL=1).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const prepare = fileURLToPath(new URL('./prepare.sh', import.meta.url));

/**
 * @param {string[]} args
 * @param {string} [name] another script of this folder, for example malware.sh
 */
export function runOnServer(args, name) {
	const script = name ? fileURLToPath(new URL(`./${name}`, import.meta.url)) : prepare;
	const source = readFileSync(script, 'utf8').replace(/\r\n/g, '\n');
	const distro = process.env.E2E_WSL_DISTRO ?? 'arcpanel-test';
	const local = process.env.E2E_LOCAL === '1' || process.platform !== 'win32';
	const command = local ? 'bash' : 'wsl.exe';
	const prefix = local ? [] : ['-d', distro, '-u', 'root', '--', 'bash'];
	try {
		return execFileSync(command, [...prefix, '-s', '--', ...args], {
			input: source,
			encoding: 'utf8',
			stdio: ['pipe', 'pipe', 'pipe'],
		});
	} catch (error) {
		// execFileSync includes its arguments in the error message. Some carry fixture passwords.
		throw new Error(`E2E server script failed (exit ${error.status ?? 'unknown'}).`);
	}
}

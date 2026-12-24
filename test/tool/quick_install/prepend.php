<?php
/**
 * Loaded before a Quick Install command in a recorded case (cases/quick_install.py). ARC_ROOT is
 * the folder of the case: its bin/ holds the stand-in commands, its home/ the home folders. What
 * PHP draws at random becomes a counter, as in the replay of arcpanel-tool, and a request to the
 * new site goes to the server of the case.
 */

namespace ArcTest {
	define("ARCPANEL_DIR_BIN", getenv("ARC_ROOT") . "/bin/");
	define("ARCPANEL_CMD", "/usr/bin/sudo " . getenv("ARC_ROOT") . "/bin/");

	final class Counter {
		private static int $next = 0;

		public static function bytes(int $length): string {
			$bytes = "";
			while (strlen($bytes) < $length) {
				$bytes .= chr(self::$next++ % 256);
			}
			return $bytes;
		}

		/** A byte below the largest multiple of the range, as the tool draws it */
		public static function below(int $count): int {
			do {
				$byte = ord(self::bytes(1));
			} while ($byte >= intdiv(256, $count) * $count);
			return $byte % $count;
		}
	}

	function log_line(string $line): void {
		file_put_contents(getenv("ARC_ROOT") . "/calls", $line . "\n", FILE_APPEND);
	}
}

namespace ArcPanel\System {
	function random_bytes(int $length): string {
		return \ArcTest\Counter::bytes($length);
	}

	function random_int(int $min, int $max): int {
		return $min + \ArcTest\Counter::below($max - $min + 1);
	}

	function posix_getpwnam(string $name): array {
		return ["dir" => getenv("ARC_ROOT") . "/home/" . $name];
	}

	function curl_setopt($ch, int $option, mixed $value): bool {
		if ($option === CURLOPT_RESOLVE) {
			\ArcTest\log_line("resolve " . implode(" ", $value));
		}
		return \curl_setopt($ch, $option, $value);
	}

	function curl_exec($ch): mixed {
		\curl_setopt($ch, CURLOPT_CONNECT_TO, ["::127.0.0.1:" . getenv("ARC_PORT")]);
		return \curl_exec($ch);
	}
}

namespace ArcPanel\WebApp {
	function random_bytes(int $length): string {
		return \ArcTest\Counter::bytes($length);
	}
}

namespace ArcPanel\WebApp\Installers\Dolibarr {
	function sleep(int $seconds): int {
		\ArcTest\log_line("sleep $seconds");
		return 0;
	}
}

#!/usr/bin/env bash

#===========================================================================#
#                                                                           #
# ArcPanel Control Panel - Core Function Library                              #
#                                                                           #
#===========================================================================#

# Source conf function for correct variable initialisation
#
# lhs is never trusted: this is called on files that can carry
# attacker-influenced content (e.g. backup exclusion lists), so before
# ever reaching this point a hostile line could smuggle a bogus KEY to
# declare. Two independent gates below stop that:
#  - lhs must be a plain shell identifier (blocks flag-injection via a
#    leading '-', array syntax, and any other non-identifier shape)
#  - lhs must not be one of a fixed set of variables whose value the
#    rest of the codebase (or bash itself) trusts implicitly:
#     - PATH/CDPATH (command resolution), IFS (word splitting),
#       ENV/BASH_ENV/PS4 (auto-executed on shell/xtrace events),
#       LD_PRELOAD/LD_LIBRARY_PATH/LD_AUDIT (dynamic linker), TMPDIR
#       (mktemp target), and BASH_FUNC_* (exported-function smuggling,
#       the Shellshock vector)
#     - ArcPanel's own path/binary-location globals (BIN, HOMEDIR,
#       USER_DATA, SENDMAIL, ...): these are spliced unquoted into
#       command invocations throughout bin/* (e.g. "$BIN/v-log-action"),
#       so hijacking one is a more direct route to root RCE than PATH is
#     - the E_*/OK return-code constants: silently remapping E_INVALID
#       to 0 would turn a real validation failure into an apparent
#       success for any caller that only checks the exit code
#    ROOT_USER is deliberately not in this list: arcpanel.conf legitimately
#    sets it, and it's how source_conf itself learns who ROOT_USER is.
# This function can run before check_result/E_INVALID exist (it loads
# arcpanel.conf during main.sh's own bootstrap), so it must fail closed on
# its own rather than delegating to check_result.
# Reserved names that must never be assigned from user-controlled config.
if [[ -z "${ARCPANEL_RESERVED_CONF_KEYS+x}" ]]; then
	ARCPANEL_RESERVED_CONF_KEYS=' PATH IFS CDPATH ENV BASH_ENV PS1 PS2 PS3 PS4 PROMPT_COMMAND LD_PRELOAD LD_LIBRARY_PATH LD_AUDIT TMPDIR SHELLOPTS BASHOPTS BASH_XTRACEFD GLOBIGNORE FIGNORE HISTFILE'
	ARCPANEL_RESERVED_CONF_KEYS+=' ARCPANEL BIN HOMEDIR BACKUP USER_DATA WEBTPL MAILTPL DNSTPL RRD SENDMAIL'
	ARCPANEL_RESERVED_CONF_KEYS+=' ARCPANEL_INSTALL_DIR ARCPANEL_COMMON_DIR ARCPANEL_BACKUP ARCPANEL_PHP ARCPANEL_GIT_REPO'
	ARCPANEL_RESERVED_CONF_KEYS+=' ARCPANEL_THEMES ARCPANEL_THEMES_CUSTOM SCRIPT CHECK_RESULT_CALLBACK user'
	ARCPANEL_RESERVED_CONF_KEYS+=' OK E_ARGS E_INVALID E_NOTEXIST E_EXISTS E_SUSPENDED E_UNSUSPENDED E_INUSE'
	ARCPANEL_RESERVED_CONF_KEYS+=' E_LIMIT E_PASSWORD E_FORBIDEN E_DISABLED E_PARSING E_DISK E_LA E_CONNECT'
	ARCPANEL_RESERVED_CONF_KEYS+=' E_FTP E_DB E_RRD E_UPDATE E_RESTART ARCPANEL_RESERVED_CONF_KEYS ARCPANEL_OBJECT_KEY_EXCEPTIONS '
	readonly ARCPANEL_RESERVED_CONF_KEYS
fi
# Object field names that collide with ARCPANEL_RESERVED_CONF_KEYS but are
# legitimate in object lines (never via source_conf()).
# BACKUP: backup filename field in data/users/<user>/backup.conf.
if [[ -z "${ARCPANEL_OBJECT_KEY_EXCEPTIONS+x}" ]]; then
	ARCPANEL_OBJECT_KEY_EXCEPTIONS=' BACKUP '
	readonly ARCPANEL_OBJECT_KEY_EXCEPTIONS
fi

source_conf() {
	local reserved="$ARCPANEL_RESERVED_CONF_KEYS"
	while IFS='= ' read -r lhs rhs; do
		if [[ ! $lhs =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
			continue
		fi
		if [[ "$reserved" == *" $lhs "* ]] || [[ "$lhs" == BASH_FUNC_* ]]; then
			continue
		fi

		# Value cleanup (rhs)

		# Remove control characters (tab, newline, null, etc.)
		rhs="${rhs//[[:cntrl:]]/}"

		# Remove inline comments and trailing spaces
		rhs="${rhs%%^\#*}"
		rhs="${rhs%%*( )}"

		# Remove quotes
		rhs="${rhs%\'*}"
		rhs="${rhs#\'*}"

		# Trim leading and trailing spaces (now that quotes are gone)
		rhs="${rhs##*( )}"
		rhs="${rhs%%*( )}"

		declare -g "$lhs=$rhs"
	done < "$1"
}

if [ -z "$user" ]; then
	if [ -z "$ROOT_USER" ]; then
		if [ -z "$ARCPANEL" ]; then
			# shellcheck source=/etc/arcpanel/arcpanel.conf
			source /etc/arcpanel/arcpanel.conf
		fi
		source_conf "$ARCPANEL/conf/arcpanel.conf" # load config file
	fi
	user="$ROOT_USER"
fi

# Internal variables
HOMEDIR='/home'
BACKUP='/backup'
BACKUP_GZIP=9
BACKUP_DISK_LIMIT=95
BACKUP_LA_LIMIT=$(grep -c '^processor' /proc/cpuinfo)
RRD_STEP=300
BIN=$ARCPANEL/bin
ARCPANEL_INSTALL_DIR="$ARCPANEL/install/deb"
ARCPANEL_COMMON_DIR="$ARCPANEL/install/common"
ARCPANEL_BACKUP="/root/arcpanel_backups/$(date +%d%m%Y%H%M)"
ARCPANEL_PHP="$ARCPANEL/php/bin/php"
USER_DATA=$ARCPANEL/data/users/$user
WEBTPL=$ARCPANEL/data/templates/web
MAILTPL=$ARCPANEL/data/templates/mail
DNSTPL=$ARCPANEL/data/templates/dns
RRD=$ARCPANEL/data/rrd
SENDMAIL="$ARCPANEL/lib/mail-wrapper.php"
ARCPANEL_GIT_REPO="https://raw.githubusercontent.com/arc-panel-oss/arcpanel"
SCRIPT="$(basename $0)"
CHECK_RESULT_CALLBACK=""
LE_STAGING='no'

# Return codes
OK=0
E_ARGS=1
E_INVALID=2
E_NOTEXIST=3
E_EXISTS=4
E_SUSPENDED=5
E_UNSUSPENDED=6
E_INUSE=7
E_LIMIT=8
E_PASSWORD=9
E_FORBIDEN=10
E_DISABLED=11
E_PARSING=12
E_DISK=13
E_LA=14
E_CONNECT=15
E_FTP=16
E_DB=17
E_RRD=18
E_UPDATE=19
E_RESTART=20

# Detect operating system
detect_os() {
	if [ -e "/etc/os-release" ]; then
		get_os_type=$(grep "^ID=" /etc/os-release | cut -f 2 -d '=')
		if [ "$get_os_type" = "ubuntu" ]; then
			if [ -e '/usr/bin/lsb_release' ]; then
				OS_VERSION="$(lsb_release -s -r)"
				OS_TYPE='Ubuntu'
			fi
		elif [ "$get_os_type" = "debian" ]; then
			OS_TYPE='Debian'
			OS_VERSION=$(grep -o "[0-9]\{1,2\}" /etc/debian_version | head -n1)
		fi
	else
		OS_TYPE="Unsupported OS"
		OS_VERSION="Unknown"
	fi
}

# Generate time stamp
new_timestamp() {
	time_n_date=$(date +'%T %F')
	time=$(echo "$time_n_date" | cut -f 1 -d \ )
	date=$(echo "$time_n_date" | cut -f 2 -d \ )
}

# Event string for logger
ARGS=("$@")
for ((I = 1; I <= $#; I++)); do
	if [[ "$HIDE" != "$I" ]]; then
		ARGUMENTS="$ARGUMENTS '${ARGS[${I} - 1]}'"
	else
		ARGUMENTS="$ARGUMENTS '******'"
	fi
done

# Log event function
log_event() {
	if [ -z "$time" ]; then
		LOG_TIME="$(date +'%F %T') $(basename $0)"
	else
		LOG_TIME="$date $time $(basename $0)"
	fi
	if [ "$1" -eq 0 ]; then
		echo "$LOG_TIME $2" >> $ARCPANEL/log/system.log
	else
		echo "$LOG_TIME $2 [Error $1]" >> $ARCPANEL/log/error.log
	fi
}

# Log user history
log_history() {
	message=${1//\'/\´} # Avoid single quotes broken the log
	evt_level=${2:-$event_level}
	log_user=${3-$user}
	evt_category=${4:-$event_category}

	# Set default event level and category if not specified
	if [ -z "$evt_level" ]; then
		evt_level="Info"
	fi
	if [ -z "$evt_category" ]; then
		evt_category="System"
	fi

	# Log system events to system log file
	if [ "$log_user" = "system" ]; then
		log=$ARCPANEL/log/activity.log
	else
		if ! $BIN/v-list-user "$log_user" > /dev/null; then
			return $E_NOTEXIST
		fi
		log=$ARCPANEL/data/users/$log_user/history.log
	fi
	touch $log

	if [ '300' -lt "$(wc -l $log | cut -f 1 -d ' ')" ]; then
		tail -n 250 $log > $log.moved
		mv -f $log.moved $log
		chmod 660 $log
	fi

	if [ -z "$date" ]; then
		time_n_date=$(date +'%T %F')
		time=$(echo "$time_n_date" | cut -f 1 -d \ )
		date=$(echo "$time_n_date" | cut -f 2 -d \ )
	fi

	curr_str=$(tail -n1 $log | grep "ID=" --text | cut -f2 -d \')
	id="$((curr_str + 1))"
	echo "ID='$id' DATE='$date' TIME='$time' LEVEL='$evt_level' CATEGORY='$evt_category' MESSAGE='$message'" >> $log
}

# Result checker
check_result() {
	if [ $1 -ne 0 ]; then
		local err_code="${3:-$1}"
		if [[ -n "$CHECK_RESULT_CALLBACK" && "$(type -t "$CHECK_RESULT_CALLBACK")" == 'function' ]]; then
			$CHECK_RESULT_CALLBACK "$err_code" "$2"
		else
			echo "Error: $2"
			log_event "$err_code" "$ARGUMENTS"
		fi

		exit $err_code
	fi
}

# Argument list checker
check_args() {
	if [ "$1" -gt "$2" ]; then
		echo "Usage: $(basename $0) $3"
		check_result "$E_ARGS" "not enough arguments" > /dev/null
	fi
}

# Define version check function
version_ge() { test "$(printf '%s\n' "$@" | sort -V | head -n 1)" != "$1" -o -n "$1" -a "$1" = "$2"; }

# Subsystem checker
is_system_enabled() {
	if [ -z "$1" ] || [ "$1" = no ]; then
		check_result "$E_DISABLED" "$2 is not enabled"
	fi
}

# User package check
is_package_full() {
	case "$1" in
		WEB_DOMAINS) used=$(wc -l $USER_DATA/web.conf) ;;
		WEB_ALIASES) used=$(echo $aliases | tr ',' '\n' | wc -l) ;;
		DNS_DOMAINS) used=$(wc -l $USER_DATA/dns.conf) ;;
		DNS_RECORDS) used=$(wc -l $USER_DATA/dns/$domain.conf) ;;
		MAIL_DOMAINS) used=$(wc -l $USER_DATA/mail.conf) ;;
		MAIL_ACCOUNTS) used=$(wc -l $USER_DATA/mail/$domain.conf) ;;
		DATABASES) used=$(wc -l $USER_DATA/db.conf) ;;
		CRON_JOBS) used=$(wc -l $USER_DATA/cron.conf) ;;
	esac
	used=$(echo "$used" | cut -f 1 -d \ )
	limit=$(grep "^$1=" $USER_DATA/user.conf | cut -f 2 -d \')
	if [ "$1" = WEB_ALIASES ]; then
		# Used is always calculated with the new alias added
		if [ "$limit" != 'unlimited' ] && [[ "$used" -gt "$limit" ]]; then
			check_result "$E_LIMIT" "$1 limit is reached :: upgrade user package"
		fi
	else
		if [ "$limit" != 'unlimited' ] && [[ "$used" -ge "$limit" ]]; then
			check_result "$E_LIMIT" "$1 limit is reached :: upgrade user package"
		fi
	fi
}

# User owner for reseller plugin
get_user_owner() {
	if [ -z "$RESELLER_KEY" ]; then
		owner="$ROOT_USER"
	else
		owner=$(grep "^OWNER" $USER_DATA/user.conf | cut -f 2 -d \')
		if [ -z "$owner" ]; then
			owner="$ROOT_USER"
		fi
	fi
}

# Random password generator
generate_password() {
	matrix=$1
	length=$2
	if [ -z "$matrix" ]; then
		matrix="A-Za-z0-9"
	fi
	if [ -z "$length" ]; then
		length=16
	fi

	attempt=0
	while [ $attempt -lt 100 ]; do
		pass=$(head /dev/urandom | tr -dc "$matrix" | head -c "$length")

		valid=true
		[[ "$matrix" == *"A-Z"* ]] && [[ ! "$pass" =~ [[:upper:]] ]] && valid=false
		[[ "$matrix" == *"a-z"* ]] && [[ ! "$pass" =~ [[:lower:]] ]] && valid=false
		[[ "$matrix" == *"0-9"* ]] && [[ ! "$pass" =~ [[:digit:]] ]] && valid=false

		if [[ "$matrix" =~ [^A-Za-z0-9-] ]]; then
			[[ ! "$pass" =~ [^a-zA-Z0-9] ]] && valid=false
		fi

		if [ "$valid" = true ]; then
			printf "%s" "$pass"
			return
		fi
		attempt=$((attempt + 1))
	done
	# Fallback if impossible
	printf "%s" "$pass"
}

# Package existence check
is_package_valid() {
	if [ -z $1 ]; then
		if [ ! -e "$ARCPANEL/data/packages/$package.pkg" ]; then
			check_result "$E_NOTEXIST" "package $package doesn't exist"
		fi
	else
		if [ ! -e "$ARCPANEL/data/packages/$1.pkg" ]; then
			check_result "$E_NOTEXIST" "package $1 doesn't exist"
		fi
	fi

}

is_package_new() {
	if [ -e "$ARCPANEL/data/packages/$1.pkg" ]; then
		echo "Error: package $1 already exists."
		log_event "$E_EXISTS" "$ARGUMENTS"
		exit "$E_EXISTS"
	fi
}

# Validate system type
is_type_valid() {
	local item found=''
	local -a items
	read -r -a items <<< "${1//,/ }"
	for item in "${items[@]}"; do
		if [ -n "$2" ] && [ "$item" = "$2" ]; then
			found='yes'
		fi
	done
	if [ -z "$found" ]; then
		check_result "$E_INVALID" "$2 type is invalid"
	fi
}

# Check user backup settings
is_backup_enabled() {
	BACKUPS=$(grep "^BACKUPS=" $USER_DATA/user.conf | cut -f2 -d \')
	if [ -z "$BACKUPS" ] || [[ "$BACKUPS" -le '0' ]]; then
		check_result "$E_DISABLED" "user backup is disabled"
	fi
}

is_incremental_backup_enabled() {
	BACKUPS_INCREMENTAL=$(grep "^BACKUPS_INCREMENTAL=" $USER_DATA/user.conf | cut -f2 -d \')
	if [ -z "$BACKUPS_INCREMENTAL" ] || [[ "$BACKUPS_INCREMENTAL" != "yes" ]]; then
		check_result "$E_DISABLED" "incremental backups are disabled"
	fi
}

# Check user backup settings
# A backup (or restore) job of the user is queued or running (E15: the jobs
# of func/job.sh, loaded by func/queuetask.sh)
is_backup_scheduled() {
	local id
	declare -F job_active_with_key > /dev/null || return 0
	id=$(job_active_with_key "user:$user" || true)
	if [ -n "$id" ] && [[ "$(job_get "$id" TYPE)" == "$1".* ]]; then
		check_result "$E_EXISTS" "$1 is already scheduled"
	fi
}

# Turn TERM, INT and HUP into an exit, so that the EXIT trap of the command
# runs when it is stopped: a cancelled job gets TERM (then KILL after 10 s)
# and must not leave its work folders or a running record behind (E15)
exit_on_signals() {
	trap 'exit 143' TERM
	trap 'exit 130' INT
	trap 'exit 129' HUP
}

# A command run by a job of the backup or letsencrypt queue says that its
# failure is final: the queue does not run it again (E15, func/job.sh)
job_no_retry() {
	if [[ "${JOB_ID-}" =~ ^[0-9]{14}$ ]] && [ -d "$ARCPANEL/data/jobs" ]; then
		: > "$ARCPANEL/data/jobs/$JOB_ID.noretry"
	fi
	return 0
}

# Check if object is new
is_object_new() {
	if [ $2 = 'USER' ]; then
		if [ -d "$USER_DATA" ]; then
			object="OK"
		fi
	else
		object=$(grep "$2='$3'" $USER_DATA/$1.conf)
	fi
	if [ -n "$object" ]; then
		check_result "$E_EXISTS" "$2=$3 already exists"
	fi
}

# Check if object is valid
is_object_valid() {
	if [ $2 = 'USER' ]; then
		tstpath="$(readlink -f "$ARCPANEL/data/users/$3")"
		if [ "$(dirname "$tstpath")" != "$(readlink -f "$ARCPANEL/data/users")" ] || [ ! -d "$ARCPANEL/data/users/$3" ]; then
			check_result "$E_NOTEXIST" "$1 $3 doesn't exist"
		fi
	elif [ $2 = 'KEY' ]; then
		local key="$(basename "$3")"

		if [[ -z "$key" || ${#key} -lt 16 ]] || [[ ! -f "$ARCPANEL/data/access-keys/${key}" && ! -f "$ARCPANEL/data/access-keys/$key" ]]; then
			check_result "$E_NOTEXIST" "$1 $3 doesn't exist"
		fi
	else
		object=$(grep "$2='$3'" $ARCPANEL/data/users/$user/$1.conf)
		if [ -z "$object" ]; then
			arg1=$(basename $1)
			arg2=$(echo $2 | tr '[:upper:]' '[:lower:]')
			check_result "$E_NOTEXIST" "$arg1 $arg2 $3 doesn't exist"
		fi
	fi
}

# Check if a object string with key values pairs has the correct format and load it afterwards
parse_object_kv_list_non_eval() {
	local str
	local objkv obj_key obj_val
	local OLD_IFS="$IFS"

	str=${@//$'\n'/ }
	str=${str//\"/\\\"}
	str=${str//$/\\$}
	IFS=$'\n'

	# Extract and loop trough each key-value pair. (Regex test: https://regex101.com/r/eiMufk/5)
	for objkv in $(echo "$str" | perl -n -e "while(/\b([a-zA-Z]+[\w]*)='(.*?)'(\s|\$)/g) {print \$1.'='.\$2 . \"\n\" }"); do

		if ! [[ "$objkv" =~ ^([[:alnum:]][_[:alnum:]]{0,64}[[:alnum:]])=(\'?[^\']+?\'?)?$ ]]; then
			check_result "$E_INVALID" "Invalid key value format [$objkv]"
		fi

		obj_key=${objkv%%=*} # strip everything after first  '=' char
		obj_val=${objkv#*=}  # strip everything before first '=' char
		if [[ ! "$obj_key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
			continue
		fi
		if [[ "$ARCPANEL_OBJECT_KEY_EXCEPTIONS" != *" $obj_key "* ]] \
			&& { [[ "$ARCPANEL_RESERVED_CONF_KEYS" == *" $obj_key "* ]] || [[ "$obj_key" == BASH_FUNC_* ]]; }; then
			continue
		fi
		declare -g "$obj_key=$obj_val"

	done
	IFS="$OLD_IFS"
}

# Check if a object string with key values pairs has the correct format and load it afterwards
_parse_object_kv_list_php() {
	local str check_status validated_output
	local IFS=$'\n'

	str=${@//$'\n'/ }
	validated_output=$(
		"$ARCPANEL_PHP" -- "$str" "$ARCPANEL_RESERVED_CONF_KEYS" "$ARCPANEL_OBJECT_KEY_EXCEPTIONS" << 'EOPHP'
<?php
declare(strict_types=1);

// Supported syntax:
//   KEY1='value1' KEY2='value with spaces' KEY3=''
//   KEY=value
//   KEY=value\ with\ spaces
//   KEY=ab\ c'de f'ghi
//   KEY=
//   KEY= KEY2=value
//   KEY='abc'def
//   KEY=abc''
//   KEY=\'
//   KEY=\\
//
// Notes:
// - Key names must match: [a-zA-Z][a-zA-Z0-9_]*
// - Inside single quotes, every character is literal except the closing single quote.
// - Outside single quotes, backslash escapes the next character.
function fail(string $message): never
{
    fwrite(STDERR, $message . PHP_EOL);
    exit(2);
}

if ($argc < 2) {
    fail('Usage: php '.$argv[0].' "KEY=\'value\' KEY2=value"');
}

$unparsed = ($argv[1]);
$reserved = preg_split('/\s+/', trim($argv[2] ?? ''), -1, PREG_SPLIT_NO_EMPTY);
$exceptions = preg_split('/\s+/', trim($argv[3] ?? ''), -1, PREG_SPLIT_NO_EMPTY);
if (!is_array($reserved)) {
    $reserved = [];
}
if (!is_array($exceptions)) {
    $exceptions = [];
}
$result = [];

while ($unparsed !== '') {
    $unparsed = ltrim($unparsed);
    if ($unparsed === '') {
        break;
    }

    $key_name_extracted = preg_match('/^([a-zA-Z][a-zA-Z0-9_]*)=/', $unparsed, $m);

    if ($key_name_extracted !== 1) {
		// example: `eval(code)=123`
        fail('Invalid key value format. Could not extract key name from: ' . $unparsed);
    }

    $key_name = $m[1];
    $unparsed = substr($unparsed, strlen($m[0]));
    $skip_reserved = !in_array($key_name, $exceptions, true)
        && (in_array($key_name, $reserved, true) || strpos($key_name, 'BASH_FUNC_') === 0);

    $key_value = '';
    $is_in_quote = false;

    while (true) {
        if ($is_in_quote) {
            // Inside single quotes, only a single quote is special.
            $pos = strpos($unparsed, "'");

            if ($pos === false) {
				// example: `KEY='value` (missing closing quote)
                fail('Invalid key value format. No closing quote for key: ' . $key_name . ' in: ' . $unparsed);
            }

            $key_value .= substr($unparsed, 0, $pos);
            $unparsed = substr($unparsed, $pos + 1);
            $is_in_quote = false;

            if ($unparsed === '') {
				// parsing complete
                break;
            }
            continue;
        }

        // Outside single quotes, whitespace, single quote, and backslash are special.
        $match = preg_match('/\s|\'|\\\\/u', $unparsed, $m, PREG_OFFSET_CAPTURE);
        if ($match !== 1) {
            // No more special chars; rest of string is the value.
            $key_value .= $unparsed;
            $unparsed = '';
            break;
        }

        $matched_char = $m[0][0];
        $pos = $m[0][1];

        // Add everything before the matched special character.
        $key_value .= substr($unparsed, 0, $pos);
		$unparsed = substr($unparsed, $pos + strlen($matched_char));

        if ($matched_char === "'") {
            if ($unparsed === '') {
				// example: `KEY='` - missing closing quote. nearest legal alternative is `KEY=''`
                fail('Invalid key value format. No closing quote for key: ' . $key_name);
            }
            $is_in_quote = true;
            continue;
        }
        if ($matched_char === '\\') {
			if($unparsed === '') {
				// example: `KEY=foo\`
                fail('Invalid key value format. Escape character cannot be the last character in value for key: ' . $key_name . ' in: ' . $unparsed);
            }

            // Backslash escapes the next character verbatim
			$next_char = mb_substr($unparsed, 0, 1, 'UTF-8'); // remember multi-byte unicode support, æøåÆØÅ
			$key_value .= $next_char;
			$unparsed = substr($unparsed, strlen($next_char));
            continue;
        }

        // Matched whitespace: end of this key-value pair.
        $unparsed = ltrim($unparsed);
        break;
    }
    if ($skip_reserved) {
        continue;
    }
    if (array_key_exists($key_name, $result)) {
        $msg = 'Warning: Duplicate key name: ' . $key_name . '. ';

        if ($result[$key_name] === $key_value) {
            $msg .= 'value is identical.';
        } else {
            $msg .= var_export([
                'old_value' => $result[$key_name],
                'new_value' => $key_value,
            ], true);
        }
        fwrite(STDERR, $msg . PHP_EOL);
    }
    $result[$key_name] = $key_value;
}
$assignments = [];
foreach ($result as $k => $v) {
    $v_quoted = "'" . strtr($v, ["'" => "'\\''"]) . "'";
    $assignments[] = "$k=$v_quoted";
}
echo implode(' ', $assignments);
EOPHP
	)
	check_status=$?
	check_result "$check_status" "Invalid object format: ${str}" "$E_INVALID"
	eval "$validated_output"
}

# Fast path of parse_object_kv_list for the lines the v-* commands write:
# only KEY='value' pairs (no quote in a value, no backslash escapes) separated
# by blanks. The pairs are checked first and loaded only when the whole line
# matches, with the reserved-key rules of the PHP parser; any other line
# returns 1 and goes to the PHP parser. A PHP process per object made lists
# of records cost ~15 ms a row.
_parse_object_kv_list_simple() {
	local LC_ALL=C
	local __kv_rest __kv_i __kv_key __kv_blank=$' \t'
	local __kv_re="^[${__kv_blank}]*([A-Za-z][A-Za-z0-9_]*)='([^']*)'([${__kv_blank}]+|\$)"
	local -a __kv_keys=() __kv_values=()
	__kv_rest=${*//$'\n'/ }
	while [[ -n "${__kv_rest//[${__kv_blank}]/}" ]]; do
		[[ "$__kv_rest" =~ $__kv_re ]] || return 1
		__kv_key=${BASH_REMATCH[1]}
		# Keys that would land in this function's own variables go to PHP
		if [[ "$__kv_key" == __kv_* || "$__kv_key" == LC_ALL ]]; then
			return 1
		fi
		__kv_keys+=("$__kv_key")
		__kv_values+=("${BASH_REMATCH[2]}")
		__kv_rest=${__kv_rest:${#BASH_REMATCH[0]}}
	done
	for __kv_i in "${!__kv_keys[@]}"; do
		__kv_key=${__kv_keys[__kv_i]}
		if [[ " $ARCPANEL_OBJECT_KEY_EXCEPTIONS " != *" $__kv_key "* ]] \
			&& { [[ " $ARCPANEL_RESERVED_CONF_KEYS " == *" $__kv_key "* ]] || [[ "$__kv_key" == BASH_FUNC_* ]]; }; then
			continue
		fi
		printf -v "$__kv_key" '%s' "${__kv_values[__kv_i]}"
	done
}

parse_object_kv_list() {
	_parse_object_kv_list_simple "$@" || _parse_object_kv_list_php "$@"
}

# Check if object is supended
is_object_suspended() {
	if [ "$2" = 'USER' ]; then
		spnd=$(grep "SUSPENDED='yes'" $USER_DATA/$1.conf)
	else
		spnd=$(grep "$2='$3'" $USER_DATA/$1.conf | grep "SUSPENDED='yes'")
	fi
	if [ -z "$spnd" ]; then
		check_result "$E_UNSUSPENDED" "$(basename $1) $3 is not suspended"
	fi
}

# Check if object is unsupended
is_object_unsuspended() {
	if [ $2 = 'USER' ]; then
		spnd=$(grep "SUSPENDED='yes'" "$USER_DATA/$1.conf")
	else
		spnd=$(grep "$2='$3'" $USER_DATA/$1.conf | grep "SUSPENDED='yes'")
	fi
	if [ -n "$spnd" ]; then
		check_result "$E_SUSPENDED" "$(basename $1) $3 is suspended"
	fi
}

# Check if object value is empty
is_object_value_empty() {
	str=$(grep "$2='$3'" $USER_DATA/$1.conf)
	parse_object_kv_list "$str"
	local varname="${4#\$}"
	value="${!varname}"
	if [ -n "$value" ] && [ "$value" != 'no' ]; then
		check_result "$E_EXISTS" "${4//$/}=$value already exists"
	fi
}

# Check if object value is empty
is_object_value_exist() {
	str=$(grep "$2='$3'" $USER_DATA/$1.conf)
	parse_object_kv_list "$str"
	local varname="${4#\$}"
	value="${!varname}"
	if [ -z "$value" ] || [ "$value" = 'no' ]; then
		check_result "$E_NOTEXIST" "${4//$/}=$value doesn't exist"
	fi
}

# Whether PATH is a file that the panel (arcpanelweb) or root wrote into
# /tmp: a plain name directly in /tmp, a regular file, not a link (E39 W1
# L3, W5 P1)
is_panel_file() {
	local path=$1
	[[ "$path" =~ ^/tmp/[A-Za-z0-9._-]+$ ]] || return 1
	[ -f "$path" ] && [ ! -L "$path" ] || return 1
	case "$(stat -c %U -- "$path")" in
		arcpanelweb | root) ;;
		*) return 1 ;;
	esac
}

# Stop unless the input FILE of a command is a file of the panel
# (is_panel_file): root reads no other path for the caller (E39 W5 P1, N30)
is_panel_file_valid() {
	if [ ! -e "$1" ]; then
		check_result "$E_NOTEXIST" "file $1 does not exist"
	fi
	if ! is_panel_file "$1"; then
		check_result "$E_FORBIDEN" "FILE must be a file the panel wrote in /tmp, not a link :: $1"
	fi
}

# Prints the first line of a value file (is_panel_file). Returns non-zero
# for anything else, which then stays the value itself.
read_value_file() {
	is_panel_file "$1" || return 1
	head -n 1 -- "$1"
}

# Check if password is transmitted via file
is_password_valid() {
	local value
	if [[ "$password" =~ ^/tmp/ ]] && value=$(read_value_file "$password"); then
		password=$value
	fi
}

# Check if hash is transmitted via file
is_hash_valid() {
	local value
	if [[ "$hash" =~ ^/tmp/ ]] && value=$(read_value_file "$hash"); then
		hash=$value
	fi
}

# Check if directory is a symlink
is_dir_symlink() {
	if [[ -L "$1" ]]; then
		check_result "$E_FORBIDEN" "$1 directory is a symlink"
	fi
}

# Get object value
get_object_value() {
	object=$(grep "$2='$3'" $USER_DATA/$1.conf)
	parse_object_kv_list "$object"
	local varname="${4#\$}"
	value="${!varname}"
	echo "$value"
}

get_object_values() {
	parse_object_kv_list $(grep "$2='$3'" $USER_DATA/$1.conf)
}

# Update object value
update_object_value() {
	local conf="$USER_DATA/$1.conf"
	local row lnr object varname old new old_target new_target
	row=$(grep -nF "$2='$3'" "$conf")
	lnr=${row%%:*}
	object=${row#*:}
	parse_object_kv_list "$object"
	varname="${4#\$}"
	old="${!varname}"
	old="${old//[$'\n\r']/}"
	new="${5//[$'\n\r']/}"
	old_target=${old//\'/\'\\\'\'}
	new_target=${new//\'/\'\\\'\'}
	old=$(printf '%s' "$old_target" | sed -e 's/[][\\/^$.*]/\\&/g')
	new=$(printf '%s' "$new_target" | sed -e 's/\\/\\\\/g' -e 's/[&/]/\\&/g')
	sed -i "$lnr s/${4//$/}='${old}'/${4//$/}='${new}'/g" "$conf"
}

# Add object key
add_object_key() {
	row=$(grep -n "$2='$3'" "$USER_DATA/$1.conf")
	lnr=$(echo "$row" | cut -f 1 -d ':')
	object=$(echo "$row" | sed "s/^$lnr://")

	# If lnr or $5 is empty, do not run sed
	if [[ -z "$lnr" || -z "$5" ]]; then
		return 1
	fi

	if [[ -z "$(echo "$object" | grep "$4=")" ]]; then
		local varname="${4#\$}"
		old="${!varname}"
		sed -i "$lnr s/$5='/$4='' $5='/" "$USER_DATA/$1.conf"
	fi
}

# Search objects
search_objects() {
	OLD_IFS="$IFS"
	IFS=$'\n'
	if [ -f $USER_DATA/$1.conf ]; then
		for line in $(grep $2=\'$3\' $USER_DATA/$1.conf); do
			parse_object_kv_list "$line"
			echo "${!4}"
		done
	fi
	IFS="$OLD_IFS"
}

# Get user value
get_user_value() {
	grep "^${1//$/}=" $USER_DATA/user.conf | head -1 | awk -F "'" '{print $2}'
}

# Update user value in user.conf
update_user_value() {
	key="${2//$/}"
	lnr=$(grep -m 1 -n "^$key='" $ARCPANEL/data/users/$1/user.conf | cut -f 1 -d ':')
	if [ -n "$lnr" ]; then
		sed -i "$lnr d" $ARCPANEL/data/users/$1/user.conf
		sed -i "$lnr i\\$key='${3}'" $ARCPANEL/data/users/$1/user.conf
	fi
}

# Set user value in place, adding the key when user.conf does not have it yet.
# Unlike update_user_value it keeps a key on the last line. For values
# without quotes or line breaks (time stamps, counters).
set_user_value() {
	local key="${2//$/}" conf="$ARCPANEL/data/users/$1/user.conf" value="$3"
	if grep -q "^$key='" "$conf"; then
		value="${value//\\/\\\\}"
		value="${value//|/\\|}"
		value="${value//&/\\&}"
		sed -i "s|^$key='[^']*'|$key='$value'|" "$conf"
	else
		echo "$key='$3'" >> "$conf"
	fi
}

# Increase user counter
increase_user_value() {
	key="${2//$/}"
	factor="${3-1}"
	conf="$ARCPANEL/data/users/$1/user.conf"
	old=$(grep "$key=" $conf | cut -f 2 -d \')
	if [ -z "$old" ]; then
		old=0
	fi
	new=$((old + factor))
	sed -i "s/$key='$old'/$key='$new'/g" $conf
}

# Decrease user counter
decrease_user_value() {
	key="${2//$/}"
	factor="${3-1}"
	conf="$ARCPANEL/data/users/$1/user.conf"
	old=$(grep "$key=" $conf | cut -f 2 -d \')
	if [ -z "$old" ]; then
		old=0
	fi
	if [ "$old" -le 1 ]; then
		new=0
	else
		new=$((old - factor))
	fi
	if [ "$new" -lt 0 ]; then
		new=0
	fi
	sed -i "s/$key='$old'/$key='$new'/g" $conf
}

# Notify user
send_notice() {
	topic=$1
	notice=$2

	if [ "$notify" = 'yes' ]; then
		touch $USER_DATA/notifications.conf
		chmod 660 $USER_DATA/notifications.conf

		time_n_date=$(date +'%T %F')
		time=$(echo "$time_n_date" | cut -f 1 -d \ )
		date=$(echo "$time_n_date" | cut -f 2 -d \ )

		nid=$(grep "NID=" $USER_DATA/notifications.conf | cut -f 2 -d \')
		nid=$(echo "$nid" | sort -n | tail -n1)
		if [ -n "$nid" ]; then
			nid="$((nid + 1))"
		else
			nid=1
		fi

		str="NID='$nid' TOPIC='$topic' NOTICE='$notice' TYPE='$type'"
		str="$str ACK='no' TIME='$time' DATE='$date'"

		echo "$str" >> $USER_DATA/notifications.conf

		if [ -z "$(grep NOTIFICATIONS $USER_DATA/user.conf)" ]; then
			sed -i "s/^TIME/NOTIFICATIONS='yes'\nTIME/g" $USER_DATA/user.conf
		else
			update_user_value "$user" '$NOTIFICATIONS' "yes"
		fi
	fi
}

# Recalculate U_DISK value
recalc_user_disk_usage() {
	u_usage=0
	if [ -f "$USER_DATA/web.conf" ]; then
		usage=0
		dusage=$(grep 'U_DISK=' $USER_DATA/web.conf \
			| awk -F "U_DISK='" '{print $2}' | cut -f 1 -d \')
		for disk_usage in $dusage; do
			usage=$((usage + disk_usage))
		done
		d=$(grep "U_DISK_WEB='" $USER_DATA/user.conf | cut -f 2 -d \')
		sed -i "s/U_DISK_WEB='$d'/U_DISK_WEB='$usage'/g" $USER_DATA/user.conf
		u_usage=$((u_usage + usage))
	fi

	if [ -f "$USER_DATA/mail.conf" ]; then
		usage=0
		dusage=$(grep 'U_DISK=' $USER_DATA/mail.conf \
			| awk -F "U_DISK='" '{print $2}' | cut -f 1 -d \')
		for disk_usage in $dusage; do
			usage=$((usage + disk_usage))
		done
		d=$(grep "U_DISK_MAIL='" $USER_DATA/user.conf | cut -f 2 -d \')
		sed -i "s/U_DISK_MAIL='$d'/U_DISK_MAIL='$usage'/g" $USER_DATA/user.conf
		u_usage=$((u_usage + usage))
	fi

	if [ -f "$USER_DATA/db.conf" ]; then
		usage=0
		dusage=$(grep 'U_DISK=' $USER_DATA/db.conf \
			| awk -F "U_DISK='" '{print $2}' | cut -f 1 -d \')
		for disk_usage in $dusage; do
			usage=$((usage + disk_usage))
		done
		d=$(grep "U_DISK_DB='" $USER_DATA/user.conf | cut -f 2 -d \')
		sed -i "s/U_DISK_DB='$d'/U_DISK_DB='$usage'/g" $USER_DATA/user.conf
		u_usage=$((u_usage + usage))
	fi
	usage=$(grep -m 1 'U_DISK_DIRS=' $USER_DATA/user.conf | cut -f 2 -d "'")
	u_usage=$((u_usage + usage))
	old=$(grep "U_DISK='" $USER_DATA/user.conf | cut -f 2 -d \')
	sed -i "s/U_DISK='$old'/U_DISK='$u_usage'/g" $USER_DATA/user.conf
}

# Recalculate U_BANDWIDTH value
recalc_user_bandwidth_usage() {
	usage=0
	bandwidth_usage=$(grep 'U_BANDWIDTH=' $USER_DATA/web.conf \
		| awk -F "U_BANDWIDTH='" '{print $2}' | cut -f 1 -d \')
	for bandwidth in $bandwidth_usage; do
		usage=$((usage + bandwidth))
	done
	old=$(grep "U_BANDWIDTH='" $USER_DATA/user.conf | cut -f 2 -d \')
	sed -i "s/U_BANDWIDTH='$old'/U_BANDWIDTH='$usage'/g" $USER_DATA/user.conf
}

# Get next cron job id
get_next_cronjob() {
	if [ -z "$job" ]; then
		curr_str=$(grep "JOB=" $USER_DATA/cron.conf | cut -f 2 -d \' \
			| sort -n | tail -n1)
		job="$((curr_str + 1))"
	fi
}

# Sort cron jobs by id
sort_cron_jobs() {
	sort -n -k 2 -t \' $USER_DATA/cron.conf > $USER_DATA/cron.tmp
	mv -f $USER_DATA/cron.tmp $USER_DATA/cron.conf
}

# Sync cronjobs with system cron
sync_cron_jobs() {
	source_conf "$USER_DATA/user.conf"
	if [ -e "/var/spool/cron/crontabs" ]; then
		crontab="/var/spool/cron/crontabs/$user"
	else
		crontab="/var/spool/cron/$user"
	fi

	# remove file if exists
	if [ -e "$crontab" ]; then
		rm -f $crontab
	fi

	# touch new crontab file
	touch $crontab

	if [ "$CRON_REPORTS" = 'yes' ]; then
		echo "MAILTO=$CONTACT" > $crontab
		echo 'CONTENT_TYPE="text/plain; charset=utf-8"' >> $crontab
	else
		echo 'MAILTO=""' > $crontab
	fi

	while IFS= read -r line; do
		parse_object_kv_list "$line"
		if [ "$SUSPENDED" = 'no' ]; then
			echo "$MIN $HOUR $DAY $MONTH $WDAY $CMD" \
				| sed -e "s/%quote%/'/g" -e "s/%dots%/:/g" \
					>> $crontab
		fi
	done < $USER_DATA/cron.conf
	chown $user:$user $crontab
	chmod 600 $crontab
}

# Validates Local part email and mail alias
is_localpart_format_valid() {
	if [ ${#1} -eq 1 ]; then
		if ! [[ "$1" =~ ^[[:alnum:]]$ ]]; then
			check_result "$E_INVALID" "invalid $2 format :: $1"
		fi
	else
		if [ -n "$3" ]; then
			maxlenght=$(($3 - 2))
			# Allow leading and trailing special characters by adjusting the regex
			if ! [[ "$1" =~ ^[[:alnum:]_.-][[:alnum:]_.-]{0,$maxlenght}[[:alnum:]_.-]$ ]]; then
				check_result "$E_INVALID" "invalid $2 format :: $1"
			fi
		else
			# Allow leading and trailing special characters by adjusting the regex
			if ! [[ "$1" =~ ^[[:alnum:]_.-][[:alnum:]_.-]{0,28}[[:alnum:]_.-]$ ]]; then
				check_result "$E_INVALID" "invalid $2 format :: $1"
			fi
		fi
	fi
	if [ "$1" != "${1//[^[:ascii:]]/}" ]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}

# Username / ftp username format validator
is_user_format_valid() {
	if [ ${#1} -eq 1 ]; then
		if ! [[ "$1" =~ ^[[:alnum:]]$ ]]; then
			check_result "$E_INVALID" "invalid $2 format :: $1"
		fi
	else
		if [ -n "$3" ]; then
			maxlenght=$(($3 - 2))
			if ! [[ "$1" =~ ^[[:alnum:]][-._[:alnum:]]{0,$maxlenght}[[:alnum:]]$ ]]; then
				check_result "$E_INVALID" "invalid $2 format :: $1"
			fi
		else
			if ! [[ "$1" =~ ^[[:alnum:]][-._[:alnum:]]{0,28}[[:alnum:]]$ ]]; then
				check_result "$E_INVALID" "invalid $2 format :: $1"
			fi
		fi
	fi
	if [ "$1" != "${1//[^[:ascii:]]/}" ]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# Only for new users
	if [[ "$FROM_V_ADD_USER" == "true" ]]; then
		if ! [[ "$1" =~ ^[a-zA-Z][-_[:alnum:]]{0,28}[[:alnum:]]$ ]]; then
			check_result "$E_INVALID" "invalid $2 format :: $1"
		fi
	fi
}

# Domain format validator
is_domain_format_valid() {
	object_name=${2-domain}
	exclude='[][!@#$^&*()+={},<>?_/\\"|'\''`;%[:space:]]'
	if [[ $1 =~ $exclude ]] \
		|| [[ $1 =~ ^[0-9]+$ ]] \
		|| [[ $1 =~ \.\. ]] \
		|| [[ $1 =~ ^- ]] \
		|| [[ $1 =~ -$ ]] \
		|| [[ $1 =~ ^\. ]] \
		|| [[ $1 =~ \.$ ]] \
		|| [[ $1 =~ \.- ]] \
		|| [[ $1 =~ -\. ]] \
		|| [[ "$1" = "www" ]]; then
		check_result "$E_INVALID" "invalid $object_name format :: $1"
	fi
	is_no_new_line_format "$1"
}

# Alias forman validator
is_alias_format_valid() {
	local object
	local -a objects
	if [[ "$1" == *[[:cntrl:]]* ]]; then
		check_result "$E_INVALID" "invalid alias format"
	fi
	read -r -a objects <<< "${1//,/ }"
	for object in "${objects[@]}"; do
		exclude='[][!@#$^&()+={},<>?_/\\"|'\''`;%[:space:]]'
		if [[ $object =~ $exclude ]] \
			|| [[ $object =~ \.\. ]] \
			|| [[ $object =~ ^- ]] \
			|| [[ $object =~ -$ ]] \
			|| [[ $object =~ ^\. ]] \
			|| [[ $object =~ \.$ ]] \
			|| [[ $object =~ \.- ]] \
			|| [[ $object =~ -\. ]]; then
			check_result "$E_INVALID" "invalid alias format :: $object"
		fi
		if [[ "$object" =~ [*] ]] && ! [[ "$object" =~ ^[*]\..* ]]; then
			check_result "$E_INVALID" "invalid alias format :: $object"
		fi
	done
}

# The checks below give their value to PHP after "--": without it PHP reads a
# value that starts with "-" as its own option. Only the answer "0" passes.

# IP format validator
is_ip_format_valid() {
	object_name=${2-ip}
	valid=$($ARCPANEL_PHP -r '$ip=$argv[1]; echo (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) ? 0 : 1);' -- "$1")
	if [ "$valid" != "0" ]; then
		check_result "$E_INVALID" "invalid $object_name :: $1"
	fi
}

# IPv6 format validator
is_ipv6_format_valid() {
	object_name=${2-ipv6}
	valid=$($ARCPANEL_PHP -r '$ip=$argv[1]; echo (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) ? 0 : 1);' -- "$1")
	if [ "$valid" != "0" ]; then
		check_result "$E_INVALID" "invalid $object_name :: $1"
	fi
}

is_ip46_format_valid() {
	valid=$($ARCPANEL_PHP -r '$ip=$argv[1]; echo (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_IPV6) ? 0 : 1);' -- "$1")
	if [ "$valid" != "0" ]; then
		check_result "$E_INVALID" "invalid IP format :: $1"
	fi
}

is_ipv4_cidr_format_valid() {
	object_name=${2-ip}
	valid=$($ARCPANEL_PHP -r '[$ip, $net] = [...explode("/", $argv[1]), "32"]; echo (preg_match("/^(\d{1,3}\.){3}\d{1,3}$/", $ip) && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) && is_numeric($net) && $net >= 0 && $net <= 32) ? 0 : 1;' -- "$1")
	if [ "$valid" != "0" ]; then
		check_result "$E_INVALID" "invalid $object_name :: $1"
	fi
}

is_ipv6_cidr_format_valid() {
	object_name=${2-ipv6}
	valid=$($ARCPANEL_PHP -r '$cidr=$argv[1]; list($ip, $netmask) = [...explode("/", $cidr), 128]; echo ((filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) && $netmask <= 128) ? 0 : 1);' -- "$1")
	if [ "$valid" != "0" ]; then
		check_result "$E_INVALID" "invalid $object_name :: $1"
	fi
}

# IPv4 or IPv6 address with an optional prefix length (E40 firewall rules
# and bans)
is_ip_cidr_format_valid() {
	object_name=${2-ip}
	valid=$($ARCPANEL_PHP -r '
		$parts = explode("/", $argv[1]);
		if (count($parts) > 2) { exit("1"); }
		[$ip, $net] = [$parts[0], $parts[1] ?? null];
		if (str_contains($ip, ":")) {
			$max = 128;
			$ok = filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false;
		} else {
			$max = 32;
			$ok = preg_match("/^(\d{1,3}\.){3}\d{1,3}$/", $ip) && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false;
		}
		if ($ok && $net !== null) {
			$ok = ctype_digit($net) && (int) $net <= $max;
		}
		echo $ok ? 0 : 1;' -- "$1")
	if [ "$valid" != "0" ]; then
		check_result "$E_INVALID" "invalid $object_name :: $1"
	fi
}

# Address list of an access key (E43 B6): at most 20 distinct IPv4 or IPv6
# addresses or CIDR networks, comma separated; empty means no restriction
is_access_key_ips_format_valid() {
	if [ -z "$1" ]; then
		return 0
	fi
	valid=$($ARCPANEL_PHP -r '
		$list = explode(",", $argv[1]);
		if (count($list) > 20 || count($list) !== count(array_unique($list))) {
			exit("1");
		}
		foreach ($list as $entry) {
			$parts = explode("/", $entry);
			$ip = filter_var($parts[0], FILTER_VALIDATE_IP);
			if (count($parts) > 2 || $ip === false) {
				exit("1");
			}
			$max = str_contains($ip, ":") ? 128 : 32;
			if (count($parts) === 2 && (! ctype_digit($parts[1]) || (int) $parts[1] > $max)) {
				exit("1");
			}
		}
		echo "0";' -- "$1")
	if [ "$valid" != "0" ]; then
		check_result "$E_INVALID" "invalid allowed IP list :: $1"
	fi
}

# Expiry of an access key (E43 B6): a Unix time at least an hour and at most
# three years ahead; empty means no expiry
is_access_key_expiry_valid() {
	if [ -z "$1" ]; then
		return 0
	fi
	local now
	now="$(date +%s)"
	if ! [[ "$1" =~ ^[0-9]{1,12}$ ]] || [ "$1" -lt $((now + 3600)) ] || [ "$1" -gt "$(date -d '+3 years' +%s)" ]; then
		check_result "$E_INVALID" "invalid expiry :: $1 (a Unix time at least an hour and at most three years ahead)"
	fi
}

# Whether the address IP is in LIST, a comma list of addresses and CIDR
# networks of an access key (E43 B6)
is_ip_in_access_key_list() {
	$ARCPANEL_PHP -r '
		$ip = @inet_pton($argv[1]);
		if ($ip === false) {
			exit(1);
		}
		foreach (explode(",", $argv[2]) as $entry) {
			$parts = explode("/", trim($entry), 2);
			$net = @inet_pton($parts[0]);
			if ($net === false || strlen($net) !== strlen($ip)) {
				continue;
			}
			$bits = isset($parts[1]) ? (int) $parts[1] : strlen($net) * 8;
			$bytes = intdiv($bits, 8);
			$rest = $bits % 8;
			if (substr($ip, 0, $bytes) !== substr($net, 0, $bytes)) {
				continue;
			}
			if ($rest === 0 || ((ord($ip[$bytes]) ^ ord($net[$bytes])) & (0xff << (8 - $rest)) & 0xff) === 0) {
				exit(0);
			}
		}
		exit(1);' -- "$1" "$2"
}

# Restrictions of an access key, after its secret was checked (E43 B6): an
# expired key fails like a wrong secret (E_PASSWORD); a client address
# outside the key's list fails with FOREIGN_CODE and MESSAGE. Reads EXPIRES
# and ALLOWED_IPS of the sourced key file.
check_access_key_restrictions() {
	local access_key_id="$1" ip="$2" foreign_code="$3" message="$4"
	if [[ "$EXPIRES" =~ ^[0-9]+$ ]] && [ "$EXPIRES" -le "$(date +%s)" ]; then
		check_result "$E_PASSWORD" "Key $access_key_id has expired"
	fi
	if [ -n "$ALLOWED_IPS" ] && ! is_ip_in_access_key_list "$ip" "$ALLOWED_IPS"; then
		check_result "$foreign_code" "$message"
	fi
}

is_netmask_format_valid() {
	object_name=${2-netmask}
	valid=$($ARCPANEL_PHP -r '$netmask=$argv[1]; echo (preg_match("/^(128|192|224|240|248|252|254|255)\.(0|128|192|224|240|248|252|254|255)\.(0|128|192|224|240|248|252|254|255)\.(0|128|192|224|240|248|252|254|255)/", $netmask) ? 0 : 1);' -- "$1")
	if [ "$valid" != "0" ]; then
		check_result "$E_INVALID" "invalid $object_name :: $1"
	fi
}

# Proxy extention format validator
is_extention_format_valid() {
	exclude="[!|#|$|^|&|(|)|+|=|{|}|:|@|<|>|?|/|\|\"|'|;|%|\`| ]"
	if [[ "$1" =~ $exclude ]]; then
		check_result "$E_INVALID" "invalid proxy extention format :: $1"
	fi
	is_no_new_line_format "$1"
}

# Number format validator
is_number_format_valid() {
	object_name=${2-number}
	if ! [[ "$1" =~ ^[0-9]+$ ]]; then
		check_result "$E_INVALID" "invalid $object_name format :: $1"
	fi
}

# Autoreply format validator
is_autoreply_format_valid() {
	if [ 10240 -le ${#1} ]; then
		check_result "$E_INVALID" "invalid autoreply format :: $1"
	fi
}

# Boolean format validator
is_boolean_format_valid() {
	if [ "$1" != 'yes' ] && [ "$1" != 'no' ]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}

# Refresh IPset format validator
is_refresh_ipset_format_valid() {
	if [ "$1" != 'load' ] && [ "$1" != 'yes' ] && [ "$1" != 'no' ]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}

# Common format validator
is_common_format_valid() {
	exclude="[!|#|$|^|&|(|)|+|=|{|}|:|<|>|?|/|\|\"|'|;|%|\`| ]"
	if [[ "$1" =~ $exclude ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	if [ 400 -le ${#1} ]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	if [[ "$1" =~ @ ]] && [ ${#1} -gt 1 ]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	if [[ $1 =~ \* ]]; then
		if [[ "$(echo $1 | grep -o '\*\.' | wc -l)" -eq 0 ]] && [[ $1 != '*' ]]; then
			check_result "$E_INVALID" "invalid $2 format :: $1"
		fi
	fi
	if [[ $(echo -n "$1" | tail -c 1) =~ [^a-zA-Z0-9_*@.] ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	if [[ $(echo -n "$1" | grep -c '\.\.') -gt 0 ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	if [[ $(echo -n "$1" | head -c 1) =~ [^a-zA-Z0-9_*@] ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	if [[ $(echo -n "$1" | grep -c '\-\-') -gt 0 ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	if [[ $(echo -n "$1" | grep -c '\_\_') -gt 0 ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	is_no_new_line_format "$1"
}

# Common format validator for fields that need spaces
is_common_format_spaces_valid() {
	# Block injection chars but allow spaces
	exclude="[!|#|$|^|&|(|)|+|=|{|}|:|<|>|?|/|\|\"|'|;|%|\`]"

	# Block tabs, newlines, carriage returns
	if [[ "$1" == *$'\t'* || "$1" == *$'\n'* || "$1" == *$'\r'* || "$1" == *$'\v'* || "$1" == *$'\f'* ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# No leading/trailing spaces
	if [[ "$1" == " "* || "$1" == *" " ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# No multiple consecutive spaces
	if [[ "$1" =~ "  " ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# Check excluded chars
	if [[ "$1" =~ $exclude ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# Max length
	if [ 400 -le ${#1} ]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# No @ (except single char)
	if [[ "$1" =~ @ ]] && [ ${#1} -gt 1 ]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# No wildcards
	if [[ "$1" =~ \* ]]; then
		if [[ "$(echo "$1" | grep -o '\*\.' | wc -l)" -eq 0 ]] && [[ "$1" != '*' ]]; then
			check_result "$E_INVALID" "invalid $2 format :: $1"
		fi
	fi

	# Must end with alphanumeric
	if [[ $(echo -n "$1" | tail -c 1) =~ [^a-zA-Z0-9] ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# No consecutive dots
	if [[ $(echo -n "$1" | grep -c '\.\.') -gt 0 ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# Must start with alphanumeric
	if [[ $(echo -n "$1" | head -c 1) =~ [^a-zA-Z0-9] ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# No consecutive dashes
	if [[ $(echo -n "$1" | grep -c '\-\-') -gt 0 ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	# No consecutive underscores
	if [[ $(echo -n "$1" | grep -c '\_\_') -gt 0 ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi

	is_no_new_line_format "$1"
}

is_no_new_line_format() {
	if [[ "$1" == *[[:cntrl:]]* ]]; then
		check_result "$E_INVALID" "invalid value: control characters are not allowed"
	fi
}

is_string_format_valid() {
	exclude="[!|#|$|^|&|(|)|+|=|{|}|:|<|>|?|/|\|\"|'|;|%|\`]"
	if [[ "$1" =~ $exclude ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	is_no_new_line_format "$1"
}
is_cron_command_valid_format() {
	if [[ "$1" == *'`'* ]] || [[ "$1" == *$'\n'* ]] || [[ "$1" == *$'\r'* ]]; then
		check_result "$E_INVALID" "Invalid cron command format"
	fi
}
# Database format validator
is_database_format_valid() {
	exclude="[!|@|#|$|^|&|*|(|)|+|=|{|}|:|,|<|>|?|/|\|\"|'|;|%|\`| ]"
	if [[ "$1" =~ $exclude ]] || [ 64 -le ${#1} ]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	is_no_new_line_format "$1"
}

# Date format validator
is_date_format_valid() {
	if ! [[ "$1" =~ ^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$ ]]; then
		check_result "$E_INVALID" "invalid date format :: $1"
	fi
}

# Database user validator
is_dbuser_format_valid() {
	exclude="[!|@|#|$|^|&|*|(|)|+|=|{|}|:|,|<|>|?|/|\|\"|'|;|%|\`| ]"
	if [ 33 -le ${#1} ]; then
		check_result "$E_INVALID" "mysql username can be up to 32 characters long"
	fi
	if [[ "$1" =~ $exclude ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
	is_no_new_line_format "$1"
}

# DNS record type validator
is_dns_type_format_valid() {
	is_valid=$(
		$ARCPANEL_PHP -- "$1" << 'EOPHP'
	<?php
	$type = $argv[1];
	$known_types = array("A","AAAA","NS","CNAME","MX","TXT","SRV","DNSKEY",
	"KEY","IPSECKEY","PTR","SPF","TLSA","CAA","DS");
	echo in_array($type, $known_types, true) ? "0" : "1";
EOPHP
	)
	if [ "$is_valid" -ne 0 ]; then
		check_result "$E_INVALID" "invalid dns record type format :: $1"
	fi
}

# DNS record validator
is_dns_record_format_valid() {
	is_no_new_line_format "$1"

	json_from_php=$(
		$ARCPANEL_PHP "$ARCPANEL/func/internal/dns_record_validator.php" "$1" "$rtype" "$priority"
	)
	check_result $? "dns record validation failed :: $1" "$E_INVALID"

	is_valid=$(jq -er '.valid' <<< "$json_from_php")
	if [ $? -ne 0 ]; then
		check_result "$E_INVALID" "dns record validation failed :: $1"
	fi
	if [ "$is_valid" != 'true' ]; then
		error_message=$(jq -r '.error_message // "invalid dns record format"' <<< "$json_from_php")
		check_result "$E_INVALID" "$error_message :: $1"
	fi
	cleaned_record=$(jq -r '.cleaned_record // empty' <<< "$json_from_php")
	if [ -n "$cleaned_record" ]; then
		dvalue="$cleaned_record"
	fi
	updated_priority=$(jq -r '.new_priority // empty' <<< "$json_from_php")
	if [ -n "$updated_priority" ]; then
		priority="$updated_priority"
	fi
}

# Email format validator
is_email_format_valid() {
	if [[ ! "$1" =~ ^[A-Za-z0-9._%+-]+@[[:alnum:].-]+\.[A-Za-z]{2,63}$ ]]; then
		if [[ ! "$1" =~ ^[A-Za-z0-9._%+-]+@[[:alnum:].-]+\.(xn--)[[:alnum:]]{2,63}$ ]]; then
			check_result "$E_INVALID" "invalid email format :: $1"
		fi
	fi
}

# Firewall action validator
is_fw_action_format_valid() {
	if [ "$1" != "ACCEPT" ] && [ "$1" != 'DROP' ]; then
		check_result "$E_INVALID" "invalid action format :: $1"
	fi
}

# Firewall protocol validator
is_fw_protocol_format_valid() {
	if [ "$1" != "ICMP" ] && [ "$1" != 'UDP' ] && [ "$1" != 'TCP' ]; then
		check_result "$E_INVALID" "invalid protocol format :: $1"
	fi
}

# Firewall port validator: 0 (every port), or a list of ports and ranges
# (22, 80,443, 12000-12100, 1:65535) of ports 1 to 65535, each range from a
# lower to a higher port; nft refuses or misreads anything else
is_fw_port_format_valid() {
	local item='[1-9][0-9]{0,4}([-:][1-9][0-9]{0,4})?' part low high
	[ "$1" = '0' ] && return
	if [ "${#1}" -gt 78 ] || ! [[ "$1" =~ ^$item(,$item)*$ ]]; then
		check_result "$E_INVALID" "invalid port format and/or more than 78 chars used :: $1"
	fi
	for part in ${1//,/ }; do
		low="${part%%[-:]*}"
		high="${part##*[-:]}"
		if [ "$low" -gt 65535 ] || [ "$high" -gt 65535 ] || { [ "$low" != "$part" ] && [ "$low" -ge "$high" ]; }; then
			check_result "$E_INVALID" "invalid port format :: $1"
		fi
	done
}

# Firewall chain validator: the chain names nft sets, which take no "|"
is_fw_chain_format_valid() {
	if ! [[ "$1" =~ ^[a-zA-Z0-9][-._a-zA-Z0-9]{0,64}[a-zA-Z0-9]$ ]]; then
		check_result "$E_INVALID" "invalid chain format :: $1"
	fi
}

# DNS record id validator
is_id_format_valid() {
	if ! [[ "$1" =~ ^[1-9][0-9]*$ ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}

# Integer validator
is_int_format_valid() {
	if ! [[ "$1" =~ ^[0-9]+$ ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}

# Interface validator
is_interface_format_valid() {
	nic_names="$(ip -d -j link show | jq -r '.[] | if .link_type == "loopback" then empty else .ifname, if .altnames then .altnames[] else empty end end')"
	if [[ -z "$1" || "$1" == *[[:cntrl:]]* ]] || ! grep -qxF -- "$1" <<< "$nic_names"; then
		check_result "$E_INVALID" "invalid interface format :: $1"
	fi
}

# IP status validator
is_ip_status_format_valid() {
	if [ "$1" != 'shared' ] && [ "$1" != 'dedicated' ]; then
		check_result "$E_INVALID" "invalid status format :: $1"
	fi
}

# Comment validator: a literal space only, never another blank or a line
# break, because comments are written into records (E39 W5 §4)
is_comment_format_valid() {
	if ! [[ "$1" =~ ^[[:alnum:]][[:alnum:]\ ._-]{0,64}[[:alnum:]]$ ]]; then
		check_result "$E_INVALID" "invalid $2 format"
	fi
}

# User notification topic validator - plain text, single line only.
# Rendered client-side with Alpine's x-text, but line breaks would still
# corrupt the flat-file notifications.conf format, so they're rejected here.
is_notification_topic_valid() {
	local str="$1"

	if [[ "$str" == *$'\n'* ]] || [[ "$str" == *$'\r'* ]]; then
		check_result "$E_INVALID" "invalid topic format :: line breaks are not allowed"
	fi
	if [ ${#str} -gt 255 ]; then
		check_result "$E_INVALID" "invalid topic format :: too long"
	fi
}

# User notification body validator. NOTICE is rendered client-side with
# Alpine's x-html (raw HTML), and its actual sanitization is done by
# func/internal/sanitize_html.php (Symfony HtmlSanitizer allow-list) before
# it's stored. This just guards the flat-file notifications.conf format,
# which breaks if a value spans multiple lines or is unreasonably large.
is_notification_notice_valid() {
	local str="$1"

	if [[ "$str" == *$'\n'* ]] || [[ "$str" == *$'\r'* ]]; then
		check_result "$E_INVALID" "invalid notice format :: line breaks are not allowed"
	fi
	if [ ${#str} -gt 4000 ]; then
		check_result "$E_INVALID" "invalid notice format :: too long"
	fi
}

# Cron validator: one crontab field, a comma list of *, */STEP, N, N-M or
# N-M/STEP with numbers in the field's range (E39 W5 §6.1; the same rule as
# web-app/app/Rules/CronField.php)
is_cron_format_valid() {
	local value="$1" min=0 max=59 item low high step
	local -a items
	case "$2" in
		hour) max=23 ;;
		day) min=1 max=31 ;;
		month) min=1 max=12 ;;
		wday) max=7 ;;
	esac
	if [[ -z "$value" || ${#value} -gt 128 || ! "$value" =~ ^[0-9*/,-]+$ ]]; then
		check_result "$E_INVALID" "invalid $2 format"
	fi
	if [[ "$value" == ,* || "$value" == *, || "$value" == *,,* ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $value"
	fi
	IFS=',' read -r -a items <<< "$value"
	if [ "${#items[@]}" -gt 64 ]; then
		check_result "$E_INVALID" "invalid $2 format :: $value"
	fi
	for item in "${items[@]}"; do
		step=''
		if [[ "$item" =~ ^\*(/([0-9]{1,2}))?$ ]]; then
			step="${BASH_REMATCH[2]}"
		elif [[ "$item" =~ ^([0-9]{1,2})(-([0-9]{1,2})(/([0-9]{1,2}))?)?$ ]]; then
			low=$((10#${BASH_REMATCH[1]}))
			high="${BASH_REMATCH[3]}"
			step="${BASH_REMATCH[5]}"
			if [ -n "$high" ]; then
				high=$((10#$high))
			else
				high=$low
			fi
			if [ "$low" -lt "$min" ] || [ "$high" -gt "$max" ] || [ "$low" -gt "$high" ]; then
				check_result "$E_INVALID" "invalid $2 format :: $value"
			fi
		else
			check_result "$E_INVALID" "invalid $2 format :: $value"
		fi
		if [ -n "$step" ] && { [ $((10#$step)) -lt 1 ] || [ $((10#$step)) -gt "$max" ]; }; then
			check_result "$E_INVALID" "invalid $2 format :: $value"
		fi
	done
}

# Validate CPU Quota:
is_valid_cpu_quota() {
	local cpu_quota="$1"
	if [[ ! "$cpu_quota" =~ ^[1-9][0-9]*%$ ]]; then
		check_result "$E_INVALID" "Invalid CPU Quota format: $cpu_quota"
	fi
}

# Validate CPU Quota Period:
is_valid_cpu_quota_period() {
	if [[ ! "$1" =~ ^[0-9]+(ms|s)$ ]]; then
		check_result "$E_INVALID" "Invalid CPU Quota Period format :: $1"
	fi
}

# Validate Memory Size:
is_valid_memory_size() {
	if [[ ! "$1" =~ ^[0-9]+[KMGTK]?$ ]]; then
		check_result "$E_INVALID" "Invalid Memory Size format :: $1"
	fi
}

# Validate Swap Size:
is_valid_swap_size() {
	if [[ ! "$1" =~ ^[0-9]+[KMGTK]?$ ]]; then
		check_result "$E_INVALID" "Invalid Swap Size format :: $1"
	fi
}

is_object_name_format_valid() {
	if ! [[ "$1" =~ ^[-\ ._[:alnum:]]{1,50}$ ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}
# Name validator
is_name_format_valid() {
	exclude="['\"<>\$\`\\]"
	if [[ "$1" =~ $exclude ]]; then
		check_result "$E_INVALID" "Invalid $2 contains qoutes (\" or ') :: $1"
	fi
	is_no_new_line_format "$1"
}

# Object validator
is_object_format_valid() {
	if ! [[ "$1" =~ ^[[:alnum:]][-._[:alnum:]]{0,64}[[:alnum:]]$ ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}

# Restic snapshot validator: a hexadecimal ID or "latest", so that the value
# can never be read as an option (E39 W1 D4)
is_snapshot_id_valid() {
	if ! [[ "$1" =~ ^([0-9a-f]{8,64}|latest)$ ]]; then
		check_result "$E_INVALID" "invalid snapshot format :: $1"
	fi
}

# Role validator
is_role_valid() {
	if ! [[ "$1" =~ ^admin$|^user$|^reseller$|^dns-cluster$ ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}

# Password validator
is_password_format_valid() {
	if [ "${#1}" -lt '6' ]; then
		check_result "$E_INVALID" "invalid password format :: $1"
	fi
}
# Missing function -
# Before: validate_format_shell
# After: is_format_valid_shell
is_format_valid_shell() {
	if [[ -z "$1" || ! "$1" =~ ^[[:alnum:]/._-]+$ ]] \
		|| ! awk -v s="$1" '$0 == s || (s !~ /\// && $0 ~ /\// && substr($0, length($0) - length(s)) == "/" s) { f = 1 } END { exit !f }' /etc/shells; then
		echo "Error: shell $1 is not valid"
		log_event "$E_INVALID" "$EVENT"
		exit $E_INVALID
	fi
}

# Service name validator
is_service_format_valid() {
	if ! [[ "$1" =~ ^[[:alnum:]][-._[:alnum:]]{0,64}$ ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}

is_hash_format_valid() {
	if ! [[ "$1" =~ ^[[:alnum:]:=_-]{1,80}$ ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $1"
	fi
}

# Certificates Key Algorithm validator
is_key_algo_format_valid() {
	if ! [[ "$1" =~ ^(rsa|ecdsa-256|ecdsa-384)$ ]]; then
		check_result "$E_INVALID" "invalid key_algo format :: $1"
	fi
}

# Format validation controller
is_format_valid() {
	for arg_name in $*; do
		arg="${!arg_name}"
		if [ -n "$arg" ]; then
			case $arg_name in
				access_key_id) is_access_key_id_format_valid "$arg" "$arg_name" ;;
				account) is_localpart_format_valid "$arg" "$arg_name" '64' ;;
				action) is_fw_action_format_valid "$arg" ;;
				active) is_boolean_format_valid "$arg" 'active' ;;
				aliases) is_alias_format_valid "$arg" ;;
				alias) is_alias_format_valid "$arg" ;;
				antispam) is_boolean_format_valid "$arg" 'antispam' ;;
				antivirus) is_boolean_format_valid "$arg" 'antivirus' ;;
				autoreply) is_autoreply_format_valid "$arg" ;;
				backup) is_object_format_valid "$arg" 'backup' ;;
				charset) is_object_format_valid "$arg" "$arg_name" ;;
				charsets) is_common_format_valid "$arg" 'charsets' ;;
				chain) is_fw_chain_format_valid "$arg" ;;
				comment) is_comment_format_valid "$arg" 'comment' ;;
				cron_command) is_cron_command_valid_format "$arg" ;;
				database) is_database_format_valid "$arg" 'database' ;;
				day) is_cron_format_valid "$arg" $arg_name ;;
				dbpass) is_password_format_valid "$arg" ;;
				dbuser) is_dbuser_format_valid "$arg" 'dbuser' ;;
				dkim) is_boolean_format_valid "$arg" 'dkim' ;;
				dkim_size) is_int_format_valid "$arg" ;;
				domain) is_domain_format_valid "$arg" ;;
				dom_alias) is_alias_format_valid "$arg" ;;
				dvalue) is_dns_record_format_valid "$arg" ;;
				email) is_email_format_valid "$arg" ;;
				email_forward) is_email_format_valid "$arg" ;;
				exp) is_date_format_valid "$arg" ;;
				extentions) is_common_format_valid "$arg" 'extentions' ;;
				format) is_type_valid 'plain json shell csv' "$arg" ;;
				ftp_password) is_password_format_valid "$arg" ;;
				ftp_user) is_user_format_valid "$arg" "$arg_name" ;;
				hash) is_hash_format_valid "$arg" "$arg_name" ;;
				host) is_object_format_valid "$arg" "$arg_name" ;;
				hour) is_cron_format_valid "$arg" $arg_name ;;
				id) is_id_format_valid "$arg" 'id' ;;
				iface) is_interface_format_valid "$arg" ;;
				ip) is_ip_format_valid "$arg" ;;
				ipv6) is_ipv6_format_valid "$arg" ;;
				ip46) is_ip46_format_valid "$arg" ;;
				ipv4_cidr) is_ipv4_cidr_format_valid "$arg" ;;
				ipv6_cidr) is_ipv6_cidr_format_valid "$arg" ;;
				ip_cidr) is_ip_cidr_format_valid "$arg" ;;
				ip_name) is_domain_format_valid "$arg" 'IP name' ;;
				ip_status) is_ip_status_format_valid "$arg" ;;
				job) is_int_format_valid "$arg" 'job' ;;
				key) is_common_format_valid "$arg" "$arg_name" ;;
				key_algo) is_key_algo_format_valid "$arg" ;;
				malias) is_localpart_format_valid "$arg" "$arg_name" '64' ;;
				max_db) is_int_format_valid "$arg" 'max db' ;;
				min) is_cron_format_valid "$arg" $arg_name ;;
				month) is_cron_format_valid "$arg" $arg_name ;;
				name) is_name_format_valid "$arg" "name" ;;
				nat_ip) is_ip_format_valid "$arg" ;;
				netmask) is_netmask_format_valid "$arg" 'netmask' ;;
				newid) is_int_format_valid "$arg" 'id' ;;
				notice) is_notification_notice_valid "$arg" ;;
				ns1) is_domain_format_valid "$arg" 'ns1' ;;
				ns2) is_domain_format_valid "$arg" 'ns2' ;;
				ns3) is_domain_format_valid "$arg" 'ns3' ;;
				ns4) is_domain_format_valid "$arg" 'ns4' ;;
				ns5) is_domain_format_valid "$arg" 'ns5' ;;
				ns6) is_domain_format_valid "$arg" 'ns6' ;;
				ns7) is_domain_format_valid "$arg" 'ns7' ;;
				ns8) is_domain_format_valid "$arg" 'ns8' ;;
				object) is_object_name_format_valid "$arg" 'object' ;;
				package) is_object_format_valid "$arg" "$arg_name" ;;
				password) is_password_format_valid "$arg" ;;
				priority) is_int_format_valid $arg ;;
				port) is_int_format_valid "$arg" 'port' ;;
				port_ext) is_fw_port_format_valid "$arg" ;;
				protocol) is_fw_protocol_format_valid "$arg" ;;
				proxy_ext) is_extention_format_valid "$arg" ;;
				quota) is_int_format_valid "$arg" 'quota' ;;
				rate) is_int_format_valid "$arg" 'rate' ;;
				record) is_common_format_valid "$arg" 'record' ;;
				reject) is_boolean_format_valid "$arg" 'reject' ;;
				restart) is_restart_format_valid "$arg" 'restart' ;;
				role) is_role_valid "$arg" 'role' ;;
				rtype) is_dns_type_format_valid "$arg" ;;
				rule) is_int_format_valid "$arg" "rule id" ;;
				service) is_service_format_valid "$arg" "$arg_name" ;;
				secret_access_key) is_secret_access_key_format_valid "$arg" "$arg_name" ;;
				snapshot) is_snapshot_id_valid "$arg" ;;
				soa) is_domain_format_valid "$arg" 'SOA' ;;
				#missing command: is_format_valid_shell
				shell) is_format_valid_shell "$arg" ;;
				ssl_dir) is_folder_exists "$arg" "$arg_name" ;;
				stats_pass) is_password_format_valid "$arg" ;;
				stats_user) is_user_format_valid "$arg" "$arg_name" ;;
				template) is_object_format_valid "$arg" "$arg_name" ;;
				theme) is_common_format_valid "$arg" "$arg_name" ;;
				topic) is_notification_topic_valid "$arg" ;;
				ttl) is_int_format_valid "$arg" 'ttl' ;;
				user) is_user_format_valid "$arg" $arg_name ;;
				wday) is_cron_format_valid "$arg" $arg_name ;;
				value) is_common_format_valid "$arg" $arg_name ;;
			esac
		fi
	done
}

is_folder_exists() {
	if [ ! -d "$1" ]; then
		check_result "$E_NOTEXIST" "folder $1 does not exist"
	fi
}

is_command_valid_format() {
	if [[ ! "$1" =~ ^v-[[:alnum:]][-._[:alnum:]]{0,64}[[:alnum:]]$ ]]; then
		check_result "$E_INVALID" "Invalid command format"
	fi
	if [[ -n $(echo "$1" | grep -e '\-\-') ]]; then
		check_result "$E_INVALID" "Invalid command format"
	fi
}
# Check access_key_id name
# Don't work with legacy key format
is_access_key_id_format_valid() {
	local hash="$1"

	# ACCESS_KEY_ID format validation
	if ! [[ "$hash" =~ ^[[:alnum:]]{20}$ ]]; then
		check_result "$E_INVALID" "invalid $2 format :: $hash"
	fi
}

# SECRET_ACCESS_KEY format validation
is_secret_access_key_format_valid() {
	local hash="$1"

	if ! [[ "$hash" =~ ^[[:alnum:]_.+/^~=%-]{40}$ ]]; then
		check_result "$E_INVALID" "invalid $2 format"
	fi
}

# True when an access-key file has the shape v-add-access-key writes: one
# KEY='value' line per key. source_conf lets a later line win, so a file that
# names a key twice is refused by every reader (E39 W5 §4).
access_key_file_ok() {
	local file="$1" line name seen=" "
	[[ -f "$file" && ! -L "$file" ]] || return 1
	while IFS= read -r line || [[ -n "$line" ]]; do
		[[ -z "$line" ]] && continue
		[[ "$line" =~ ^([A-Z_]+)=\'[^\']*\'$ ]] || return 1
		name="${BASH_REMATCH[1]}"
		[[ "$seen" == *" $name "* ]] && return 1
		seen+="$name "
	done < "$file"
	return 0
}

# Checks if the secret belongs to the access key
check_access_key_secret() {
	local access_key_id="$(basename "$1")"
	local secret_access_key=$2
	local -n key_user=$3

	if [[ -z "$access_key_id" || ! -f "$ARCPANEL/data/access-keys/${access_key_id}" ]]; then
		check_result "$E_PASSWORD" "Access key $access_key_id doesn't exist"
	fi
	if ! access_key_file_ok "$ARCPANEL/data/access-keys/${access_key_id}"; then
		check_result "$E_FORBIDEN" "Access key $access_key_id is damaged"
	fi

	if [[ -z "$secret_access_key" ]]; then
		check_result "$E_PASSWORD" "Secret key not provided for key $access_key_id"
	elif ! [[ "$secret_access_key" =~ ^[[:alnum:]_.+/^~=%-]{40}$ ]]; then
		check_result "$E_PASSWORD" "Invalid secret key for key $access_key_id"
	else
		SECRET_ACCESS_KEY="" EXPIRES="" ALLOWED_IPS=""
		source_conf "$ARCPANEL/data/access-keys/${access_key_id}"

		if [[ -z "$SECRET_ACCESS_KEY" || "$SECRET_ACCESS_KEY" != "$secret_access_key" ]]; then
			check_result "$E_PASSWORD" "Invalid secret key for key $access_key_id"
		fi
	fi

	key_user="$USER"
}

# Checks if the key belongs to the user
check_access_key_user() {
	local access_key_id="$(basename "$1")"
	local user=$2

	if [[ -z "$access_key_id" || ! -f "$ARCPANEL/data/access-keys/${access_key_id}" ]]; then
		check_result "$E_FORBIDEN" "Access key $access_key_id doesn't exist"
	fi
	if ! access_key_file_ok "$ARCPANEL/data/access-keys/${access_key_id}"; then
		check_result "$E_FORBIDEN" "Access key $access_key_id is damaged"
	fi

	if [[ -z "$user" ]]; then
		check_result "$E_FORBIDEN" "User not provided"
	else
		USER=""
		source_conf "$ARCPANEL/data/access-keys/${access_key_id}"

		if [[ -z "$USER" || "$USER" != "$user" ]]; then
			check_result "$E_FORBIDEN" "key $access_key_id does not belong to the user $user"
		fi
	fi
}

# Checks if the key is allowed to run the command
check_access_key_cmd() {
	local access_key_id="$(basename "$1")"
	local cmd=$2
	local -n user_arg_position=$3

	if [[ "$DEBUG_MODE" = "true" ]]; then
		new_timestamp
		echo "[$date:$time] $1 $2" >> /var/log/arcpanel/api.log
	fi
	if [[ -z "$access_key_id" || ! -f "$ARCPANEL/data/access-keys/${access_key_id}" ]]; then
		check_result "$E_FORBIDEN" "Access key $access_key_id doesn't exist"
	fi
	if ! access_key_file_ok "$ARCPANEL/data/access-keys/${access_key_id}"; then
		check_result "$E_FORBIDEN" "Access key $access_key_id is damaged"
	fi

	if [[ -z "$cmd" ]]; then
		check_result "$E_FORBIDEN" "Command not provided"
	elif [[ "$cmd" = 'v-make-tmp-file' ]]; then
		USER="" PERMISSIONS=""
		source_conf "${ARCPANEL}/data/access-keys/${access_key_id}"
		local allowed_commands
		if [[ -n "$PERMISSIONS" ]]; then
			allowed_commands="$(get_apis_commands "$PERMISSIONS")"
			if [[ -z "$(echo ",${allowed_commands}," | grep ",${arc_command},")" ]]; then
				check_result "$E_FORBIDEN" "Key $access_key_id don't have permission to run the command $arc_command"
			fi
		elif [[ -z "$PERMISSIONS" && "$USER" != "$ROOT_USER" ]]; then
			check_result "$E_FORBIDEN" "Key $access_key_id don't have permission to run the command $arc_command"
		fi
		user_arg_position="0"
	elif [[ ! -e "$BIN/$cmd" ]]; then
		check_result "$E_FORBIDEN" "Command $cmd not found"
	else
		USER="" PERMISSIONS=""
		source_conf "${ARCPANEL}/data/access-keys/${access_key_id}"

		local allowed_commands
		if [[ -n "$PERMISSIONS" ]]; then
			allowed_commands="$(get_apis_commands "$PERMISSIONS")"
			if [[ -z "$(echo ",${allowed_commands}," | grep ",${arc_command},")" ]]; then
				check_result "$E_FORBIDEN" "Key $access_key_id don't have permission to run the command $arc_command"
			fi
		elif [[ -z "$PERMISSIONS" && "$USER" != "$ROOT_USER" ]]; then
			check_result "$E_FORBIDEN" "Key $access_key_id don't have permission to run the command $arc_command"
		fi

		if [[ "$USER" == "$ROOT_USER" ]]; then
			# Admin can run commands for any user
			user_arg_position="0"
		else
			user_arg_position="$(search_command_arg_position "$arc_command" "USER")"
			if ! [[ "$user_arg_position" =~ ^[0-9]+$ ]]; then
				check_result "$E_FORBIDEN" "Command $arc_command not found"
			fi
		fi
	fi
}

# Domain argument formatting
format_domain() {
	if [[ "$domain" = *[![:ascii:]]* ]]; then
		if [[ "$domain" =~ [[:upper:]] ]]; then
			domain=$(echo "$domain" | sed 's/[[:upper:]].*/\L&/')
		fi
	else
		if [[ "$domain" =~ [[:upper:]] ]]; then
			domain=$(echo "$domain" | tr '[:upper:]' '[:lower:]')
		fi
	fi
	if [[ "$domain" =~ ^www\..* ]]; then
		domain=$(echo "$domain" | sed -e "s/^www.//")
	fi
	if [[ "$domain" =~ .*\.$ ]]; then
		domain=$(echo "$domain" | sed -e "s/[.]*$//g")
	fi
	if [[ "$domain" =~ ^\. ]]; then
		domain=$(echo "$domain" | sed -e "s/^[.]*//")
	fi
	# Remove white spaces
	domain=$(echo $domain | sed 's/^[ \t]*//;s/[ \t]*$//')
}

format_domain_idn() {
	if [ -z "$domain_idn" ]; then
		domain_idn=$domain
	fi
	if [[ "$domain_idn" = *[![:ascii:]]* ]]; then
		domain_idn=$(idn2 --quiet $domain_idn)
	fi
}

format_aliases() {
	if [ -n "$aliases" ] && [ "$aliases" != 'none' ]; then
		aliases=$(echo $aliases | tr '[:upper:]' '[:lower:]' | tr ',' '\n')
		aliases=$(echo "$aliases" | sed -e "s/\.$//" | sort -u)
		aliases=$(echo "$aliases" | tr -s '.')
		aliases=$(echo "$aliases" | sed -e "s/[.]*$//g")
		aliases=$(echo "$aliases" | sed -e "s/^[.]*//")
		aliases=$(echo "$aliases" | sed -e "/^$/d")
		aliases=$(echo "$aliases" | tr '\n' ',' | sed -e "s/,$//")
	fi
}

is_restart_format_valid() {
	if [ -n "$1" ]; then
		if [ "$1" != 'yes' ] && [ "$1" != 'no' ] && [ "$1" != 'ssl' ] && [ "$1" != 'reload' ] && [ "$1" != 'updatessl' ] && [ "$1" != "scheduled" ]; then
			check_result "$E_INVALID" "invalid $2 format :: $1"
		fi
	fi
}

check_backup_conditions() {
	# Checking load average
	la=$(awk -F'[. ]' '{print $1}' /proc/loadavg)
	# i=0
	while [ "$la" -ge "$BACKUP_LA_LIMIT" ]; do
		echo -e "$(date "+%F %T") Load Average $la"
		sleep 60
		la=$(awk -F'[. ]' '{print $1}' /proc/loadavg)
	done
}

# Define download function
download_file() {
	local url=$1
	local destination=$2
	local force=$3

	# Default destination is the curent working directory
	local dstopt=""

	if [ -n "$(echo "$url" | grep -E "\.(gz|gzip|bz2|zip|xz)$")" ]; then
		# When an archive file is downloaded it will be first saved localy
		dstopt="--directory-prefix=$ARCHIVE_DIR"
		local is_archive="true"
		local filename="${url##*/}"
		if [ -z "$filename" ]; then
			echo >&2 "[!] No filename was found in url, exiting ($url)"
			exit 1
		fi
		if [ -n "$force" ] && [ -f "$ARCHIVE_DIR/$filename" ]; then
			rm -f $ARCHIVE_DIR/$filename
		fi
	elif [ -n "$destination" ]; then
		# Plain files will be written to specified location
		dstopt="-O $destination"
	fi
	# check for corrupted archive
	if [ -f "$ARCHIVE_DIR/$filename" ] && [ "$is_archive" = "true" ]; then
		tar -tzf "$ARCHIVE_DIR/$filename" > /dev/null 2>&1
		if [ $? -ne 0 ]; then
			echo >&2 "[!] Archive $ARCHIVE_DIR/$filename is corrupted, redownloading"
			rm -f $ARCHIVE_DIR/$filename
		fi
	fi

	if [ ! -f "$ARCHIVE_DIR/$filename" ]; then
		wget $url -q $dstopt --show-progress --progress=bar:force --limit-rate=3m
	fi

	if [ -n "$destination" ] && [ "$is_archive" = "true" ]; then
		if [ "$destination" = "-" ]; then
			cat "$ARCHIVE_DIR/$filename"
		elif [ -d "$(dirname $destination)" ]; then
			cp "$ARCHIVE_DIR/$filename" "$destination"
		fi
	fi
}

check_arcpanel_demo_mode() {
	demo_mode=$(grep DEMO_MODE /usr/local/arcpanel/conf/arcpanel.conf | cut -d '=' -f2 | sed "s|'||g")
	if [ -n "$demo_mode" ] && [ "$demo_mode" = "yes" ]; then
		echo "ERROR: Unable to perform operation due to security restrictions that are in place."
		exit 1
	fi
}

multiphp_count() {
	$BIN/v-list-sys-php plain | wc -l
}

multiphp_versions() {
	local -a php_versions_list
	local php_ver
	if [ "$(multiphp_count)" -gt 0 ]; then
		for php_ver in $($BIN/v-list-sys-php plain); do
			[ ! -d "/etc/php/$php_ver/fpm/pool.d/" ] && continue
			php_versions_list+=($php_ver)
		done
		echo "${php_versions_list[@]}"
	fi
}

multiphp_default_version() {
	# Get system wide default php version (set by update-alternatives)
	local sys_phpversion=$(php -r "echo PHP_MAJOR_VERSION . \".\" . PHP_MINOR_VERSION;")

	# Check if the system php also has php-fpm enabled, otherwise return
	# the most recent php version which does have it installed.
	if [ ! -d "/etc/php/$sys_phpversion/fpm/pool.d/" ]; then
		local all_versions="$(multiphp_versions)"
		if [ -n "$all_versions" ]; then
			sys_phpversion="${all_versions##*\ }"
		fi
	fi

	echo "$sys_phpversion"
}

is_arcpanel_package() {
	check=false
	for pkg in $1; do
		if [ "$pkg" == "$2" ]; then
			check="true"
		fi
	done
	if [ "$check" != "true" ]; then
		check_result $E_INVALID "$2 package is not controlled by ArcPanel"
	fi
}

# Run arbitrary cli commands with dropped privileges
# Note: setpriv --init-groups is not available on debian9 (util-linux 2.29.2)
# Input:
#     - $user : Vaild arcpanel user
user_exec() {
	is_object_valid 'user' 'USER' "$user"

	local user_groups=$(id -G "$user")
	user_groups=${user_groups//\ /,}

	# Only standard input, output and error reach the user's process: the
	# lock files and other descriptors root holds stay with root (E39 W1)
	(
		for fd in /proc/$BASHPID/fd/*; do
			fd=${fd##*/}
			if [[ "$fd" =~ ^[0-9]+$ ]] && [ "$fd" -gt 2 ]; then
				eval "exec $fd>&-"
			fi
		done
		exec setpriv --groups "$user_groups" --reuid "$user" --regid "$user" -- "${@}"
	)
}

# Copies standard input to standard output up to MAX bytes (default 2 MiB)
# and drops the rest while it keeps reading, so the writer is not stopped:
# logs root keeps of a user's output cannot fill the disk (E39 W1)
log_cap() {
	awk -v max="${1:-2097152}" '{
		n += length($0) + 1
		if (n <= max) {
			print
			fflush()
		} else if (!cut) {
			print "[output truncated]"
			fflush()
			cut = 1
		}
	}'
}

# Simple chmod wrapper that skips symlink files after glob expand
no_symlink_chmod() {
	local filemode=$1
	shift

	for i in "$@"; do
		[[ -L ${i} ]] && continue

		chmod "${filemode}" "${i}"
	done
}

# Print $1 fit for a log line instead of refusing it: quotes, pipes,
# backslashes, $, backticks and control characters become "_", and the value
# is cut at 256 characters (E39 W2 spec D5)
log_safe() {
	local value="${1//[\'\"|\\\$\`]/_}"
	value="${value//[[:cntrl:]]/_}"
	printf '%s' "${value:0:256}"
}

format_no_quotes() {
	exclude="['|\"]"
	if [[ "$1" =~ $exclude ]]; then
		check_result "$E_INVALID" "Invalid $2 contains qoutes (\" or ' or | ) :: $1"
	fi
	is_no_new_line_format "$1"
}

is_username_format_valid() {
	if [[ ! "$1" =~ ^[A-Za-z0-9._%+-]+@[[:alnum:].-]+\.[A-Za-z]{2,63}$ ]] \
		&& [[ ! "$1" =~ ^[A-Za-z0-9._%+-]+(/|\\)[A-Za-z0-9._%+-]+$ ]]; then
		is_string_format_valid "$1" "$2"
	fi
}

change_sys_value() {
	check_ckey=$(grep "^$1='" "$ARCPANEL/conf/arcpanel.conf")
	if [ -z "$check_ckey" ]; then
		echo "$1='$2'" >> "$ARCPANEL/conf/arcpanel.conf"
	else
		sed -i "s|^$1=.*|$1='$2'|g" "$ARCPANEL/conf/arcpanel.conf"
	fi
	sys_config_changed
}

# Tells the panel app that arcpanel.conf changed: a new stamp makes it read the
# config again at its next request instead of when its cache ends
# (web-app/app/Arc/SysConfig.php). Call it after every write of arcpanel.conf.
# The folder is root:arcpanelweb 0750, so arcpanelweb reads the stamp but can
# neither replace it nor plant a link in its place. Never fails the caller.
sys_config_changed() {
	local dir="$ARCPANEL/data/sys-config" tmp
	mkdir -p "$dir" 2> /dev/null || return 0
	chown root:arcpanelweb "$dir" 2> /dev/null
	chmod 0750 "$dir" 2> /dev/null
	tmp=$(mktemp "$dir/.stamp.XXXXXX" 2> /dev/null) || return 0
	echo "$(date +%s%N).$$" > "$tmp"
	chown root:arcpanelweb "$tmp" 2> /dev/null
	chmod 0640 "$tmp"
	mv -f "$tmp" "$dir/stamp" 2> /dev/null || rm -f "$tmp"
	return 0
}

# Checks the format of APIs that will be allowed for the key
is_key_permissions_format_valid() {
	local permissions="$1"
	local user="$2"

	if [[ "$user" != "$ROOT_USER" && -z "$permissions" ]]; then
		check_result "$E_INVALID" "Non-admin users need a permission list"
	fi

	while IFS=',' read -ra permissions_arr; do
		for permission in "${permissions_arr[@]}"; do
			permission="$(basename "$permission" | sed -E "s/^\s*|\s*$//g")"

			#            if [[ -z "$(echo "$permission" | grep -E "^v-")" ]]; then
			if [[ ! -e "$ARCPANEL/data/api/$permission" ]]; then
				check_result "$E_NOTEXIST" "API $permission doesn't exist"
			fi

			source_conf "$ARCPANEL/data/api/$permission"
			if [ "$ROLE" = "admin" ] && [ "$user" != "$ROOT_USER" ]; then
				check_result "$E_INVALID" "Only the admin can run this API"
			fi
			#            elif [[ ! -e "$BIN/$permission" ]]; then
			#                check_result "$E_NOTEXIST" "Command $permission doesn't exist"
			#            fi
		done
	done <<< "$permissions"
}

# Remove whitespaces, and bin path from commands
cleanup_key_permissions() {
	local permissions="$1"

	local final quote
	while IFS=',' read -ra permissions_arr; do
		for permission in "${permissions_arr[@]}"; do
			permission="$(basename "$permission" | sed -E "s/^\s*|\s*$//g")"

			# Avoid duplicate items
			if [[ -z "$(echo ",${final}," | grep ",${permission},")" ]]; then
				final+="${quote}${permission}"
				quote=','
			fi
		done
	done <<< "$permissions"

	echo "$final"
}

# Extract all allowed commands from a permission list. Sets marked
# API_VERSION='2' belong to REST API v2 (E34) and are skipped unless the
# second argument is "v2", so API v1 never runs their commands.
get_apis_commands() {
	local permissions="$1"
	local api="${2:-v1}"

	local allowed_commands quote commands_to_add
	while IFS=',' read -ra permissions_arr; do
		for permission in "${permissions_arr[@]}"; do
			permission="$(basename "$permission" | sed -E "s/^\s*|\s*$//g")"

			commands_to_add=""
			#            if [[ -n "$(echo "$permission" | grep -E "^v-")" ]]; then
			#                commands_to_add="$permission"
			#            el
			if [[ -e "$ARCPANEL/data/api/$permission" ]]; then
				COMMANDS="" API_VERSION=""
				source_conf "$ARCPANEL/data/api/$permission"
				if [[ "$API_VERSION" != "2" || "$api" = "v2" ]]; then
					commands_to_add="$COMMANDS"
				fi
			fi

			if [[ -n "$commands_to_add" ]]; then
				allowed_commands+="${quote}${commands_to_add}"
				quote=','
			fi
		done
	done <<< "$permissions"

	cleanup_key_permissions "$allowed_commands"
}

# Refreshes the package lists. A repository that only renames itself in its
# Release file (Label) is accepted, else apt stops until somebody confirms it
# by hand; a change of Origin, Suite or Codename is still refused.
# Usage: apt_update [APT-GET OPTION]...
apt_update() {
	apt-get -qq -o Acquire::AllowReleaseInfoChange::Label=true "$@" update
}

# Get the position of an argument by name in a arcpanel command using the command's documentation comment.
#
# Return:
# * 0:   It doesn't have the argument;
# * 1-9: The position of the argument in the command.
search_command_arg_position() {
	local arc_command="$(basename "$1")"
	local arg_name="$2"

	local command_path="$BIN/$arc_command"
	if [[ -z "$arc_command" || ! -e "$command_path" ]]; then
		echo "-1"
		return
	fi

	local position=0
	local count=0
	# Commands written in PHP have their header behind //
	local command_options="$(sed -En 's/^(\/\/)?# options: (.+)/\2/p' "$command_path")"
	while IFS=' ' read -ra options_arr; do
		for option in "${options_arr[@]}"; do
			count=$((count + 1))

			option_name="$(echo "  $option   " | sed -E 's/^(\s|\[)*|(\s|\])*$//g')"
			if [[ "${option_name^^}" == "$arg_name" ]]; then
				position=$count
			fi
		done
	done <<< "$command_options"

	echo "$position"
}

add_chroot_jail() {
	local user=$1

	mkdir -p /srv/jail/$user
	chown 0:0 /srv /srv/jail /srv/jail/$user
	chmod 755 /srv /srv/jail /srv/jail/$user
	if [ ! -d /srv/jail/$user/home ]; then
		mkdir -p /srv/jail/$user/home
		chown 0:0 /srv/jail/$user/home
		chmod 755 /srv/jail/$user/home
	fi
	if [ ! -d /srv/jail/$user/home/$user ]; then
		mkdir -p /srv/jail/$user/home/$user
		chown 0:0 /srv/jail/$user/home/$user
		chmod 755 /srv/jail/$user/home/$user
	fi

	systemd=$(systemd-escape -p --suffix=mount "/srv/jail/$user/home/$user")
	cat > "/etc/systemd/system/$systemd" << EOF
[Unit]
Description=Mount $user's home directory to the jail chroot
Before=local-fs.target

[Mount]
What=$(getent passwd | awk -F: -v u="$user" '$1 == u {print $6}')
Where=/srv/jail/$user/home/$user
Type=none
Options=bind
LazyUnmount=yes

[Install]
RequiredBy=local-fs.target
EOF

	systemctl daemon-reload > /dev/null 2>&1
	systemctl enable "$systemd" > /dev/null 2>&1
	systemctl start "$systemd" > /dev/null 2>&1
}

delete_chroot_jail() {
	local user=$1

	# Backwards compatibility with old style home jail
	systemd=$(systemd-escape -p --suffix=mount "/srv/jail/$user/home")
	systemctl stop "$systemd" > /dev/null 2>&1
	systemctl disable "$systemd" > /dev/null 2>&1
	rm -f "/etc/systemd/system/$systemd"

	# Remove the new style home jail
	systemd=$(systemd-escape -p --suffix=mount "/srv/jail/$user/home/$user")
	systemctl stop "$systemd" > /dev/null 2>&1
	systemctl disable "$systemd" > /dev/null 2>&1
	rm -f "/etc/systemd/system/$systemd"

	systemctl daemon-reload > /dev/null 2>&1
	rm -r /srv/jail/$user/ > /dev/null 2>&1
	rmdir /srv/jail/$user > /dev/null 2>&1
}

#!/bin/bash
# Stands for every v-* command that Quick Install runs in a recorded case (test/tool/cases/
# quick_install.py): it adds its call to the file `calls`, does what the next steps rely on inside
# the home of the case, and prints the answer of the case. PHP and Rust run the same script.
export LC_ALL=C.UTF-8
umask 022
bin=$(cd "$(dirname "$0")" && pwd)
root=${bin%/bin}
name=${0##*/}

# With the file `changes-only`, the commands that only read are not written down
calls="$root/calls"
[[ -f "$root/changes-only" && $name == v-list-* ]] && calls=/dev/null

{
	echo "$name"
	for arg; do
		case "$arg" in
			# A file made for this call: its path is random, its mode and content are not
			"$root"/web-app/* | /tmp/*)
				if [[ $arg != "$root"/web-app/* && $arg == "$root"* ]]; then
					printf '  [%s]\n' "$arg"
				else
					printf '  <%s %s>\n' "$(stat -c %a "$arg")" "$(cat "$arg")"
				fi
				;;
			*) printf '  [%s]\n' "$arg" ;;
		esac
	done
} >> "$calls"

# Lines of `fail`: a command and a part of its arguments
if [ -f "$root/fail" ]; then
	while read -r command part; do
		if [ "$command" = "$name" ] && [[ "$*" == *"$part"* ]]; then
			echo "secret output"
			exit 3
		fi
	done < "$root/fail"
fi

inside() {
	[[ $1 == "$root"/home/* && $1 != *..* ]]
}

case "$name" in
	v-list-web-domain)
		grep -qF "\"$2\"" "$root/answers/$name" || exit 3
		;;
	v-run-cli-cmd)
		case "$2" in
			ls) exec ls -A "$4" ;;
			*/wget) name=wget ;;
		esac
		;;
	v-open-fs-file) exec cat "$2" ;;
	v-add-fs-upload) inside "$3" && install -D -m "$4" "$2" "$3" ;;
	v-add-fs-directory) inside "$2" && mkdir -p "$2" ;;
	v-change-fs-file-permission) inside "$2" && [ -e "$2" ] && chmod "$3" "$2" ;;
	v-delete-fs-file) inside "$2" && rm -f "$2" ;;
	v-delete-fs-directory) inside "$2" && rm -rf "$2" ;;
	v-move-fs-file) inside "$2" && inside "$3" && [ -e "$2" ] && mv "$2" "$3" ;;
	v-copy-fs-directory) inside "$2" && inside "$3" && [ -e "$2" ] && cp -r "$2" "$3" ;;
esac
[ -f "$root/answers/$name" ] && cat "$root/answers/$name"
exit 0

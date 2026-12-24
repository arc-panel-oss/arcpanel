#!/bin/bash

# set -e
# Autocompile Script for ArcPanel package Files.
# For building from local source folder use "~localsrc" keyword as hesia branch name,
#   and the script will not try to download the arhive from github, since '~' char is
#   not accepted in branch name.
# Compile but dont install -> ./arcpanel-build.sh --arcpanel --noinstall --keepbuild '~localsrc'
# Compile and install -> ./arcpanel-build.sh --arcpanel --install '~localsrc'

# Clear previous screen output
clear

# Install packages without debconf prompts: tzdata otherwise asks for a time
# zone and waits forever in a CI container (it hung the ubuntu:22.04 build).
export DEBIAN_FRONTEND=noninteractive
export TZ=Etc/UTC

# Define download function
download_file() {
	local url=$1
	local destination=$2
	local force=$3

	if [ -z "$(which "wget")" ]; then
		echo "Installing wget..."
		apt-get -qq update > /dev/null
		apt-get -qq install -y wget
	fi

	[ "$ARCPANEL_DEBUG" ] && echo >&2 DEBUG: Downloading file "$url" to "$destination"

	# Default destination is the current working directory
	local dstopt=""

	if [ ! -z "$(echo "$url" | grep -E "\.(gz|gzip|bz2|zip|xz)$")" ]; then
		# When an archive file is downloaded it will be first saved localy
		dstopt="--directory-prefix=$ARCHIVE_DIR"
		local is_archive="true"
		local filename="${url##*/}"
		if [ -z "$filename" ]; then
			echo >&2 "[!] No filename was found in url, exiting ($url)"
			exit 1
		fi
		if [ ! -z "$force" ] && [ -f "$ARCHIVE_DIR/$filename" ]; then
			rm -f $ARCHIVE_DIR/$filename
		fi
	elif [ ! -z "$destination" ]; then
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
		[ "$ARCPANEL_DEBUG" ] && echo >&2 DEBUG: wget $url -q $dstopt --show-progress --progress=bar:force --limit-rate=3m
		wget $url -q $dstopt --show-progress --progress=bar:force --limit-rate=3m
		if [ $? -ne 0 ]; then
			echo >&2 "[!] Archive $ARCHIVE_DIR/$filename is corrupted and exit script"
			rm -f $ARCHIVE_DIR/$filename
			exit 1
		fi
	fi

	if [ ! -z "$destination" ] && [ "$is_archive" = "true" ]; then
		if [ "$destination" = "-" ]; then
			cat "$ARCHIVE_DIR/$filename"
		elif [ -d "$(dirname $destination)" ]; then
			cp "$ARCHIVE_DIR/$filename" "$destination"
		fi
	fi
}

get_branch_file() {
	local filename=$1
	local destination=$2
	[ "$ARCPANEL_DEBUG" ] && echo >&2 DEBUG: Get branch file "$filename" to "$destination"
	if [ "$use_src_folder" == 'true' ]; then
		if [ -z "$destination" ]; then
			[ "$ARCPANEL_DEBUG" ] && echo >&2 DEBUG: cp -f "$SRC_DIR/$filename" ./
			cp -f "$SRC_DIR/$filename" ./
		else
			[ "$ARCPANEL_DEBUG" ] && echo >&2 DEBUG: cp -f "$SRC_DIR/$filename" "$destination"
			cp -f "$SRC_DIR/$filename" "$destination"
		fi
	else
		download_file "https://raw.githubusercontent.com/$REPO/$branch/$filename" "$destination" $3
	fi
}

# Fetches an engine source archive pinned in src/sources.sha256 and unpacks it
# into the current folder; a failed or mismatched download stops the build
# (E39 W3 D4, D5)
get_source() {
	local archive="$ARCHIVE_DIR/${1##*/}"
	if ! fetch_pinned "$1" "$SOURCES_SHA256" "$archive"; then
		echo "[!] Engine source ${1##*/} failed its check, stopping the build" >&2
		exit 1
	fi
	if ! tar xzf "$archive"; then
		echo "[!] Engine source ${1##*/} could not be unpacked" >&2
		exit 1
	fi
}

usage() {
	echo "Usage:"
	echo "    $0 (--all|--arcpanel|--nginx|--php|--web-terminal) [options] [branch] [Y]"
	echo ""
	echo "    --all           Build all ArcPanel packages."
	echo "    --arcpanel        Build only the Control Panel package."
	echo "    --nginx         Build only the backend nginx engine package."
	echo "    --php           Build only the backend php engine package"
	echo "    --web-terminal  Build only the backend web terminal websocket package"
	echo "  Options:"
	echo "    --install       Install generated packages"
	echo "    --keepbuild     Don't delete downloaded source and build folders"
	echo "    --cross         Compile the arcpanel package for both AMD64 and ARM64"
	echo "    --debug         Debug mode"
	echo "    --pkgrev <n>    Set the package revision number (default: 1)."
	echo "                    Replaces the '-1' in the version suffix"
	echo "                    (e.g. --pkgrev 2 → 1.0.0-2+deb12)."
	echo "    --release <id>  Set a release identifier appended to the package version"
	echo "                    as '~<id>' (e.g. --release myci1 → 1.0.0-1+deb12~myci1)."
	echo "                    Useful to distinguish custom or CI builds from official ones."
	echo "                    If the arcpanel control file's Version already has a '~<tag>'"
	echo "                    suffix (e.g. 1.1.0~alpha) and --release is NOT given, that"
	echo "                    detected tag (e.g. 'alpha') is used automatically as the"
	echo "                    release identifier for ALL packages. If --release IS given,"
	echo "                    it overrides/replaces the detected '~<tag>' suffix instead."
	echo "                    Can be combined: --pkgrev 2 --release myci1 → 1.0.0-2+deb12~myci1."
	echo ""
	echo "For automated builds and installations, you may specify the branch"
	echo "after one of the above flags. To install the packages, specify 'Y'"
	echo "following the branch name."
	echo ""
	echo "Example: bash arcpanel-build.sh --arcpanel develop Y"
	echo "This would install an ArcPanel package compiled with the"
	echo "develop branch code."
	echo ""
	echo "To cross-build arcpanel-nginx/arcpanel-php/arcpanel-web-terminal for the other"
	echo "architecture, or for other OS releases, on the same machine, use"
	echo "./chroot_build_all.sh instead."
}

get_distro_suffix() {
	local distro_id distro_num
	distro_id=$(lsb_release -is | tr '[:upper:]' '[:lower:]')
	distro_num=$(lsb_release -rs)

	if [ "$distro_id" = "debian" ]; then
		echo "debian${distro_num}"
	elif [ "$distro_id" = "ubuntu" ]; then
		echo "ubuntu${distro_num}"
	else
		echo "unknown"
	fi
}

apply_distro_version() {
	local control_file="$1"
	local distro_suffix="$2"
	if [ -z "$distro_suffix" ]; then
		distro_suffix=$(get_distro_suffix)
	fi

	local current_version
	current_version=$(grep "^Version:" "$control_file" | awk '{print $2}')

	# Strip any existing '~<tag>' pre-release suffix (e.g. ~alpha, ~beta, ~rc1) from the
	# base version before reconstructing it below. The tag itself (if present) was already
	# captured globally as BUILD_RELEASE (see BUILD_VER handling), unless the user passed
	# --release explicitly, in which case BUILD_RELEASE holds the user-specified value.
	local base_version="$current_version"
	if echo "$current_version" | grep -qE '~'; then
		base_version=$(echo "$current_version" | sed -E 's/~.*$//')
	fi

	# Build the release suffix:
	#   - Default pkgrev is 1; override with --pkgrev <n>
	#   - Without a release id : -<pkgrev>+<distro_suffix>                (e.g. -1+debian12)
	#   - With    a release id : -<pkgrev>+<distro_suffix>~<BUILD_RELEASE> (e.g. -1+debian12~myci1)
	# BUILD_RELEASE here may come from:
	#   1) the --release command line option (explicit user choice), or
	#   2) the '~<tag>' suffix auto-detected from the arcpanel control file's Version,
	#      when --release was NOT specified (see detection right after BUILD_VER is read).
	local pkg_rev="${BUILD_PKG_REV:-1}"
	local release_suffix="-${pkg_rev}+${distro_suffix}"
	if [ -n "$BUILD_RELEASE" ]; then
		release_suffix="${release_suffix}~${BUILD_RELEASE}"
	fi

	sed -i "s/^Version: \(.*\)/Version: ${base_version}${release_suffix}/" "$control_file"
}

# Detects the package that provides a shared library required by arcpanel-php
detect_pkg_from_elf() {
	local bin="$1"
	local lib_pattern="$2"

	local so_name
	so_name=$(readelf -d "$bin" 2> /dev/null \
		| awk '/NEEDED/ {gsub(/\[|\]/,"",$5); print $5}' \
		| grep "$lib_pattern" \
		| head -n1)

	[[ -z "$so_name" ]] && return 0

	# Try to resolve the real library path
	local so_path=""
	so_path=$(ldconfig -p 2> /dev/null \
		| awk -v lib="$so_name" '$1 == lib {print $NF; exit}')

	# Fallback if ldconfig does not return a result
	if [[ -z "$so_path" ]]; then
		so_path=$(find /lib /usr/lib -name "$so_name" 2> /dev/null | head -n1)
	fi

	[[ -z "$so_path" ]] && return 0

	# Use basename because dpkg-query expects only the file name, not the full path
	local pkg
	pkg=$(dpkg-query -S "$(basename "$so_path")" 2> /dev/null \
		| cut -d: -f1 \
		| head -n1)

	echo "$pkg"
}

# Set compiling directory
REPO='arc-panel-oss/arcpanel'
# BUILD_DIR may be given; otherwise a new folder of root (see below)
BUILD_DIR="${BUILD_DIR:-}"
INSTALL_DIR='/usr/local/arcpanel'
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ARCHIVE_DIR="$SRC_DIR/src/archive/"
architecture="$(arch)"
if [ $architecture == 'aarch64' ]; then
	BUILD_ARCH='arm64'
else
	BUILD_ARCH='amd64'
fi

# Set packages to compile
for i in $*; do
	case "$i" in
		--all)
			NGINX_B='true'
			PHP_B='true'
			WEB_TERMINAL_B='true'
			ARCPANEL_B='true'
			;;
		--nginx)
			NGINX_B='true'
			;;
		--php)
			PHP_B='true'
			;;
		--web-terminal)
			WEB_TERMINAL_B='true'
			;;
		--arcpanel)
			ARCPANEL_B='true'
			;;
		--debug)
			ARCPANEL_DEBUG='true'
			;;
		--install | Y)
			install='true'
			;;
		--noinstall | N)
			install='false'
			;;
		--keepbuild)
			KEEPBUILD='true'
			;;
		--cross)
			CROSS='true'
			;;
		--help | -h)
			usage
			exit 1
			;;
		--dontinstalldeps)
			dontinstalldeps='true'
			;;
		--release)
			# Handled below via shift-style positional parsing; value captured next iteration
			_next_is_release='true'
			;;
		--pkgrev)
			# Handled below; value captured next iteration
			_next_is_pkgrev='true'
			;;
		*)
			if [ "$_next_is_release" = 'true' ]; then
				# Capture the value that follows --release
				BUILD_RELEASE="$i"
				RELEASE_EXPLICIT='true'
				unset _next_is_release
			elif [ "$_next_is_pkgrev" = 'true' ]; then
				# Capture the value that follows --pkgrev
				BUILD_PKG_REV="$i"
				unset _next_is_pkgrev
			else
				branch="$i"
			fi
			;;
	esac
done

if [[ $# -eq 0 ]]; then
	usage
	exit 1
fi

# Clear previous screen output
clear

# Set command variables
if [ -z $branch ]; then
	echo -n "Please enter the name of the branch to build from (e.g. main): "
	read branch
fi

if [ $(echo "$branch" | grep '^~localsrc') ]; then
	branch=$(echo "$branch" | sed 's/^~//')
	use_src_folder='true'
else
	use_src_folder='false'
fi

if [ -z $install ]; then
	echo -n 'Would you like to install the compiled packages? [y/N] '
	read install
fi

# Set Version for compiling
if [ -f "$SRC_DIR/src/deb/arcpanel/control" ] && [ "$use_src_folder" == 'true' ]; then
	BUILD_VER=$(cat $SRC_DIR/src/deb/arcpanel/control | grep "Version:" | cut -d' ' -f2)
	NGINX_V=$(cat $SRC_DIR/src/deb/nginx/control | grep "Version:" | cut -d' ' -f2)
	PHP_V=$(cat $SRC_DIR/src/deb/php/control | grep "Version:" | cut -d' ' -f2)
	WEB_TERMINAL_V=$(cat $SRC_DIR/src/deb/web-terminal/control | grep "Version:" | cut -d' ' -f2)
else
	BUILD_VER=$(download_file https://raw.githubusercontent.com/$REPO/$branch/src/deb/arcpanel/control | grep "Version:" | cut -d' ' -f2)
	NGINX_V=$(download_file https://raw.githubusercontent.com/$REPO/$branch/src/deb/nginx/control | grep "Version:" | cut -d' ' -f2)
	PHP_V=$(download_file https://raw.githubusercontent.com/$REPO/$branch/src/deb/php/control | grep "Version:" | cut -d' ' -f2)
	WEB_TERMINAL_V=$(download_file https://raw.githubusercontent.com/$REPO/$branch/src/deb/web-terminal/control | grep "Version:" | cut -d' ' -f2)
fi

if [ -z "$BUILD_VER" ]; then
	echo "Error: Branch invalid, could not detect version"
	exit 1
fi

# Auto-detect a '~<tag>' pre-release suffix (e.g. ~alpha, ~beta, ~rc1) from the arcpanel
# control file's Version. If the user did NOT explicitly pass --release on the command
# line, this detected tag becomes BUILD_RELEASE and will be propagated to ALL packages
# (nginx, php, web-terminal, arcpanel), even though those individual package versions
# don't carry the '~tag' themselves. If --release WAS explicitly given, it takes
# precedence and the detected tag is discarded (replaced) instead.
if echo "$BUILD_VER" | grep -qE '~'; then
	DETECTED_PRERELEASE_TAG=$(echo "$BUILD_VER" | sed -E 's/^[^~]*~//')
	if [ "$RELEASE_EXPLICIT" != 'true' ] && [ -n "$DETECTED_PRERELEASE_TAG" ]; then
		BUILD_RELEASE="$DETECTED_PRERELEASE_TAG"
	fi
fi

if [[ -n "$BUILD_RELEASE" ]]; then
	_build_release=" ($BUILD_RELEASE)"
fi
echo "Build version ${BUILD_VER}${_build_release}, with Nginx version $NGINX_V, PHP version $PHP_V and Web Terminal version $WEB_TERMINAL_V"

ARCPANEL_V="${BUILD_VER}_${BUILD_ARCH}"
# List of supported OS releases for ArcPanel used for crossbuilding.
supported_os="debian11 debian12 debian13 ubuntu22.04 ubuntu24.04 ubuntu26.04"
OPENSSL_V='3.5.9'
PCRE_V='10.49'
ZLIB_V='1.3.2'

# Create build directories. The build runs as root and its packages are
# installed, so the folder belongs to root alone: a new one by default, a
# fixed one only for --keepbuild, and a given one only when it is root's,
# 0700 and not a link (E39 W1 D13).
build_dir_check() {
	if [ -L "$1" ] || [ ! -d "$1" ] || [ "$(stat -c '%u %a' "$1")" != '0 700' ]; then
		echo "Error: build folder $1 must belong to root with mode 0700 and not be a link" >&2
		exit 1
	fi
}
if [ -n "$BUILD_DIR" ]; then
	if [ "$KEEPBUILD" != 'true' ] && [ -e "$BUILD_DIR" ]; then
		build_dir_check "$BUILD_DIR"
		rm -rf -- "${BUILD_DIR:?}"
	fi
	[ -e "$BUILD_DIR" ] || [ -L "$BUILD_DIR" ] || mkdir -m 700 -p -- "$BUILD_DIR"
elif [ "$KEEPBUILD" = 'true' ]; then
	BUILD_DIR='/var/cache/arcpanel-build'
	[ -e "$BUILD_DIR" ] || [ -L "$BUILD_DIR" ] || mkdir -m 700 -p -- "$BUILD_DIR"
else
	BUILD_DIR=$(mktemp -d /tmp/arcpanel-build.XXXXXXXX)
fi
build_dir_check "$BUILD_DIR"
DEB_DIR="${DEB_DIR:-$BUILD_DIR/deb}"
mkdir -p $DEB_DIR
mkdir -p $ARCHIVE_DIR

# Checked downloads and the pins of the engine sources, from the same source
# as the code being built (E39 W3)
get_branch_file 'func/download.sh' "$BUILD_DIR/download.sh"
# shellcheck source=func/download.sh
source "$BUILD_DIR/download.sh"
SOURCES_SHA256="$BUILD_DIR/sources.sha256"
get_branch_file 'src/sources.sha256' "$SOURCES_SHA256"
if ! declare -F fetch_pinned > /dev/null || [ ! -s "$SOURCES_SHA256" ]; then
	echo "Error: func/download.sh or src/sources.sha256 is missing" >&2
	exit 1
fi

# Define a timestamp function
timestamp() {
	date +%s
}

if [ "$dontinstalldeps" != 'true' ]; then
	# Install needed software
	# Set package dependencies for compiling
	SOFTWARE='wget tar git curl ca-certificates gnupg build-essential libxml2-dev libz-dev libzip-dev libgmp-dev libcurl4-gnutls-dev unzip openssl libssl-dev pkg-config libsqlite3-dev libonig-dev lsb-release'
	echo "Updating system APT repositories..."
	apt-get -qq update
	echo "Installing dependencies for compilation..."
	apt-get -qq install -y $SOFTWARE

	# In a minimal/freshly-debootstrapped chroot, dpkg trigger processing
	# (which normally re-runs ldconfig after installing shared libs) can be
	# deferred or skipped, leaving the dynamic linker's cache stale even
	# though e.g. libzip.so.5 is genuinely on disk. Refresh it explicitly so
	# binaries built against these libs (php, nginx, ...) can actually run.
	ldconfig

	# Installing Node.js 24.x repo, its key checked by fingerprint (E39 W3 D6)
	apt="/etc/apt/sources.list.d"
	codename="$(lsb_release -s -c)"

	if [ -z $(which "node") ]; then
		if install_apt_key nodesource https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key /usr/share/keyrings/nodejs.gpg; then
			echo "deb [signed-by=/usr/share/keyrings/nodejs.gpg] https://deb.nodesource.com/node_24.x nodistro main" > "$apt/nodejs.list"
		else
			echo "Warning: the NodeSource repository was not added, using the distribution's Node.js" >&2
		fi
	fi

	echo "Installing Node.js..."
	apt-get -qq update > /dev/null
	apt-get -qq install -y nodejs

	# NodeSource's nodejs package bundles npm, but Debian/Ubuntu's own nodejs
	# package doesn't (used if the NodeSource repo above failed to register,
	# e.g. no network). Only fall back to the distro's separate npm package
	# when npm is actually missing — requesting it unconditionally alongside
	# nodejs in one apt-get call conflicts with NodeSource's bundled npm and
	# fails the whole install.
	if [ -z "$(which "npm")" ]; then
		apt-get -qq install -y npm
	fi

	if [ -z "$(which "node")" ] || [ -z "$(which "npm")" ]; then
		echo "Failed to install Node.js/npm"
		exit 1
	fi

	nodejs_version=$(/usr/bin/node -v | cut -f1 -d'.' | sed 's/v//g')

	if [ "$nodejs_version" -lt 18 ]; then
		echo "Requires Node.js 18.x or higher"
		exit 1
	fi

	# Composer installs the panel app (web-app/) dependencies; the distro
	# package and its PHP are enough because no package script runs at build.
	if [ -z "$(which "composer")" ]; then
		echo "Installing Composer..."
		apt-get -qq install -y composer php-cli php-xml php-mbstring php-curl > /dev/null
	fi

	# Fix for Debian PHP environment
	if [ $BUILD_ARCH == "amd64" ]; then
		if [ ! -L /usr/local/include/curl ]; then
			ln -s /usr/include/x86_64-linux-gnu/curl /usr/local/include/curl
		fi
	fi
fi

# Number of parallel make jobs: the "cpu cores" of /proc/cpuinfo, or the number
# of processors where the kernel prints no such line (arm64). An empty value
# made "make -j" start every job at once and exhaust the runner's memory (E47,
# docs/features/specs/2026-10-20-003-e47-arm64-packages-design.md §2.2).
# Callers running this inside a QEMU-emulated chroot (cross-arch builds) can
# pre-set NUM_CPUS to override this: /proc is bind-mounted from the host, so the
# detected count would otherwise be the host's real core count, not a safe
# parallelism level for emulated compiles.
detect_num_cpus() {
	local cpuinfo="${1:-/proc/cpuinfo}" cores
	if [ -n "$NUM_CPUS" ]; then
		echo "$NUM_CPUS"
		return 0
	fi
	cores="$(grep "^cpu cores" "$cpuinfo" | uniq | awk '{print $4}' | head -n 1)"
	echo "${cores:-$(nproc)}"
}
NUM_CPUS="$(detect_num_cpus)"
echo "Parallel jobs    : $NUM_CPUS"

if [ "$ARCPANEL_DEBUG" ]; then
	echo "OS type          : Debian / Ubuntu"
	echo "Branch           : $branch"
	echo "Install          : $install"
	echo "ArcPanel version   : $BUILD_VER"
	echo "Nginx version    : $NGINX_V"
	echo "PHP version      : $PHP_V"
	echo "Web Term version : $WEB_TERMINAL_V"
	echo "Architecture     : $BUILD_ARCH"
	echo "Debug mode       : $ARCPANEL_DEBUG"
	echo "Source directory : $SRC_DIR"
	echo "Build release    : $BUILD_RELEASE"
fi

# Generate Links for sourcecode
ARCPANEL_ARCHIVE_LINK='https://github.com/arc-panel-oss/arcpanel/archive/'$branch'.tar.gz'
if [[ $NGINX_V =~ - ]]; then
	NGINX='https://nginx.org/download/nginx-'$(echo $NGINX_V | cut -d"-" -f1)'.tar.gz'
else
	NGINX='https://nginx.org/download/nginx-'$(echo $NGINX_V | cut -d"~" -f1)'.tar.gz'
fi

OPENSSL='https://github.com/openssl/openssl/releases/download/openssl-'$OPENSSL_V'/openssl-'$OPENSSL_V'.tar.gz'
PCRE='https://github.com/PCRE2Project/pcre2/releases/download/pcre2-'$PCRE_V'/pcre2-'$PCRE_V'.tar.gz'
ZLIB='https://github.com/madler/zlib/releases/download/v'$ZLIB_V'/zlib-'$ZLIB_V'.tar.gz'

if [[ $PHP_V =~ - ]]; then
	PHP='https://www.php.net/distributions/php-'$(echo $PHP_V | cut -d"-" -f1)'.tar.gz'
else
	PHP='https://www.php.net/distributions/php-'$(echo $PHP_V | cut -d"~" -f1)'.tar.gz'
fi

# Forward slashes in branchname are replaced with dashes to match foldername in github archive.
branch_dash=$(echo "$branch" | sed 's/\//-/g')

#################################################################################
#
# Building arcpanel-nginx
#
#################################################################################

if [ "$NGINX_B" = true ]; then

	echo "Building arcpanel-nginx package..."
	if [ "$CROSS" = "true" ]; then
		echo "Cross compile not supported for arcpanel-nginx, arcpanel-php or arcpanel-web-terminal"
		exit 1
	fi
	# Change to build directory
	cd $BUILD_DIR

	BUILD_DIR_ARCPANELNGINX=$BUILD_DIR/arcpanel-nginx_$NGINX_V
	if [[ $NGINX_V =~ - ]]; then
		BUILD_DIR_NGINX=$BUILD_DIR/nginx-$(echo $NGINX_V | cut -d"-" -f1)
	else
		BUILD_DIR_NGINX=$BUILD_DIR/nginx-$(echo $NGINX_V | cut -d"~" -f1)
	fi

	if [ "$KEEPBUILD" != 'true' ] || [ ! -d "$BUILD_DIR_ARCPANELNGINX" ] || [ ! -f "$BUILD_DIR_NGINX/Makefile" ]; then
		# Check if target directory exist
		if [ -d "$BUILD_DIR_ARCPANELNGINX" ]; then
			#mv $BUILD_DIR/arcpanel-nginx_$NGINX_V $BUILD_DIR/arcpanel-nginx_$NGINX_V-$(timestamp)
			rm -r "$BUILD_DIR_ARCPANELNGINX"
		fi

		# Create directory
		mkdir -p $BUILD_DIR_ARCPANELNGINX

		# Download and unpack source files
		get_source "$NGINX"
		get_source "$OPENSSL"
		get_source "$PCRE"
		get_source "$ZLIB"

		# Change to nginx directory
		cd $BUILD_DIR_NGINX

		# configure nginx
		./configure --prefix=/usr/local/arcpanel/nginx \
			--with-http_v2_module \
			--with-http_ssl_module \
			--with-openssl=../openssl-$OPENSSL_V \
			--with-openssl-opt=enable-ec_nistp_64_gcc_128 \
			--with-openssl-opt=no-nextprotoneg \
			--with-openssl-opt=no-weak-ssl-ciphers \
			--with-openssl-opt=no-ssl3 \
			--with-pcre=../pcre2-$PCRE_V \
			--with-pcre-jit \
			--with-zlib=../zlib-$ZLIB_V
	fi

	# Change to nginx directory
	cd $BUILD_DIR_NGINX

	# Check install directory and remove if exists
	if [ -d "$BUILD_DIR$INSTALL_DIR" ]; then
		rm -r "$BUILD_DIR$INSTALL_DIR"
	fi

	# Copy local arcpanel source files
	if [ "$use_src_folder" == 'true' ] && [ -d $SRC_DIR ]; then
		cp -rf "$SRC_DIR/" $BUILD_DIR/arcpanel-$branch_dash
	fi

	# Create the files and install them
	make -j $NUM_CPUS && make DESTDIR=$BUILD_DIR install

	# Clear up unused files
	if [ "$KEEPBUILD" != 'true' ]; then
		rm -r $BUILD_DIR_NGINX $BUILD_DIR/openssl-$OPENSSL_V $BUILD_DIR/pcre2-$PCRE_V $BUILD_DIR/zlib-$ZLIB_V
	fi
	cd $BUILD_DIR_ARCPANELNGINX

	# Move nginx directory
	mkdir -p $BUILD_DIR_ARCPANELNGINX/usr/local/arcpanel
	rm -rf $BUILD_DIR_ARCPANELNGINX/usr/local/arcpanel/nginx
	mv $BUILD_DIR/usr/local/arcpanel/nginx $BUILD_DIR_ARCPANELNGINX/usr/local/arcpanel/

	# Remove original nginx.conf (will use custom)
	rm -f $BUILD_DIR_ARCPANELNGINX/usr/local/arcpanel/nginx/conf/nginx.conf

	# copy binary
	mv $BUILD_DIR_ARCPANELNGINX/usr/local/arcpanel/nginx/sbin/nginx $BUILD_DIR_ARCPANELNGINX/usr/local/arcpanel/nginx/sbin/arcpanel-nginx

	# change permission and build the package
	cd $BUILD_DIR
	chown -R root:root $BUILD_DIR_ARCPANELNGINX
	# Get Debian package files
	mkdir -p $BUILD_DIR_ARCPANELNGINX/DEBIAN
	get_branch_file 'src/deb/nginx/control' "$BUILD_DIR_ARCPANELNGINX/DEBIAN/control"
	if [ "$BUILD_ARCH" != "amd64" ]; then
		sed -i "s/amd64/${BUILD_ARCH}/g" "$BUILD_DIR_ARCPANELNGINX/DEBIAN/control"
	fi
	apply_distro_version "$BUILD_DIR_ARCPANELNGINX/DEBIAN/control"
	get_branch_file 'src/deb/nginx/copyright' "$BUILD_DIR_ARCPANELNGINX/DEBIAN/copyright"
	get_branch_file 'src/deb/nginx/postinst' "$BUILD_DIR_ARCPANELNGINX/DEBIAN/postinst"
	get_branch_file 'src/deb/nginx/postrm' "$BUILD_DIR_ARCPANELNGINX/DEBIAN/portrm"
	chmod +x "$BUILD_DIR_ARCPANELNGINX/DEBIAN/postinst"
	chmod +x "$BUILD_DIR_ARCPANELNGINX/DEBIAN/portrm"

	# Init file
	mkdir -p $BUILD_DIR_ARCPANELNGINX/etc/init.d
	get_branch_file 'src/deb/nginx/arcpanel' "$BUILD_DIR_ARCPANELNGINX/etc/init.d/arcpanel"
	chmod +x "$BUILD_DIR_ARCPANELNGINX/etc/init.d/arcpanel"

	# systemd unit: arcpanel.service runs /etc/init.d/arcpanel
	mkdir -p $BUILD_DIR_ARCPANELNGINX/lib/systemd/system
	get_branch_file 'src/deb/nginx/arcpanel.service' "$BUILD_DIR_ARCPANELNGINX/lib/systemd/system/arcpanel.service"

	# Custom config
	get_branch_file 'src/deb/nginx/nginx.conf' "${BUILD_DIR_ARCPANELNGINX}/usr/local/arcpanel/nginx/conf/nginx.conf"
	# Security headers (E39 W5); csp.conf and hsts.conf are written on the server
	get_branch_file 'src/deb/nginx/security-headers.conf' "${BUILD_DIR_ARCPANELNGINX}/usr/local/arcpanel/nginx/conf/security-headers.conf"
	get_branch_file 'src/deb/nginx/security-headers-files.conf' "${BUILD_DIR_ARCPANELNGINX}/usr/local/arcpanel/nginx/conf/security-headers-files.conf"

	# Build the package
	echo Building Nginx DEB
	dpkg-deb -Zxz --build $BUILD_DIR_ARCPANELNGINX $DEB_DIR

	rm -r $BUILD_DIR/usr

	if [ "$KEEPBUILD" != 'true' ]; then
		# Clean up the source folder
		rm -r arcpanel- nginx_$NGINX_V
		rm -rf $BUILD_DIR/rpmbuild
		if [ "$use_src_folder" == 'true' ] && [ -d $BUILD_DIR/arcpanel-$branch_dash ]; then
			rm -r $BUILD_DIR/arcpanel-$branch_dash
		fi
	fi
fi

#################################################################################
#
# Building arcpanel-php
#
#################################################################################

if [ "$PHP_B" = true ]; then
	echo "Building arcpanel-php package..."
	if [ "$CROSS" = "true" ]; then
		echo "Cross compile not supported for arcpanel-nginx, arcpanel-php or arcpanel-web-terminal"
		exit 1
	fi

	BUILD_DIR_ARCPANELPHP=$BUILD_DIR/arcpanel-php_$PHP_V

	BUILD_DIR_PHP=$BUILD_DIR/php-$(echo $PHP_V | cut -d"~" -f1)

	if [[ $PHP_V =~ - ]]; then
		BUILD_DIR_PHP=$BUILD_DIR/php-$(echo $PHP_V | cut -d"-" -f1)
	else
		BUILD_DIR_PHP=$BUILD_DIR/php-$(echo $PHP_V | cut -d"~" -f1)
	fi

	if [ "$KEEPBUILD" != 'true' ] || [ ! -d "$BUILD_DIR_ARCPANELPHP" ] || [ ! -f "$BUILD_DIR_PHP/Makefile" ]; then
		# Check if target directory exist
		if [ -d $BUILD_DIR_ARCPANELPHP ]; then
			rm -r $BUILD_DIR_ARCPANELPHP
		fi

		# Create directory
		mkdir -p $BUILD_DIR_ARCPANELPHP

		# Download and unpack source files
		cd $BUILD_DIR
		get_source "$PHP"

		# Change to untarred php directory
		cd $BUILD_DIR_PHP

		# Configure PHP
		./configure --prefix=/usr/local/arcpanel/php \
			--with-libdir=lib/$(arch)-linux-gnu \
			--enable-fpm --with-fpm-user=admin --with-fpm-group=admin \
			--with-openssl \
			--with-mysqli \
			--with-gettext \
			--with-curl \
			--with-zip \
			--with-gmp \
			--enable-mbstring
	fi

	cd $BUILD_DIR_PHP

	# Create the files and install them
	make -j $NUM_CPUS && make INSTALL_ROOT=$BUILD_DIR install

	# Copy local arcpanel source files
	if [ "$use_src_folder" == 'true' ] && [ -d $SRC_DIR ]; then
		[ "$ARCPANEL_DEBUG" ] && echo DEBUG: cp -rf "$SRC_DIR/" $BUILD_DIR/arcpanel-$branch_dash
		cp -rf "$SRC_DIR/" $BUILD_DIR/arcpanel-$branch_dash
	fi
	# Move php directory
	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: mkdir -p $BUILD_DIR_ARCPANELPHP/usr/local/arcpanel
	mkdir -p $BUILD_DIR_ARCPANELPHP/usr/local/arcpanel

	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: rm -r $BUILD_DIR_ARCPANELPHP/usr/local/arcpanel/php
	if [ -d $BUILD_DIR_ARCPANELPHP/usr/local/arcpanel/php ]; then
		rm -r $BUILD_DIR_ARCPANELPHP/usr/local/arcpanel/php
	fi

	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: mv ${BUILD_DIR}/usr/local/arcpanel/php ${BUILD_DIR_ARCPANELPHP}/usr/local/arcpanel/
	mv ${BUILD_DIR}/usr/local/arcpanel/php ${BUILD_DIR_ARCPANELPHP}/usr/local/arcpanel/

	# copy binary
	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: cp $BUILD_DIR_ARCPANELPHP/usr/local/arcpanel/php/sbin/php-fpm $BUILD_DIR_ARCPANELPHP/usr/local/arcpanel/php/sbin/arcpanel-php
	cp $BUILD_DIR_ARCPANELPHP/usr/local/arcpanel/php/sbin/php-fpm $BUILD_DIR_ARCPANELPHP/usr/local/arcpanel/php/sbin/arcpanel-php

	# Change permissions and build the package
	chown -R root:root $BUILD_DIR_ARCPANELPHP
	# Get Debian package files
	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: mkdir -p $BUILD_DIR_ARCPANELPHP/DEBIAN
	mkdir -p $BUILD_DIR_ARCPANELPHP/DEBIAN
	get_branch_file 'src/deb/php/control' "$BUILD_DIR_ARCPANELPHP/DEBIAN/control"
	if [ "$BUILD_ARCH" != "amd64" ]; then
		sed -i "s/amd64/${BUILD_ARCH}/g" "$BUILD_DIR_ARCPANELPHP/DEBIAN/control"
	fi
	apply_distro_version "$BUILD_DIR_ARCPANELPHP/DEBIAN/control"

	# Extract correct libs as depends
	PHP_BIN="$BUILD_DIR_ARCPANELPHP/usr/local/arcpanel/php/sbin/arcpanel-php"
	LIBZIP_DEP=$(detect_pkg_from_elf "$PHP_BIN" "libzip")
	ONIG_DEP=$(detect_pkg_from_elf "$PHP_BIN" "libonig")
	sed -i \
		-e "s/@LIBZIP_DEP@/${LIBZIP_DEP}/g" \
		-e "s/@ONIG_DEP@/${ONIG_DEP}/g" \
		"$BUILD_DIR_ARCPANELPHP/DEBIAN/control"

	get_branch_file 'src/deb/php/copyright' "$BUILD_DIR_ARCPANELPHP/DEBIAN/copyright"
	get_branch_file 'src/deb/php/postinst' "$BUILD_DIR_ARCPANELPHP/DEBIAN/postinst"
	chmod +x $BUILD_DIR_ARCPANELPHP/DEBIAN/postinst
	# Get custom config
	get_branch_file 'src/deb/php/php-fpm.conf' "${BUILD_DIR_ARCPANELPHP}/usr/local/arcpanel/php/etc/php-fpm.conf"
	get_branch_file 'src/deb/php/php.ini' "${BUILD_DIR_ARCPANELPHP}/usr/local/arcpanel/php/lib/php.ini"

	# Build the package
	echo Building PHP DEB
	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: dpkg-deb -Zxz --build $BUILD_DIR_ARCPANELPHP $DEB_DIR
	dpkg-deb -Zxz --build $BUILD_DIR_ARCPANELPHP $DEB_DIR

	rm -r $BUILD_DIR/usr

	# clear up the source folder
	if [ "$KEEPBUILD" != 'true' ]; then
		rm -r "$BUILD_DIR_PHP"
		rm -r $BUILD_DIR_ARCPANELPHP
		if [ "$use_src_folder" == 'true' ] && [ -d $BUILD_DIR/arcpanel-$branch_dash ]; then
			rm -r $BUILD_DIR/arcpanel-$branch_dash
		fi
	fi
fi

#################################################################################
#
# Building arcpanel-web-terminal
#
#################################################################################

if [ "$WEB_TERMINAL_B" = true ]; then
	echo "Building arcpanel-web-terminal package..."
	if [ "$CROSS" = "true" ]; then
		echo "Cross compile not supported for arcpanel-nginx, arcpanel-php or arcpanel-web-terminal"
		exit 1
	fi

	BUILD_DIR_ARCPANEL_TERMINAL=$BUILD_DIR/arcpanel-web-terminal_$WEB_TERMINAL_V

	# Check if target directory exist
	if [ -d $BUILD_DIR_ARCPANEL_TERMINAL ]; then
		rm -r $BUILD_DIR_ARCPANEL_TERMINAL
	fi

	# Create directory
	mkdir -p $BUILD_DIR_ARCPANEL_TERMINAL
	chown -R root:root $BUILD_DIR_ARCPANEL_TERMINAL

	# Get Debian package files
	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: mkdir -p $BUILD_DIR_ARCPANEL_TERMINAL/DEBIAN
	mkdir -p $BUILD_DIR_ARCPANEL_TERMINAL/DEBIAN
	get_branch_file 'src/deb/web-terminal/control' "$BUILD_DIR_ARCPANEL_TERMINAL/DEBIAN/control"
	if [ "$BUILD_ARCH" != "amd64" ]; then
		sed -i "s/amd64/${BUILD_ARCH}/g" "$BUILD_DIR_ARCPANEL_TERMINAL/DEBIAN/control"
	fi
	apply_distro_version "$BUILD_DIR_ARCPANEL_TERMINAL/DEBIAN/control"
	get_branch_file 'src/deb/web-terminal/copyright' "$BUILD_DIR_ARCPANEL_TERMINAL/DEBIAN/copyright"
	get_branch_file 'src/deb/web-terminal/postinst' "$BUILD_DIR_ARCPANEL_TERMINAL/DEBIAN/postinst"
	chmod +x $BUILD_DIR_ARCPANEL_TERMINAL/DEBIAN/postinst

	# Get server files
	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: mkdir -p "${BUILD_DIR_ARCPANEL_TERMINAL}/usr/local/arcpanel/web-terminal"
	mkdir -p "${BUILD_DIR_ARCPANEL_TERMINAL}/usr/local/arcpanel/web-terminal"
	get_branch_file 'src/deb/web-terminal/package.json' "${BUILD_DIR_ARCPANEL_TERMINAL}/usr/local/arcpanel/web-terminal/package.json"
	get_branch_file 'src/deb/web-terminal/package-lock.json' "${BUILD_DIR_ARCPANEL_TERMINAL}/usr/local/arcpanel/web-terminal/package-lock.json"
	get_branch_file 'src/deb/web-terminal/server.js' "${BUILD_DIR_ARCPANEL_TERMINAL}/usr/local/arcpanel/web-terminal/server.js"
	get_branch_file 'src/deb/web-terminal/ticket.js' "${BUILD_DIR_ARCPANEL_TERMINAL}/usr/local/arcpanel/web-terminal/ticket.js"
	chmod +x "${BUILD_DIR_ARCPANEL_TERMINAL}/usr/local/arcpanel/web-terminal/server.js"

	cd $BUILD_DIR_ARCPANEL_TERMINAL/usr/local/arcpanel/web-terminal
	npm ci --omit=dev

	# Systemd service
	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: mkdir -p $BUILD_DIR_ARCPANEL_TERMINAL/etc/systemd/system
	mkdir -p $BUILD_DIR_ARCPANEL_TERMINAL/etc/systemd/system
	get_branch_file 'src/deb/web-terminal/arcpanel-web-terminal.service' "$BUILD_DIR_ARCPANEL_TERMINAL/etc/systemd/system/arcpanel-web-terminal.service"

	# Build the package
	echo Building Web Terminal DEB
	[ "$ARCPANEL_DEBUG" ] && echo DEBUG: dpkg-deb -Zxz --build $BUILD_DIR_ARCPANEL_TERMINAL $DEB_DIR
	dpkg-deb -Zxz --build $BUILD_DIR_ARCPANEL_TERMINAL $DEB_DIR

	# clear up the source folder
	if [ "$KEEPBUILD" != 'true' ]; then
		rm -r $BUILD_DIR_ARCPANEL_TERMINAL
		if [ "$use_src_folder" == 'true' ] && [ -d $BUILD_DIR/arcpanel-$branch_dash ]; then
			rm -r $BUILD_DIR/arcpanel-$branch_dash
		fi
	fi
fi

#################################################################################
#
# Building arcpanel
#
#################################################################################

arch="$BUILD_ARCH"

if [ "$ARCPANEL_B" = true ]; then
	if [ "$CROSS" = "true" ]; then
		arch="amd64 arm64"
	else
		arch="$BUILD_ARCH"
		supported_os=$(get_distro_suffix)
	fi

	echo "Building ArcPanel package..."

	BUILD_DIR_ARCPANEL=$BUILD_DIR/arcpanel_$ARCPANEL_V

	# Change to build directory
	cd $BUILD_DIR

	if [ "$KEEPBUILD" != 'true' ] || [ ! -d "$BUILD_DIR_ARCPANEL" ]; then
		# Check if target directory exist
		if [ -d $BUILD_DIR_ARCPANEL ]; then
			rm -r $BUILD_DIR_ARCPANEL
		fi

		# Create directory
		mkdir -p $BUILD_DIR_ARCPANEL
	fi

	cd $BUILD_DIR
	rm -rf $BUILD_DIR/arcpanel-$branch_dash
	# Download and unpack source files
	if [ "$use_src_folder" == 'true' ]; then
		[ "$ARCPANEL_DEBUG" ] && echo DEBUG: cp -rf "$SRC_DIR/" $BUILD_DIR/arcpanel-$branch_dash
		cp -rf "$SRC_DIR/" $BUILD_DIR/arcpanel-$branch_dash
	elif [ -d $SRC_DIR ]; then
		download_file $ARCPANEL_ARCHIVE_LINK '-' 'fresh' | tar xz
	fi

	mkdir -p $BUILD_DIR_ARCPANEL/usr/local/arcpanel

	# Build web and move needed directories
	cd $BUILD_DIR/arcpanel-$branch_dash
	npm ci --ignore-scripts
	npm run build

	# Panel app (web-app/): production dependencies only. Scripts need PHP 8.5
	# and run on the server instead (v-add-sys-arcpanel: allow-list,
	# translations, caches).
	if ! command -v composer > /dev/null 2>&1; then
		echo "Composer is required to build the ArcPanel panel app (web-app/)." >&2
		exit 1
	fi
	composer install --working-dir=web-app --no-dev --no-scripts --prefer-dist \
		--classmap-authoritative --no-interaction --no-progress
	rm -rf web-app/storage/logs/* web-app/bootstrap/cache/*.php
	for BUILD_ARCH in $arch; do
		for os in $supported_os; do
			mkdir -p $BUILD_DIR_ARCPANEL/usr/local/arcpanel
			cp -rf bin func install lib web-app $BUILD_DIR_ARCPANEL/usr/local/arcpanel/

			# Set permissions
			find $BUILD_DIR_ARCPANEL/usr/local/arcpanel/ -type f -exec chmod -x {} \;

			# Allow send email via /usr/local/arcpanel/func/internal/mail-wrapper via cli
			chmod +x $BUILD_DIR_ARCPANEL/usr/local/arcpanel/func/internal/mail-wrapper
			# Allow the executable to be executed
			chmod +x $BUILD_DIR_ARCPANEL/usr/local/arcpanel/bin/*
			find $BUILD_DIR_ARCPANEL/usr/local/arcpanel/install/ \( -name '*.sh' \) -exec chmod +x {} \;
			chmod -x $BUILD_DIR_ARCPANEL/usr/local/arcpanel/install/*.sh
			chown -R root:root $BUILD_DIR_ARCPANEL
			# Get Debian package files
			mkdir -p $BUILD_DIR_ARCPANEL/DEBIAN
			get_branch_file 'src/deb/arcpanel/control' "$BUILD_DIR_ARCPANEL/DEBIAN/control"
			if [ "$BUILD_ARCH" != "amd64" ]; then
				sed -i "s/amd64/${BUILD_ARCH}/g" "$BUILD_DIR_ARCPANEL/DEBIAN/control"
			fi
			apply_distro_version "$BUILD_DIR_ARCPANEL/DEBIAN/control" "$os"
			get_branch_file 'src/deb/arcpanel/copyright' "$BUILD_DIR_ARCPANEL/DEBIAN/copyright"
			get_branch_file 'src/deb/arcpanel/preinst' "$BUILD_DIR_ARCPANEL/DEBIAN/preinst"
			get_branch_file 'src/deb/arcpanel/postinst' "$BUILD_DIR_ARCPANEL/DEBIAN/postinst"
			chmod +x $BUILD_DIR_ARCPANEL/DEBIAN/postinst
			chmod +x $BUILD_DIR_ARCPANEL/DEBIAN/preinst

			echo Building ArcPanel DEB
			dpkg-deb -Zxz --build $BUILD_DIR_ARCPANEL $DEB_DIR

			# clear up the source folder
			if [ "$KEEPBUILD" != 'true' ]; then
				rm -r $BUILD_DIR_ARCPANEL
				rm -rf arcpanel-$branch_dash
			fi
			cd $BUILD_DIR/arcpanel-$branch_dash
		done
	done
fi

#################################################################################
#
# Install Packages
#
#################################################################################

if [ "$install" = 'yes' ] || [ "$install" = 'y' ] || [ "$install" = 'true' ]; then
	# Install all available packages
	echo "Installing packages..."
	for i in $DEB_DIR/*.deb; do
		dpkg -i $i
		if [ $? -ne 0 ]; then
			exit 1
		fi
	done
	unset $answer
fi

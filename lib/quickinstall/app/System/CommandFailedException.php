<?php

declare(strict_types=1);

namespace ArcPanel\System;

use RuntimeException;

/**
 * A v-* command failed or ran out of time. The message names the command and
 * never its arguments or its output, which may hold passwords.
 */
class CommandFailedException extends RuntimeException
{
}

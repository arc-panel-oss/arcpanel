<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * The old input of a refused or failed form, which Laravel keeps in the
 * session on the server until the next page, holds no password, token,
 * secret or private key. One place for every way a form goes back: a
 * validation error, a failed command and withInput() of a controller.
 */
final class ScrubOldInput
{
    /** Field names left out at any depth. */
    private const array CREDENTIALS = [
        'current_password', 'password', 'password_confirmation', 'db_password', 'relay_password',
        's3_secret', 'secret', 'secrets', 'token', 'uri',
    ];

    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        if ($request->hasSession() && is_array($old = $request->session()->get('_old_input'))) {
            // The value of a stored secret; elsewhere "value" is a DNS record
            if ($request->isMethod('POST') && $request->is('secrets/*')) {
                unset($old['value']);
            }
            $request->session()->put('_old_input', $this->scrub($old));
        }

        return $response;
    }

    /**
     * @param  array<array-key, mixed>  $input
     * @return array<array-key, mixed>
     */
    private function scrub(array $input): array
    {
        $kept = [];
        foreach ($input as $name => $value) {
            if (in_array($name, self::CREDENTIALS, true) || (is_string($value) && str_contains($value, 'PRIVATE KEY-----'))) {
                continue;
            }
            $kept[$name] = is_array($value) ? $this->scrub($value) : $value;
        }

        return $kept;
    }
}

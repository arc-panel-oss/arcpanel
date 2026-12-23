<?php

// The old input of a refused or failed form lives in the session on the
// server. It keeps no password, token, secret or private key, whatever made
// the form go back (App\Http\Middleware\ScrubOldInput).

use App\Arc\ArcCommand;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

const PASTED_KEY = '-----BEGIN OPENSSH PRIVATE KEY----- AAAA -----END OPENSSH PRIVATE KEY-----';

beforeEach(function () {
    $this->fake = fakeArc();
    fakeResellers($this->fake);
    signIn('arcadmin', 'admin');

    Route::middleware('web')->group(function () {
        Route::post('/_test/back', fn () => back()->withInput());
        Route::post('/_test/refused', fn (Request $request) => $request->validate(['name' => 'integer']));
        Route::post('/_test/failed', function () {
            test()->fake->on('v-list-sys-info')->returnsExit(3, 'Error: gone');
            app(ArcCommand::class)->run('v-list-sys-info', ['json']);
        });
        Route::post('/secrets/_test', fn () => back()->withInput());
    });
});

it('keeps no credential of a form in the session', function (string $path) {
    $this->post($path, [
        'name' => 'kept', 'value' => 'a record',
        'password' => 'S1', 'password_confirmation' => 'S2', 'current_password' => 'S3', 'db_password' => 'S4',
        's3_secret' => 'S5', 'relay_password' => 'S6', 'token' => 'S7', 'secret' => 'S8', 'uri' => 'S9',
        'secrets' => ['key' => 'S10'], 'new' => ['user' => 'ftp', 'password' => 'S11'],
        'accounts' => [['user' => 'one', 'password' => 'S12'], 3 => ['user' => 'two', 'password' => 'S13']],
    ])->assertRedirect();

    expect(session('_old_input'))->toBe([
        'name' => 'kept', 'value' => 'a record', 'new' => ['user' => 'ftp'],
        'accounts' => [['user' => 'one'], 3 => ['user' => 'two']],
    ]);
})->with(['/_test/back', '/_test/refused', '/_test/failed']);

it('leaves a private key out of every field and keeps a public one', function () {
    $this->post('/_test/back', ['key' => PASTED_KEY, 'note' => ['text' => PASTED_KEY, 'title' => 'x'], 'name' => 'kept']);
    expect(session('_old_input'))->toBe(['note' => ['title' => 'x'], 'name' => 'kept']);

    $this->post('/_test/back', ['key' => 'ssh-ed25519 AAAA bob']);
    expect(session('_old_input'))->toBe(['key' => 'ssh-ed25519 AAAA bob']);
});

it('leaves out the value of a stored secret', function () {
    $this->post('/secrets/_test', ['name' => '/shop/key', 'value' => 'S14']);
    expect(session('_old_input'))->toBe(['name' => '/shop/key']);
});

it('keeps a private key pasted as an SSH key out of the session', function () {
    $this->fake->on('v-list-user-ssh-key')->returnsJson([]);
    $this->fake->on('v-add-user-ssh-key')->returnsExit(2, 'Error: invalid key');
    $this->withSession(['sudo_confirmed_at' => time()])->post('/ssh-keys/bob', ['key' => PASTED_KEY])->assertRedirect();
    expect(json_encode(session()->all()))->not->toContain('OPENSSH');
});

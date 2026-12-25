<?php
/**
 * Plugin Name: Homelab API Bridge
 * Description: Proxies read-only cluster stats to /dashboard and admin controls (Proxmox + Minecraft RCON) to /admin.
 */

if (!defined('ABSPATH')) {
    exit;
}

function oli_bridge_request(string $method, string $path, ?array $body = null) {
    $url    = defined('OLI_BRIDGE_URL') ? rtrim(OLI_BRIDGE_URL, '/') : '';
    $secret = defined('OLI_BRIDGE_SECRET') ? OLI_BRIDGE_SECRET : '';

    if (!$url || !$secret) {
        return new WP_Error(
            'bridge_unconfigured',
            'OLI_BRIDGE_URL or OLI_BRIDGE_SECRET is missing in wp-config.php',
            ['status' => 500]
        );
    }

    $args = [
        'method'  => $method,
        'timeout' => 15,
        'headers' => [
            'X-Bridge-Token' => $secret,
            'Content-Type'   => 'application/json',
        ],
    ];
    if ($body !== null) {
        $args['body'] = wp_json_encode($body);
    }

    $res = wp_remote_request($url . $path, $args);
    if (is_wp_error($res)) {
        return new WP_Error('bridge_unreachable', $res->get_error_message(), ['status' => 502]);
    }

    $code = wp_remote_retrieve_response_code($res);
    $data = json_decode(wp_remote_retrieve_body($res), true);

    return new WP_REST_Response($data, $code ?: 200);
}

add_action('rest_api_init', function () {
    // Read-only cluster status for logged-in users (/dashboard)
    register_rest_route('oli/v1', '/status', [
        'methods'             => 'GET',
        'permission_callback' => function () {
            return is_user_logged_in();
        },
        'callback'            => function () {
            return oli_bridge_request('GET', '/api/status');
        },
    ]);

    // Admin: Proxmox start/stop/reboot/shutdown
    register_rest_route('oli/v1', '/admin/proxmox/action', [
        'methods'             => 'POST',
        'permission_callback' => function () {
            return current_user_can('manage_options');
        },
        'callback'            => function (WP_REST_Request $req) {
            return oli_bridge_request('POST', '/api/admin/proxmox/action', $req->get_json_params());
        },
    ]);

    // Admin: Minecraft RCON player list
    register_rest_route('oli/v1', '/admin/minecraft/list', [
        'methods'             => 'GET',
        'permission_callback' => function () {
            return current_user_can('manage_options');
        },
        'callback'            => function () {
            return oli_bridge_request('GET', '/api/admin/minecraft/list');
        },
    ]);

    // Admin: Minecraft RCON command execution
    register_rest_route('oli/v1', '/admin/minecraft/command', [
        'methods'             => 'POST',
        'permission_callback' => function () {
            return current_user_can('manage_options');
        },
        'callback'            => function (WP_REST_Request $req) {
            return oli_bridge_request('POST', '/api/admin/minecraft/command', $req->get_json_params());
        },
    ]);
});

// Expose REST base URL + CSRF nonce in <head> on logged-in front-end pages
add_action('wp_head', function () {
    if (!is_user_logged_in()) {
        return;
    }
    $config = [
        'root'  => esc_url_raw(rest_url('oli/v1')),
        'nonce' => wp_create_nonce('wp_rest'),
    ];
    echo '<script>window.oliApi = ' . wp_json_encode($config) . ';</script>' . "\n";
}, 1);
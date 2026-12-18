<?php
/**
 * Plugin Name: Authentik Group Role Sync & Tier Router
 */

add_action('openid-connect-generic-update-user-using-current-claim', function ($user, $user_claim) {
    $groups = $user_claim['groups'] ?? [];
    if (!is_array($groups)) {
        return;
    }

    $is_admin = in_array('home admins', $groups, true);

    if (is_multisite()) {
        $portal_blog_id = get_blog_id_from_url('example.com', '/');

        if ($is_admin) {
            if (!is_super_admin($user->ID)) {
                grant_super_admin($user->ID);
            }
            foreach (get_sites(['fields' => 'ids']) as $site_id) {
                add_user_to_blog($site_id, $user->ID, 'administrator');
            }
        } else {
            if (is_super_admin($user->ID)) {
                revoke_super_admin($user->ID);
            }
            // Remove standard users from wp.example.com and studio.example.org
            foreach (get_sites(['fields' => 'ids']) as $site_id) {
                if ((int) $site_id !== (int) $portal_blog_id) {
                    remove_user_from_blog($user->ID, $site_id);
                }
            }
            // Grant 'author' on example.com so users can publish blog posts & comment on /dashboard
            if ($portal_blog_id) {
                add_user_to_blog($portal_blog_id, $user->ID, 'author');
            }
        }
    } else {
        $user->set_role($is_admin ? 'administrator' : 'author');
    }
}, 10, 2);

// Block standard users from accessing wp-admin on studio.example.org or wp.example.com
add_action('admin_init', function () {
    if (wp_doing_ajax() || current_user_can('manage_options')) {
        return;
    }
    $host = $_SERVER['HTTP_HOST'] ?? '';
    if ($host !== 'example.com') {
        wp_safe_redirect('https://example.com/dashboard');
        exit;
    }
});

// Route example.com root / to /admin (admins) or /dashboard (standard users)
add_action('template_redirect', function () {
    if (($_SERVER['HTTP_HOST'] ?? '') !== 'example.com') {
        return;
    }
    if (is_front_page() && is_user_logged_in()) {
        $dest = current_user_can('manage_options') ? '/admin' : '/dashboard';
        wp_safe_redirect(home_url($dest));
        exit;
    }
});

// Enqueue unified Comfortaa + Source Sans Pro + tile-merge CSS across all sites and block editor
add_action('enqueue_block_assets', function () {
    $css_path = WPMU_PLUGIN_DIR . '/brand/home-brand.css';
    if (file_exists($css_path)) {
        wp_enqueue_style(
            'home-brand',
            WPMU_PLUGIN_URL . '/brand/home-brand.css',
            [],
            (string) filemtime($css_path)
        );
    }
});

// Allow custom font uploads (and SVG icons for admins) across Multisite
add_filter('upload_mimes', function ($mimes) {
    $mimes['woff']  = 'font/woff';
    $mimes['woff2'] = 'font/woff2';
    $mimes['ttf']   = 'font/ttf';
    $mimes['otf']   = 'font/otf';
    if (current_user_can('manage_options')) {
        $mimes['svg'] = 'image/svg+xml';
    }
    return $mimes;
});

add_filter('wp_check_filetype_and_ext', function ($data, $file, $filename, $mimes) {
    $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
    $allowed = [
        'woff'  => 'font/woff',
        'woff2' => 'font/woff2',
        'ttf'   => 'font/ttf',
        'otf'   => 'font/otf',
    ];
    if (current_user_can('manage_options')) {
        $allowed['svg'] = 'image/svg+xml';
    }
    if (isset($allowed[$ext])) {
        $data['ext']  = $ext;
        $data['type'] = $allowed[$ext];
    }
    return $data;
}, 10, 4);
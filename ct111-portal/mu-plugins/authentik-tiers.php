<?php
/**
 * Plugin Name: Authentik Group Role Sync & Tier Router
 */

add_action('openid-connect-generic-update-user-using-current-claim', function ($user, $user_claim) {
    $groups = $user_claim['groups'] ?? [];
    if (!is_array($groups)) {
        return;
    }

    if (in_array('home admins', $groups, true)) {
        $user->set_role('administrator');
        if (is_multisite() && !is_super_admin($user->ID)) {
            grant_super_admin($user->ID);
        }
    } else {
        $user->set_role('subscriber');
        if (is_multisite() && is_super_admin($user->ID)) {
            revoke_super_admin($user->ID);
        }
    }
}, 10, 2);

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